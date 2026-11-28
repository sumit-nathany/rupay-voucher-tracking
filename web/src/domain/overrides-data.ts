/**
 * Workspace-scoped domain functions for card benefit overrides.
 *
 * Every function is `(ctx, input)`. workspace_id ALWAYS comes from ctx; no
 * input schema has a workspaceId field (zod strips unknown keys, and the
 * schemas are .strict() so a stray one is rejected loudly). Every query,
 * reads included, filters on ctx.workspaceId.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { benefits, benefitInstances, cardBenefitOverrides } from '@/db/schema';
import { NotFoundError, type Ctx } from '@/lib/context';
import { inferOfferKind } from '@/domain/benefit-offer-kind';
import {
  ConflictError,
  ValidationError,
  idOnly,
  mapConflicts,
  optText,
  parse,
  trimmed,
  uuid,
} from './workspace-errors';
import { getCard } from './cards-data';

// ── overrides ───────────────────────────────────────────────────────────────

const money = z
  .union([z.number(), z.string()])
  .transform((v) => String(v))
  .refine((s) => /^\d{1,8}(\.\d{1,2})?$/.test(s), 'expected non-negative amount with up to 2 decimals');
const frequency = z.enum(['Annual', '6 months', 'Quarterly', 'Monthly']);

const overrideCreate = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('add'),
    cardId: uuid,
    benefitType: trimmed(100),
    benefitProvider: optText(100),
    exactBenefit: trimmed(500),
    frequency,
    instanceCount: z.number().int().min(1),
    defaultCashValue: money.nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal('suppress'),
    cardId: uuid,
    benefitId: uuid,
  }),
]);
const overrideUpdate = z.strictObject({
  id: uuid,
  active: z.boolean().optional(),
  defaultCashValue: money.nullable().optional(), // 'add' overrides only
});
const overrideToggle = z.strictObject({ id: uuid, active: z.boolean() });
const overrideList = z.strictObject({ cardId: uuid.optional() }).optional();

export async function listOverrides(ctx: Ctx, input?: unknown) {
  const f = parse(overrideList, input);
  return ctx.db
    .select()
    .from(cardBenefitOverrides)
    .where(
      and(
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
        f?.cardId ? eq(cardBenefitOverrides.cardId, f.cardId) : undefined,
      ),
    )
    .orderBy(asc(cardBenefitOverrides.createdAt));
}

export async function getOverride(ctx: Ctx, input: unknown) {
  const { id } = parse(idOnly, input);
  const [row] = await ctx.db
    .select()
    .from(cardBenefitOverrides)
    .where(and(eq(cardBenefitOverrides.workspaceId, ctx.workspaceId), eq(cardBenefitOverrides.id, id)));
  if (!row) throw new NotFoundError('Override not found');
  return row;
}

export async function createOverride(ctx: Ctx, input: unknown) {
  const v = parse(overrideCreate, input);
  const card = await getCard(ctx, { id: v.cardId });
  // bank_card_type_id is ALWAYS copied from the card here, never from input.
  const common = {
    workspaceId: ctx.workspaceId,
    cardId: card.id,
    bankCardTypeId: card.bankCardTypeId,
  };
  if (v.kind === 'suppress') {
    const [b] = await ctx.db
      .select({ id: benefits.id })
      .from(benefits)
      .where(and(eq(benefits.id, v.benefitId), eq(benefits.bankCardTypeId, card.bankCardTypeId)));
    if (!b) throw new ValidationError('That benefit does not belong to this card\'s card type');
    return mapConflicts('This suppression', async () => {
      const [row] = await ctx.db
        .insert(cardBenefitOverrides)
        .values({ ...common, kind: 'suppress', benefitId: v.benefitId })
        .returning();
      return row;
    });
  }
  return mapConflicts('This added benefit', async () => {
    const [row] = await ctx.db
      .insert(cardBenefitOverrides)
      .values({
        ...common,
        kind: 'add',
        benefitType: v.benefitType,
        benefitProvider: v.benefitProvider ?? null,
        exactBenefit: v.exactBenefit,
        frequency: v.frequency,
        instanceCount: v.instanceCount,
        defaultCashValue: v.defaultCashValue ?? null,
        offerKind: inferOfferKind(v.benefitType, v.benefitProvider ?? null, v.exactBenefit),
      })
      .returning();
    return row;
  });
}

export async function updateOverride(ctx: Ctx, input: unknown) {
  const { id, ...patch } = parse(overrideUpdate, input);
  const existing = await getOverride(ctx, { id });
  const set: Partial<typeof cardBenefitOverrides.$inferInsert> = {};
  if (patch.active !== undefined) set.active = patch.active;
  if (patch.defaultCashValue !== undefined) {
    if (existing.kind !== 'add') throw new ValidationError('Only added benefits have a cash value');
    set.defaultCashValue = patch.defaultCashValue;
  }
  if (Object.keys(set).length === 0) return existing;
  const [row] = await ctx.db
    .update(cardBenefitOverrides)
    .set(set)
    .where(and(eq(cardBenefitOverrides.workspaceId, ctx.workspaceId), eq(cardBenefitOverrides.id, id)))
    .returning();
  if (!row) throw new NotFoundError('Override not found');
  return row;
}

/** On/off toggle: the user-facing way to retire an override (instances keep referencing it). */
export async function setOverrideActive(ctx: Ctx, input: unknown) {
  const v = parse(overrideToggle, input);
  return updateOverride(ctx, v);
}

/** Hard delete only while no instance references the override; otherwise turn it off. */
export async function deleteOverride(ctx: Ctx, input: unknown) {
  const { id } = parse(idOnly, input);
  const [, [i]] = await Promise.all([
    getOverride(ctx, { id }),
    ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(benefitInstances)
      .where(and(eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.overrideId, id))),
  ]);
  if (i.n > 0) throw new ConflictError('Override has generated instances; turn it off instead of deleting');
  await ctx.db
    .delete(cardBenefitOverrides)
    .where(and(eq(cardBenefitOverrides.workspaceId, ctx.workspaceId), eq(cardBenefitOverrides.id, id)));
  return { id };
}
