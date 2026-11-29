import { and, eq, inArray, isNull } from 'drizzle-orm';
import { cardTables, catalogTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { benefitOptionLabel } from './benefit-label';
import { formatCardLabel } from './card-label';

const { benefitCatalogVersions, benefits } = catalogTables;
const { cardBenefitOverrides, cardHolders, cards } = cardTables;

export interface RedundantOverrideMatch {
  overrideId: string;
  cardId: string;
  cardLabel: string;
  overrideLabel: string;
  matchedCatalogLabel: string;
  reason: string;
}

function normalizeWords(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function normalizeCompact(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Pure fuzzy comparator checking whether an active workspace `add` override
 * closely overlaps with an active catalog benefit on the same bank card type.
 * Strictly advisory: never alters instance generation or automation.
 */
export function isFuzzyBenefitMatch(
  override: { benefitType: string; benefitProvider: string | null; exactBenefit: string },
  catalog: { benefitType: string; benefitProvider: string | null; exactBenefit: string },
): boolean {
  const oLabel = benefitOptionLabel(override.benefitType, override.benefitProvider, override.exactBenefit);
  const cLabel = benefitOptionLabel(catalog.benefitType, catalog.benefitProvider, catalog.exactBenefit);

  const oExact = normalizeCompact(override.exactBenefit);
  const cExact = normalizeCompact(catalog.exactBenefit);
  if (oExact.length >= 4 && cExact.length >= 4 && (oExact === cExact || oExact.includes(cExact) || cExact.includes(oExact))) {
    return true;
  }

  const oProv = normalizeCompact(override.benefitProvider ?? '');
  const cProv = normalizeCompact(catalog.benefitProvider ?? '');
  const oType = normalizeCompact(override.benefitType);
  const cType = normalizeCompact(catalog.benefitType);
  if (oProv.length >= 3 && oProv === cProv && oType === cType) {
    return true;
  }

  const oWords = new Set(normalizeWords(oLabel));
  const cWords = new Set(normalizeWords(cLabel));
  if (oWords.size === 0 || cWords.size === 0) return false;
  let intersection = 0;
  for (const w of oWords) {
    if (cWords.has(w)) intersection += 1;
  }
  const union = oWords.size + cWords.size - intersection;
  return union > 0 && intersection / union >= 0.5;
}

export async function findRedundantAddOverrides(ctx: Ctx): Promise<RedundantOverrideMatch[]> {
  const activeAdds = await ctx.db
    .select({
      overrideId: cardBenefitOverrides.id,
      cardId: cards.id,
      cardName: cards.displayName,
      cardLastDigits: cards.lastDigits,
      holderName: cardHolders.name,
      bankCardTypeId: cards.bankCardTypeId,
      benefitType: cardBenefitOverrides.benefitType,
      benefitProvider: cardBenefitOverrides.benefitProvider,
      exactBenefit: cardBenefitOverrides.exactBenefit,
    })
    .from(cardBenefitOverrides)
    .innerJoin(cards, and(eq(cards.id, cardBenefitOverrides.cardId), eq(cards.workspaceId, ctx.workspaceId)))
    .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)))
    .where(
      and(
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
        eq(cardBenefitOverrides.kind, 'add'),
        eq(cardBenefitOverrides.active, true),
      ),
    );

  if (activeAdds.length === 0) return [];

  const typeIds = Array.from(new Set(activeAdds.map((a) => a.bankCardTypeId)));
  const catalogRows = await ctx.db
    .select({
      bankCardTypeId: benefits.bankCardTypeId,
      benefitType: benefitCatalogVersions.benefitType,
      benefitProvider: benefitCatalogVersions.benefitProvider,
      exactBenefit: benefitCatalogVersions.exactBenefit,
    })
    .from(benefitCatalogVersions)
    .innerJoin(benefits, eq(benefits.id, benefitCatalogVersions.benefitId))
    .where(
      and(
        inArray(benefits.bankCardTypeId, typeIds),
        isNull(benefitCatalogVersions.effectiveTo),
      ),
    );

  const catalogByType = new Map<string, typeof catalogRows>();
  for (const row of catalogRows) {
    const list = catalogByType.get(row.bankCardTypeId) ?? [];
    list.push(row);
    catalogByType.set(row.bankCardTypeId, list);
  }

  const matches: RedundantOverrideMatch[] = [];
  for (const add of activeAdds) {
    if (!add.benefitType || !add.exactBenefit) continue;
    const candidates = catalogByType.get(add.bankCardTypeId) ?? [];
    const matched = candidates.find((c) =>
      isFuzzyBenefitMatch(
        { benefitType: add.benefitType!, benefitProvider: add.benefitProvider, exactBenefit: add.exactBenefit! },
        c,
      ),
    );
    if (!matched) continue;

function formatComparisonLabel(
  benefitType: string,
  benefitProvider: string | null,
  exactBenefit: string,
): string {
  const base = benefitOptionLabel(benefitType, benefitProvider, exactBenefit);
  if (exactBenefit && !base.toLowerCase().includes(exactBenefit.toLowerCase())) {
    return `${base} — ${exactBenefit}`;
  }
  return base;
}

    matches.push({
      overrideId: add.overrideId,
      cardId: add.cardId,
      cardLabel: formatCardLabel({
        holderName: add.holderName,
        cardName: add.cardName,
        lastDigits: add.cardLastDigits,
      }),
      overrideLabel: formatComparisonLabel(add.benefitType, add.benefitProvider, add.exactBenefit),
      matchedCatalogLabel: formatComparisonLabel(matched.benefitType, matched.benefitProvider, matched.exactBenefit),
      reason: 'Shared catalog now includes a matching benefit for this card type.',
    });
  }

  return matches;
}
