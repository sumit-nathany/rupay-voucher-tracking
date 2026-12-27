import { and, eq, or, sql, type SQL } from 'drizzle-orm';
import { benefitInstances, cardTables, catalogTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { calendarQuarterForDate, type ViewedPeriod } from '@/lib/periods';
import { type OfferKind, resolveOfferKind } from './benefit-offer-kind';
import { ORDER_STATUSES, type OrderStatus } from './instances';
import { parse } from './workspace-errors';
import {
  addDaysIso,
  effectiveValueSql,
  periodClause,
  query,
  round2,
  sqlOfferIsDiscountExpr,
  viewSchema,
  withValuationJoins,
  type DashboardExpiringSoon,
  type DashboardLifetime,
  type DashboardPeriodSummary,
  type DashboardRedeemedValues,
  type DashboardSummary,
  type HolderProgress,
  type StatusCounts,
} from './instance-query-shared';

const { cardBenefitOverrides, cardHolders, cards } = cardTables;
const { benefitCatalogVersions, benefitOptions } = catalogTables;

const EXPIRING_DAYS = 30;

async function queryPeriodSummaryGroups(ctx: Ctx, where: SQL | undefined) {
  const isDiscountExpr = sqlOfferIsDiscountExpr();
  const lapsedExpr = sql<boolean>`(${benefitInstances.orderStatus} = 'Not Ordered' AND ${benefitInstances.periodEnd} < ${ctx.today})`;
  const soldExpr = sql<boolean>`(${benefitInstances.soldFor} IS NOT NULL)`;
  const couponExpiredExpr = sql<boolean>`(${benefitInstances.orderStatus} = 'Coupon Received' AND ${benefitInstances.soldFor} IS NULL AND ${benefitInstances.expiryDate} IS NOT NULL AND ${benefitInstances.expiryDate} < ${ctx.today})`;
  const hasPortalRefusalExpr = sql<boolean>`(${benefitInstances.portalRefusal} IS NOT NULL AND ${benefitInstances.portalRefusal} <> '')`;

  const inner = withValuationJoins(
    ctx.db
      .select({
        status: benefitInstances.orderStatus,
        holderId: cardHolders.id,
        holderName: cardHolders.name,
        isDiscount: sql<boolean>`${isDiscountExpr}`.as('is_discount'),
        lapsed: lapsedExpr.as('is_lapsed'),
        sold: soldExpr.as('is_sold'),
        couponExpired: couponExpiredExpr.as('is_coupon_expired'),
        hasPortalRefusal: hasPortalRefusalExpr.as('has_portal_refusal'),
        val: effectiveValueSql.as('eff_val'),
        soldFor: benefitInstances.soldFor,
      })
      .from(benefitInstances)
      .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)))
      .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)))
      .$dynamic(),
    ctx.workspaceId,
  )
    .where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false), where))
    .as('summary_rows');

  return ctx.db
    .select({
      status: inner.status,
      holderId: inner.holderId,
      holderName: inner.holderName,
      isDiscount: inner.isDiscount,
      lapsed: inner.lapsed,
      sold: inner.sold,
      couponExpired: inner.couponExpired,
      hasPortalRefusal: inner.hasPortalRefusal,
      cnt: sql<number>`count(*)::int`,
      valSum: sql<string>`coalesce(sum(${inner.val}), 0)`,
      soldSum: sql<string>`coalesce(sum(${inner.soldFor}), 0)`,
    })
    .from(inner)
    .groupBy(
      inner.holderId,
      inner.holderName,
      inner.status,
      inner.isDiscount,
      inner.lapsed,
      inner.sold,
      inner.couponExpired,
      inner.hasPortalRefusal,
    );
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
  const rows = await queryPeriodSummaryGroups(ctx, periodClause(v, ctx.today));

  const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as StatusCounts;
  const holders = new Map<string, HolderProgress>();
  let totalCount = 0, totalValue = 0, orderedValue = 0, redeemedValue = 0;
  let outstandingValue = 0, lapsedCount = 0, lapsedValue = 0, soldValue = 0;
  let expiredCouponCount = 0, expiredCouponValue = 0;
  let portalRefusedCount = 0, portalRefusedValue = 0;
  let needOrder = 0,
    needOrderCount = 0,
    awaitingCoupon = 0,
    awaitingCouponCount = 0,
    couponToUse = 0,
    couponToUseCount = 0;

  for (const r of rows) {
    const status = r.status as OrderStatus;
    const cnt = Number(r.cnt ?? 0);
    counts[status] += cnt;
    if (status === 'Skipped' || status === 'Withdrawn') continue;

    const val = Number(r.valSum ?? 0);
    const soldSum = Number(r.soldSum ?? 0);
    const lapsed = Boolean(r.lapsed);
    const sold = Boolean(r.sold);
    const couponExpired = Boolean(r.couponExpired);
    const hasPortalRefusal = Boolean(r.hasPortalRefusal);
    const voucherQueue = !r.isDiscount;

    totalCount += cnt;
    totalValue += val;
    // A portal refusal means the portal will not serve this benefit for this
    // card, so it is not something to order — it is counted separately. See
    // REQUIREMENTS.md §6 and RH#16.
    if (hasPortalRefusal) {
      portalRefusedCount += cnt;
      portalRefusedValue += val;
    }
    if (voucherQueue && status === 'Not Ordered' && !lapsed && !hasPortalRefusal) {
      needOrder += val;
      needOrderCount += cnt;
    }
    if (voucherQueue && status === 'Ordered but Coupon not received') {
      awaitingCoupon += val;
      awaitingCouponCount += cnt;
    }
    if (voucherQueue && status === 'Coupon Received' && !sold && !couponExpired) {
      couponToUse += val;
      couponToUseCount += cnt;
    }
    if (sold) soldValue += soldSum;
    if (status !== 'Not Ordered') orderedValue += val;
    if (status === 'Coupon Redeemed') redeemedValue += val;
    else if (!sold) outstandingValue += val;
    if (lapsed) {
      lapsedCount += cnt;
      lapsedValue += val;
    }
    if (couponExpired) {
      expiredCouponCount += cnt;
      expiredCouponValue += val;
    }
    const h =
      holders.get(r.holderId) ??
      { holderId: r.holderId, holderName: r.holderName, total: 0, redeemed: 0 };
    h.total += cnt;
    if (status === 'Coupon Redeemed') h.redeemed += cnt;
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
    expiredCouponCount,
    expiredCouponValue: round2(expiredCouponValue),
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
      sql`${benefitInstances.expiryDate} <= ${addDaysIso(todayStr, EXPIRING_DAYS)}`,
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
  for (const r of missedGroups) {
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
    expiredCouponCount: period.expiredCouponCount,
    expiredCouponValue: period.expiredCouponValue,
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
