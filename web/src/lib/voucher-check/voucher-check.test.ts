import { describe, expect, it, vi } from 'vitest';
import {
  checkVoucher,
  createWoohooAdapter,
  parseWoohooSessionFromText,
  type WoohooCheckSession,
} from './index';

const SESSION: WoohooCheckSession = {
  authorization: 'Bearer fake-jwt-token',
  xAuthToken: 'fake-x-auth',
  xUserEmail: '+919999999999',
};

function makeFetch(cards: Array<Record<string, unknown>>, status = 200) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (status !== 200) {
      return new Response('Unauthorized', { status });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
    if (body.query?.includes('addCardToWallet')) {
      return new Response(
        JSON.stringify({
          data: {
            addCardToWallet: {
              message: 'Added',
              card: { cardId: 'added-1' },
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        data: {
          getWalletPaymentCards: {
            status: true,
            data: {
              cards,
              totalNoOfCards: cards.length,
            },
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
}

describe('parseWoohooSessionFromText', () => {
  it('parses DevTools Copy as cURL with single or double quotes', () => {
    const curl = `curl 'https://wallet.woohoo.in/api/v1/graphql' \\
      -H 'authorization: Bearer abc.def.ghi' \\
      -H "x-auth-token: tok123" \\
      -H 'x-user-email: +919876543210'`;
    expect(parseWoohooSessionFromText(curl)).toEqual({
      authorization: 'Bearer abc.def.ghi',
      xAuthToken: 'tok123',
      xUserEmail: '+919876543210',
    });
  });

  it('parses plain header lines', () => {
    const raw = `authorization: Bearer xyz\nx-auth-token: tok\nx-user-email: user@example.com`;
    expect(parseWoohooSessionFromText(raw)).toEqual({
      authorization: 'Bearer xyz',
      xAuthToken: 'tok',
      xUserEmail: 'user@example.com',
    });
  });

  it('returns null if any required header is missing', () => {
    expect(parseWoohooSessionFromText(`-H 'authorization: Bearer xyz'`)).toBeNull();
  });
});

describe('voucher-check router & Woohoo adapter', () => {
  it('returns unsupported when no PIN is present or providerHint is unconfigured', async () => {
    const noPin = await checkVoucher({ merchant: 'Aarogyam', code: 'HEALTH12345' });
    expect(noPin.source).toBe('unsupported');
    expect(noPin.status).toBe('unsupported');

    const amazon = await checkVoucher({
      merchant: 'Amazon',
      code: '1234567890123456 123456',
      providerHint: 'amazon',
    });
    expect(amazon.status).toBe('unsupported');
  });

  it('matches an existing card in Woohoo wallet and converts expiry to IST', async () => {
    const fetchFn = makeFetch([
      {
        cardId: 'c1',
        cardNumber: '1111222233334444',
        amount: '500',
        cardActivatedAmount: '500',
        // 20:00 UTC on Dec 6 is 01:30 IST on Dec 7.
        expiry: '2027-12-06T20:00:00+00:00',
        status: 'Active',
      },
    ]);

    const res = await checkVoucher(
      { merchant: 'Decathlon', code: '1111222233334444 1234' },
      { woohooSession: SESSION, fetchFn, now: new Date('2026-12-27T10:00:00Z') },
    );

    expect(res.source).toBe('woohoo');
    expect(res.status).toBe('active');
    expect(res.expiryDateIst).toBe('2027-12-07');
    expect(res.remainingBalance).toBe(500);
    expect(res.initialAmount).toBe(500);
    expect(res.note).not.toContain('1111222233334444');
    expect(res.note).not.toContain('1234');
  });

  it('returns not_found when card is missing and allowAccountBind is false', async () => {
    const fetchFn = makeFetch([]);
    const res = await checkVoucher(
      { merchant: 'Reliance', code: '9999888877776666 654321' },
      { woohooSession: SESSION, fetchFn },
    );
    expect(res.status).toBe('not_found');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP 401 to auth_required without leaking tokens', async () => {
    const fetchFn = makeFetch([], 401);
    const adapter = createWoohooAdapter();
    const res = await adapter.check(
      { merchant: 'Reliance', code: '1111222233334444 123456' },
      { woohooSession: SESSION, fetchFn },
    );
    expect(res.status).toBe('auth_required');
    expect(res.note).not.toContain(SESSION.authorization);
    expect(res.note).not.toContain(SESSION.xAuthToken);
  });
});
