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

interface BenefitMatchInput {
  benefitType: string;
  benefitProvider: string | null;
  exactBenefit: string;
}

interface NormalizedBenefit {
  exact: string;
  prov: string;
  type: string;
  words: Set<string>;
}

function normalizeBenefit(b: BenefitMatchInput): NormalizedBenefit {
  const label = benefitOptionLabel(b.benefitType, b.benefitProvider, b.exactBenefit);
  return {
    exact: normalizeCompact(b.exactBenefit),
    prov: normalizeCompact(b.benefitProvider ?? ''),
    type: normalizeCompact(b.benefitType),
    words: new Set(normalizeWords(label)),
  };
}

function isNormalizedBenefitMatch(o: NormalizedBenefit, c: NormalizedBenefit): boolean {
  if (o.exact.length >= 4 && c.exact.length >= 4 && (o.exact === c.exact || o.exact.includes(c.exact) || c.exact.includes(o.exact))) {
    return true;
  }

  if (o.prov.length >= 3 && o.prov === c.prov && o.type === c.type) {
    return true;
  }

  if (o.words.size === 0 || c.words.size === 0) return false;
  let intersection = 0;
  for (const w of o.words) {
    if (c.words.has(w)) intersection += 1;
  }
  const union = o.words.size + c.words.size - intersection;
  return union > 0 && intersection / union >= 0.5;
}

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

/**
 * Pure fuzzy comparator checking whether an active workspace `add` override
 * closely overlaps with an active catalog benefit on the same bank card type.
 * Strictly advisory: never alters instance generation or automation.
 */
export function isFuzzyBenefitMatch(
  override: BenefitMatchInput,
  catalog: BenefitMatchInput,
): boolean {
  return isNormalizedBenefitMatch(normalizeBenefit(override), normalizeBenefit(catalog));
}

export async function findRedundantAddOverrides(ctx: Ctx): Promise<RedundantOverrideMatch[]> {
  const activeTypeIdsSubquery = ctx.db
    .selectDistinct({ bankCardTypeId: cards.bankCardTypeId })
    .from(cardBenefitOverrides)
    .innerJoin(cards, and(eq(cards.id, cardBenefitOverrides.cardId), eq(cards.workspaceId, ctx.workspaceId)))
    .where(
      and(
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
        eq(cardBenefitOverrides.kind, 'add'),
        eq(cardBenefitOverrides.active, true),
      ),
    );

  const [activeAdds, catalogRows] = await Promise.all([
    ctx.db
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
      ),
    ctx.db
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
          inArray(benefits.bankCardTypeId, activeTypeIdsSubquery),
          isNull(benefitCatalogVersions.effectiveTo),
        ),
      ),
  ]);

  if (activeAdds.length === 0) return [];

  // Pre-normalize catalog entries once per bankCardTypeId instead of per A×C pair.
  type NormalizedCatalogEntry = { raw: (typeof catalogRows)[number]; norm: NormalizedBenefit };
  const catalogByType = new Map<string, NormalizedCatalogEntry[]>();
  for (const row of catalogRows) {
    const list = catalogByType.get(row.bankCardTypeId) ?? [];
    list.push({ raw: row, norm: normalizeBenefit(row) });
    catalogByType.set(row.bankCardTypeId, list);
  }

  const matches: RedundantOverrideMatch[] = [];
  for (const add of activeAdds) {
    if (!add.benefitType || !add.exactBenefit) continue;
    const candidates = catalogByType.get(add.bankCardTypeId) ?? [];
    const normAdd = normalizeBenefit({
      benefitType: add.benefitType,
      benefitProvider: add.benefitProvider,
      exactBenefit: add.exactBenefit,
    });
    const matched = candidates.find((c) => isNormalizedBenefitMatch(normAdd, c.norm));
    if (!matched) continue;

    matches.push({
      overrideId: add.overrideId,
      cardId: add.cardId,
      cardLabel: formatCardLabel({
        holderName: add.holderName,
        cardName: add.cardName,
        lastDigits: add.cardLastDigits,
      }),
      overrideLabel: formatComparisonLabel(add.benefitType, add.benefitProvider, add.exactBenefit),
      matchedCatalogLabel: formatComparisonLabel(
        matched.raw.benefitType,
        matched.raw.benefitProvider,
        matched.raw.exactBenefit,
      ),
      reason: 'Shared catalog now includes a matching benefit for this card type.',
    });
  }

  return matches;
}
