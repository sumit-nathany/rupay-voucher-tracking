import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import worker, {
  EmailTooLargeError,
  buildWebhookEnvelope,
  bytesToBase64,
  parseMaxEmailBytes,
  readStreamWithLimit,
  signWebhookPayload,
} from './index.ts';

function makeStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

test('bytesToBase64 encodes empty, small, and large (2 MiB) buffers without stack overflow', () => {
  assert.equal(bytesToBase64(new Uint8Array(0)), '');

  const hello = new TextEncoder().encode('Hello, RuPay!');
  assert.equal(bytesToBase64(hello), Buffer.from(hello).toString('base64'));

  const large = new Uint8Array(2 * 1024 * 1024);
  for (let i = 0; i < large.length; i++) {
    large[i] = i & 0xff;
  }
  const encoded = bytesToBase64(large);
  assert.equal(encoded, Buffer.from(large).toString('base64'));
});

test('readStreamWithLimit reads within limit and rejects over limit', async () => {
  const chunkA = new TextEncoder().encode('abc');
  const chunkB = new TextEncoder().encode('defg');
  const within = await readStreamWithLimit(makeStream([chunkA, chunkB]), 7);
  assert.equal(new TextDecoder().decode(within), 'abcdefg');

  await assert.rejects(
    () => readStreamWithLimit(makeStream([chunkA, chunkB]), 6),
    (err: unknown) => err instanceof EmailTooLargeError && err.maxBytes === 6,
  );
});

test('buildWebhookEnvelope populates all required fields', () => {
  const envelope = buildWebhookEnvelope({
    to: 'vouchers+tok123@in.cardperks.in',
    from: 'noreply@woohoo.in',
    subject: 'Your Gift Card',
    messageId: '<abc@woohoo.in>',
    rawBase64: 'dGVzdA==',
    rawSize: 4,
    providerEventId: '00000000-0000-4000-8000-000000000001',
    receivedAt: '2026-12-31T00:00:00.000Z',
  });

  assert.deepEqual(envelope, {
    providerEventId: '00000000-0000-4000-8000-000000000001',
    to: 'vouchers+tok123@in.cardperks.in',
    from: 'noreply@woohoo.in',
    subject: 'Your Gift Card',
    messageId: '<abc@woohoo.in>',
    receivedAt: '2026-12-31T00:00:00.000Z',
    rawBase64: 'dGVzdA==',
    rawSize: 4,
  });

  const autoEnvelope = buildWebhookEnvelope({
    to: 'vouchers@in.cardperks.in',
    from: 'sender@example.com',
    subject: null,
    messageId: null,
    rawBase64: '',
    rawSize: 0,
  });
  assert.match(autoEnvelope.providerEventId, /^[0-9a-f-]{36}$/i);
  assert.ok(!Number.isNaN(Date.parse(autoEnvelope.receivedAt)));
});

test('signWebhookPayload produces sha256=<hex> matching node:crypto HMAC-SHA256', async () => {
  const secret = 'test-webhook-secret';
  const body = JSON.stringify({ hello: 'world' });
  const ts = 1798675200;

  const signed = await signWebhookPayload(secret, body, ts);
  const expectedHex = createHmac('sha256', secret)
    .update(`${ts}.${body}`)
    .digest('hex');

  assert.equal(signed.timestamp, String(ts));
  assert.equal(signed.signature, `sha256=${expectedHex}`);
});

test('parseMaxEmailBytes uses default or validates positive integer', () => {
  assert.equal(parseMaxEmailBytes(undefined), 2_097_152);
  assert.equal(parseMaxEmailBytes(''), 2_097_152);
  assert.equal(parseMaxEmailBytes('1048576'), 1_048_576);
  assert.throws(() => parseMaxEmailBytes('0'));
  assert.throws(() => parseMaxEmailBytes('-10'));
  assert.throws(() => parseMaxEmailBytes('abc'));
});

test('email handler rejects oversized message.rawSize without fetching', async () => {
  let rejectedReason: string | null = null;
  let fetched = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetched = true;
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  try {
    await worker.email(
      {
        to: 'vouchers+abc@in.cardperks.in',
        from: 'sender@example.com',
        headers: new Headers(),
        raw: makeStream([]),
        rawSize: 101,
        setReject(reason: string) {
          rejectedReason = reason;
        },
        forward: async () => {},
        reply: async () => {},
      } as unknown as Parameters<typeof worker.email>[0],
      {
        WEBHOOK_URL: 'https://cardperks.in/api/webhooks/email-inbound',
        MAX_EMAIL_BYTES: '100',
        INBOUND_EMAIL_WEBHOOK_SECRET: 'secret',
      },
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  assert.equal(rejectedReason, 'Message too large');
  assert.equal(fetched, false);
});

test('email handler signs and POSTs payload, handles 400/413/401/500 properly', async () => {
  const secret = 'my-secret';
  const rawContent = new TextEncoder().encode('Subject: Test\r\n\r\nBody');
  const env = {
    WEBHOOK_URL: 'https://cardperks.in/api/webhooks/email-inbound',
    MAX_EMAIL_BYTES: '2097152',
    INBOUND_EMAIL_WEBHOOK_SECRET: secret,
  };

  function buildMockMessage(setRejectFn: (reason: string) => void) {
    return {
      to: 'vouchers+tok@in.cardperks.in',
      from: 'noreply@example.com',
      headers: new Headers({
        Subject: 'Your Voucher',
        'Message-ID': '<msg-1@example.com>',
      }),
      raw: makeStream([rawContent]),
      rawSize: rawContent.byteLength,
      setReject: setRejectFn,
      forward: async () => {},
      reply: async () => {},
    } as unknown as Parameters<typeof worker.email>[0];
  }

  const origFetch = globalThis.fetch;
  const origConsoleError = console.error;
  const loggedErrors: string[] = [];
  console.error = (...args: unknown[]) => {
    loggedErrors.push(args.map(String).join(' '));
  };

  try {
    // 200 OK
    let capturedHeaders: Headers | undefined;
    let capturedBody = '';
    globalThis.fetch = (async (_url, init) => {
      capturedHeaders = new Headers(init?.headers);
      capturedBody = String(init?.body ?? '');
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    await worker.email(buildMockMessage(() => {
      throw new Error('should not reject');
    }), env);

    const parsed = JSON.parse(capturedBody) as Record<string, unknown>;
    assert.equal(parsed.to, 'vouchers+tok@in.cardperks.in');
    assert.equal(parsed.from, 'noreply@example.com');
    assert.equal(parsed.subject, 'Your Voucher');
    assert.equal(parsed.messageId, '<msg-1@example.com>');
    assert.equal(parsed.rawSize, rawContent.byteLength);
    assert.equal(parsed.rawBase64, Buffer.from(rawContent).toString('base64'));

    const ts = capturedHeaders?.get('X-Inbound-Timestamp');
    const sig = capturedHeaders?.get('X-Inbound-Signature');
    assert.ok(ts);
    const expectedSig = `sha256=${createHmac('sha256', secret).update(`${ts}.${capturedBody}`).digest('hex')}`;
    assert.equal(sig, expectedSig);

    // 400 -> setReject, logs status only
    let reject400: string | null = null;
    globalThis.fetch = (async () => new Response('bad', { status: 400 })) as typeof fetch;
    await worker.email(buildMockMessage((r) => { reject400 = r; }), env);
    assert.equal(reject400, 'Malformed email payload');

    // 413 -> setReject
    let reject413: string | null = null;
    globalThis.fetch = (async () => new Response('large', { status: 413 })) as typeof fetch;
    await worker.email(buildMockMessage((r) => { reject413 = r; }), env);
    assert.equal(reject413, 'Message too large');

    // 404 -> permanent no-throw, no setReject
    let reject404: string | null = null;
    globalThis.fetch = (async () => new Response('not found', { status: 404 })) as typeof fetch;
    await worker.email(buildMockMessage((r) => { reject404 = r; }), env);
    assert.equal(reject404, null);

    // Verify no PII or secret leaked in logs
    for (const entry of loggedErrors) {
      assert.ok(!entry.includes('vouchers+tok@in.cardperks.in'));
      assert.ok(!entry.includes('noreply@example.com'));
      assert.ok(!entry.includes('Your Voucher'));
      assert.ok(!entry.includes(secret));
    }

    // 500 -> throws for retry
    globalThis.fetch = (async () => new Response('err', { status: 500 })) as typeof fetch;
    await assert.rejects(() => worker.email(buildMockMessage(() => {}), env));
  } finally {
    globalThis.fetch = origFetch;
    console.error = origConsoleError;
  }
});
