import { and, asc, desc, eq, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { benefitInstances, cardTables, catalogTables, portalAccounts } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { expandViewedPeriod, type ViewedPeriod } from '@/lib/periods';
import { type OfferKind, resolveOfferKind } from './benefit-offer-kind';
import { ORDER_STATUSES, type OrderStatus } from './instances';
import type { PortalRefusalCode, PortalRefusalSource } from './portal-refusal';

const { benefitValueOverrides, cardBenefitOverrides, cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefitOptions } = catalogTables;

// Read queries for the Dashboard / Benefits list (PLAN.md Phase 4a). Every query
// is scoped by ctx.workspaceId on instances, cards and holders; no input carries
// a workspace id (strict schemas reject one). "Today" is always ctx.today.
// codeEncrypted is never selected: callers get hasCode only.

export const uuid = z.string().uuid();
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

export const filterSchema = z.strictObject({
  view: viewSchema,
  holderId: uuid.optional(),
  holderIds: z.array(uuid).max(50).optional(),
  cardId: uuid.optional(),
  cardIds: z.array(uuid).max(50).optional(),
  portalAccountId: uuid.optional(),
  portalAccountIds: z.array(uuid).max(50).optional(),
  /** Catalog `benefit_id` or card-override id — matches either column on instances. */
  benefitId: uuid.optional(),
  category: z.string().trim().max(100).optional(),
  categories: z.array(z.string().trim().max(100)).max(50).optional(),
  merchant: z.string().trim().max(100).optional(),
  merchants: z.array(z.string().trim().max(100)).max(50).optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  statuses: z.array(z.enum(ORDER_STATUSES)).max(20).optional(),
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
  /** True when status is Coupon Received, unsold, and expiry_date < ctx.today (derived). */
  couponExpired: boolean;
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
  /** Coupon Received, unsold, expiry_date < ctx.today (derived). */
  expiredCouponCount: number;
  expiredCouponValue: number;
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
  /** Coupon Received, unsold, expiry_date < ctx.today (derived). */
  expiredCouponCount: number;
  expiredCouponValue: number;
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
  holderIds?: string[];
  cardId?: string;
  cardIds?: string[];
  portalAccountId?: string;
  portalAccountIds?: string[];
  benefitId?: string;
  category?: string;
  categories?: string[];
  merchant?: string;
  merchants?: string[];
  status?: OrderStatus;
  statuses?: OrderStatus[];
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

export interface BenefitFilterOption {
  id: string;
  label: string;
}

export interface CategoryFilterOption {
  id: string;
  label: string;
}

export interface MerchantFilterOption {
  id: string;
  label: string;
}

export interface InstanceFilterOptions {
  categories: CategoryFilterOption[];
  merchants: MerchantFilterOption[];
  benefits: BenefitFilterOption[];
}

// ── shared internals ────────────────────────────────────────────────────────

export const num = (s: string | null): number | null => (s == null ? null : Number(s));
export const round2 = (n: number) => Math.round(n * 100) / 100;

export function addDaysIso(isoDateStr: string, deltaDays: number): string {
  const d = new Date(`${isoDateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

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
  cardId: cards.id,
  cardName: cards.displayName,
  cardLastDigits: cards.lastDigits,
  cardTypeName: bankCardTypes.displayName,
  portalAccountId: benefitInstances.portalAccountId,
  portalAccountLabel: portalAccounts.label,
  holderId: cardHolders.id,
  holderName: cardHolders.name,
};

type SelRow = Awaited<ReturnType<typeof buildInstanceSelectQuery>>[number];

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
  const soldFor = num(r.soldFor);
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
    couponExpired:
      status === 'Coupon Received' &&
      soldFor == null &&
      r.expiryDate != null &&
      r.expiryDate < todayStr,
    cashValue,
    defaultCashValue,
    customDefaultValue,
    catalogDefaultValue,
    value: cashValue ?? defaultCashValue ?? 0,
    soldFor,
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

export function sqlOfferIsDiscountExpr(
  overrideIdCol: AnyColumn | SQL = benefitInstances.overrideId,
): SQL {
  const effType = sql`case
    when ${overrideIdCol} is not null then coalesce(${cardBenefitOverrides.benefitType}, '')
    else coalesce(${benefitCatalogVersions.benefitType}, '')
  end`;
  const effProvider = sql`case
    when ${overrideIdCol} is not null then coalesce(${cardBenefitOverrides.benefitProvider}, '')
    when ${benefitOptions.offerName} is not null then coalesce(${benefitOptions.provider}, '')
    else coalesce(${benefitCatalogVersions.benefitProvider}, '')
  end`;
  const effName = sql`case
    when ${overrideIdCol} is not null then coalesce(${cardBenefitOverrides.exactBenefit}, '')
    when ${benefitOptions.offerName} is not null then ${benefitOptions.offerName}
    else coalesce(${benefitCatalogVersions.exactBenefit}, '')
  end`;
  const hay = sql`lower(${effProvider} || ' ' || ${effName} || ' ' || ${effType})`;
  const stored = sql`case when ${overrideIdCol} is not null then ${cardBenefitOverrides.offerKind} else ${benefitCatalogVersions.offerKind} end`;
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

  // Always wrap in coalesce(..., false) so SQL 3-valued NULL logic never drops
  // rows with offer_kind IS NULL under NOT (isDiscount).
  return sql`coalesce(not ${isCab} and (${isGolf} or ${stored} = 'discount' or (${stored} is null and ${isInferredDiscount})), false)`;
}

export const effectiveValueSql = sql<string>`COALESCE(
  ${benefitInstances.cashValue},
  ${benefitValueOverrides.customValue},
  CASE
    WHEN ${benefitInstances.overrideId} IS NOT NULL THEN ${cardBenefitOverrides.defaultCashValue}
    WHEN ${benefitOptions.offerName} IS NOT NULL THEN COALESCE(${benefitOptions.cashValue}, ${benefitCatalogVersions.defaultCashValue})
    ELSE ${benefitCatalogVersions.defaultCashValue}
  END,
  0
)`;

function withBaseValuationJoins<T extends PgSelect>(qb: T, workspaceId: string) {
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
    );
}

export function withValuationJoins<T extends PgSelect>(qb: T, workspaceId: string) {
  return withBaseValuationJoins(qb, workspaceId).leftJoin(
    benefitValueOverrides,
    and(
      eq(benefitValueOverrides.workspaceId, workspaceId),
      sql`lower(trim(${benefitValueOverrides.benefitName})) = lower(trim(coalesce(${benefitOptions.offerName}, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit})))`,
    ),
  );
}

function buildBaseQueryJoins<T extends PgSelect>(qb: T, workspaceId: string) {
  return withBaseValuationJoins(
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

function listOverrideValue(ctx: Ctx, benefitName: SQL): SQL<string | null> {
  // The raw-name unique constraint allows case variants. Prefer the most
  // recently edited match and break ties by ID so each instance has one value.
  const match = ctx.db
    .select({ value: benefitValueOverrides.customValue })
    .from(benefitValueOverrides)
    .where(and(
      eq(benefitValueOverrides.workspaceId, ctx.workspaceId),
      sql`lower(trim(${benefitValueOverrides.benefitName})) = lower(trim(${benefitName}))`,
    ))
    .orderBy(
      desc(sql`coalesce(${benefitValueOverrides.updatedAt}, ${benefitValueOverrides.createdAt})`),
      asc(benefitValueOverrides.id),
    )
    .limit(1);
  return sql<string | null>`(${match})`;
}

function buildInstanceSelectQuery(ctx: Ctx, where: SQL | undefined) {
  return buildBaseQueryJoins(
    ctx.db.select({
      ...selection,
      bvoValue: listOverrideValue(ctx, sql`coalesce(${benefitOptions.offerName}, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit})`),
    }).from(benefitInstances).$dynamic(),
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
}

export async function queryWithTotal(
  ctx: Ctx,
  where: SQL | undefined,
  opts: { limit: number; offset: number },
): Promise<{ items: InstanceListItem[]; total: number }> {
  // Look up valuation overrides only for rows selected by LIMIT/OFFSET.
  const paged = ctx.db.$with('paged').as(
    buildBaseQueryJoins(
      ctx.db
        .select({
          id: sql<string>`${benefitInstances.id}`.as('instance_id'),
          benefitId: sql<string | null>`${benefitInstances.benefitId}`.as('inst_benefit_id'),
          overrideId: sql<string | null>`${benefitInstances.overrideId}`.as('override_id'),
          generatedFromVersion: sql<string | null>`${benefitInstances.generatedFromVersion}`.as('generated_from_version'),
          chosenOptionId: sql<string | null>`${benefitInstances.chosenOptionId}`.as('chosen_option_id'),
          status: sql<string>`${benefitInstances.orderStatus}`.as('order_status'),
          periodStart: sql<string>`${benefitInstances.periodStart}`.as('period_start'),
          periodEnd: sql<string>`${benefitInstances.periodEnd}`.as('period_end'),
          periodLabel: sql<string>`${benefitInstances.periodLabel}`.as('period_label'),
          instanceNumber: sql<number>`${benefitInstances.instanceNumber}`.as('instance_number'),
          orderDeadline: sql<string>`${benefitInstances.orderDeadline}`.as('order_deadline'),
          orderDate: sql<string | null>`${benefitInstances.orderDate}`.as('order_date'),
          expiryDate: sql<string | null>`${benefitInstances.expiryDate}`.as('expiry_date'),
          cashValue: sql<string | null>`${benefitInstances.cashValue}`.as('cash_value'),
          soldFor: sql<string | null>`${benefitInstances.soldFor}`.as('sold_for'),
          rupayBookingId: sql<string | null>`${benefitInstances.rupayBookingId}`.as('rupay_booking_id'),
          comments: sql<string | null>`${benefitInstances.comments}`.as('comments'),
          pRefusal: sql<string | null>`${benefitInstances.portalRefusal}`.as('p_refusal'),
          pRefusalSource: sql<string | null>`${benefitInstances.portalRefusalSource}`.as('p_refusal_source'),
          pRefusalDetail: sql<string | null>`${benefitInstances.portalRefusalDetail}`.as('p_refusal_detail'),
          pRefusalAt: sql`${benefitInstances.portalRefusalAt}`.mapWith(benefitInstances.portalRefusalAt).as('p_refusal_at'),
          hasCode: sql<boolean>`${benefitInstances.codeEncrypted} IS NOT NULL`.as('has_code'),
          vType: sql<string | null>`${benefitCatalogVersions.benefitType}`.as('v_type'),
          vProvider: sql<string | null>`${benefitCatalogVersions.benefitProvider}`.as('v_provider'),
          vName: sql<string | null>`${benefitCatalogVersions.exactBenefit}`.as('v_name'),
          vFreq: sql<string | null>`${benefitCatalogVersions.frequency}`.as('v_freq'),
          vValue: sql<string | null>`${benefitCatalogVersions.defaultCashValue}`.as('v_value'),
          vOfferKind: sql<string | null>`${benefitCatalogVersions.offerKind}`.as('v_offer_kind'),
          oType: sql<string | null>`${cardBenefitOverrides.benefitType}`.as('o_type'),
          oProvider: sql<string | null>`${cardBenefitOverrides.benefitProvider}`.as('o_provider'),
          oName: sql<string | null>`${cardBenefitOverrides.exactBenefit}`.as('o_name'),
          oFreq: sql<string | null>`${cardBenefitOverrides.frequency}`.as('o_freq'),
          oValue: sql<string | null>`${cardBenefitOverrides.defaultCashValue}`.as('o_value'),
          oOfferKind: sql<string | null>`${cardBenefitOverrides.offerKind}`.as('o_offer_kind'),
          cProvider: sql<string | null>`${benefitOptions.provider}`.as('c_provider'),
          cName: sql<string | null>`${benefitOptions.offerName}`.as('c_name'),
          cValue: sql<string | null>`${benefitOptions.cashValue}`.as('c_value'),
          cardId: sql<string>`${cards.id}`.as('card_id'),
          cardName: sql<string>`${cards.displayName}`.as('card_name'),
          cardLastDigits: sql<string>`${cards.lastDigits}`.as('card_last_digits'),
          cardTypeName: sql<string>`${bankCardTypes.displayName}`.as('card_type_name'),
          portalAccountId: sql<string | null>`${benefitInstances.portalAccountId}`.as('portal_account_id'),
          portalAccountLabel: sql<string | null>`${portalAccounts.label}`.as('portal_account_label'),
          holderId: sql<string>`${cardHolders.id}`.as('holder_id'),
          holderName: sql<string>`${cardHolders.name}`.as('holder_name'),
          totalCount: sql<number>`count(*) over()::int`.as('total_count'),
        })
        .from(benefitInstances)
        .$dynamic(),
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
      )
      .limit(opts.limit)
      .offset(opts.offset),
  );

  const rows = await ctx.db
    .with(paged)
    .select({
      id: paged.id,
      benefitId: paged.benefitId,
      overrideId: paged.overrideId,
      generatedFromVersion: paged.generatedFromVersion,
      chosenOptionId: paged.chosenOptionId,
      status: paged.status,
      periodStart: paged.periodStart,
      periodEnd: paged.periodEnd,
      periodLabel: paged.periodLabel,
      instanceNumber: paged.instanceNumber,
      orderDeadline: paged.orderDeadline,
      orderDate: paged.orderDate,
      expiryDate: paged.expiryDate,
      cashValue: paged.cashValue,
      soldFor: paged.soldFor,
      rupayBookingId: paged.rupayBookingId,
      comments: paged.comments,
      pRefusal: paged.pRefusal,
      pRefusalSource: paged.pRefusalSource,
      pRefusalDetail: paged.pRefusalDetail,
      pRefusalAt: paged.pRefusalAt,
      hasCode: paged.hasCode,
      vType: paged.vType,
      vProvider: paged.vProvider,
      vName: paged.vName,
      vFreq: paged.vFreq,
      vValue: paged.vValue,
      vOfferKind: paged.vOfferKind,
      oType: paged.oType,
      oProvider: paged.oProvider,
      oName: paged.oName,
      oFreq: paged.oFreq,
      oValue: paged.oValue,
      oOfferKind: paged.oOfferKind,
      cProvider: paged.cProvider,
      cName: paged.cName,
      cValue: paged.cValue,
      bvoValue: listOverrideValue(ctx, sql`coalesce(${paged.cName}, ${paged.oName}, ${paged.vName})`),
      cardId: paged.cardId,
      cardName: paged.cardName,
      cardLastDigits: paged.cardLastDigits,
      cardTypeName: paged.cardTypeName,
      portalAccountId: paged.portalAccountId,
      portalAccountLabel: paged.portalAccountLabel,
      holderId: paged.holderId,
      holderName: paged.holderName,
      totalCount: paged.totalCount,
    })
    .from(paged)
    .orderBy(
      asc(paged.periodEnd),
      sql`lower(coalesce(${paged.vType}, ${paged.oType}, ''))`,
      sql`lower(coalesce(${paged.vName}, ${paged.oName}))`,
      asc(paged.holderName),
      asc(paged.cardName),
      asc(paged.instanceNumber),
      asc(paged.id),
    );

  return {
    items: rows.map((r) => toItem(r, ctx.today)),
    total: rows.length > 0 ? Number(rows[0].totalCount) : 0,
  };
}

export async function query(
  ctx: Ctx,
  where: SQL | undefined,
  opts?: { limit?: number; offset?: number },
): Promise<InstanceListItem[]> {
  const baseQuery = buildInstanceSelectQuery(ctx, where);

  const paged =
    opts?.limit !== undefined && opts?.offset !== undefined
      ? baseQuery.limit(opts.limit).offset(opts.offset)
      : opts?.limit !== undefined
        ? baseQuery.limit(opts.limit)
        : opts?.offset !== undefined
          ? baseQuery.offset(opts.offset)
          : baseQuery;

  const rows = await paged;
  return rows.map((r) => toItem(r, ctx.today));
}

export function periodClause(view: ViewedPeriod, todayStr: string): SQL {
  // Same set ensureInstances generates for this view: the viewed period plus
  // nested/containing periods. Period ranges are unique per grain, so
  // (start,end) pairs identify them.
  const pairs = expandViewedPeriod(view, todayStr).map((p) =>
    and(eq(benefitInstances.periodStart, p.start), eq(benefitInstances.periodEnd, p.end)),
  );
  return or(...pairs)!;
}
