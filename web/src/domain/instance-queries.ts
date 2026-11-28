import { and, asc, count, eq, ilike, isNull, ne, not, or, sql, type SQL } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  bankCardTypes,
  benefitCatalogVersions,
  benefitOptions,
  benefitInstances,
  benefitValueOverrides,
  cardBenefitOverrides,
  cardHolders,
  cards,
  portalAccounts,
} from '@/db/schema';
import type { Ctx } from '@/lib/context';
import { calendarQuarterForDate, expandViewedPeriod, type ViewedPeriod } from '@/lib/periods';
import { benefitOptionLabel } from './benefit-label';
import { type OfferKind, resolveOfferKind } from './benefit-offer-kind';
import { ORDER_STATUSES, type OrderStatus } from './instances';
import type { PortalRefusalCode, PortalRefusalSource } from './portal-refusal';
import { ValidationError } from './workspace-data';

// Read queries for the Dashboard / Benefits list (PLAN.md Phase 4a). Every query
// is scoped by ctx.workspaceId on instances, cards and holders; no input carries
// a workspace id (strict schemas reject one). "Today" is always ctx.today.
// codeEncrypted is never selected: callers get hasCode only.

const uuid = z.string().uuid();
const year = z.number().int().min(2000).max(2100);

export const viewSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('year'), year }),
  z.strictObject({ kind: z.literal('half'), year, half: z.union([z.literal(1), z.literal(2)]) }),
  z.strictObject({
    kind: z.literal('quarter'),
    year,
    quarter: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  }),
  z.strictObject({ kind: z.literal('month'), year, month: z.number().int().min(1).max(12) }),
]);

const filterSchema = z.strictObject({
  view: viewSchema,
  holderId: uuid.optional(),
  cardId: uuid.optional(),
  portalAccountId: uuid.optional(),
  /** Catalog `benefit_id` or card-override id — matches either column on instances. */
  benefitId: uuid.optional(),
  category: z.string().trim().max(100).optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
  /** `voucher` (default): gift vouchers only; `all`: include discounts; `discount`: discounts only. */
  offerFilter: z.enum(['voucher', 'all', 'discount']).optional(),
  /** With status Not Ordered: `1` = lapsed only, `0` = not lapsed only. */
  lapsed: z.enum(['0', '1']).optional(),
  /** All workspace periods — ignores `view` for the period filter (`lifetime`), or all periods and filters (`all`). */
  scope: z.enum(['lifetime', 'all']).optional(),
  /** `current`: search in current period/filters; `all`: workspace-wide search across all periods and filters. */
  searchScope: z.enum(['current', 'all']).optional(),
  /** Saved "Needs attention" bucket filter. */
  attentionBucket: z.enum(['all', 'order_now', 'expiring_soon', 'awaiting_coupon', 'lapsed']).optional(),
  /** Page size (1..200). */
  limit: z.number().int().min(1).max(200).optional(),
  /** Row offset for pagination. */
  offset: z.number().int().min(0).optional(),
});

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new ValidationError(r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  }
  return r.data;
}

// ── types ───────────────────────────────────────────────────────────────────

export type Frequency = 'Annual' | '6 months' | 'Quarterly' | 'Monthly';

/** One benefit instance, flattened for display. No ciphertext; money as numbers. */
export interface InstanceListItem {
  id: string;
  status: OrderStatus;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  instanceNumber: number;
  orderDeadline: string;
  orderDate: string | null;
  expiryDate: string | null;
  /** True when period_end < ctx.today and status is Not Ordered (missed). */
  lapsed: boolean;
  /** Instance's own cash_value (may be null). */
  cashValue: number | null;
  /** Effective default cash value: custom valuation if set, else catalog face value (may be null). */
  defaultCashValue: number | null;
  /** Workspace custom valuation override (may be null). */
  customDefaultValue: number | null;
  /** Catalog version / override nominal default_cash_value (may be null). */
  catalogDefaultValue: number | null;
  /** cashValue ?? defaultCashValue ?? 0 — the figure used in dashboard totals. */
  value: number;
  soldFor: number | null;
  rupayBookingId: string | null;
  comments: string | null;
  /** Portal refusal status, when the portal or bank refused this benefit. */
  portalRefusal: PortalRefusalCode | null;
  portalRefusalSource: PortalRefusalSource | null;
  portalRefusalDetail: string | null;
  portalRefusalAt: Date | null;
  hasCode: boolean;
  benefitName: string;
  benefitType: string;
  benefitProvider: string | null;
  frequency: Frequency;
  /** Gift voucher vs discount-style coupon (not a straight redeemable gift card). */
  offerKind: OfferKind;
  /** 'catalog' (shared catalog version) or 'override' (card-level add). */
  source: 'catalog' | 'override';
  cardId: string;
  cardName: string;
  cardLastDigits: string | null;
  cardTypeName: string;
  portalAccountId: string | null;
  portalAccountLabel: string | null;
  holderId: string;
  holderName: string;
  /** Catalog benefit id when `source === 'catalog'`. */
  benefitId: string | null;
  /** Card-level add override id when `source === 'override'`. */
  overrideId: string | null;
  /** Catalog version id when generated from shared catalog. */
  generatedFromVersion?: string | null;
  /** Chosen offer id for pick-one benefits. */
  chosenOptionId?: string | null;
}

export type StatusCounts = Record<OrderStatus, number>;

export interface HolderProgress {
  holderId: string;
  holderName: string;
  /** Instances excluding Skipped and Withdrawn. */
  total: number;
  /** Coupon Redeemed (including sold). */
  redeemed: number;
}

/** Rupee totals for the actionable voucher queues in the viewed period set (discount coupons excluded). */
export interface ActionQueueValues {
  /** Not Ordered, period not ended — benefits still to place. */
  needOrder: number;
  /** Instances counted in `needOrder`. */
  needOrderCount: number;
  /** Ordered but Coupon not received — waiting on the bank/portal. */
  awaitingCoupon: number;
  /** Instances counted in `awaitingCoupon`. */
  awaitingCouponCount: number;
  /** Coupon Received, not sold — coupon in hand, not yet redeemed. */
  couponToUse: number;
  /** Instances counted in `couponToUse`. */
  couponToUseCount: number;
}

export interface DashboardPeriodSummary {
  /** Every status present (zero-filled), over the viewed period set. */
  counts: StatusCounts;
  /** Cash value (instance or catalog default) for actionable status queues. */
  actionValues: ActionQueueValues;
  /** Instances excluding Skipped and Withdrawn. */
  totalCount: number;
  /** Sum of `value` over those instances. */
  totalValue: number;
  /** Ordered or beyond: Ordered-but-not-received + Coupon Received + Coupon Redeemed. */
  orderedValue: number;
  /** Coupon Redeemed. */
  redeemedValue: number;
  /** Not Ordered + Ordered-but-not-received + Coupon Received, excluding sold (sold_for set). */
  outstandingValue: number;
  /** Subset of outstanding: Not Ordered whose period has ended. */
  lapsedCount: number;
  lapsedValue: number;
  /** Sum of sold_for over instances with sold_for set (any non-Skipped/Withdrawn status). */
  soldValue: number;
  /** Instances the portal or bank refused for this card. Excluded from the
   *  "need to order" queue: the portal will not serve them. */
  portalRefusedCount: number;
  portalRefusedValue: number;
  perHolder: HolderProgress[];
  /** True when the workspace has zero cards configured. */
  isDeskEmpty: boolean;
}

export interface DashboardRedeemedValues {
  redeemedThisQuarter: number;
  redeemedThisQuarterCount: number;
  redeemedThisYear: number;
  redeemedThisYearCount: number;
}

export interface DashboardExpiringSoon {
  expiringSoon: InstanceListItem[];
  expiringWithinDays: number;
}

export interface DashboardLifetime {
  redeemedLifetime: number;
  redeemedLifetimeCount: number;
  missedOrderLifetime: number;
  missedOrderLifetimeCount: number;
}

export interface DashboardSummary {
  /** Every status present (zero-filled), over the viewed period set. */
  counts: StatusCounts;
  /** Cash value (instance or catalog default) for actionable status queues. */
  actionValues: ActionQueueValues;
  /** Instances excluding Skipped and Withdrawn. */
  totalCount: number;
  /** Sum of `value` over those instances. */
  totalValue: number;
  /** Ordered or beyond: Ordered-but-not-received + Coupon Received + Coupon Redeemed. */
  orderedValue: number;
  /** Coupon Redeemed. */
  redeemedValue: number;
  /** Not Ordered + Ordered-but-not-received + Coupon Received, excluding sold (sold_for set). */
  outstandingValue: number;
  /** Subset of outstanding: Not Ordered whose period has ended. */
  lapsedCount: number;
  lapsedValue: number;
  /** Sum of sold_for over instances with sold_for set (any non-Skipped/Withdrawn status). */
  soldValue: number;
  /** Instances the portal or bank refused for this card. Excluded from the
   *  "need to order" queue: the portal will not serve them. */
  portalRefusedCount: number;
  portalRefusedValue: number;
  perHolder: HolderProgress[];
  /** Coupon Received, not sold, expiry_date in [today, today+30], workspace-wide (not limited to the view). */
  expiringSoon: InstanceListItem[];
  expiringWithinDays: number;
  /** Sum of `value` for Coupon Redeemed in the calendar quarter of ctx.today (not the viewed period). */
  redeemedThisQuarter: number;
  /** Coupon Redeemed instances in that quarter (includes discounts). */
  redeemedThisQuarterCount: number;
  /** Sum of `value` for Coupon Redeemed in the calendar year of ctx.today. */
  redeemedThisYear: number;
  /** Coupon Redeemed instances in that year (includes discounts). */
  redeemedThisYearCount: number;
  /** Sum of `value` for every Coupon Redeemed instance in the workspace. */
  redeemedLifetime: number;
  /** Every Coupon Redeemed instance in the workspace (includes discounts). */
  redeemedLifetimeCount: number;
  /** Not Ordered, period ended, gift vouchers only — whole workspace, all periods. */
  missedOrderLifetime: number;
  missedOrderLifetimeCount: number;
  /** True when the workspace has zero cards configured. */
  isDeskEmpty: boolean;
}

// ── internals ───────────────────────────────────────────────────────────────

const num = (s: string | null): number | null => (s == null ? null : Number(s));
const round2 = (n: number) => Math.round(n * 100) / 100;

const selection = {
  id: benefitInstances.id,
  benefitId: benefitInstances.benefitId,
  overrideId: benefitInstances.overrideId,
  generatedFromVersion: benefitInstances.generatedFromVersion,
  chosenOptionId: benefitInstances.chosenOptionId,
  status: benefitInstances.orderStatus,
  periodStart: benefitInstances.periodStart,
  periodEnd: benefitInstances.periodEnd,
  periodLabel: benefitInstances.periodLabel,
  instanceNumber: benefitInstances.instanceNumber,
  orderDeadline: benefitInstances.orderDeadline,
  orderDate: benefitInstances.orderDate,
  expiryDate: benefitInstances.expiryDate,
  cashValue: benefitInstances.cashValue,
  soldFor: benefitInstances.soldFor,
  rupayBookingId: benefitInstances.rupayBookingId,
  comments: benefitInstances.comments,
  pRefusal: benefitInstances.portalRefusal,
  pRefusalSource: benefitInstances.portalRefusalSource,
  pRefusalDetail: benefitInstances.portalRefusalDetail,
  pRefusalAt: benefitInstances.portalRefusalAt,
  hasCode: sql<boolean>`${benefitInstances.codeEncrypted} IS NOT NULL`,
  vType: benefitCatalogVersions.benefitType,
  vProvider: benefitCatalogVersions.benefitProvider,
  vName: benefitCatalogVersions.exactBenefit,
  vFreq: benefitCatalogVersions.frequency,
  vValue: benefitCatalogVersions.defaultCashValue,
  vOfferKind: benefitCatalogVersions.offerKind,
  oType: cardBenefitOverrides.benefitType,
  oProvider: cardBenefitOverrides.benefitProvider,
  oName: cardBenefitOverrides.exactBenefit,
  oFreq: cardBenefitOverrides.frequency,
  oValue: cardBenefitOverrides.defaultCashValue,
  oOfferKind: cardBenefitOverrides.offerKind,
  cProvider: benefitOptions.provider,
  cName: benefitOptions.offerName,
  cValue: benefitOptions.cashValue,
  bvoValue: benefitValueOverrides.customValue,
  cardId: cards.id,
  cardName: cards.displayName,
  cardLastDigits: cards.lastDigits,
  cardTypeName: bankCardTypes.displayName,
  portalAccountId: benefitInstances.portalAccountId,
  portalAccountLabel: portalAccounts.label,
  holderId: cardHolders.id,
  holderName: cardHolders.name,
};

type SelRow = {
  [K in keyof typeof selection]: (typeof selection)[K] extends { _: { data: infer D } } ? D : never;
};

function toItem(r: SelRow, todayStr: string): InstanceListItem {
  const fromOverride = r.overrideId != null;
  // A chosen offer ("redeem any one" benefit) replaces the category-level name, provider and value.
  const chosen = !fromOverride && r.cName != null;
  const catalogDefaultValue = chosen ? (num(r.cValue) ?? num(r.vValue)) : num(fromOverride ? r.oValue : r.vValue);
  const customDefaultValue = num(r.bvoValue);
  const defaultCashValue = customDefaultValue ?? catalogDefaultValue;
  const cashValue = num(r.cashValue);
  const status = r.status as OrderStatus;
  const benefitName = (chosen ? r.cName : fromOverride ? r.oName : r.vName) ?? '';
  const benefitType = (fromOverride ? r.oType : r.vType) ?? '';
  const benefitProvider = (chosen ? r.cProvider : fromOverride ? r.oProvider : r.vProvider) ?? null;
  const storedKind = (fromOverride ? r.oOfferKind : r.vOfferKind) as OfferKind | null;
  const offerKind = resolveOfferKind(storedKind, benefitType, benefitProvider, benefitName);
  return {
    id: r.id,
    status,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    periodLabel: r.periodLabel,
    instanceNumber: r.instanceNumber,
    orderDeadline: r.orderDeadline,
    orderDate: r.orderDate,
    expiryDate: r.expiryDate,
    lapsed: status === 'Not Ordered' && r.periodEnd < todayStr,
    cashValue,
    defaultCashValue,
    customDefaultValue,
    catalogDefaultValue,
    value: cashValue ?? defaultCashValue ?? 0,
    soldFor: num(r.soldFor),
    rupayBookingId: r.rupayBookingId,
    comments: r.comments,
    portalRefusal: (r.pRefusal as PortalRefusalCode | null) ?? null,
    portalRefusalSource: (r.pRefusalSource as PortalRefusalSource | null) ?? null,
    portalRefusalDetail: r.pRefusalDetail ?? null,
    portalRefusalAt: r.pRefusalAt ?? null,
    hasCode: Boolean(r.hasCode),
    benefitName,
    benefitType,
    benefitProvider,
    frequency: ((fromOverride ? r.oFreq : r.vFreq) ?? 'Quarterly') as Frequency,
    offerKind,
    source: fromOverride ? 'override' : 'catalog',
    cardId: r.cardId,
    cardName: r.cardName,
    cardLastDigits: r.cardLastDigits,
    cardTypeName: r.cardTypeName,
    portalAccountId: r.portalAccountId,
    portalAccountLabel: r.portalAccountLabel ?? null,
    holderId: r.holderId,
    holderName: r.holderName,
    benefitId: fromOverride ? null : r.benefitId,
    overrideId: fromOverride ? r.overrideId : null,
    generatedFromVersion: r.generatedFromVersion ?? null,
    chosenOptionId: r.chosenOptionId ?? null,
  };
}

/** Escape LIKE wildcards so user search text is matched literally. */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const effectiveValueSql = sql<string>`COALESCE(
  ${benefitInstances.cashValue},
  ${benefitValueOverrides.customValue},
  CASE
    WHEN ${benefitInstances.overrideId} IS NOT NULL THEN ${cardBenefitOverrides.defaultCashValue}
    WHEN ${benefitOptions.offerName} IS NOT NULL THEN COALESCE(${benefitOptions.cashValue}, ${benefitCatalogVersions.defaultCashValue})
    ELSE ${benefitCatalogVersions.defaultCashValue}
  END,
  0
)`;

function withValuationJoins<T extends PgSelect>(qb: T, workspaceId: string) {
  return qb
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(benefitOptions, eq(benefitOptions.id, benefitInstances.chosenOptionId))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, workspaceId),
      ),
    )
    .leftJoin(
      benefitValueOverrides,
      and(
        eq(benefitValueOverrides.workspaceId, workspaceId),
        sql`lower(trim(${benefitValueOverrides.benefitName})) = lower(trim(coalesce(${benefitOptions.offerName}, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit})))`,
      ),
    );
}

/**
 * SQL predicate reproducing `resolveOfferKind(...) === 'discount'` so `offerFilter`
 * and paginated `count(*)` queries match `InstanceListItem.offerKind` exactly.
 */
function sqlOfferIsDiscountExpr(): SQL {
  const effType = sql`coalesce(${cardBenefitOverrides.benefitType}, ${benefitCatalogVersions.benefitType}, '')`;
  const effProvider = sql`coalesce(case when ${benefitInstances.overrideId} is null then ${benefitOptions.provider} end, ${cardBenefitOverrides.benefitProvider}, ${benefitCatalogVersions.benefitProvider}, '')`;
  const effName = sql`coalesce(case when ${benefitInstances.overrideId} is null then ${benefitOptions.offerName} end, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit}, '')`;
  const hay = sql`lower(${effProvider} || ' ' || ${effName} || ' ' || ${effType})`;
  const stored = sql`case when ${benefitInstances.overrideId} is not null then ${cardBenefitOverrides.offerKind} else ${benefitCatalogVersions.offerKind} end`;
  const isCab = sql`(strpos(${hay}, 'cab') > 0 or strpos(${hay}, 'uber') > 0 or strpos(${hay}, 'ola') > 0)`;
  const isGolf = sql`strpos(${hay}, 'golf') > 0`;
  const isInferredDiscount = sql`(
    strpos(${hay}, 'bookmyshow') > 0
    or strpos(${hay}, 'makemytrip') > 0
    or strpos(${hay}, 'mmt') > 0
    or strpos(${hay}, 'taxspanner') > 0
    or strpos(${hay}, 'tax spanner') > 0
    or ${hay} ~ '\\y[0-9]+%\\s*instant\\s*discount\\y'
    or ${hay} ~ '\\yflat\\s+rs\\.?\\s*[0-9]+[^a-z]{0,12}discount\\y'
  )`;

  return sql`(not ${isCab} and (${isGolf} or ${stored} = 'discount' or (${stored} is null and ${isInferredDiscount})))`;
}

function buildFilteredCountQueryJoins<T extends PgSelect>(qb: T, workspaceId: string) {
  return qb
    .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, workspaceId)))
    .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, workspaceId)))
    .innerJoin(bankCardTypes, eq(bankCardTypes.id, benefitInstances.bankCardTypeId))
    .leftJoin(
      portalAccounts,
      and(eq(portalAccounts.id, benefitInstances.portalAccountId), eq(portalAccounts.workspaceId, workspaceId)),
    )
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(benefitOptions, eq(benefitOptions.id, benefitInstances.chosenOptionId))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, workspaceId),
      ),
    );
}

function buildFilteredQueryJoins<T extends PgSelect>(qb: T, workspaceId: string) {
  return withValuationJoins(
    qb
      .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, workspaceId)))
      .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, workspaceId)))
      .innerJoin(bankCardTypes, eq(bankCardTypes.id, benefitInstances.bankCardTypeId))
      .leftJoin(
        portalAccounts,
        and(eq(portalAccounts.id, benefitInstances.portalAccountId), eq(portalAccounts.workspaceId, workspaceId)),
      ),
    workspaceId,
  );
}

async function query(
  ctx: Ctx,
  where: SQL | undefined,
  opts?: { limit?: number; offset?: number },
): Promise<InstanceListItem[]> {
  const baseQuery = buildFilteredQueryJoins(
    ctx.db.select(selection).from(benefitInstances).$dynamic(),
    ctx.workspaceId,
  )
    .where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false), where))
    .orderBy(
      asc(benefitInstances.periodEnd),
      sql`lower(coalesce(${benefitCatalogVersions.benefitType}, ${cardBenefitOverrides.benefitType}, ''))`,
      sql`lower(coalesce(${benefitCatalogVersions.exactBenefit}, ${cardBenefitOverrides.exactBenefit}))`,
      asc(cardHolders.name),
      asc(cards.displayName),
      asc(benefitInstances.instanceNumber),
      asc(benefitInstances.id),
    );

  const paged =
    opts?.limit !== undefined && opts?.offset !== undefined
      ? baseQuery.limit(opts.limit).offset(opts.offset)
      : opts?.limit !== undefined
        ? baseQuery.limit(opts.limit)
        : opts?.offset !== undefined
          ? baseQuery.offset(opts.offset)
          : baseQuery;

  const rows = await paged;
  return (rows as unknown as SelRow[]).map((r) => toItem(r, ctx.today));
}

async function countFilteredInstances(ctx: Ctx, where: SQL | undefined): Promise<number> {
  const [row] = await buildFilteredCountQueryJoins(
    ctx.db.select({ n: count() }).from(benefitInstances).$dynamic(),
    ctx.workspaceId,
  ).where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false), where));
  return Number(row?.n ?? 0);
}

function periodClause(view: ViewedPeriod, todayStr: string): SQL {
  // Same set ensureInstances generates for this view: the viewed period plus
  // nested/containing periods. Period ranges are unique per grain, so
  // (start,end) pairs identify them.
  const pairs = expandViewedPeriod(view, todayStr).map((p) =>
    and(eq(benefitInstances.periodStart, p.start), eq(benefitInstances.periodEnd, p.end)),
  );
  return or(...pairs)!;
}

// ── public API ──────────────────────────────────────────────────────────────

export type AttentionBucket = 'all' | 'order_now' | 'expiring_soon' | 'awaiting_coupon' | 'lapsed';

export interface AttentionBucketCounts {
  total: number;
  order_now: number;
  expiring_soon: number;
  awaiting_coupon: number;
  lapsed: number;
}

export type ListInstancesInput = {
  view: ViewedPeriod;
  holderId?: string;
  cardId?: string;
  portalAccountId?: string;
  benefitId?: string;
  category?: string;
  status?: OrderStatus;
  search?: string;
  offerFilter?: 'voucher' | 'all' | 'discount';
  lapsed?: '0' | '1';
  scope?: 'lifetime' | 'all';
  searchScope?: 'current' | 'all';
  attentionBucket?: AttentionBucket;
  limit?: number;
  offset?: number;
};

export interface InstanceListPage {
  items: InstanceListItem[];
  total: number;
  limit: number;
  offset: number;
}

function addDaysIso(isoDateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDateStr}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function attentionConditions(todayStr: string) {
  const plus14 = addDaysIso(todayStr, 14);
  const minus7 = addDaysIso(todayStr, -7);

  // Strict mutually exclusive predicates (each row matches at most one bucket).
  const orderNow = and(
    eq(benefitInstances.orderStatus, 'Not Ordered'),
    sql`${benefitInstances.periodStart} <= ${todayStr}`,
    sql`${benefitInstances.periodEnd} >= ${todayStr}`,
  )!;
  const expiringSoon = and(
    eq(benefitInstances.orderStatus, 'Coupon Received'),
    isNull(benefitInstances.soldFor),
    sql`${benefitInstances.expiryDate} is not null and ${benefitInstances.expiryDate} >= ${todayStr} and ${benefitInstances.expiryDate} <= ${plus14}`,
  )!;
  const awaitingCoupon = and(
    eq(benefitInstances.orderStatus, 'Ordered but Coupon not received'),
    sql`${benefitInstances.orderDate} is not null and ${benefitInstances.orderDate} <= ${minus7}`,
  )!;
  const lapsed = and(
    eq(benefitInstances.orderStatus, 'Not Ordered'),
    sql`${benefitInstances.periodEnd} < ${todayStr}`,
  )!;

  return { orderNow, expiringSoon, awaitingCoupon, lapsed };
}

function attentionBucketClause(bucket: AttentionBucket, todayStr: string): SQL {
  const c = attentionConditions(todayStr);
  switch (bucket) {
    case 'order_now':
      return c.orderNow;
    case 'expiring_soon':
      return c.expiringSoon;
    case 'awaiting_coupon':
      return c.awaitingCoupon;
    case 'lapsed':
      return c.lapsed;
    case 'all':
      return or(c.orderNow, c.expiringSoon, c.awaitingCoupon, c.lapsed)!;
  }
}

function buildListWhere(ctx: Ctx, f: z.output<typeof filterSchema>): SQL | undefined {
  const isAll = f.scope === 'all' || (f.searchScope === 'all' && Boolean(f.search));
  const conds: SQL[] = [];
  if (!isAll && f.scope !== 'lifetime' && !f.attentionBucket) {
    conds.push(periodClause(f.view, ctx.today));
  }
  if (f.portalAccountId) conds.push(eq(benefitInstances.portalAccountId, f.portalAccountId));
  if (!isAll) {
    if (f.holderId) conds.push(eq(cards.holderId, f.holderId));
    if (f.cardId) conds.push(eq(benefitInstances.cardId, f.cardId));
    if (f.benefitId) {
      conds.push(
        or(eq(benefitInstances.benefitId, f.benefitId), eq(benefitInstances.overrideId, f.benefitId))!,
      );
    }
    if (f.category) {
      conds.push(
        or(
          ilike(benefitCatalogVersions.benefitType, f.category),
          ilike(cardBenefitOverrides.benefitType, f.category),
        )!,
      );
    }
    if (f.attentionBucket) {
      conds.push(attentionBucketClause(f.attentionBucket, ctx.today));
    } else if (f.status) {
      conds.push(eq(benefitInstances.orderStatus, f.status));
    }
    if (!f.attentionBucket) {
      if (f.lapsed === '1') {
        conds.push(
          and(eq(benefitInstances.orderStatus, 'Not Ordered'), sql`${benefitInstances.periodEnd} < ${ctx.today}`)!,
        );
      } else if (f.lapsed === '0') {
        conds.push(
          or(ne(benefitInstances.orderStatus, 'Not Ordered'), sql`${benefitInstances.periodEnd} >= ${ctx.today}`)!,
        );
      }
    }
    const offerFilter = f.offerFilter ?? 'voucher';
    const isDiscount = sqlOfferIsDiscountExpr();
    if (offerFilter === 'voucher') conds.push(not(isDiscount));
    else if (offerFilter === 'discount') conds.push(isDiscount);
  }
  if (f.search) {
    const p = `%${likeEscape(f.search)}%`;
    conds.push(
      or(
        ilike(benefitCatalogVersions.exactBenefit, p),
        ilike(benefitCatalogVersions.benefitProvider, p),
        ilike(benefitCatalogVersions.benefitType, p),
        ilike(benefitOptions.provider, p),
        ilike(benefitOptions.offerName, p),
        ilike(cardBenefitOverrides.exactBenefit, p),
        ilike(cardBenefitOverrides.benefitProvider, p),
        ilike(cardBenefitOverrides.benefitType, p),
        ilike(cards.displayName, p),
        ilike(cards.lastDigits, p),
        ilike(cardHolders.name, p),
        ilike(bankCardTypes.displayName, p),
        ilike(benefitInstances.rupayBookingId, p),
        ilike(benefitInstances.comments, p),
      )!,
    );
  }
  return conds.length ? and(...conds) : undefined;
}

/**
 * Instances for the viewed period set (quarter view => the quarter, its months,
 * its half and its year, matching ensureInstances), joined with benefit, card
 * and holder display data. Sorted by period_end asc, then benefit name. All
 * statuses are returned, including Skipped and Withdrawn, unless `status` filters.
 * A holderId/cardId from another workspace simply matches nothing.
 */
export async function listInstances(ctx: Ctx, input: ListInstancesInput): Promise<InstanceListItem[]> {
  const f = parse(filterSchema, input);
  const where = buildListWhere(ctx, f);
  return query(ctx, where, { limit: f.limit, offset: f.offset });
}

/**
 * Paginated variant of `listInstances` returning total matching count from SQL.
 * Defaults to `limit = 50` (max `200`), `offset = 0`.
 */
export async function listInstancesPage(ctx: Ctx, input: ListInstancesInput): Promise<InstanceListPage> {
  const f = parse(filterSchema, input);
  const limit = f.limit ?? 50;
  const offset = f.offset ?? 0;
  const where = buildListWhere(ctx, f);
  const [items, total] = await Promise.all([
    query(ctx, where, { limit, offset }),
    countFilteredInstances(ctx, where),
  ]);
  return { items, total, limit, offset };
}

/**
 * Computes mutually exclusive "Needs attention" bucket counts for the workspace
 * using `ctx.today` (Asia/Kolkata), excluding discount offers by default so
 * badge numbers match the attention saved views one-to-one.
 */
export async function getAttentionBucketCounts(ctx: Ctx): Promise<AttentionBucketCounts> {
  const c = attentionConditions(ctx.today);
  const isDiscount = sqlOfferIsDiscountExpr();
  const [row] = await ctx.db
    .select({
      order_now: sql<number>`count(*) filter (where ${c.orderNow})::int`,
      expiring_soon: sql<number>`count(*) filter (where ${c.expiringSoon})::int`,
      awaiting_coupon: sql<number>`count(*) filter (where ${c.awaitingCoupon})::int`,
      lapsed: sql<number>`count(*) filter (where ${c.lapsed})::int`,
    })
    .from(benefitInstances)
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(
      benefitOptions,
      eq(benefitOptions.id, benefitInstances.chosenOptionId),
    )
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        not(isDiscount),
      ),
    );

  const counts = {
    order_now: Number(row?.order_now ?? 0),
    expiring_soon: Number(row?.expiring_soon ?? 0),
    awaiting_coupon: Number(row?.awaiting_coupon ?? 0),
    lapsed: Number(row?.lapsed ?? 0),
  };
  return {
    total: counts.order_now + counts.expiring_soon + counts.awaiting_coupon + counts.lapsed,
    ...counts,
  };
}

export interface BenefitFilterOption {
  id: string;
  label: string;
}

export { benefitOptionLabel } from './benefit-label';

/**
 * Distinct catalog benefits and card-level adds that appear on workspace instances.
 * Optional holder/card narrow which instances are considered (for filter dropdowns).
 */
const benefitOptsSchema = z.strictObject({ holderId: uuid.optional(), cardId: uuid.optional() });

export async function listBenefitFilterOptions(
  ctx: Ctx,
  input?: { holderId?: string; cardId?: string },
): Promise<BenefitFilterOption[]> {
  const f = parse(benefitOptsSchema, input ?? {});

  const conds: SQL[] = [eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false)];
  if (f.holderId) conds.push(eq(cards.holderId, f.holderId));
  if (f.cardId) conds.push(eq(benefitInstances.cardId, f.cardId));

  const rows = await ctx.db
    .selectDistinct({
      benefitId: benefitInstances.benefitId,
      overrideId: benefitInstances.overrideId,
      vType: benefitCatalogVersions.benefitType,
      vProvider: benefitCatalogVersions.benefitProvider,
      vName: benefitCatalogVersions.exactBenefit,
      oType: cardBenefitOverrides.benefitType,
      oProvider: cardBenefitOverrides.benefitProvider,
      oName: cardBenefitOverrides.exactBenefit,
    })
    .from(benefitInstances)
    .innerJoin(
      cards,
      and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
    )
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(and(...conds));

  const byId = new Map<string, BenefitFilterOption>();
  for (const r of rows) {
    const fromOverride = r.overrideId != null;
    const id = (fromOverride ? r.overrideId : r.benefitId) as string | null;
    if (!id || byId.has(id)) continue;
    byId.set(
      id,
      {
        id,
        label: benefitOptionLabel(
          fromOverride ? r.oType : r.vType,
          fromOverride ? r.oProvider : r.vProvider,
          fromOverride ? r.oName : r.vName,
        ),
      },
    );
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

export interface CategoryFilterOption {
  id: string;
  label: string;
}

/**
 * Distinct categories (benefitType) that appear on workspace instances.
 * Optional holder/card narrow which instances are considered (for filter dropdowns).
 */
export async function listCategoryFilterOptions(
  ctx: Ctx,
  input?: { holderId?: string; cardId?: string },
): Promise<CategoryFilterOption[]> {
  const f = parse(benefitOptsSchema, input ?? {});

  const conds: SQL[] = [eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false)];
  if (f.cardId) conds.push(eq(benefitInstances.cardId, f.cardId));

  let qb = ctx.db
    .selectDistinct({
      vType: benefitCatalogVersions.benefitType,
      oType: cardBenefitOverrides.benefitType,
    })
    .from(benefitInstances)
    .$dynamic();

  if (f.holderId) {
    conds.push(eq(cards.holderId, f.holderId));
    qb = qb.innerJoin(
      cards,
      and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
    );
  }

  const rows = await qb
    .leftJoin(
      benefitCatalogVersions,
      eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
    )
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(and(...conds));

  const categories = new Set<string>();
  for (const r of rows) {
    const cat = (r.oType ?? r.vType)?.trim();
    if (cat) categories.add(cat);
  }
  return [...categories]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map((c) => ({ id: c, label: c }));
}

const EXPIRING_DAYS = 30;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function queryPeriodSummaryRows(ctx: Ctx, where: SQL | undefined) {
  return withValuationJoins(
    ctx.db
      .select({
        status: benefitInstances.orderStatus,
        periodEnd: benefitInstances.periodEnd,
        soldFor: benefitInstances.soldFor,
        portalRefusal: benefitInstances.portalRefusal,
        holderId: cardHolders.id,
        holderName: cardHolders.name,
        overrideId: benefitInstances.overrideId,
        vOfferKind: benefitCatalogVersions.offerKind,
        vType: benefitCatalogVersions.benefitType,
        vProvider: benefitCatalogVersions.benefitProvider,
        vName: benefitCatalogVersions.exactBenefit,
        oOfferKind: cardBenefitOverrides.offerKind,
        oType: cardBenefitOverrides.benefitType,
        oProvider: cardBenefitOverrides.benefitProvider,
        oName: cardBenefitOverrides.exactBenefit,
        cProvider: benefitOptions.provider,
        cName: benefitOptions.offerName,
        value: effectiveValueSql,
      })
      .from(benefitInstances)
      .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)))
      .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)))
      .$dynamic(),
    ctx.workspaceId,
  ).where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false), where));
}

/**
 * Dashboard totals for the viewed period set. Definitions (PLAN.md leaves them
 * open, so chosen here and documented on DashboardSummary):
 *  - value = instance cash_value, else version/override default_cash_value, else 0.
 *  - Skipped and Withdrawn are excluded from every value total and from perHolder.
 *  - outstanding = Not Ordered + Ordered-but-not-received + Coupon Received,
 *    minus sold instances (sold_for set => handed off, REQUIREMENTS.md §6).
 *  - expiringSoon: Coupon Received, sold_for NULL, expiry_date within
 *    [today, today+30], across the whole workspace (a coupon from an earlier
 *    quarter still needs using), soonest first.
 */
export async function getDashboardPeriodSummary(
  ctx: Ctx,
  view: ViewedPeriod,
): Promise<DashboardPeriodSummary> {
  const v = parse(viewSchema, view);
  const rows = await queryPeriodSummaryRows(ctx, periodClause(v, ctx.today));

  const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as StatusCounts;
  const holders = new Map<string, HolderProgress>();
  let totalCount = 0, totalValue = 0, orderedValue = 0, redeemedValue = 0;
  let outstandingValue = 0, lapsedCount = 0, lapsedValue = 0, soldValue = 0;
  let portalRefusedCount = 0, portalRefusedValue = 0;
  let needOrder = 0,
    needOrderCount = 0,
    awaitingCoupon = 0,
    awaitingCouponCount = 0,
    couponToUse = 0,
    couponToUseCount = 0;

  for (const r of rows) {
    const status = r.status as OrderStatus;
    counts[status] += 1;
    if (status === 'Skipped' || status === 'Withdrawn') continue;

    const fromOverride = r.overrideId != null;
    const chosen = !fromOverride && r.cName != null;
    const benefitName = (chosen ? r.cName : fromOverride ? r.oName : r.vName) ?? '';
    const benefitType = (fromOverride ? r.oType : r.vType) ?? '';
    const benefitProvider = (chosen ? r.cProvider : fromOverride ? r.oProvider : r.vProvider) ?? null;
    const storedKind = (fromOverride ? r.oOfferKind : r.vOfferKind) as OfferKind | null;
    const offerKind = resolveOfferKind(storedKind, benefitType, benefitProvider, benefitName);
    const value = num(r.value) ?? 0;
    const lapsed = status === 'Not Ordered' && r.periodEnd < ctx.today;
    const soldFor = num(r.soldFor);

    totalCount += 1;
    totalValue += value;
    const voucherQueue = offerKind !== 'discount';
    // A portal refusal means the portal will not serve this benefit for this
    // card, so it is not something to order — it is counted separately. See
    // REQUIREMENTS.md §6 and RH#16.
    if (r.portalRefusal) {
      portalRefusedCount += 1;
      portalRefusedValue += value;
    }
    if (voucherQueue && status === 'Not Ordered' && !lapsed && !r.portalRefusal) {
      needOrder += value;
      needOrderCount += 1;
    }
    if (voucherQueue && status === 'Ordered but Coupon not received') {
      awaitingCoupon += value;
      awaitingCouponCount += 1;
    }
    if (voucherQueue && status === 'Coupon Received' && soldFor == null) {
      couponToUse += value;
      couponToUseCount += 1;
    }
    const sold = soldFor != null;
    if (sold) soldValue += soldFor!;
    if (status !== 'Not Ordered') orderedValue += value;
    if (status === 'Coupon Redeemed') redeemedValue += value;
    else if (!sold) outstandingValue += value;
    if (lapsed) {
      lapsedCount += 1;
      lapsedValue += value;
    }
    const h =
      holders.get(r.holderId) ??
      { holderId: r.holderId, holderName: r.holderName, total: 0, redeemed: 0 };
    h.total += 1;
    if (status === 'Coupon Redeemed') h.redeemed += 1;
    holders.set(r.holderId, h);
  }

  let isDeskEmpty = false;
  if (rows.length === 0) {
    const [card] = await ctx.db
      .select({ id: cards.id })
      .from(cards)
      .where(eq(cards.workspaceId, ctx.workspaceId))
      .limit(1);
    isDeskEmpty = !card;
  }

  return {
    counts,
    actionValues: {
      needOrder: round2(needOrder),
      needOrderCount,
      awaitingCoupon: round2(awaitingCoupon),
      awaitingCouponCount,
      couponToUse: round2(couponToUse),
      couponToUseCount,
    },
    totalCount,
    totalValue: round2(totalValue),
    orderedValue: round2(orderedValue),
    redeemedValue: round2(redeemedValue),
    outstandingValue: round2(outstandingValue),
    lapsedCount,
    lapsedValue: round2(lapsedValue),
    soldValue: round2(soldValue),
    portalRefusedCount,
    portalRefusedValue: round2(portalRefusedValue),
    perHolder: [...holders.values()].sort((a, b) => a.holderName.localeCompare(b.holderName)),
    isDeskEmpty,
  };
}

export async function isWorkspaceDeskEmpty(ctx: Ctx): Promise<boolean> {
  const [card] = await ctx.db
    .select({ id: cards.id })
    .from(cards)
    .where(eq(cards.workspaceId, ctx.workspaceId))
    .limit(1);
  return !card;
}

export async function getDashboardRedeemedValues(
  ctx: Ctx,
  today?: string,
): Promise<DashboardRedeemedValues> {
  const todayStr = today ?? ctx.today;
  const todayYear = Number(todayStr.slice(0, 4));
  const qClause = periodClause(calendarQuarterForDate(todayStr), todayStr);
  const yClause = periodClause({ kind: 'year', year: todayYear }, todayStr);

  const base = ctx.db
    .select({
      quarterValue: sql<string>`COALESCE(SUM(${effectiveValueSql}) FILTER (WHERE ${qClause}), 0)`,
      quarterCount: sql<number>`COUNT(*) FILTER (WHERE ${qClause})::int`,
      yearValue: sql<string>`COALESCE(SUM(${effectiveValueSql}) FILTER (WHERE ${yClause}), 0)`,
      yearCount: sql<number>`COUNT(*) FILTER (WHERE ${yClause})::int`,
    })
    .from(benefitInstances)
    .$dynamic();

  const [row] = await withValuationJoins(base, ctx.workspaceId).where(
    and(
      eq(benefitInstances.workspaceId, ctx.workspaceId),
      eq(benefitInstances.archived, false),
      eq(benefitInstances.orderStatus, 'Coupon Redeemed'),
      or(qClause, yClause),
    ),
  );

  return {
    redeemedThisQuarter: round2(Number(row?.quarterValue ?? 0)),
    redeemedThisQuarterCount: Number(row?.quarterCount ?? 0),
    redeemedThisYear: round2(Number(row?.yearValue ?? 0)),
    redeemedThisYearCount: Number(row?.yearCount ?? 0),
  };
}

export async function getDashboardExpiringSoon(
  ctx: Ctx,
  today?: string,
): Promise<DashboardExpiringSoon> {
  const todayStr = today ?? ctx.today;
  const expiring = await query(
    ctx,
    and(
      eq(benefitInstances.orderStatus, 'Coupon Received'),
      sql`${benefitInstances.soldFor} IS NULL`,
      sql`${benefitInstances.expiryDate} >= ${todayStr}`,
      sql`${benefitInstances.expiryDate} <= ${addDays(todayStr, EXPIRING_DAYS)}`,
    ),
  );
  const expiringVouchers = expiring.filter((it) => it.offerKind !== 'discount');
  expiringVouchers.sort(
    (a, b) =>
      (a.expiryDate ?? '').localeCompare(b.expiryDate ?? '') ||
      a.benefitName.localeCompare(b.benefitName),
  );
  return {
    expiringSoon: expiringVouchers,
    expiringWithinDays: EXPIRING_DAYS,
  };
}

export async function getDashboardLifetime(
  ctx: Ctx,
  today?: string,
): Promise<DashboardLifetime> {
  const todayStr = today ?? ctx.today;

  const redeemedBase = ctx.db
    .select({
      value: sql<string>`COALESCE(SUM(${effectiveValueSql}), 0)`,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(benefitInstances)
    .$dynamic();

  const missedBase = ctx.db
    .select({
      fromOverride: sql<boolean>`${benefitInstances.overrideId} IS NOT NULL`,
      vType: benefitCatalogVersions.benefitType,
      vProvider: benefitCatalogVersions.benefitProvider,
      vName: benefitCatalogVersions.exactBenefit,
      vOfferKind: benefitCatalogVersions.offerKind,
      oType: cardBenefitOverrides.benefitType,
      oProvider: cardBenefitOverrides.benefitProvider,
      oName: cardBenefitOverrides.exactBenefit,
      oOfferKind: cardBenefitOverrides.offerKind,
      cProvider: benefitOptions.provider,
      cName: benefitOptions.offerName,
      totalValue: sql<string>`COALESCE(SUM(${effectiveValueSql}), 0)`,
      totalCount: sql<number>`COUNT(*)::int`,
    })
    .from(benefitInstances)
    .$dynamic();

  const [[redeemedRow], missedGroups] = await Promise.all([
    withValuationJoins(redeemedBase, ctx.workspaceId).where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        eq(benefitInstances.orderStatus, 'Coupon Redeemed'),
      ),
    ),
    withValuationJoins(missedBase, ctx.workspaceId)
      .where(
        and(
          eq(benefitInstances.workspaceId, ctx.workspaceId),
          eq(benefitInstances.archived, false),
          eq(benefitInstances.orderStatus, 'Not Ordered'),
          sql`${benefitInstances.periodEnd} < ${todayStr}`,
        ),
      )
      .groupBy(
        sql`${benefitInstances.overrideId} IS NOT NULL`,
        benefitCatalogVersions.benefitType,
        benefitCatalogVersions.benefitProvider,
        benefitCatalogVersions.exactBenefit,
        benefitCatalogVersions.offerKind,
        cardBenefitOverrides.benefitType,
        cardBenefitOverrides.benefitProvider,
        cardBenefitOverrides.exactBenefit,
        cardBenefitOverrides.offerKind,
        benefitOptions.provider,
        benefitOptions.offerName,
      ),
  ]);

  let missedValue = 0;
  let missedCount = 0;
  for (const r of missedGroups as Array<{
    fromOverride: boolean;
    vType: string | null;
    vProvider: string | null;
    vName: string | null;
    vOfferKind: string | null;
    oType: string | null;
    oProvider: string | null;
    oName: string | null;
    oOfferKind: string | null;
    cProvider: string | null;
    cName: string | null;
    totalValue: string;
    totalCount: number;
  }>) {
    const chosen = !r.fromOverride && r.cName != null;
    const benefitName = (chosen ? r.cName : r.fromOverride ? r.oName : r.vName) ?? '';
    const benefitType = (r.fromOverride ? r.oType : r.vType) ?? '';
    const benefitProvider = (chosen ? r.cProvider : r.fromOverride ? r.oProvider : r.vProvider) ?? null;
    const storedKind = (r.fromOverride ? r.oOfferKind : r.vOfferKind) as OfferKind | null;
    if (resolveOfferKind(storedKind, benefitType, benefitProvider, benefitName) === 'discount') {
      continue;
    }
    missedValue += Number(r.totalValue ?? 0);
    missedCount += Number(r.totalCount ?? 0);
  }

  return {
    redeemedLifetime: round2(Number(redeemedRow?.value ?? 0)),
    redeemedLifetimeCount: Number(redeemedRow?.count ?? 0),
    missedOrderLifetime: round2(missedValue),
    missedOrderLifetimeCount: missedCount,
  };
}

export async function getDashboardSummary(
  ctx: Ctx,
  view: ViewedPeriod,
): Promise<DashboardSummary> {
  const [period, redeemed, expiring, lifetime] = await Promise.all([
    getDashboardPeriodSummary(ctx, view),
    getDashboardRedeemedValues(ctx, ctx.today),
    getDashboardExpiringSoon(ctx, ctx.today),
    getDashboardLifetime(ctx, ctx.today),
  ]);

  return {
    counts: period.counts,
    actionValues: period.actionValues,
    portalRefusedCount: period.portalRefusedCount,
    portalRefusedValue: period.portalRefusedValue,
    totalCount: period.totalCount,
    totalValue: period.totalValue,
    orderedValue: period.orderedValue,
    redeemedValue: period.redeemedValue,
    outstandingValue: period.outstandingValue,
    lapsedCount: period.lapsedCount,
    lapsedValue: period.lapsedValue,
    soldValue: period.soldValue,
    perHolder: period.perHolder,
    expiringSoon: expiring.expiringSoon,
    expiringWithinDays: expiring.expiringWithinDays,
    redeemedThisQuarter: redeemed.redeemedThisQuarter,
    redeemedThisQuarterCount: redeemed.redeemedThisQuarterCount,
    redeemedThisYear: redeemed.redeemedThisYear,
    redeemedThisYearCount: redeemed.redeemedThisYearCount,
    redeemedLifetime: lifetime.redeemedLifetime,
    redeemedLifetimeCount: lifetime.redeemedLifetimeCount,
    missedOrderLifetime: lifetime.missedOrderLifetime,
    missedOrderLifetimeCount: lifetime.missedOrderLifetimeCount,
    isDeskEmpty: period.isDeskEmpty,
  };
}
