import { describe, it, expect } from 'vitest';
import { signInboundPayload, verifyInboundSignature } from './inbound-email-signature';

describe('inbound-email-signature', () => {
  const secret = 'super-secret-inbound-signing-key';
  const rawBody = JSON.stringify({
    recipient: 'vouchers+abc123@in.cardperks.in',
    subject: 'Your RuPay voucher',
  });
  const nowSec = 1_750_000_000;

  it('signs and verifies a valid payload within skew', () => {
    const signature = signInboundPayload(rawBody, nowSec, secret);
    expect(signature).toMatch(/^sha256=[a-f0-9]{64}$/);

    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: signature,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: true });

    // Exact boundary within default 300s skew (past and future)
    const pastSig = signInboundPayload(rawBody, nowSec - 300, secret);
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec - 300),
        signatureHeader: pastSig,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: true });

    const futureSig = signInboundPayload(rawBody, nowSec + 300, secret);
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec + 300),
        signatureHeader: futureSig,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: true });
  });

  it('rejects when secret is missing or blank', () => {
    const signature = signInboundPayload(rawBody, nowSec, secret);

    for (const badSecret of [undefined, null, '', '   ']) {
      expect(
        verifyInboundSignature({
          rawBody,
          timestampHeader: String(nowSec),
          signatureHeader: signature,
          secret: badSecret,
          nowSec,
        }),
      ).toEqual({ ok: false, reason: 'missing_secret' });
    }
  });

  it('rejects when timestamp or signature headers are missing', () => {
    const signature = signInboundPayload(rawBody, nowSec, secret);

    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: null,
        signatureHeader: signature,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'missing_headers' });

    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: undefined,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'missing_headers' });

    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: '  ',
        signatureHeader: '',
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'missing_headers' });
  });

  it('rejects non-numeric, float, or negative timestamps', () => {
    const signature = signInboundPayload(rawBody, nowSec, secret);

    for (const badTs of ['not-a-number', '1750000000abc', '1750000000.5', '-1750000000', 'NaN']) {
      expect(
        verifyInboundSignature({
          rawBody,
          timestampHeader: badTs,
          signatureHeader: signature,
          secret,
          nowSec,
        }),
      ).toEqual({ ok: false, reason: 'invalid_timestamp' });
    }
  });

  it('rejects stale or future timestamps beyond maxSkewSec', () => {
    const staleTs = nowSec - 301;
    const staleSig = signInboundPayload(rawBody, staleTs, secret);
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(staleTs),
        signatureHeader: staleSig,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_skew' });

    const futureTs = nowSec + 301;
    const futureSig = signInboundPayload(rawBody, futureTs, secret);
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(futureTs),
        signatureHeader: futureSig,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_skew' });

    // Custom maxSkewSec
    const customTs = nowSec - 61;
    const customSig = signInboundPayload(rawBody, customTs, secret);
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(customTs),
        signatureHeader: customSig,
        secret,
        nowSec,
        maxSkewSec: 60,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_skew' });
  });

  it('rejects tampered body, wrong secret, or wrong signature format/length', () => {
    const signature = signInboundPayload(rawBody, nowSec, secret);

    // Tampered body
    expect(
      verifyInboundSignature({
        rawBody: `${rawBody} `,
        timestampHeader: String(nowSec),
        signatureHeader: signature,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_signature' });

    // Wrong secret
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: signature,
        secret: 'wrong-secret',
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_signature' });

    // Wrong format (missing sha256= prefix)
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: signature.replace(/^sha256=/, ''),
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_signature' });

    // Wrong prefix with same length
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: signature.replace(/^sha256=/, 'sha512='),
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_signature' });

    // Same length, wrong hex
    const flipped = `sha256=${'0'.repeat(64)}`;
    expect(
      verifyInboundSignature({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: flipped,
        secret,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_signature' });
  });
});
