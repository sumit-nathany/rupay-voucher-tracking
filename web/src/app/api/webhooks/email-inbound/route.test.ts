import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Database } from '@/lib/context';
import { signInboundPayload } from '@/lib/inbound-email-signature';

const mockDb = {} as Database;

const mockTelegram = {
  sendMessage: vi.fn().mockResolvedValue({ success: true }),
  sendVoucherAutoUpdated: vi.fn().mockResolvedValue({ success: true }),
  sendInboundReviewRequired: vi.fn().mockResolvedValue({ success: true }),
};

const mockProcessInboundEmail = vi.fn();

vi.mock('@/db', () => ({
  get db() {
    return mockDb;
  },
}));

vi.mock('@/domain/inbound-email', () => ({
  processInboundEmail: (...args: unknown[]) => mockProcessInboundEmail(...args),
}));

vi.mock('@/lib/telegram-client', () => ({
  getTelegramClient: () => mockTelegram,
}));

import { GET, POST } from './route';

const TEST_SECRET = 'test-inbound-webhook-signing-secret';
const prevSecret = process.env.INBOUND_EMAIL_WEBHOOK_SECRET;
const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;

function makeSignedRequest(
  rawBody: string,
  opts?: { timestampSec?: number; secret?: string; headers?: Record<string, string> },
): NextRequest {
  const ts = opts?.timestampSec ?? Math.floor(Date.now() / 1000);
  const sig = signInboundPayload(rawBody, ts, opts?.secret ?? TEST_SECRET);
  return new NextRequest('http://localhost/api/webhooks/email-inbound', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-inbound-timestamp': String(ts),
      'x-inbound-signature': sig,
      ...(opts?.headers ?? {}),
    },
    body: rawBody,
  });
}

describe('Email Inbound Webhook Route (/api/webhooks/email-inbound)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INBOUND_EMAIL_WEBHOOK_SECRET = TEST_SECRET;
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.test';
  });

  afterAll(() => {
    if (prevSecret === undefined) delete process.env.INBOUND_EMAIL_WEBHOOK_SECRET;
    else process.env.INBOUND_EMAIL_WEBHOOK_SECRET = prevSecret;

    if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
  });

  it('handles GET health check', async () => {
    const res = await GET();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({ status: 'ok', service: 'email-inbound-webhook' });
  });

  it('returns 401 when webhook secret is not configured', async () => {
    delete process.env.INBOUND_EMAIL_WEBHOOK_SECRET;
    const rawBody = JSON.stringify({ providerEventId: 'evt-1', to: 'vouchers+abc12345@in.cardperks.in' });
    const req = makeSignedRequest(rawBody);

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(401);
    expect(json).toEqual({ error: 'Unauthorized', reason: 'missing_secret' });
    expect(mockProcessInboundEmail).not.toHaveBeenCalled();
  });

  it('returns 401 when signature headers are missing or signature is invalid', async () => {
    const rawBody = JSON.stringify({ providerEventId: 'evt-2', to: 'vouchers+abc12345@in.cardperks.in' });

    const missingReq = new NextRequest('http://localhost/api/webhooks/email-inbound', {
      method: 'POST',
      body: rawBody,
    });
    const missingRes = await POST(missingReq);
    expect(missingRes.status).toBe(401);
    expect(await missingRes.json()).toEqual({ error: 'Unauthorized', reason: 'missing_headers' });

    const badSigReq = makeSignedRequest(rawBody, { secret: 'wrong-secret' });
    const badSigRes = await POST(badSigReq);
    expect(badSigRes.status).toBe(401);
    expect(await badSigRes.json()).toEqual({ error: 'Unauthorized', reason: 'invalid_signature' });
    expect(mockProcessInboundEmail).not.toHaveBeenCalled();
  });

  it('returns 401 when timestamp is stale beyond allowed skew', async () => {
    const rawBody = JSON.stringify({ providerEventId: 'evt-3', to: 'vouchers+abc12345@in.cardperks.in' });
    const staleTs = Math.floor(Date.now() / 1000) - 600;
    const req = makeSignedRequest(rawBody, { timestampSec: staleTs });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(401);
    expect(json).toEqual({ error: 'Unauthorized', reason: 'timestamp_skew' });
    expect(mockProcessInboundEmail).not.toHaveBeenCalled();
  });

  it('returns 413 for oversize payloads (> 3,500,000 bytes)', async () => {
    const oversizeBody = JSON.stringify({
      providerEventId: 'evt-big',
      to: 'vouchers+abc12345@in.cardperks.in',
      rawBase64: 'A'.repeat(3_500_100),
    });
    const req = makeSignedRequest(oversizeBody);

    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(mockProcessInboundEmail).not.toHaveBeenCalled();

    // Also rejects early when Content-Length header exceeds limit
    const headerTooBigReq = new NextRequest('http://localhost/api/webhooks/email-inbound', {
      method: 'POST',
      headers: {
        'content-length': '3600000',
      },
      body: '{}',
    });
    const headerTooBigRes = await POST(headerTooBigReq);
    expect(headerTooBigRes.status).toBe(413);
  });

  it('returns 400 on invalid JSON or invalid payload schema', async () => {
    const badJsonBody = '{not-valid-json';
    const badJsonRes = await POST(makeSignedRequest(badJsonBody));
    expect(badJsonRes.status).toBe(400);
    expect(await badJsonRes.json()).toEqual({ error: 'Invalid JSON' });

    const missingFieldsBody = JSON.stringify({ subject: 'Missing required fields' });
    const missingFieldsRes = await POST(makeSignedRequest(missingFieldsBody));
    expect(missingFieldsRes.status).toBe(400);
    expect(await missingFieldsRes.json()).toEqual({ error: 'Invalid payload' });

    expect(mockProcessInboundEmail).not.toHaveBeenCalled();
  });

  it('delegates valid signed payload to processInboundEmail and returns safe summary only', async () => {
    const payload = {
      providerEventId: 'evt-valid-1',
      to: 'vouchers+tok12345@in.cardperks.in',
      from: 'noreply@rupay.co.in',
      subject: 'Your Swiggy Voucher',
      messageId: '<msg-123@rupay.co.in>',
      receivedAt: '2026-07-10T10:00:00Z',
      text: 'Voucher Code: SECRET-CODE-9999 PIN: 1234',
    };
    const rawBody = JSON.stringify(payload);
    const req = makeSignedRequest(rawBody);

    mockProcessInboundEmail.mockResolvedValue({
      status: 'auto_applied',
      messageId: '11111111-1111-4111-8111-111111111111',
      matchedInstanceId: '22222222-2222-4222-8222-222222222222',
      parseSource: 'deterministic',
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({
      status: 'auto_applied',
      messageId: '11111111-1111-4111-8111-111111111111',
      parseSource: 'deterministic',
    });
    expect(json).not.toHaveProperty('matchedInstanceId');
    expect(JSON.stringify(json)).not.toContain('SECRET-CODE-9999');
    expect(JSON.stringify(json)).not.toContain('noreply@rupay.co.in');

    expect(mockProcessInboundEmail).toHaveBeenCalledTimes(1);
    expect(mockProcessInboundEmail).toHaveBeenCalledWith(
      {
        db: mockDb,
        today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
      payload,
      {
        telegram: mockTelegram,
        emailClient: expect.objectContaining({ provider: expect.any(String) }),
        resolveWorkspaceEmails: expect.any(Function),
        appUrl: 'https://app.example.test',
      },
    );
  });
});
