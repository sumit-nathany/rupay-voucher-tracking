import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractInboundEmailWithLlm } from './inbound-email-llm';

function geminiJsonResponse(payload: unknown, status = 200): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ text: typeof payload === 'string' ? payload : JSON.stringify(payload) }],
          },
        },
      ],
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('extractInboundEmailWithLlm', () => {
  const originalEnv = {
    enabled: process.env.INBOUND_LLM_PARSER_ENABLED,
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.INBOUND_LLM_MODEL,
  };

  afterEach(() => {
    if (originalEnv.enabled === undefined) delete process.env.INBOUND_LLM_PARSER_ENABLED;
    else process.env.INBOUND_LLM_PARSER_ENABLED = originalEnv.enabled;

    if (originalEnv.apiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalEnv.apiKey;

    if (originalEnv.model === undefined) delete process.env.INBOUND_LLM_MODEL;
    else process.env.INBOUND_LLM_MODEL = originalEnv.model;
  });

  it('returns disabled when parser is not enabled', async () => {
    delete process.env.INBOUND_LLM_PARSER_ENABLED;
    const fetchMock = vi.fn<typeof fetch>();

    const result = await extractInboundEmailWithLlm(
      { senderDomain: 'rupay.co.in', subject: 'Voucher', text: 'Code ABC' },
      { apiKey: 'test-key', fetchFn: fetchMock },
    );

    expect(result).toEqual({ ok: false, reason: 'disabled' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns missing_api_key when enabled without an API key', async () => {
    delete process.env.GEMINI_API_KEY;
    const fetchMock = vi.fn<typeof fetch>();

    const result = await extractInboundEmailWithLlm(
      { senderDomain: 'rupay.co.in', subject: 'Voucher', text: 'Code ABC' },
      { enabled: true, apiKey: '   ', fetchFn: fetchMock },
    );

    expect(result).toEqual({ ok: false, reason: 'missing_api_key' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns no_match for promotional or unrelated emails', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(geminiJsonResponse({ matched: false }));

    const result = await extractInboundEmailWithLlm(
      {
        senderDomain: 'promo.example.com',
        subject: 'Weekend Mega Sale 50% Off',
        text: 'Shop now for exclusive deals!',
      },
      { enabled: true, apiKey: 'secret-key', fetchFn: fetchMock },
    );

    expect(result).toEqual({ ok: false, reason: 'no_match' });
  });

  it('parses a valid verified order confirmation and sends API key via x-goog-api-key header', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      geminiJsonResponse({
        matched: true,
        kind: 'order_confirmation',
        bookingId: 'RPY20260401999',
        merchant: 'Amazon Pay',
        cardLast4: '4321',
        orderDate: '2026-04-01',
        cashValue: 250,
      }),
    );

    const result = await extractInboundEmailWithLlm(
      {
        senderDomain: 'offers.rupay.co.in',
        subject: 'Order Confirmed - Amazon Pay Gift Voucher',
        text: 'Your order RPY20260401999 for Amazon Pay Rs. 250 on card ending 4321 dated 2026-04-01 is confirmed.',
      },
      {
        enabled: true,
        apiKey: 'gemini-secret-test',
        model: 'gemini-flash-lite-latest',
        fetchFn: fetchMock,
      },
    );

    expect(result).toEqual({
      ok: true,
      parsed: {
        parserId: 'gemini:gemini-flash-lite-latest',
        parserVersion: '1',
        kind: 'order_confirmation',
        bookingId: 'RPY20260401999',
        merchant: 'Amazon Pay',
        cardLast4: '4321',
        orderDate: '2026-04-01',
        cashValue: 250,
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent',
    );
    expect(String(url)).not.toContain('gemini-secret-test');
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('gemini-secret-test');

    const body = JSON.parse(String(init?.body));
    expect(body.generationConfig.temperature).toBe(0);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toBeDefined();
  });

  it('parses a valid verified voucher delivery', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      geminiJsonResponse({
        matched: true,
        kind: 'voucher_delivery',
        bookingId: 'BK-7788',
        merchant: 'Uber',
        voucherCode: 'UBR99-XX11-YY22',
        voucherPin: '432109',
        expiryDate: '2027-03-31',
        cashValue: 100,
      }),
    );

    const result = await extractInboundEmailWithLlm(
      {
        senderDomain: 'gyftr.com',
        subject: 'Your Uber Voucher is here',
        text: 'Booking BK-7788\nVoucher Code: UBR99-XX11-YY22\nPIN: 432109\nValid till 2027-03-31\nValue: INR 100',
      },
      { enabled: true, apiKey: 'gemini-secret-test', fetchFn: fetchMock },
    );

    expect(result).toEqual({
      ok: true,
      parsed: {
        parserId: 'gemini:gemini-flash-lite-latest',
        parserVersion: '1',
        kind: 'voucher_delivery',
        bookingId: 'BK-7788',
        merchant: 'Uber',
        voucherCode: 'UBR99-XX11-YY22',
        voucherPin: '432109',
        expiryDate: '2027-03-31',
        cashValue: 100,
      },
    });
  });

  it('rejects hallucinated voucher code with unverified_secret without returning parsed data', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      geminiJsonResponse({
        matched: true,
        kind: 'voucher_delivery',
        merchant: 'Flipkart',
        voucherCode: 'HALLUCINATED-CODE-999',
        voucherPin: '123456',
      }),
    );

    const result = await extractInboundEmailWithLlm(
      {
        senderDomain: 'woohoo.in',
        subject: 'Your Flipkart Voucher',
        text: 'Voucher Code: REAL-CODE-111\nPIN: 123456',
      },
      { enabled: true, apiKey: 'gemini-secret-test', fetchFn: fetchMock },
    );

    expect(result).toEqual({ ok: false, reason: 'unverified_secret' });
    expect('parsed' in result).toBe(false);
  });

  it('returns invalid_output for malformed JSON or schema violations', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(geminiJsonResponse('{not-valid-json'))
      .mockResolvedValueOnce(
        geminiJsonResponse({
          matched: true,
          kind: 'voucher_delivery',
          orderDate: '2026-02-30', // impossible calendar date
        }),
      )
      .mockResolvedValueOnce(
        geminiJsonResponse({
          matched: true,
          kind: 'voucher_delivery',
          cardLast4: '12ab', // must be 4 digits
        }),
      )
      .mockResolvedValueOnce(
        geminiJsonResponse({
          matched: true,
          kind: 'voucher_delivery',
          cashValue: -50, // must be positive
        }),
      );

    const input = { senderDomain: 'rupay.co.in', subject: 'Voucher', text: 'Code 123' };
    const opts = { enabled: true, apiKey: 'gemini-secret-test', fetchFn: fetchMock };

    expect(await extractInboundEmailWithLlm(input, opts)).toEqual({
      ok: false,
      reason: 'invalid_output',
    });
    expect(await extractInboundEmailWithLlm(input, opts)).toEqual({
      ok: false,
      reason: 'invalid_output',
    });
    expect(await extractInboundEmailWithLlm(input, opts)).toEqual({
      ok: false,
      reason: 'invalid_output',
    });
    expect(await extractInboundEmailWithLlm(input, opts)).toEqual({
      ok: false,
      reason: 'invalid_output',
    });
  });

  it('returns http_error on non-2xx Gemini response and error on thrown fetch error', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockRejectedValueOnce(new Error('network down'));

    const input = { senderDomain: 'rupay.co.in', subject: 'Voucher', text: 'Code 123' };
    const opts = { enabled: true, apiKey: 'gemini-secret-test', fetchFn: fetchMock };

    expect(await extractInboundEmailWithLlm(input, opts)).toEqual({
      ok: false,
      reason: 'http_error',
    });
    expect(await extractInboundEmailWithLlm(input, opts)).toEqual({
      ok: false,
      reason: 'error',
    });
  });
});
