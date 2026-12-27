import { and, desc, eq } from 'drizzle-orm';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
} from '@/db/tables';
import type { Ctx } from '@/lib/context';
import type { AttemptView } from './automation-types';

const { orderingRules, portalAccounts, portalOrderAttempts } = automationTables;
const { cardBenefitOverrides, cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefitOptions } = catalogTables;

const nonBlank = (s: string | null | undefined): string | null => {
  const trimmed = s?.trim();
  return trimmed ? trimmed : null;
};

export async function listAutomationAttempts(ctx: Ctx, limit = 50): Promise<AttemptView[]> {
  const rows = await ctx.db
    .select({
      id: portalOrderAttempts.id,
      workspaceId: portalOrderAttempts.workspaceId,
      portalAccountId: portalOrderAttempts.portalAccountId,
      portalAccountLabel: portalAccounts.label,
      ruleId: portalOrderAttempts.ruleId,
      ruleName: orderingRules.name,
      instanceId: portalOrderAttempts.instanceId,
      benefitType: benefitCatalogVersions.benefitType,
      benefitProvider: benefitCatalogVersions.benefitProvider,
      exactBenefit: benefitCatalogVersions.exactBenefit,
      optionProvider: benefitOptions.provider,
      optionOfferName: benefitOptions.offerName,
      overrideId: benefitInstances.overrideId,
      overrideBenefitType: cardBenefitOverrides.benefitType,
      overrideBenefitProvider: cardBenefitOverrides.benefitProvider,
      overrideExactBenefit: cardBenefitOverrides.exactBenefit,
      cardName: bankCardTypes.displayName,
      cardLast4: cards.lastDigits,
      holderName: cardHolders.name,
      state: portalOrderAttempts.state,
      reservedAt: portalOrderAttempts.reservedAt,
      submissionStartedAt: portalOrderAttempts.submissionStartedAt,
      finishedAt: portalOrderAttempts.finishedAt,
      bookingReference: portalOrderAttempts.bookingReference,
      failureCode: portalOrderAttempts.failureCode,
    })
    .from(portalOrderAttempts)
    .innerJoin(portalAccounts, eq(portalOrderAttempts.portalAccountId, portalAccounts.id))
    .leftJoin(orderingRules, eq(portalOrderAttempts.ruleId, orderingRules.id))
    .innerJoin(benefitInstances, eq(portalOrderAttempts.instanceId, benefitInstances.id))
    .innerJoin(cards, eq(benefitInstances.cardId, cards.id))
    .innerJoin(bankCardTypes, eq(cards.bankCardTypeId, bankCardTypes.id))
    .innerJoin(cardHolders, eq(cards.holderId, cardHolders.id))
    .leftJoin(benefitCatalogVersions, eq(benefitInstances.generatedFromVersion, benefitCatalogVersions.id))
    .leftJoin(benefitOptions, eq(benefitInstances.chosenOptionId, benefitOptions.id))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(benefitInstances.overrideId, cardBenefitOverrides.id),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(eq(portalOrderAttempts.workspaceId, ctx.workspaceId))
    .orderBy(desc(portalOrderAttempts.reservedAt))
    .limit(limit);

  return rows.map((r) => {
    const isOverride = r.overrideId !== null;
    const optionName = !isOverride ? nonBlank(r.optionOfferName) : null;
    const benefitType =
      (isOverride ? nonBlank(r.overrideBenefitType) : null) ??
      nonBlank(r.benefitType) ??
      'Custom Benefit';
    const benefitProvider = isOverride
      ? nonBlank(r.overrideBenefitProvider) ?? nonBlank(r.benefitProvider)
      : optionName
        ? nonBlank(r.optionProvider) ?? nonBlank(r.benefitProvider)
        : nonBlank(r.benefitProvider);
    const exactBenefit =
      (isOverride
        ? nonBlank(r.overrideExactBenefit) ?? nonBlank(r.exactBenefit)
        : optionName ?? nonBlank(r.exactBenefit)) ?? benefitType;

    return {
      id: r.id,
      workspaceId: r.workspaceId,
      portalAccountId: r.portalAccountId,
      portalAccountLabel: r.portalAccountLabel,
      ruleId: r.ruleId,
      ruleName: r.ruleName,
      instanceId: r.instanceId,
      benefitType,
      benefitProvider,
      exactBenefit,
      cardName: r.cardName,
      cardLast4: r.cardLast4,
      holderName: r.holderName,
      state: r.state as AttemptView['state'],
      reservedAt: r.reservedAt.toISOString(),
      submissionStartedAt: r.submissionStartedAt ? r.submissionStartedAt.toISOString() : null,
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      bookingReference: r.bookingReference,
      failureCode: r.failureCode,
    };
  });
}
