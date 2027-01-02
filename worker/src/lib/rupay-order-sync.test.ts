import { describe, expect, it, vi } from 'vitest';
import {
  extractRupayAuthFromPage,
  fetchRupayTransactionsWithCodes,
  syncRupayOrdersWithAuth,
} from './rupay-order-sync';
import type { Page } from 'playwright';
import type { Database } from '../../../web/src/lib/context';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('worker rupay-order-sync', () => {
  it('fetches transactions and retrieves coupon codes only for Success orders', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith('/Select/getUserTransactions')) {
        return mockJsonResponse({
          payload: JSON.stringify({
            code: 1,
            response: [
              {
                id: 111,
                orderid: 'RUPS-OK-1',
                servicename: 'OTT',
                spname: 'Amazon Prime',
                productname: 'Prime Annual',
                redeemeddate: '2027-01-01',
                order_status: 'Success',
                tamount: 2,
              },
              {
                id: 222,
                orderid: 'RUPS-FAIL-1',
                servicename: 'OTT',
                spname: 'SonyLIV',
                productname: 'SonyLIV Annual',
                redeemeddate: '2027-01-01',
                order_status: 'Failure',
                tamount: 2,
              },
            ],
          }),
        });
      }
      if (target.endsWith('/Select/fetchUserTransaction')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { id?: number };
        expect(parsed.id).toBe(111);
        return mockJsonResponse({
          payload: JSON.stringify({
            code: 1,
            response: [{ ccode: 'WORKER-CODE-1234' }],
          }),
        });
      }
      throw new Error(`Unexpected URL: ${target}`);
    });

    const rows = await fetchRupayTransactionsWithCodes(
      { jwt: 'hdr.payload.sig', sessionId: 'sid-1', userId: 42 },
      fetchMock as unknown as typeof fetch,
    );

    expect(rows).toHaveLength(2);
    expect(rows[0].bookingId).toBe('RUPS-OK-1');
    expect(rows[0].couponCode).toBe('WORKER-CODE-1234');
    expect(rows[1].bookingId).toBe('RUPS-FAIL-1');
    expect(rows[1].couponCode).toBeNull();
    // 1 list call + 1 detail call (Failure row skipped)
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns session_expired non-fatally when portal returns code 5', async () => {
    const fetchMock = vi.fn(async () =>
      mockJsonResponse({
        payload: JSON.stringify({ code: 5, message: 'Session expired' }),
      }),
    );

    const res = await syncRupayOrdersWithAuth({
      db: {} as Database,
      workspaceId: 'ws-1',
      portalAccountId: 'acct-1',
      auth: { jwt: 'hdr.payload.sig', sessionId: 'sid-expired', userId: 42 },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toEqual({
      ok: false,
      reason: 'session_expired',
      fetched: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
    });
  });

  it('returns missing_auth non-fatally when required auth fields are absent', async () => {
    const res = await syncRupayOrdersWithAuth({
      db: {} as Database,
      workspaceId: 'ws-1',
      portalAccountId: 'acct-1',
      auth: { jwt: '', sessionId: '', userId: 0 },
    });

    expect(res).toEqual({
      ok: false,
      reason: 'missing_auth',
      fetched: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
    });
  });

  it('extracts auth from captured network overrides when storage and cookies are empty', async () => {
    const fakePage = {
      context: () => ({
        cookies: vi.fn().mockResolvedValue([]),
      }),
      evaluate: vi.fn().mockResolvedValue({ sessionId: '', userId: '' }),
    } as unknown as Page;

    const auth = await extractRupayAuthFromPage(fakePage, {
      jwt: 'hdr.payload.sig',
      sessionId: 'sid-captured',
      userId: 99,
    });

    expect(auth).toEqual({
      jwt: 'hdr.payload.sig',
      sessionId: 'sid-captured',
      userId: 99,
    });
  });
});
