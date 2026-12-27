import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { benefitInstances, cardTables, catalogTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { type OfferKind, resolveOfferKind } from './benefit-offer-kind';
import { num, withValuationJoins } from './instance-query-shared';

const { benefitValueOverrides, cardBenefitOverrides, cardHolders, cards } = cardTables;
const { benefitCatalogVersions, benefitOptions } = catalogTables;

/**
 * One unused (received, unsold) coupon ready to spend at a billing counter.
 * Ciphertext is never selected or returned here; callers reveal codes on demand
 * via `revealCode(ctx, id)`.
 */
export interface CouponListItem {
  id: string;
  /** Short merchant / provider label used for grouping and quick scanning. */
  merchant: string;
  benefitName: string;
  benefitType: string;
  value: number;
  expiryDate: string | null;
  /** Calendar days from `ctx.today` until `expiryDate` (negative if expired). */
  daysUntilExpiry: number | null;
  /** True when `expiryDate` is strictly before `ctx.today` (derived). */
  couponExpired: boolean;
  hasCode: boolean;
}

export interface UnusedCouponItem extends CouponListItem {
  offerKind: OfferKind;
  periodLabel: string;
  cardName: string;
  cardLastDigits: string | null;
  holderName: string;
}

const couponSelection = {
  id: benefitInstances.id,
  overrideId: benefitInstances.overrideId,
  expiryDate: benefitInstances.expiryDate,
  cashValue: benefitInstances.cashValue,
  hasCode: sql<boolean>`${benefitInstances.codeEncrypted} IS NOT NULL`,
  vType: benefitCatalogVersions.benefitType,
  vProvider: benefitCatalogVersions.benefitProvider,
  vName: benefitCatalogVersions.exactBenefit,
  vValue: benefitCatalogVersions.defaultCashValue,
  oType: cardBenefitOverrides.benefitType,
  oProvider: cardBenefitOverrides.benefitProvider,
  oName: cardBenefitOverrides.exactBenefit,
  oValue: cardBenefitOverrides.defaultCashValue,
  cProvider: benefitOptions.provider,
  cName: benefitOptions.offerName,
  cValue: benefitOptions.cashValue,
  bvoValue: benefitValueOverrides.customValue,
};

function unusedCouponQuery<T extends PgSelect>(ctx: Ctx, query: T) {
  return withValuationJoins(query, ctx.workspaceId)
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        eq(benefitInstances.orderStatus, 'Coupon Received'),
        isNull(benefitInstances.soldFor),
      ),
    )
    .orderBy(
      sql`${benefitInstances.expiryDate} ASC NULLS LAST`,
      sql`lower(coalesce(${benefitOptions.provider}, ${cardBenefitOverrides.benefitProvider}, ${benefitCatalogVersions.benefitProvider}, ${benefitOptions.offerName}, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit}, ''))`,
      asc(benefitInstances.id),
    );
}

function queryCouponList(ctx: Ctx) {
  // Composite foreign keys already guarantee a card and holder in the same workspace.
  return unusedCouponQuery(ctx, ctx.db.select(couponSelection).from(benefitInstances).$dynamic());
}

type CouponRow = Awaited<ReturnType<typeof queryCouponList>>[number];

function diffDaysIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function summarizeCoupon(r: CouponRow, today: string) {
  const fromOverride = r.overrideId != null;
  const chosen = !fromOverride && r.cName != null;
  const catalogDefaultValue = chosen
    ? (num(r.cValue) ?? num(r.vValue))
    : num(fromOverride ? r.oValue : r.vValue);
  const customDefaultValue = num(r.bvoValue);
  const value = num(r.cashValue) ?? customDefaultValue ?? catalogDefaultValue ?? 0;
  const benefitName = (chosen ? r.cName : fromOverride ? r.oName : r.vName) ?? '';
  const benefitType = (fromOverride ? r.oType : r.vType) ?? '';
  const provider = (chosen ? r.cProvider : fromOverride ? r.oProvider : r.vProvider) ?? null;
  const merchant = (provider && provider.trim()) || benefitName || 'Voucher';
  const daysUntilExpiry = r.expiryDate ? diffDaysIso(today, r.expiryDate) : null;

  const item: CouponListItem = {
    id: r.id,
    merchant,
    benefitName,
    benefitType,
    value,
    expiryDate: r.expiryDate,
    daysUntilExpiry,
    couponExpired: daysUntilExpiry != null && daysUntilExpiry < 0,
    hasCode: Boolean(r.hasCode),
  };
  return { item, provider };
}

/** Lists the fields the Coupons page needs for unused coupons. */
export async function listCouponItems(ctx: Ctx): Promise<CouponListItem[]> {
  const rows = await queryCouponList(ctx);
  return rows.map((r) => summarizeCoupon(r, ctx.today).item);
}

/**
 * Lists all unused coupons (`Coupon Received`, not sold, not archived) across
 * every period for the caller's workspace, soonest-expiring first.
 */
export async function listUnusedCoupons(ctx: Ctx): Promise<UnusedCouponItem[]> {
  const rows = await unusedCouponQuery(
    ctx,
    ctx.db
      .select({
        ...couponSelection,
        periodLabel: benefitInstances.periodLabel,
        vOfferKind: benefitCatalogVersions.offerKind,
        oOfferKind: cardBenefitOverrides.offerKind,
        cardName: cards.displayName,
        cardLastDigits: cards.lastDigits,
        holderName: cardHolders.name,
      })
      .from(benefitInstances)
      .innerJoin(
        cards,
        and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
      )
      .innerJoin(
        cardHolders,
        and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)),
      )
      .$dynamic(),
  );

  return rows.map((r) => {
    const { item, provider } = summarizeCoupon(r, ctx.today);
    const storedKind = (r.overrideId != null ? r.oOfferKind : r.vOfferKind) as OfferKind | null;
    return {
      ...item,
      offerKind: resolveOfferKind(storedKind, item.benefitType, provider, item.benefitName),
      periodLabel: r.periodLabel,
      cardName: r.cardName,
      cardLastDigits: r.cardLastDigits,
      holderName: r.holderName,
    };
  });
}
