import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { benefitInstances, cardTables, catalogTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { decryptCode } from '@/lib/crypto';
import { type OfferKind, resolveOfferKind } from './benefit-offer-kind';
import { num, withValuationJoins } from './instance-query-shared';

const { benefitValueOverrides, cardBenefitOverrides, cardHolders, cards } = cardTables;
const { benefitCatalogVersions, benefitOptions } = catalogTables;

/**
 * One unused (received, unsold) coupon ready to spend at a billing counter.
 * Codes are decrypted server-side so the page renders them immediately without
 * an extra reveal click. Never log this object or expose ciphertext in errors.
 */
export interface UnusedCouponItem {
  id: string;
  /** Short merchant / provider label used for grouping and quick scanning. */
  merchant: string;
  benefitName: string;
  benefitType: string;
  offerKind: OfferKind;
  value: number;
  expiryDate: string | null;
  /** Calendar days from `ctx.today` until `expiryDate` (negative if expired). */
  daysUntilExpiry: number | null;
  periodLabel: string;
  cardName: string;
  cardLastDigits: string | null;
  holderName: string;
  hasCode: boolean;
  /** Decrypted full code when `hasCode && !codeError`. */
  code: string | null;
  /** Set when the decrypted code is exactly two whitespace-separated tokens. */
  number: string | null;
  pin: string | null;
  /** True when a code exists in the DB but could not be decrypted. */
  codeError: boolean;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Lists all unused coupons (`Coupon Received`, not sold, not archived) across
 * every period for the caller's workspace, soonest-expiring first.
 */
export async function listUnusedCoupons(ctx: Ctx): Promise<UnusedCouponItem[]> {
  const rows = await withValuationJoins(
    ctx.db
      .select({
        id: benefitInstances.id,
        overrideId: benefitInstances.overrideId,
        periodLabel: benefitInstances.periodLabel,
        expiryDate: benefitInstances.expiryDate,
        cashValue: benefitInstances.cashValue,
        codeEncrypted: benefitInstances.codeEncrypted,
        vType: benefitCatalogVersions.benefitType,
        vProvider: benefitCatalogVersions.benefitProvider,
        vName: benefitCatalogVersions.exactBenefit,
        vValue: benefitCatalogVersions.defaultCashValue,
        vOfferKind: benefitCatalogVersions.offerKind,
        oType: cardBenefitOverrides.benefitType,
        oProvider: cardBenefitOverrides.benefitProvider,
        oName: cardBenefitOverrides.exactBenefit,
        oValue: cardBenefitOverrides.defaultCashValue,
        oOfferKind: cardBenefitOverrides.offerKind,
        cProvider: benefitOptions.provider,
        cName: benefitOptions.offerName,
        cValue: benefitOptions.cashValue,
        bvoValue: benefitValueOverrides.customValue,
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
    ctx.workspaceId,
  )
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

  return rows.map((r) => {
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
    const storedKind = (fromOverride ? r.oOfferKind : r.vOfferKind) as OfferKind | null;
    const offerKind = resolveOfferKind(storedKind, benefitType, provider, benefitName);

    let code: string | null = null;
    let number: string | null = null;
    let pin: string | null = null;
    let codeError = false;
    const hasCode = r.codeEncrypted != null;

    if (r.codeEncrypted != null) {
      try {
        const decrypted = decryptCode(r.codeEncrypted, r.id);
        code = decrypted;
        const tokens = decrypted.split(/\s+/).filter(Boolean);
        if (tokens.length === 2) {
          number = tokens[0];
          pin = tokens[1];
        }
      } catch {
        // Never leak ciphertext, plaintext, or crypto internals.
        codeError = true;
      }
    }

    return {
      id: r.id,
      merchant,
      benefitName,
      benefitType,
      offerKind,
      value,
      expiryDate: r.expiryDate,
      daysUntilExpiry: r.expiryDate ? diffDaysIso(ctx.today, r.expiryDate) : null,
      periodLabel: r.periodLabel,
      cardName: r.cardName,
      cardLastDigits: r.cardLastDigits,
      holderName: r.holderName,
      hasCode,
      code,
      number,
      pin,
      codeError,
    };
  });
}
