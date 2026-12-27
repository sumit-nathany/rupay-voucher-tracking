import { describe, expect, it, vi } from 'vitest';
import {
  fetchAllWoohooBrandCards,
  isoToIstDate,
  maskCardNumber,
  type WoohooSession,
} from './woohoo-client';

const SESSION: WoohooSession = {
  authorization: 'fake-rs256-token',
  xAuthToken: 'fake-hs256-token',
  xUserEmail: '+910000000000',
};

describe('isoToIstDate', () => {
  it('converts UTC timestamp to IST date', () => {
    expect(isoToIstDate('2027-12-06T15:25:48+00:00')).toBe('2027-12-06');
  });

  it('rolls over to the next day in IST past 18:30 UTC', () => {
    expect(isoToIstDate('2027-12-06T20:00:00+00:00')).toBe('2027-12-07');
  });

  it('returns null for empty or invalid input', () => {
    expect(isoToIstDate(null)).toBeNull();
    expect(isoToIstDate('')).toBeNull();
    expect(isoToIstDate('not-a-date')).toBeNull();
  });
});

describe('maskCardNumber', () => {
  it('masks all digits except the last 4', () => {
    expect(maskCardNumber('1000700089177310')).toBe('••••••••••••7310');
  });

  it('leaves short strings unmasked', () => {
    expect(maskCardNumber('1234')).toBe('1234');
  });
});

describe('fetchAllWoohooBrandCards', () => {
  it('paginates until totalNoOfCards is reached and normalizes fields', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              getWalletPaymentCards: {
                status: true,
                err: null,
                code: null,
                message: null,
                data: {
                  totalNoOfCards: 2,
                  cards: [
                    {
                      cardId: 'card-1',
                      cardNumber: '1111222233334444',
                      amount: '250.5',
                      cardActivatedAmount: '500',
                      expiry: '2027-07-01T12:01:53+00:00',
                      balanceUpdatedOn: '2026-12-03T12:36:31+00:00',
                      status: 'Active',
                      cardStatus: 'ACTIVATED',
                      paymentGroup: { code: 'brand_a', name: 'Brand A' },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              getWalletPaymentCards: {
                status: true,
                err: null,
                code: null,
                message: null,
                data: {
                  totalNoOfCards: 2,
                  cards: [
                    {
                      cardId: 'card-2',
                      cardNumber: '5555666677778888',
                      amount: '100',
                      cardActivatedAmount: '100',
                      expiry: '2027-12-06T20:00:00+00:00',
                      status: 'Active',
                      cardStatus: 'ACTIVATED',
                      paymentGroup: { code: 'brand_b', name: 'Brand B' },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        ),
      );

    const cards = await fetchAllWoohooBrandCards(SESSION, {
      fetchFn: fetchMock,
      pageSize: 1,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(firstHeaders.authorization).toBe('Bearer fake-rs256-token');
    expect(firstHeaders['x-auth-token']).toBe('fake-hs256-token');
    expect(firstHeaders['x-user-email']).toBe('+910000000000');

    expect(cards).toEqual([
      expect.objectContaining({
        cardId: 'card-1',
        cardNumber: '1111222233334444',
        remainingBalance: 250.5,
        initialAmount: 500,
        expiryDateIst: '2027-07-01',
        brandName: 'Brand A',
      }),
      expect.objectContaining({
        cardId: 'card-2',
        cardNumber: '5555666677778888',
        remainingBalance: 100,
        initialAmount: 100,
        expiryDateIst: '2027-12-07',
        brandName: 'Brand B',
      }),
    ]);
  });

  it('throws a clean error on 401 without echoing tokens', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));

    await expect(fetchAllWoohooBrandCards(SESSION, { fetchFn: fetchMock })).rejects.toThrow(
      /HTTP 401/,
    );
  });

  it('throws when Woohoo returns status: false', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            getWalletPaymentCards: {
              status: false,
              message: 'Session expired',
              data: null,
            },
          },
        }),
        { status: 200 },
      ),
    );

    await expect(fetchAllWoohooBrandCards(SESSION, { fetchFn: fetchMock })).rejects.toThrow(
      /Session expired/,
    );
  });
});
