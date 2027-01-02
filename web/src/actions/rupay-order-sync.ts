'use server';

import { revalidatePath } from 'next/cache';
import {
  applyRupaySyncMerge,
  buildRupaySyncPreview,
  extractCouponCodeFromDetail,
  normalizeRupayTransactionRow,
  parseRupaySyncAuth,
  type RupaySyncAuth,
  type RupaySyncMergeResult,
  type RupaySyncMergeSelection,
  type RupaySyncPreview,
  type RupayTransactionWithCode,
} from '@/domain/rupay-order-sync';
import type { OrderStatus } from '@/domain/instances';
import { getCtx } from '@/lib/session';

const RUPAY_API = 'https://apirupayselect.truztee.com/api';
const RUPAY_ORIGIN = 'https://rupayselect.truztee.com';
const DETAIL_CONCURRENCY = 4;

async function postRupay(
  endpoint: string,
  body: Record<string, unknown>,
  auth: RupaySyncAuth,
): Promise<{ code?: number | string; message?: string; response?: unknown }> {
  const res = await fetch(`${RUPAY_API}/${endpoint}`, {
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
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`RuPay portal returned HTTP ${res.status}. Please check your session and try again.`);
  }

  const envelope = (await res.json()) as { payload?: string | Record<string, unknown> };
  const payload =
    typeof envelope.payload === 'string'
      ? (JSON.parse(envelope.payload) as { code?: number | string; message?: string; response?: unknown })
      : ((envelope.payload ?? {}) as { code?: number | string; message?: string; response?: unknown });

  if (String(payload.code) === '5') {
    throw new Error('Your RuPay session has expired. Please grab a fresh POST cURL and try again.');
  }

  return payload;
}

async function fetchCouponCodeForTx(
  transactionId: number | string | null,
  auth: RupaySyncAuth,
): Promise<string | null> {
  if (transactionId == null) return null;
  try {
    const det = await postRupay(
      'Select/fetchUserTransaction',
      { id: transactionId, userid: auth.userId },
      auth,
    );
    const list = Array.isArray(det.response) ? det.response : [];
    const first = (list[0] ?? null) as Record<string, unknown> | null;
    if (!first) return null;
    return extractCouponCodeFromDetail(first);
  } catch {
    return null;
  }
}

async function fetchTransactionsWithCodes(auth: RupaySyncAuth): Promise<RupayTransactionWithCode[]> {
  const txRes = await postRupay('Select/getUserTransactions', { userid: auth.userId }, auth);
  const rawList = Array.isArray(txRes.response) ? txRes.response : [];
  const summaries = rawList
    .map((item) => normalizeRupayTransactionRow(item as Record<string, unknown>))
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const withCodes: RupayTransactionWithCode[] = summaries.map((s) => ({
    ...s,
    couponCode: null,
  }));

  // Fetch coupon codes for Success transactions in small parallel batches.
  const successItems = withCodes.filter((t) => t.statusKind === 'success' && t.transactionId != null);
  for (let i = 0; i < successItems.length; i += DETAIL_CONCURRENCY) {
    const batch = successItems.slice(i, i + DETAIL_CONCURRENCY);
    await Promise.all(
      batch.map(async (item) => {
        item.couponCode = await fetchCouponCodeForTx(item.transactionId, auth);
      }),
    );
  }

  return withCodes;
}

export interface PreviewRupayOrderSyncInput {
  rawCurl?: string;
  jwt?: string;
  sessionId?: string;
  userId?: string | number;
  portalAccountId?: string | null;
}

export async function previewRupayOrderSyncAction(
  input: PreviewRupayOrderSyncInput,
): Promise<RupaySyncPreview> {
  const ctx = await getCtx();
  const auth = parseRupaySyncAuth(input);
  const transactions = await fetchTransactionsWithCodes(auth);
  return await buildRupaySyncPreview(ctx, transactions, input.portalAccountId);
}

export interface ApplyRupayOrderSyncItem {
  instanceId: string;
  transactionId: number | string | null;
  bookingId: string;
  orderDate: string | null;
  hasCouponCode: boolean;
  chosenOptionId?: string | null;
  overwriteCode?: boolean;
}

export interface ApplyRupayOrderSyncInput {
  rawCurl?: string;
  jwt?: string;
  sessionId?: string;
  userId?: string | number;
  portalAccountId?: string | null;
  items: ApplyRupayOrderSyncItem[];
}

export async function applyRupayOrderSyncAction(
  input: ApplyRupayOrderSyncInput,
): Promise<RupaySyncMergeResult> {
  const ctx = await getCtx();
  if (!input.items || input.items.length === 0) {
    return { applied: 0, codesImported: 0, skipped: 0, errors: [] };
  }

  // Re-fetch coupon codes server-side for selected items so plaintext codes
  // never round-trip through the client.
  const auth = parseRupaySyncAuth(input);
  const selections: RupaySyncMergeSelection[] = new Array(input.items.length);

  for (let i = 0; i < input.items.length; i += DETAIL_CONCURRENCY) {
    const slice = input.items.slice(i, i + DETAIL_CONCURRENCY);
    await Promise.all(
      slice.map(async (item, offset) => {
        const couponCode =
          item.hasCouponCode && item.transactionId != null
            ? await fetchCouponCodeForTx(item.transactionId, auth)
            : null;
        const targetStatus: OrderStatus = couponCode
          ? 'Coupon Received'
          : 'Ordered but Coupon not received';

        selections[i + offset] = {
          instanceId: item.instanceId,
          bookingId: item.bookingId,
          orderDate: item.orderDate,
          targetStatus,
          couponCode,
          overwriteCode: item.overwriteCode,
          portalAccountId: input.portalAccountId ?? null,
          chosenOptionId: item.chosenOptionId ?? null,
        };
      }),
    );
  }

  const res = await applyRupaySyncMerge(ctx, selections);

  if (res.applied > 0) {
    revalidatePath('/');
    revalidatePath('/benefits');
    revalidatePath('/coupons');
    revalidatePath('/accounts');
  }

  return res;
}
