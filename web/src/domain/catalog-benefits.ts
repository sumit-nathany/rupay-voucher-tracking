import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { benefitInstances, catalogTables } from '@/db/tables';
import { NotFoundError, type Ctx } from '@/lib/context';
import { inferOfferKind } from '@/domain/benefit-offer-kind';
import { invalidateCatalogCache } from '@/lib/catalog-cache';
import {
  assertSystemAdmin,
  CatalogRuleError,
  dayBefore,
  details,
  frequency,
  isoDate,
  offerKind,
  openVersionForSuccession,
  toMoney,
  uuid,
  type OfferKind,
  type Version,
} from './catalog-admin-shared';

const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;

const createBenefitInput = z
  .object({
    bankCardTypeId: uuid,
    ...details,
    frequency,
    offerKind: offerKind.optional(),
    effectiveFrom: isoDate,
    effectiveTo: isoDate.nullable().optional(),
  })
  .strict();

const correctInput = z
  .object({
    versionId: uuid,
    benefitType: details.benefitType.optional(),
    benefitProvider: details.benefitProvider,
    exactBenefit: details.exactBenefit.optional(),
    instanceCount: details.instanceCount.optional(),
    defaultCashValue: details.defaultCashValue,
    offerKind: offerKind.optional(),
    frequency: frequency.optional(),
    // Must be literally true to change frequency in place (see correctVersion).
    correctsErroneousFrequency: z.literal(true).optional(),
  })
  .strict();

const newVersionInput = z
  .object({
    benefitId: uuid,
    effectiveFrom: isoDate,
    benefitType: details.benefitType.optional(),
    benefitProvider: details.benefitProvider,
    exactBenefit: details.exactBenefit.optional(),
    instanceCount: details.instanceCount.optional(),
    defaultCashValue: details.defaultCashValue,
    offerKind: offerKind.optional(),
  })
  .strict(); // no `frequency`: a frequency change is changeFrequency()

const closeInput = z.object({ versionId: uuid, effectiveTo: isoDate }).strict();
const curationInput = z
  .object({
    bankCardTypeId: uuid,
    curationStatus: z.enum(['uncurated', 'curated', 'no_benefits']),
  })
  .strict();

export async function createBenefit(
  ctx: Ctx,
  input: z.input<typeof createBenefitInput>,
): Promise<{ benefitId: string; versionId: string }> {
  await assertSystemAdmin(ctx);
  const p = createBenefitInput.parse(input);
  if (p.effectiveTo && p.effectiveTo < p.effectiveFrom) {
    throw new CatalogRuleError('effective_to cannot be before effective_from');
  }
  return ctx.db.transaction(async (tx) => {
    const [type] = await tx.select({ id: bankCardTypes.id }).from(bankCardTypes).where(eq(bankCardTypes.id, p.bankCardTypeId));
    if (!type) throw new NotFoundError('Bank card type not found');
    const [b] = await tx.insert(benefits).values({ bankCardTypeId: p.bankCardTypeId }).returning({ id: benefits.id });
    const [v] = await tx
      .insert(benefitCatalogVersions)
      .values({
        benefitId: b.id,
        benefitType: p.benefitType,
        benefitProvider: p.benefitProvider ?? null,
        exactBenefit: p.exactBenefit,
        frequency: p.frequency,
        instanceCount: p.instanceCount,
        defaultCashValue: toMoney(p.defaultCashValue),
        offerKind: p.offerKind ?? inferOfferKind(p.benefitType, p.benefitProvider ?? null, p.exactBenefit),
        effectiveFrom: p.effectiveFrom,
        effectiveTo: p.effectiveTo ?? null,
      })
      .returning({ id: benefitCatalogVersions.id });
    return { benefitId: b.id, versionId: v.id };
  });
}

/**
 * In-place UPDATE for a pure correction; takes effect immediately. Effective
 * dates are deliberately not editable here (a date change is a real change).
 * A frequency edit is rejected unless explicitly marked
 * `correctsErroneousFrequency: true`, and even then is refused once any
 * instance exists for the benefit, because periods are keyed by frequency and
 * existing instances would silently carry the wrong period structure.
 */
export async function correctVersion(
  ctx: Ctx,
  input: z.input<typeof correctInput>,
): Promise<Version> {
  await assertSystemAdmin(ctx);
  const p = correctInput.parse(input);
  return ctx.db.transaction(async (tx) => {
    const [cur] = await tx.select().from(benefitCatalogVersions).where(eq(benefitCatalogVersions.id, p.versionId));
    if (!cur) throw new NotFoundError('Version not found');
    const freqChanges = p.frequency !== undefined && p.frequency !== cur.frequency;
    if (freqChanges) {
      if (p.correctsErroneousFrequency !== true) {
        throw new CatalogRuleError(
          'Frequency cannot be edited as a correction unless marked correctsErroneousFrequency; a real frequency change must use changeFrequency (new benefit)',
        );
      }
      const [inst] = await tx
        .select({ id: benefitInstances.id })
        .from(benefitInstances)
        .where(eq(benefitInstances.benefitId, cur.benefitId))
        .limit(1);
      if (inst) {
        throw new CatalogRuleError(
          'Instances already exist for this benefit; frequency cannot be corrected in place',
        );
      }
    } else if (p.correctsErroneousFrequency === true && p.frequency === undefined) {
      throw new CatalogRuleError('correctsErroneousFrequency given without a frequency');
    }
    const patch: Partial<typeof benefitCatalogVersions.$inferInsert> = {};
    if (p.benefitType !== undefined) patch.benefitType = p.benefitType;
    if (p.benefitProvider !== undefined) patch.benefitProvider = p.benefitProvider;
    if (p.exactBenefit !== undefined) patch.exactBenefit = p.exactBenefit;
    if (p.instanceCount !== undefined) patch.instanceCount = p.instanceCount;
    if (p.defaultCashValue !== undefined) patch.defaultCashValue = toMoney(p.defaultCashValue);
    if (p.offerKind !== undefined) patch.offerKind = p.offerKind;
    if (freqChanges) patch.frequency = p.frequency;
    if (Object.keys(patch).length === 0) return cur;
    const [row] = await tx
      .update(benefitCatalogVersions)
      .set(patch)
      .where(eq(benefitCatalogVersions.id, p.versionId))
      .returning();
    return row;
  });
}

/** Real change, same frequency: close the open version the day before effectiveFrom, open the next under the same benefit_id. */
export async function createVersion(
  ctx: Ctx,
  input: z.input<typeof newVersionInput>,
): Promise<{ closedVersionId: string; versionId: string }> {
  await assertSystemAdmin(ctx);
  const p = newVersionInput.parse(input);
  return ctx.db.transaction(async (tx) => {
    const { current } = await openVersionForSuccession(tx, p.benefitId, p.effectiveFrom);
    await tx
      .update(benefitCatalogVersions)
      .set({ effectiveTo: dayBefore(p.effectiveFrom) })
      .where(eq(benefitCatalogVersions.id, current.id));
    const [v] = await tx
      .insert(benefitCatalogVersions)
      .values({
        benefitId: p.benefitId,
        benefitType: p.benefitType ?? current.benefitType,
        benefitProvider: p.benefitProvider === undefined ? current.benefitProvider : p.benefitProvider,
        exactBenefit: p.exactBenefit ?? current.exactBenefit,
        frequency: current.frequency,
        instanceCount: p.instanceCount ?? current.instanceCount,
        defaultCashValue: p.defaultCashValue === undefined ? current.defaultCashValue : toMoney(p.defaultCashValue),
        offerKind: p.offerKind ?? (current.offerKind as OfferKind),
        effectiveFrom: p.effectiveFrom,
        effectiveTo: null,
      })
      .returning({ id: benefitCatalogVersions.id });
    return { closedVersionId: current.id, versionId: v.id };
  });
}

/** Bank drops a benefit: close an open version's effective_to (no replacement). */
export async function closeVersion(ctx: Ctx, input: z.input<typeof closeInput>): Promise<Version> {
  await assertSystemAdmin(ctx);
  const p = closeInput.parse(input);
  const [cur] = await ctx.db.select().from(benefitCatalogVersions).where(eq(benefitCatalogVersions.id, p.versionId));
  if (!cur) throw new NotFoundError('Version not found');
  if (cur.effectiveTo !== null) throw new CatalogRuleError('Version is already closed');
  if (p.effectiveTo < cur.effectiveFrom) throw new CatalogRuleError('effective_to cannot be before effective_from');
  const [row] = await ctx.db
    .update(benefitCatalogVersions)
    .set({ effectiveTo: p.effectiveTo })
    .where(and(eq(benefitCatalogVersions.id, p.versionId), isNull(benefitCatalogVersions.effectiveTo)))
    .returning();
  if (!row) throw new CatalogRuleError('Version changed concurrently');
  return row;
}

export async function setCurationStatus(
  ctx: Ctx,
  input: z.input<typeof curationInput>,
): Promise<{ id: string; curationStatus: string }> {
  await assertSystemAdmin(ctx);
  const p = curationInput.parse(input);
  const [row] = await ctx.db
    .update(bankCardTypes)
    .set({ curationStatus: p.curationStatus })
    .where(eq(bankCardTypes.id, p.bankCardTypeId))
    .returning({ id: bankCardTypes.id, curationStatus: bankCardTypes.curationStatus });
  if (!row) throw new NotFoundError('Bank card type not found');
  invalidateCatalogCache(ctx.db);
  return row;
}
