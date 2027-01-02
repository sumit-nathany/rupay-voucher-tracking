/**
 * Worker-side RuPay Select order history sync helper.
 *
 * Uses an ALREADY-authenticated Playwright page (or pre-extracted session auth)
 * to fetch `Select/getUserTransactions` and `Select/fetchUserTransaction`, then
 * saves pending proposals into `app.rupay_sync_proposals` via shared domain logic.
 *
 * Security invariants:
 * - Never touches login or CAPTCHA code.
 * - Never logs voucher codes, booking IDs, JWTs, session IDs, phone numbers, or emails.
 * - Designed to be called as a non-fatal post-login hook.
 */
import type { Page } from 'playwright';
import type { Database } from '../../../web/src/lib/context';
import { today as todayInIST } from '../../../web/src/lib/periods';
import {
  extractCouponCodeFromDetail,
  normalizeRupayTransactionRow,
  type RupaySyncAuth,
  type RupayTransactionWithCode,
} from '../../../web/src/domain/rupay-order-sync';
import { upsertRupaySyncProposals } from '../../../web/src/domain/rupay-sync-proposals';

const RUPAY_API = 'https://apirupayselect.truztee.com/api';
const RUPAY_ORIGIN = 'https://rupayselect.truztee.com';
const DETAIL_CONCURRENCY = 4;
const REQUEST_TIMEOUT_MS = 15_000;

export interface WorkerSyncOrdersResult {
  ok: boolean;
  reason?:
    | 'synced'
    | 'missing_auth'
    | 'session_expired'
    | 'api_error'
    | 'db_error';
  fetched: number;
  inserted: number;
  updated: number;
  skipped: number;
  message?: string;
}

type FetchLike = typeof fetch;

function decodeUserIdFromJwt(jwt: string): number | null {
  try {
    const payloadB64 = jwt.split('.')[1];
    if (!payloadB64) return null;
    const decoded = JSON.parse(
      Buffer.from(payloadB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
    ) as { loginId?: string | number; userid?: string | number };
    const raw = decoded.loginId ?? decoded.userid;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function postRupay(
  endpoint: string,
  body: Record<string, unknown>,
  auth: RupaySyncAuth,
  fetchImpl: FetchLike,
): Promise<{ code?: number | string; message?: string; response?: unknown }> {
  const res = await fetchImpl(`${RUPAY_API}/${endpoint}`, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/plain, */*',
      'content-type': 'application/json',
      cookie: `jwt=${auth.jwt}`,
      origin: RUPAY_ORIGIN,
      referer: `${RUPAY_ORIGIN}/`,
      sessionid: auth.sessionId,
      'x-requested-with': 'XMLHttpRequest',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`HTTP_${res.status}`);
  }

  const envelope = (await res.json()) as { payload?: string | Record<string, unknown> };
  const payload =
    typeof envelope.payload === 'string'
      ? (JSON.parse(envelope.payload) as { code?: number | string; message?: string; response?: unknown })
      : ((envelope.payload ?? {}) as { code?: number | string; message?: string; response?: unknown });

  if (String(payload.code) === '5') {
    throw new Error('SESSION_EXPIRED');
  }

  return payload;
}

async function fetchCouponCodeForTx(
  transactionId: number | string | null,
  auth: RupaySyncAuth,
  fetchImpl: FetchLike,
): Promise<string | null> {
  if (transactionId == null) return null;
  try {
    const det = await postRupay(
      'Select/fetchUserTransaction',
      { id: transactionId, userid: auth.userId },
      auth,
      fetchImpl,
    );
    const list = Array.isArray(det.response) ? det.response : [];
    const first = (list[0] ?? null) as Record<string, unknown> | null;
    if (!first) return null;
    return extractCouponCodeFromDetail(first);
  } catch {
    return null;
  }
}

export async function fetchRupayTransactionsWithCodes(
  auth: RupaySyncAuth,
  fetchImpl: FetchLike = fetch,
): Promise<RupayTransactionWithCode[]> {
  const txRes = await postRupay(
    'Select/getUserTransactions',
    { userid: auth.userId },
    auth,
    fetchImpl,
  );
  const rawList = Array.isArray(txRes.response) ? txRes.response : [];
  const summaries = rawList
    .map((item) => normalizeRupayTransactionRow(item as Record<string, unknown>))
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const withCodes: RupayTransactionWithCode[] = summaries.map((s) => ({
    ...s,
    couponCode: null,
  }));

  const successItems = withCodes.filter(
    (t) => t.statusKind === 'success' && t.transactionId != null,
  );
  for (let i = 0; i < successItems.length; i += DETAIL_CONCURRENCY) {
    const batch = successItems.slice(i, i + DETAIL_CONCURRENCY);
    await Promise.all(
      batch.map(async (item) => {
        item.couponCode = await fetchCouponCodeForTx(item.transactionId, auth, fetchImpl);
      }),
    );
  }

  return withCodes;
}

/**
 * Fetches RuPay order history using pre-extracted session auth and upserts
 * pending proposals into `app.rupay_sync_proposals`. Never throws.
 */
export async function syncRupayOrdersWithAuth(params: {
  db: Database;
  workspaceId: string;
  portalAccountId: string;
  auth: RupaySyncAuth;
  fetchImpl?: FetchLike;
  today?: string;
}): Promise<WorkerSyncOrdersResult> {
  const { db, workspaceId, portalAccountId, auth, fetchImpl = fetch } = params;

  if (!auth.jwt || !auth.sessionId || !Number.isFinite(auth.userId) || auth.userId <= 0) {
    return {
      ok: false,
      reason: 'missing_auth',
      fetched: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
    };
  }

  let transactions: RupayTransactionWithCode[];
  try {
    transactions = await fetchRupayTransactionsWithCodes(auth, fetchImpl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'SESSION_EXPIRED') {
      return {
        ok: false,
        reason: 'session_expired',
        fetched: 0,
        inserted: 0,
        updated: 0,
        skipped: 0,
      };
    }
    return {
      ok: false,
      reason: 'api_error',
      fetched: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      message: msg,
    };
  }

  try {
    const res = await upsertRupaySyncProposals(
      {
        userId: 'worker-order-sync',
        workspaceId,
        role: 'admin',
        db,
        today: params.today ?? todayInIST(),
      },
      portalAccountId,
      transactions,
    );

    return {
      ok: true,
      reason: 'synced',
      fetched: transactions.length,
      inserted: res.inserted,
      updated: res.updated,
      skipped: res.skipped,
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'db_error',
      fetched: transactions.length,
      inserted: 0,
      updated: 0,
      skipped: 0,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Extracts `jwt`, `sessionid`, and `userid` from an already-authenticated
 * Playwright `Page` (without touching login or CAPTCHA flows).
 * Returns `null` if any required piece is unavailable.
 */
export async function extractRupayAuthFromPage(
  page: Page,
  overrides?: Partial<Pick<RupaySyncAuth, 'jwt' | 'sessionId' | 'userId'>>,
): Promise<RupaySyncAuth | null> {
  try {
    const cookies = await page.context().cookies([RUPAY_ORIGIN, 'https://apirupayselect.truztee.com']);
    const jwtFromCookie = cookies.find((c) => c.name === 'jwt')?.value?.trim() ?? '';
    const jwt = (jwtFromCookie || overrides?.jwt || '').trim();
    if (!jwt) return null;

    const storageHints = await page
      .evaluate(() => {
        const readKey = (store: Storage, keys: string[]): string => {
          for (const k of keys) {
            const val = store.getItem(k);
            if (val && val.trim()) return val.trim();
          }
          return '';
        };
        const sessionId =
          readKey(window.sessionStorage, ['sessionid', 'sessionId', 'SESSION_ID']) ||
          readKey(window.localStorage, ['sessionid', 'sessionId', 'SESSION_ID']);
        const userId =
          readKey(window.sessionStorage, ['userid', 'userId', 'loginId']) ||
          readKey(window.localStorage, ['userid', 'userId', 'loginId']);
        return { sessionId, userId };
      })
      .catch(() => ({ sessionId: '', userId: '' }));

    const sessionId = (overrides?.sessionId ?? storageHints.sessionId).trim();
    const userIdFromOverride = overrides?.userId;
    const userId =
      userIdFromOverride && Number.isFinite(userIdFromOverride) && userIdFromOverride > 0
        ? userIdFromOverride
        : Number(storageHints.userId) || decodeUserIdFromJwt(jwt) || NaN;

    if (!sessionId || !Number.isFinite(userId) || userId <= 0) {
      return null;
    }

    return { jwt, sessionId, userId };
  } catch {
    return null;
  }
}

/**
 * Optional non-fatal post-login hook: extracts auth from an already-logged-in
 * Playwright page and saves fetched Success orders as pending proposals.
 */
export async function syncRupayOrdersFromPage(params: {
  page: Page;
  db: Database;
  workspaceId: string;
  portalAccountId: string;
  jwt?: string;
  sessionId?: string;
  userId?: number;
  fetchImpl?: FetchLike;
  today?: string;
}): Promise<WorkerSyncOrdersResult> {
  const auth = await extractRupayAuthFromPage(params.page, {
    jwt: params.jwt,
    sessionId: params.sessionId,
    userId: params.userId,
  });

  if (!auth) {
    return {
      ok: false,
      reason: 'missing_auth',
      fetched: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
    };
  }

  return syncRupayOrdersWithAuth({
    db: params.db,
    workspaceId: params.workspaceId,
    portalAccountId: params.portalAccountId,
    auth,
    fetchImpl: params.fetchImpl,
    today: params.today,
  });
}
