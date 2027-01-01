const DEFAULT_MAX_EMAIL_BYTES = 2_097_152;
const WEBHOOK_TIMEOUT_MS = 15_000;
const BASE64_CHUNK_BYTES = 0x2000;

export interface Env {
  WEBHOOK_URL: string;
  MAX_EMAIL_BYTES?: string;
  INBOUND_EMAIL_WEBHOOK_SECRET: string;
}

export interface WebhookEnvelopeInput {
  to: string;
  from: string;
  subject: string | null;
  messageId: string | null;
  rawBase64: string;
  rawSize: number;
  providerEventId?: string;
  receivedAt?: string;
}

export interface WebhookEnvelope {
  providerEventId: string;
  to: string;
  from: string;
  subject: string | null;
  messageId: string | null;
  receivedAt: string;
  rawBase64: string;
  rawSize: number;
}

export interface SignedWebhookHeaders {
  timestamp: string;
  signature: string;
}

export class EmailTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`Email stream exceeded maxBytes (${maxBytes})`);
    this.name = 'EmailTooLargeError';
    this.maxBytes = maxBytes;
  }
}

export function parseMaxEmailBytes(raw?: string): number {
  if (!raw || raw.trim() === '') {
    return DEFAULT_MAX_EMAIL_BYTES;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
    throw new Error('Invalid MAX_EMAIL_BYTES configuration');
  }
  return parsed;
}

export async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new RangeError('maxBytes must be a non-negative finite number');
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new EmailTooLargeError(maxBytes);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    return '';
  }

  const binaryParts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += BASE64_CHUNK_BYTES) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_BYTES);
    binaryParts.push(String.fromCharCode(...chunk));
  }
  return btoa(binaryParts.join(''));
}

export function buildWebhookEnvelope(input: WebhookEnvelopeInput): WebhookEnvelope {
  return {
    providerEventId: input.providerEventId ?? crypto.randomUUID(),
    to: input.to,
    from: input.from,
    subject: input.subject,
    messageId: input.messageId,
    receivedAt: input.receivedAt ?? new Date().toISOString(),
    rawBase64: input.rawBase64,
    rawSize: input.rawSize,
  };
}

export async function signWebhookPayload(
  secret: string,
  bodyJson: string,
  timestampSeconds: number = Math.floor(Date.now() / 1000),
): Promise<SignedWebhookHeaders> {
  if (!secret) {
    throw new Error('INBOUND_EMAIL_WEBHOOK_SECRET is required');
  }

  const timestamp = String(timestampSeconds);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const macBuffer = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${timestamp}.${bodyJson}`),
  );
  const hex = Array.from(new Uint8Array(macBuffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

  return {
    timestamp,
    signature: `sha256=${hex}`,
  };
}

const worker = {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    if (!env.WEBHOOK_URL) {
      throw new Error('WEBHOOK_URL is required');
    }
    if (!env.INBOUND_EMAIL_WEBHOOK_SECRET) {
      throw new Error('INBOUND_EMAIL_WEBHOOK_SECRET is required');
    }

    const maxBytes = parseMaxEmailBytes(env.MAX_EMAIL_BYTES);

    if (message.rawSize > maxBytes) {
      console.warn(`Inbound email rejected: message too large (bytes=${message.rawSize}, max=${maxBytes})`);
      message.setReject('Message too large');
      return;
    }

    let rawBytes: Uint8Array;
    try {
      rawBytes = await readStreamWithLimit(message.raw, maxBytes);
    } catch (error) {
      if (error instanceof EmailTooLargeError) {
        console.warn(`Inbound email rejected: stream exceeded max (max=${maxBytes})`);
        message.setReject('Message too large');
        return;
      }
      throw error;
    }

    const envelope = buildWebhookEnvelope({
      to: message.to,
      from: message.from,
      subject: message.headers.get('subject'),
      messageId: message.headers.get('message-id'),
      rawBase64: bytesToBase64(rawBytes),
      rawSize: rawBytes.byteLength,
    });
    const bodyJson = JSON.stringify(envelope);
    const { timestamp, signature } = await signWebhookPayload(
      env.INBOUND_EMAIL_WEBHOOK_SECRET,
      bodyJson,
    );

    const response = await fetch(env.WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Inbound-Signature': signature,
        'X-Inbound-Timestamp': timestamp,
      },
      body: bodyJson,
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (response.ok) {
      let summary = '';
      try {
        const body = (await response.json()) as {
          status?: string;
          reviewReason?: string;
          parseSource?: string;
        };
        const parts: string[] = [];
        if (body.status) parts.push(`status=${body.status}`);
        if (body.parseSource) parts.push(`parseSource=${body.parseSource}`);
        if (body.reviewReason) parts.push(`reviewReason=${body.reviewReason}`);
        if (parts.length > 0) summary = ` ${parts.join(' ')}`;
      } catch {
        // Response body may be empty or non-JSON; status code is sufficient.
      }
      console.log(`Inbound email webhook ok (${response.status}, bytes=${rawBytes.byteLength})${summary}`);
      return;
    }

    if (response.status >= 400 && response.status < 500) {
      console.error(
        `Inbound email webhook rejected with status ${response.status} (bytes=${rawBytes.byteLength})`,
      );
      if (response.status === 400) {
        message.setReject('Malformed email payload');
      } else if (response.status === 413) {
        message.setReject('Message too large');
      }
      return;
    }

    throw new Error(`Inbound email webhook failed with status ${response.status}`);
  },
};

export default worker;
