import { asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cards, catalogTables } from '@/db/tables';
import { NotFoundError, type Ctx } from '@/lib/context';
import { parseCardList } from '@/lib/card-list';
import { invalidateCatalogCache } from '@/lib/catalog-cache';
import {
  assertSystemAdmin,
  CatalogRuleError,
  text,
  uuid,
  type OfferKind,
} from './catalog-admin-shared';

const { bankCardTypes, benefitCatalogVersions, benefitOptions, benefits, cardVariants } = catalogTables;

const variantCreateInput = z.object({ name: text(100) }).strict();
const variantUpdateInput = z
  .object({
    id: uuid,
    name: text(100).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    active: z.boolean().optional(),
  })
  .strict();
const cardTypesAddInput = z
  .object({ variantId: uuid, text: z.string().max(200_000) })
  .strict();
const cardTypeUpdateInput = z
  .object({
    id: uuid,
    displayName: text(200).optional(),
    variantId: uuid.optional(),
    active: z.boolean().optional(),
  })
  .strict();

const CARD_NAME_MAX = 200;

/** Postgres unique_violation, whether raised directly or wrapped by drizzle. */
function isUniqueViolation(e: unknown): boolean {
  const code = (x: unknown) => (x as { code?: string } | null)?.code;
  return code(e) === '23505' || code((e as { cause?: unknown } | null)?.cause) === '23505';
}

export async function listCatalogForAdmin(ctx: Ctx) {
  await assertSystemAdmin(ctx);
  const [variants, types, benefitCounts, workspaceUsages] = await Promise.all([
    ctx.db
      .select()
      .from(cardVariants)
      .orderBy(asc(cardVariants.sortOrder), asc(cardVariants.name)),
    ctx.db
      .select({
        id: bankCardTypes.id,
        displayName: bankCardTypes.displayName,
        variantId: bankCardTypes.variantId,
        active: bankCardTypes.active,
        curationStatus: bankCardTypes.curationStatus,
      })
      .from(bankCardTypes)
      .orderBy(asc(bankCardTypes.displayName)),
    ctx.db
      .select({
        bankCardTypeId: benefits.bankCardTypeId,
        count: sql<number>`count(*)::int`,
      })
      .from(benefits)
      .groupBy(benefits.bankCardTypeId),
    ctx.db
      .select({
        bankCardTypeId: cards.bankCardTypeId,
        workspaceCount: sql<number>`count(distinct ${cards.workspaceId})::int`,
      })
      .from(cards)
      .groupBy(cards.bankCardTypeId),
  ]);
  const benefitCountByTypeId = Object.fromEntries(
    benefitCounts.map((r) => [r.bankCardTypeId, r.count]),
  ) as Record<string, number>;
  const workspaceUsageByTypeId = Object.fromEntries(
    workspaceUsages.map((r) => [r.bankCardTypeId, r.workspaceCount]),
  ) as Record<string, number>;
  return { variants, types, benefitCountByTypeId, workspaceUsageByTypeId };
}

export interface CardTypeBenefitOption {
  provider: string;
  offerName: string;
  cashValue: string | null;
}

/** One row per stable benefit identity — display version is the open one, or the latest if all closed. */
export interface CardTypeBenefitRow {
  benefitId: string;
  versionId: string;
  benefitType: string;
  benefitProvider: string | null;
  exactBenefit: string;
  frequency: string;
  instanceCount: number;
  defaultCashValue: string | null;
  offerKind: OfferKind;
  effectiveFrom: string;
  effectiveTo: string | null;
  versionCount: number;
  options: CardTypeBenefitOption[];
}

const cardTypeIdInput = z.object({ bankCardTypeId: uuid }).strict();

type VersionSlice = {
  id: string;
  benefitId: string;
  benefitType: string;
  benefitProvider: string | null;
  exactBenefit: string;
  frequency: string;
  instanceCount: number;
  defaultCashValue: string | null;
  offerKind: string;
  effectiveFrom: string;
  effectiveTo: string | null;
};

function pickDisplayVersion(versions: VersionSlice[]): VersionSlice | null {
  if (versions.length === 0) return null;
  const open = versions.filter((v) => v.effectiveTo === null);
  const pool = open.length > 0 ? open : versions;
  return pool.reduce((best, v) => (v.effectiveFrom > best.effectiveFrom ? v : best));
}

export async function listCardTypeBenefits(
  ctx: Ctx,
  input: z.input<typeof cardTypeIdInput>,
): Promise<CardTypeBenefitRow[]> {
  await assertSystemAdmin(ctx);
  const { bankCardTypeId } = cardTypeIdInput.parse(input);
  const [type] = await ctx.db
    .select({ id: bankCardTypes.id })
    .from(bankCardTypes)
    .where(eq(bankCardTypes.id, bankCardTypeId));
  if (!type) throw new NotFoundError('Bank card type not found');

  const versionRows = await ctx.db
    .select({
      id: benefitCatalogVersions.id,
      benefitId: benefitCatalogVersions.benefitId,
      benefitType: benefitCatalogVersions.benefitType,
      benefitProvider: benefitCatalogVersions.benefitProvider,
      exactBenefit: benefitCatalogVersions.exactBenefit,
      frequency: benefitCatalogVersions.frequency,
      instanceCount: benefitCatalogVersions.instanceCount,
      defaultCashValue: benefitCatalogVersions.defaultCashValue,
      offerKind: benefitCatalogVersions.offerKind,
      effectiveFrom: benefitCatalogVersions.effectiveFrom,
      effectiveTo: benefitCatalogVersions.effectiveTo,
    })
    .from(benefitCatalogVersions)
    .innerJoin(benefits, eq(benefits.id, benefitCatalogVersions.benefitId))
    .where(eq(benefits.bankCardTypeId, bankCardTypeId))
    .orderBy(asc(benefitCatalogVersions.benefitType), asc(benefitCatalogVersions.exactBenefit));

  const byBenefit = new Map<string, VersionSlice[]>();
  for (const v of versionRows) {
    const list = byBenefit.get(v.benefitId) ?? [];
    list.push(v);
    byBenefit.set(v.benefitId, list);
  }

  const displayVersions = [...byBenefit.entries()]
    .map(([benefitId, versions]) => {
      const chosen = pickDisplayVersion(versions);
      return chosen ? { benefitId, chosen, versionCount: versions.length } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (displayVersions.length === 0) return [];

  const versionIds = displayVersions.map((d) => d.chosen.id);
  const optionRows = await ctx.db
    .select({
      versionId: benefitOptions.versionId,
      provider: benefitOptions.provider,
      offerName: benefitOptions.offerName,
      cashValue: benefitOptions.cashValue,
      sortOrder: benefitOptions.sortOrder,
    })
    .from(benefitOptions)
    .where(inArray(benefitOptions.versionId, versionIds))
    .orderBy(asc(benefitOptions.sortOrder), asc(benefitOptions.provider));

  const optionsByVersion = new Map<string, CardTypeBenefitOption[]>();
  for (const o of optionRows) {
    const list = optionsByVersion.get(o.versionId) ?? [];
    list.push({ provider: o.provider, offerName: o.offerName, cashValue: o.cashValue });
    optionsByVersion.set(o.versionId, list);
  }

  return displayVersions
    .map(({ benefitId, chosen, versionCount }) => ({
      benefitId,
      versionId: chosen.id,
      benefitType: chosen.benefitType,
      benefitProvider: chosen.benefitProvider,
      exactBenefit: chosen.exactBenefit,
      frequency: chosen.frequency,
      instanceCount: chosen.instanceCount,
      defaultCashValue: chosen.defaultCashValue,
      offerKind: chosen.offerKind as OfferKind,
      effectiveFrom: chosen.effectiveFrom,
      effectiveTo: chosen.effectiveTo,
      versionCount,
      options: optionsByVersion.get(chosen.id) ?? [],
    }))
    .sort((a, b) => {
      const t = a.benefitType.localeCompare(b.benefitType);
      if (t !== 0) return t;
      const p = (a.benefitProvider ?? '').localeCompare(b.benefitProvider ?? '');
      if (p !== 0) return p;
      return a.exactBenefit.localeCompare(b.exactBenefit);
    });
}

export async function createVariant(ctx: Ctx, input: z.input<typeof variantCreateInput>): Promise<{ id: string }> {
  await assertSystemAdmin(ctx);
  const p = variantCreateInput.parse(input);
  try {
    const [row] = await ctx.db
      .insert(cardVariants)
      .values({ name: p.name })
      .returning({ id: cardVariants.id });
    invalidateCatalogCache(ctx.db);
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogRuleError(`A variant named "${p.name}" already exists`);
    throw e;
  }
}

export async function updateVariant(ctx: Ctx, input: z.input<typeof variantUpdateInput>): Promise<{ id: string }> {
  await assertSystemAdmin(ctx);
  const { id, ...patch } = variantUpdateInput.parse(input);
  if (Object.keys(patch).length === 0) throw new CatalogRuleError('Nothing to change');
  try {
    const [row] = await ctx.db
      .update(cardVariants)
      .set(patch)
      .where(eq(cardVariants.id, id))
      .returning({ id: cardVariants.id });
    if (!row) throw new NotFoundError('Variant not found');
    invalidateCatalogCache(ctx.db);
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogRuleError('Another variant already has that name');
    throw e;
  }
}

/** Bulk add: one card name per line. Existing names in the variant are skipped, not duplicated. */
export async function addCardTypes(
  ctx: Ctx,
  input: z.input<typeof cardTypesAddInput>,
): Promise<{ added: number; skipped: number; tooLong: string[] }> {
  await assertSystemAdmin(ctx);
  const p = cardTypesAddInput.parse(input);
  const [variant] = await ctx.db.select({ id: cardVariants.id }).from(cardVariants).where(eq(cardVariants.id, p.variantId));
  if (!variant) throw new NotFoundError('Variant not found');

  const names = parseCardList(p.text);
  const tooLong = names.filter((n) => n.length > CARD_NAME_MAX);
  const ok = names.filter((n) => n.length <= CARD_NAME_MAX);
  if (ok.length === 0) return { added: 0, skipped: 0, tooLong };

  const inserted = await ctx.db
    .insert(bankCardTypes)
    .values(ok.map((displayName) => ({ displayName, variantId: p.variantId })))
    .onConflictDoNothing()
    .returning({ id: bankCardTypes.id });
  if (inserted.length > 0) {
    invalidateCatalogCache(ctx.db);
  }
  return { added: inserted.length, skipped: ok.length - inserted.length, tooLong };
}

/** Rename, move to another variant, or hide/show a card. Hiding keeps existing cards working. */
export async function updateCardType(ctx: Ctx, input: z.input<typeof cardTypeUpdateInput>): Promise<{ id: string }> {
  await assertSystemAdmin(ctx);
  const { id, ...patch } = cardTypeUpdateInput.parse(input);
  if (Object.keys(patch).length === 0) throw new CatalogRuleError('Nothing to change');
  if (patch.variantId) {
    const [v] = await ctx.db.select({ id: cardVariants.id }).from(cardVariants).where(eq(cardVariants.id, patch.variantId));
    if (!v) throw new NotFoundError('Variant not found');
  }
  try {
    const [row] = await ctx.db
      .update(bankCardTypes)
      .set(patch)
      .where(eq(bankCardTypes.id, id))
      .returning({ id: bankCardTypes.id });
    if (!row) throw new NotFoundError('Card not found');
    invalidateCatalogCache(ctx.db);
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogRuleError('That variant already has a card with this name');
    throw e;
  }
}
