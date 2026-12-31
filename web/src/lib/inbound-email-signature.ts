import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_INBOUND_SIGNATURE_MAX_SKEW_SEC = 300;

export type InboundSignatureVerifyFailureReason =
  | 'missing_secret'
  | 'missing_headers'
  | 'invalid_timestamp'
  | 'timestamp_skew'
  | 'invalid_signature';

export type VerifyInboundSignatureResult =
  | { ok: true }
  | { ok: false; reason: InboundSignatureVerifyFailureReason };

export interface VerifyInboundSignatureOptions {
  rawBody: string;
  timestampHeader: string | null | undefined;
  signatureHeader: string | null | undefined;
  secret: string | null | undefined;
  nowSec?: number;
  maxSkewSec?: number;
}

/**
 * Compute HMAC-SHA256 signature (`sha256=<hex>`) over `${timestampSec}.${rawBody}`.
 */
export function signInboundPayload(rawBody: string, timestampSec: number, secret: string): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${digest}`;
}

/**
 * Verify inbound email webhook HMAC-SHA256 signature and timestamp skew.
 */
export function verifyInboundSignature(
  options: VerifyInboundSignatureOptions,
): VerifyInboundSignatureResult {
  const { rawBody, timestampHeader, signatureHeader, secret } = options;

  if (!secret || secret.trim().length === 0) {
    return { ok: false, reason: 'missing_secret' };
  }

  const tsRaw = timestampHeader?.trim() ?? '';
  const sigRaw = signatureHeader?.trim() ?? '';
  if (!tsRaw || !sigRaw) {
    return { ok: false, reason: 'missing_headers' };
  }

  if (!/^\d+$/.test(tsRaw)) {
    return { ok: false, reason: 'invalid_timestamp' };
  }

  const timestampSec = Number(tsRaw);
  if (!Number.isSafeInteger(timestampSec)) {
    return { ok: false, reason: 'invalid_timestamp' };
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkewSec = options.maxSkewSec ?? DEFAULT_INBOUND_SIGNATURE_MAX_SKEW_SEC;

  if (Math.abs(nowSec - timestampSec) > maxSkewSec) {
    return { ok: false, reason: 'timestamp_skew' };
  }

  const expected = signInboundPayload(rawBody, timestampSec, secret);
  const actualBuf = Buffer.from(sigRaw, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  if (actualBuf.length !== expectedBuf.length) {
    return { ok: false, reason: 'invalid_signature' };
  }

  if (!timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, reason: 'invalid_signature' };
  }

  return { ok: true };
}
