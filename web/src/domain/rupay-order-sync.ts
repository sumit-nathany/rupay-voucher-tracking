/**
 * Domain logic for manual RuPay Select order backfill / sync.
 *
 * Security invariants:
 * - Never logs or persists session tokens (`jwt`, `sessionid`), booking IDs,
 *   or plaintext voucher codes.
 * - Strictly workspace-scoped via `Ctx.workspaceId`.
 * - Never imports `@/db` or reads env/session directly.
 */
import { and, eq, inArray } from 'drizzle-orm';
import {
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefitOptions,
  cardBenefitOverrides,
  cardHolders,
  cards,
  portalAccounts,
  portalCardMappings,
} from '@/db/schema';
import type { Ctx } from '@/lib/context';
import { encryptCode } from '@/lib/crypto';
import type { OrderStatus } from './instances';

export interface RupaySyncAuth {
  jwt: string;
  sessionId: string;
  userId: number;
}

export interface RupayTransactionSummary {
  /** Numeric transaction ID used by `Select/fetchUserTransaction`. */
  transactionId: number | string | null;
  /** Booking / Order ID, e.g. `RUPS-XXXXXXXX`. */
  bookingId: string;
  /** Benefit category / service name. */
  serviceName: string;
  /** Merchant / service provider name. */
  providerName: string;
  /** Offer / product name. */
  productName: string;
  /** Order date normalized to `YYYY-MM-DD` (Asia/Kolkata). */
  orderDate: string | null;
  /** Raw status text from RuPay (`Success`, `Failure`, `Cancelled`, etc.). */
  rawStatus: string;
  /** Normalized status category. */
  statusKind: 'success' | 'failure' | 'cancelled' | 'other';
  /** Amount charged (typically 2 INR). */
  amount: number | null;
}

export interface RupayTransactionWithCode extends RupayTransactionSummary {
  /** Present only when fetched from `fetchUserTransaction` on a Success order. */
  couponCode: string | null;
}

export interface SyncCandidateOption {
  instanceId: string;
  cardId: string;
  cardLabel: string;
  holderName: string;
  benefitLabel: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  currentStatus: OrderStatus;
  currentBookingId: string | null;
  currentOrderDate: string | null;
  hasCode: boolean;
  isSold: boolean;
  chosenOptionId: string | null;
  matchedOptionId: string | null;
  portalAccountId: string | null;
  score: number;
}

export type SyncRowCategory =
  | 'update'
  | 'conflict'
  | 'ambiguous'
  | 'unmatched'
  | 'in_sync'
  | 'ignored';

export interface RupaySyncFieldChanges {
  bookingId?: { from: string | null; to: string };
  orderDate?: { from: string | null; to: string };
  status?: { from: OrderStatus; to: OrderStatus };
  couponCode?: { hasExisting: boolean; willSet: boolean; masked: string | null };
  portalAccount?: boolean;
  chosenOptionId?: string | null;
}

export interface RupaySyncPreviewRow {
  /** Stable key for this RuPay transaction in the UI. */
  key: string;
  transactionId: number | string | null;
  bookingId: string;
  serviceName: string;
  providerName: string;
  productName: string;
  orderDate: string | null;
  rawStatus: string;
  category: SyncRowCategory;
  reason: string;
  /** Pre-selected target instance (set for `update`, `conflict`, `in_sync`). */
  targetInstanceId: string | null;
  targetSummary: {
    cardLabel: string;
    holderName: string;
    benefitLabel: string;
    periodLabel: string;
    currentStatus: OrderStatus;
    hasCode: boolean;
  } | null;
  changes: RupaySyncFieldChanges;
  /** Candidate instances for `ambiguous` (and `conflict`/`update` context). */
  candidates: SyncCandidateOption[];
  /** Whether RuPay returned a coupon code (masked only — never plaintext in preview). */
  hasCouponCode: boolean;
  maskedCouponCode: string | null;
  defaultSelected: boolean;
}

export interface RupaySyncPreview {
  portalAccountId: string | null;
  totalFetched: number;
  counts: Record<SyncRowCategory, number>;
  rows: RupaySyncPreviewRow[];
}

export interface RupaySyncMergeSelection {
  instanceId: string;
  bookingId: string;
  orderDate: string | null;
  targetStatus: OrderStatus;
  /** Optional plaintext code supplied server-side after re-fetching detail. */
  couponCode?: string | null;
  overwriteCode?: boolean;
  portalAccountId?: string | null;
  chosenOptionId?: string | null;
}

export interface RupaySyncMergeResult {
  applied: number;
  codesImported: number;
  skipped: number;
  errors: Array<{ instanceId: string; message: string }>;
}

const IST_DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

export function maskCouponCode(code: string | null | undefined): string | null {
  const trimmed = (code ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

/**
 * Extracts `jwt`, `sessionid`, and `userid` from either a pasted `POST` cURL
 * command or explicit fields. Throws a clear user-facing error if incomplete.
 */
export function parseRupaySyncAuth(input: {
  rawCurl?: string;
  jwt?: string;
  sessionId?: string;
  userId?: string | number;
}): RupaySyncAuth {
  if (input.rawCurl && input.rawCurl.trim().length > 0) {
    const raw = input.rawCurl;
    if (/\s-X\s+['"]?OPTIONS['"]?/i.test(raw)) {
      throw new Error(
        'That looks like an OPTIONS preflight request. Please copy the POST request right next to it in DevTools.',
      );
    }

    const jwtMatch = raw.match(/(?:^|[;\s'"])jwt=([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)/);
    const sidMatch = raw.match(/sessionid\s*:\s*([^'"\r\n\\]+)/i);
    const userIdMatch = raw.match(/"userid"\s*:\s*"?(\d+)"?/i) ?? raw.match(/'userid'\s*:\s*'?(\d+)'?/i);

    const jwt = jwtMatch?.[1]?.trim() ?? '';
    const sessionId = sidMatch?.[1]?.trim() ?? '';
    let userId = userIdMatch?.[1] ? Number(userIdMatch[1]) : NaN;

    // Fallback: decode `loginId` claim from the JWT payload if body omitted userid.
    if ((!Number.isFinite(userId) || userId <= 0) && jwt) {
      try {
        const payloadB64 = jwt.split('.')[1];
        const decoded = JSON.parse(
          Buffer.from(payloadB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
        ) as { loginId?: string | number };
        const parsed = Number(decoded.loginId);
        if (Number.isFinite(parsed) && parsed > 0) userId = parsed;
      } catch {
        // Handled by validation below.
      }
    }

    if (!jwt || !sessionId || !Number.isFinite(userId) || userId <= 0) {
      throw new Error(
        'Could not find jwt cookie, sessionid header, or userid in that cURL. Please copy a logged-in POST request from RuPay Select.',
      );
    }
    return { jwt, sessionId, userId };
  }

  const jwt = (input.jwt ?? '').trim();
  const sessionId = (input.sessionId ?? '').trim();
  const userId = Number(String(input.userId ?? '').trim());
  if (!jwt || !sessionId || !Number.isFinite(userId) || userId <= 0) {
    throw new Error('Please provide jwt, sessionid, and a numeric userid.');
  }
  return { jwt, sessionId, userId };
}

function normalizeDateToIst(raw: unknown): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  // Already ISO date
  const isoDate = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDate) {
    const parsed = Date.parse(s.includes('T') ? s : `${isoDate[1]}T00:00:00Z`);
    if (!Number.isNaN(parsed) && s.includes('T')) {
      return IST_DATE_FMT.format(new Date(parsed));
    }
    return isoDate[1];
  }
  // Format like "02/Jan/2027"
  const parsed = Date.parse(s.replace(/\//g, ' '));
  if (!Number.isNaN(parsed)) {
    return IST_DATE_FMT.format(new Date(parsed));
  }
  return null;
}

function normalizeStatusKind(raw: string): RupayTransactionSummary['statusKind'] {
  const lower = raw.trim().toLowerCase();
  if (lower.includes('success') || lower.includes('complete') || lower.includes('deliver')) {
    return 'success';
  }
  if (lower.includes('cancel')) return 'cancelled';
  if (lower.includes('fail') || lower.includes('decline') || lower.includes('reject')) {
    return 'failure';
  }
  return 'other';
}

function pickField(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
      return obj[k];
    }
  }
  // Case-insensitive fallback
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const k of keys) {
    const v = lowerMap.get(k.toLowerCase());
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return v;
    }
  }
  return null;
}

export function normalizeRupayTransactionRow(raw: Record<string, unknown>): RupayTransactionSummary | null {
  const bookingRaw = pickField(raw, [
    'orderid',
    'order_id',
    'OrderId',
    'bookingid',
    'booking_id',
    'BookingId',
  ]);
  if (!bookingRaw) return null;

  const transactionRaw = pickField(raw, [
    'id',
    'tid',
    'txnid',
    'transactionid',
    'transaction_id',
    'TransactionId',
  ]);
  const serviceName = String(
    pickField(raw, ['servicename', 'service_name', 'service', 'Service']) ?? '',
  ).trim();
  const providerName = String(
    pickField(raw, ['spname', 'serviceprovider', 'provider_name', 'provider', 'ServiceProvider']) ?? '',
  ).trim();
  const productName = String(
    pickField(raw, ['productname', 'product_name', 'product', 'ProductName']) ?? '',
  ).trim();
  const dateRaw = pickField(raw, [
    'redeemeddate',
    'redeemed_date',
    'cdate',
    'order_date',
    'orderdate',
    'created_at',
    'tdate',
  ]);
  const statusRaw = String(
    pickField(raw, ['order_status', 'orderstatus', 'status', 'Status']) ?? 'Unknown',
  ).trim();
  const amountRaw = pickField(raw, ['tamount', 'amount', 'Amount']);
  const parsedAmount = amountRaw != null ? Number(amountRaw) : NaN;

  return {
    transactionId:
      transactionRaw != null && /^\d+$/.test(String(transactionRaw))
        ? Number(transactionRaw)
        : transactionRaw != null
          ? String(transactionRaw)
          : null,
    bookingId: String(bookingRaw).trim(),
    serviceName,
    providerName,
    productName,
    orderDate: normalizeDateToIst(dateRaw),
    rawStatus: statusRaw,
    statusKind: normalizeStatusKind(statusRaw),
    amount: Number.isFinite(parsedAmount) ? parsedAmount : null,
  };
}

export function extractCouponCodeFromDetail(raw: Record<string, unknown>): string | null {
  const code = pickField(raw, [
    'ccode',
    'couponcode',
    'coupon_code',
    'CouponCode',
    'vouchercode',
    'voucher_code',
    'code',
  ]);
  if (!code) return null;
  const trimmed = String(code).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normText(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/&amp;/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokensOverlap(a: string, b: string): number {
  const aTokens = normText(a).split(' ').filter((t) => t.length >= 2);
  const bSet = new Set(normText(b).split(' ').filter((t) => t.length >= 2));
  if (aTokens.length === 0 || bSet.size === 0) return 0;
  let hits = 0;
  for (const t of aTokens) {
    if (bSet.has(t)) hits++;
  }
  return hits / aTokens.length;
}

function targetStatusFor(tx: RupayTransactionWithCode): OrderStatus {
  return tx.couponCode ? 'Coupon Received' : 'Ordered but Coupon not received';
}

const STATUS_RANK: Record<OrderStatus, number> = {
  'Not Ordered': 0,
  'Skipped': 0,
  'Withdrawn': 0,
  'Ordered but Coupon not received': 1,
  'Coupon Received': 2,
  'Coupon Redeemed': 3,
};

export async function buildRupaySyncPreview(
  ctx: Ctx,
  transactions: RupayTransactionWithCode[],
  portalAccountId?: string | null,
): Promise<RupaySyncPreview> {
  // Validate optional portalAccountId belongs to this workspace.
  let validPortalAccountId: string | null = null;
  let mappedCardIds = new Set<string>();
  if (portalAccountId) {
    const [acct] = await ctx.db
      .select({ id: portalAccounts.id })
      .from(portalAccounts)
      .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, portalAccountId)))
      .limit(1);
    if (acct) {
      validPortalAccountId = acct.id;
      const mappings = await ctx.db
        .select({ cardId: portalCardMappings.cardId })
        .from(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            eq(portalCardMappings.portalAccountId, acct.id),
            eq(portalCardMappings.active, true),
          ),
        );
      mappedCardIds = new Set(mappings.map((m) => m.cardId));
    }
  }

  // Load workspace's non-archived instances with metadata.
  const instRows = await ctx.db
    .select({
      id: benefitInstances.id,
      cardId: benefitInstances.cardId,
      cardName: cards.displayName,
      lastDigits: cards.lastDigits,
      cardTypeName: bankCardTypes.displayName,
      holderName: cardHolders.name,
      periodStart: benefitInstances.periodStart,
      periodEnd: benefitInstances.periodEnd,
      periodLabel: benefitInstances.periodLabel,
      orderStatus: benefitInstances.orderStatus,
      soldFor: benefitInstances.soldFor,
      orderDate: benefitInstances.orderDate,
      rupayBookingId: benefitInstances.rupayBookingId,
      codeEncrypted: benefitInstances.codeEncrypted,
      portalAccountId: benefitInstances.portalAccountId,
      chosenOptionId: benefitInstances.chosenOptionId,
      versionId: benefitInstances.generatedFromVersion,
      vBenefitType: benefitCatalogVersions.benefitType,
      vProvider: benefitCatalogVersions.benefitProvider,
      vExactBenefit: benefitCatalogVersions.exactBenefit,
      oBenefitType: cardBenefitOverrides.benefitType,
      oProvider: cardBenefitOverrides.benefitProvider,
      oExactBenefit: cardBenefitOverrides.exactBenefit,
    })
    .from(benefitInstances)
    .innerJoin(cards, and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, benefitInstances.cardId)))
    .innerJoin(cardHolders, and(eq(cardHolders.workspaceId, ctx.workspaceId), eq(cardHolders.id, cards.holderId)))
    .leftJoin(bankCardTypes, eq(bankCardTypes.id, cards.bankCardTypeId))
    .leftJoin(benefitCatalogVersions, eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion))
    .leftJoin(cardBenefitOverrides, eq(cardBenefitOverrides.id, benefitInstances.overrideId))
    .where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false)));

  const versionIds = [...new Set(instRows.map((r) => r.versionId).filter((v): v is string => Boolean(v)))];
  const optionRows =
    versionIds.length > 0
      ? await ctx.db
          .select({
            id: benefitOptions.id,
            versionId: benefitOptions.versionId,
            provider: benefitOptions.provider,
            offerName: benefitOptions.offerName,
          })
          .from(benefitOptions)
          .where(inArray(benefitOptions.versionId, versionIds))
      : [];

  const optionsByVersion = new Map<string, Array<{ id: string; provider: string; offerName: string }>>();
  for (const opt of optionRows) {
    const list = optionsByVersion.get(opt.versionId) ?? [];
    list.push({ id: opt.id, provider: opt.provider, offerName: opt.offerName });
    optionsByVersion.set(opt.versionId, list);
  }

  const byBookingId = new Map<string, typeof instRows[number]>();
  for (const row of instRows) {
    if (row.rupayBookingId) {
      byBookingId.set(row.rupayBookingId.trim().toLowerCase(), row);
    }
  }

  function toCandidate(
    row: typeof instRows[number],
    score: number,
    matchedOptionId: string | null,
  ): SyncCandidateOption {
    const benefitType = row.vBenefitType ?? row.oBenefitType ?? '';
    const provider = row.vProvider ?? row.oProvider ?? '';
    const exactBenefit = row.vExactBenefit ?? row.oExactBenefit ?? '';
    const benefitLabel = [benefitType, provider || exactBenefit].filter(Boolean).join(': ') || 'Benefit';
    const cardLabel = `${row.cardName || row.cardTypeName || 'Card'}${row.lastDigits ? ` •• ${row.lastDigits}` : ''}`;

    return {
      instanceId: row.id,
      cardId: row.cardId,
      cardLabel,
      holderName: row.holderName,
      benefitLabel,
      periodLabel: row.periodLabel,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      currentStatus: row.orderStatus as OrderStatus,
      currentBookingId: row.rupayBookingId,
      currentOrderDate: row.orderDate,
      hasCode: Boolean(row.codeEncrypted),
      isSold: row.soldFor != null,
      chosenOptionId: row.chosenOptionId,
      matchedOptionId,
      portalAccountId: row.portalAccountId,
      score,
    };
  }

  function computeChanges(
    target: SyncCandidateOption,
    tx: RupayTransactionWithCode,
  ): { changes: RupaySyncFieldChanges; hasConflict: boolean; hasUpdate: boolean; reason: string } {
    const changes: RupaySyncFieldChanges = {};
    const desiredStatus = targetStatusFor(tx);
    let hasConflict = false;
    let hasUpdate = false;
    const conflictReasons: string[] = [];
    const updateReasons: string[] = [];

    // Booking ID
    if (!target.currentBookingId) {
      changes.bookingId = { from: null, to: tx.bookingId };
      hasUpdate = true;
      updateReasons.push('booking ID');
    } else if (target.currentBookingId.trim().toLowerCase() !== tx.bookingId.trim().toLowerCase()) {
      changes.bookingId = { from: target.currentBookingId, to: tx.bookingId };
      hasConflict = true;
      conflictReasons.push('different booking ID');
    }

    // Order Date
    if (tx.orderDate) {
      if (!target.currentOrderDate) {
        changes.orderDate = { from: null, to: tx.orderDate };
        hasUpdate = true;
        updateReasons.push('order date');
      } else if (target.currentOrderDate !== tx.orderDate) {
        changes.orderDate = { from: target.currentOrderDate, to: tx.orderDate };
        hasConflict = true;
        conflictReasons.push('different order date');
      }
    }

    // Status (never downgrade redeemed/sold)
    const curRank = STATUS_RANK[target.currentStatus] ?? 0;
    const desRank = STATUS_RANK[desiredStatus] ?? 0;
    if (desRank > curRank) {
      changes.status = { from: target.currentStatus, to: desiredStatus };
      hasUpdate = true;
      updateReasons.push(`status → ${desiredStatus}`);
    }

    // Coupon Code (fill-only by default; never overwrite existing code silently)
    if (tx.couponCode) {
      if (!target.hasCode) {
        changes.couponCode = {
          hasExisting: false,
          willSet: true,
          masked: maskCouponCode(tx.couponCode),
        };
        hasUpdate = true;
        updateReasons.push('coupon code');
      }
    }

    // Portal account link
    if (validPortalAccountId && !target.portalAccountId) {
      changes.portalAccount = true;
      hasUpdate = true;
    }

    // Option choice for pick-one benefits
    if (target.matchedOptionId && !target.chosenOptionId) {
      changes.chosenOptionId = target.matchedOptionId;
      hasUpdate = true;
    }

    const reason = hasConflict
      ? `Conflict: ${conflictReasons.join(', ')}`
      : hasUpdate
        ? `Will fill: ${updateReasons.join(', ')}`
        : 'Already in sync';

    return { changes, hasConflict, hasUpdate, reason };
  }

  const counts: Record<SyncRowCategory, number> = {
    update: 0,
    conflict: 0,
    ambiguous: 0,
    unmatched: 0,
    in_sync: 0,
    ignored: 0,
  };

  const rows: RupaySyncPreviewRow[] = [];

  for (const tx of transactions) {
    const key = tx.bookingId || String(tx.transactionId ?? Math.random());
    const maskedCouponCode = maskCouponCode(tx.couponCode);

    if (tx.statusKind !== 'success') {
      counts.ignored++;
      rows.push({
        key,
        transactionId: tx.transactionId,
        bookingId: tx.bookingId,
        serviceName: tx.serviceName,
        providerName: tx.providerName,
        productName: tx.productName,
        orderDate: tx.orderDate,
        rawStatus: tx.rawStatus,
        category: 'ignored',
        reason: `Skipped (${tx.rawStatus})`,
        targetInstanceId: null,
        targetSummary: null,
        changes: {},
        candidates: [],
        hasCouponCode: false,
        maskedCouponCode: null,
        defaultSelected: false,
      });
      continue;
    }

    // 1. Exact booking ID match
    const exactMatch = byBookingId.get(tx.bookingId.trim().toLowerCase());
    if (exactMatch) {
      const candidate = toCandidate(exactMatch, 100, null);
      const { changes, hasConflict, hasUpdate, reason } = computeChanges(candidate, tx);
      const category: SyncRowCategory = hasConflict ? 'conflict' : hasUpdate ? 'update' : 'in_sync';
      counts[category]++;
      rows.push({
        key,
        transactionId: tx.transactionId,
        bookingId: tx.bookingId,
        serviceName: tx.serviceName,
        providerName: tx.providerName,
        productName: tx.productName,
        orderDate: tx.orderDate,
        rawStatus: tx.rawStatus,
        category,
        reason,
        targetInstanceId: candidate.instanceId,
        targetSummary: {
          cardLabel: candidate.cardLabel,
          holderName: candidate.holderName,
          benefitLabel: candidate.benefitLabel,
          periodLabel: candidate.periodLabel,
          currentStatus: candidate.currentStatus,
          hasCode: candidate.hasCode,
        },
        changes,
        candidates: [candidate],
        hasCouponCode: Boolean(tx.couponCode),
        maskedCouponCode,
        defaultSelected: category === 'update',
      });
      continue;
    }

    // 2. Fuzzy match by period + category + provider/product (or pick-one option)
    const txProviderNorm = normText(tx.providerName);
    const txServiceNorm = normText(tx.serviceName);
    const candidates: SyncCandidateOption[] = [];

    for (const row of instRows) {
      // Skip withdrawn/skipped unless exact booking ID matched above
      if (row.orderStatus === 'Withdrawn' || row.orderStatus === 'Skipped') continue;
      // Filter to period containing the order date if known
      if (tx.orderDate && (tx.orderDate < row.periodStart || tx.orderDate > row.periodEnd)) {
        continue;
      }

      const bType = row.vBenefitType ?? row.oBenefitType ?? '';
      const bProvider = row.vProvider ?? row.oProvider ?? '';
      const bExact = row.vExactBenefit ?? row.oExactBenefit ?? '';
      const bTypeNorm = normText(bType);
      const bProvNorm = normText(bProvider);

      let score = 0;
      let matchedOptionId: string | null = null;

      // Direct provider match
      if (txProviderNorm && bProvNorm && (bProvNorm.includes(txProviderNorm) || txProviderNorm.includes(bProvNorm))) {
        score += 50;
      }

      // Check pick-one benefit options
      if (row.versionId) {
        const opts = optionsByVersion.get(row.versionId) ?? [];
        for (const opt of opts) {
          const optProvNorm = normText(opt.provider);
          if (txProviderNorm && optProvNorm && (optProvNorm.includes(txProviderNorm) || txProviderNorm.includes(optProvNorm))) {
            score = Math.max(score, 55);
            matchedOptionId = opt.id;
          }
        }
      }

      // Category match
      if (txServiceNorm && bTypeNorm && (bTypeNorm.includes(txServiceNorm) || txServiceNorm.includes(bTypeNorm))) {
        score += 20;
      }

      // Product overlap bonus
      const overlap = tokensOverlap(tx.productName, `${bProvider} ${bExact}`);
      score += Math.round(overlap * 15);

      if (score < 45) continue;

      // Prefer cards mapped to the selected portal account
      if (mappedCardIds.has(row.cardId)) {
        score += 15;
      }
      if (validPortalAccountId && row.portalAccountId === validPortalAccountId) {
        score += 10;
      }
      // Prefer instances that don't already have a different booking ID
      if (!row.rupayBookingId) {
        score += 5;
      }

      candidates.push(toCandidate(row, score, matchedOptionId));
    }

    candidates.sort((a, b) => b.score - a.score);

    // Filter to top tier candidates so clearly irrelevant cards don't clutter dropdown
    const bestScore = candidates[0]?.score ?? 0;
    const topCandidates = candidates.filter((c) => c.score >= bestScore - 15).slice(0, 8);

    if (topCandidates.length === 0) {
      counts.unmatched++;
      rows.push({
        key,
        transactionId: tx.transactionId,
        bookingId: tx.bookingId,
        serviceName: tx.serviceName,
        providerName: tx.providerName,
        productName: tx.productName,
        orderDate: tx.orderDate,
        rawStatus: tx.rawStatus,
        category: 'unmatched',
        reason: 'No matching benefit found in this period',
        targetInstanceId: null,
        targetSummary: null,
        changes: {},
        candidates: [],
        hasCouponCode: Boolean(tx.couponCode),
        maskedCouponCode,
        defaultSelected: false,
      });
      continue;
    }

    if (topCandidates.length === 1) {
      const target = topCandidates[0];
      const { changes, hasConflict, hasUpdate, reason } = computeChanges(target, tx);
      const category: SyncRowCategory = hasConflict ? 'conflict' : hasUpdate ? 'update' : 'in_sync';
      counts[category]++;
      rows.push({
        key,
        transactionId: tx.transactionId,
        bookingId: tx.bookingId,
        serviceName: tx.serviceName,
        providerName: tx.providerName,
        productName: tx.productName,
        orderDate: tx.orderDate,
        rawStatus: tx.rawStatus,
        category,
        reason,
        targetInstanceId: target.instanceId,
        targetSummary: {
          cardLabel: target.cardLabel,
          holderName: target.holderName,
          benefitLabel: target.benefitLabel,
          periodLabel: target.periodLabel,
          currentStatus: target.currentStatus,
          hasCode: target.hasCode,
        },
        changes,
        candidates: topCandidates,
        hasCouponCode: Boolean(tx.couponCode),
        maskedCouponCode,
        defaultSelected: category === 'update',
      });
      continue;
    }

    // Multiple plausible candidates — let user pick the right card!
    counts.ambiguous++;
    rows.push({
      key,
      transactionId: tx.transactionId,
      bookingId: tx.bookingId,
      serviceName: tx.serviceName,
      providerName: tx.providerName,
      productName: tx.productName,
      orderDate: tx.orderDate,
      rawStatus: tx.rawStatus,
      category: 'ambiguous',
      reason: `${topCandidates.length} matching cards/benefits — pick one`,
      targetInstanceId: null,
      targetSummary: null,
      changes: {},
      candidates: topCandidates,
      hasCouponCode: Boolean(tx.couponCode),
      maskedCouponCode,
      defaultSelected: false,
    });
  }

  // Sort actionable rows first for easy review
  const order: Record<SyncRowCategory, number> = {
    update: 0,
    ambiguous: 1,
    conflict: 2,
    unmatched: 3,
    in_sync: 4,
    ignored: 5,
  };
  rows.sort((a, b) => order[a.category] - order[b.category]);

  return {
    portalAccountId: validPortalAccountId,
    totalFetched: transactions.length,
    counts,
    rows,
  };
}

export async function applyRupaySyncMerge(
  ctx: Ctx,
  selections: RupaySyncMergeSelection[],
): Promise<RupaySyncMergeResult> {
  const result: RupaySyncMergeResult = {
    applied: 0,
    codesImported: 0,
    skipped: 0,
    errors: [],
  };

  if (selections.length === 0) return result;

  for (const sel of selections) {
    try {
      await ctx.db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: benefitInstances.id,
            orderStatus: benefitInstances.orderStatus,
            orderDate: benefitInstances.orderDate,
            rupayBookingId: benefitInstances.rupayBookingId,
            codeEncrypted: benefitInstances.codeEncrypted,
            portalAccountId: benefitInstances.portalAccountId,
            chosenOptionId: benefitInstances.chosenOptionId,
          })
          .from(benefitInstances)
          .where(
            and(
              eq(benefitInstances.workspaceId, ctx.workspaceId),
              eq(benefitInstances.id, sel.instanceId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new Error('Benefit instance not found in this workspace.');
        }

        const patch: Partial<typeof benefitInstances.$inferInsert> = {
          updatedAt: new Date(),
        };
        let changed = false;

        // Booking ID (only if empty or explicitly different and non-empty)
        if (sel.bookingId && existing.rupayBookingId !== sel.bookingId) {
          patch.rupayBookingId = sel.bookingId.trim();
          changed = true;
        }

        // Order Date
        if (sel.orderDate && existing.orderDate !== sel.orderDate) {
          patch.orderDate = sel.orderDate;
          changed = true;
        }

        // Status: never downgrade Coupon Redeemed or Withdrawn
        const curStatus = existing.orderStatus as OrderStatus;
        if (
          curStatus !== 'Coupon Redeemed' &&
          curStatus !== 'Withdrawn' &&
          (STATUS_RANK[sel.targetStatus] ?? 0) > (STATUS_RANK[curStatus] ?? 0)
        ) {
          patch.orderStatus = sel.targetStatus;
          changed = true;
        }

        // Voucher code: encrypt immediately with instance ID as AAD
        let importedCode = false;
        const cleanCode = (sel.couponCode ?? '').trim();
        if (cleanCode && (!existing.codeEncrypted || sel.overwriteCode)) {
          patch.codeEncrypted = encryptCode(cleanCode, existing.id);
          changed = true;
          importedCode = true;
        }

        // Portal account link
        if (sel.portalAccountId && !existing.portalAccountId) {
          const [acct] = await tx
            .select({ id: portalAccounts.id })
            .from(portalAccounts)
            .where(
              and(
                eq(portalAccounts.workspaceId, ctx.workspaceId),
                eq(portalAccounts.id, sel.portalAccountId),
              ),
            )
            .limit(1);
          if (acct) {
            patch.portalAccountId = acct.id;
            changed = true;
          }
        }

        // Option choice (for "redeem any one" benefits)
        if (sel.chosenOptionId && !existing.chosenOptionId) {
          patch.chosenOptionId = sel.chosenOptionId;
          changed = true;
        }

        if (!changed) {
          result.skipped++;
          return;
        }

        await tx
          .update(benefitInstances)
          .set(patch)
          .where(
            and(
              eq(benefitInstances.workspaceId, ctx.workspaceId),
              eq(benefitInstances.id, existing.id),
            ),
          );

        result.applied++;
        if (importedCode) result.codesImported++;
      });
    } catch (err) {
      result.errors.push({
        instanceId: sel.instanceId,
        message: err instanceof Error ? err.message : 'Failed to update benefit instance.',
      });
    }
  }

  return result;
}
