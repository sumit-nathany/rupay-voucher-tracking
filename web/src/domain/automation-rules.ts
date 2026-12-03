import { and, asc, eq, inArray } from 'drizzle-orm';
import { automationTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { NotFoundError } from '@/lib/context';
import { ValidationError, type OrderingRuleView } from './automation-types';

const {
  orderingRuleBenefits,
  orderingRuleCards,
  orderingRuleOptionDefaults,
  orderingRules,
  portalAccounts,
} = automationTables;

export async function listOrderingRules(ctx: Ctx, portalAccountId?: string): Promise<OrderingRuleView[]> {
  const rules = await ctx.db
    .select()
    .from(orderingRules)
    .where(
      and(
        eq(orderingRules.workspaceId, ctx.workspaceId),
        portalAccountId ? eq(orderingRules.portalAccountId, portalAccountId) : undefined,
      ),
    )
    .orderBy(asc(orderingRules.priority), asc(orderingRules.createdAt));

  if (rules.length === 0) return [];

  const ruleIds = rules.map((r) => r.id);

  const [ruleCards, ruleBenefits, ruleOptions] = await Promise.all([
    ctx.db.select().from(orderingRuleCards).where(inArray(orderingRuleCards.ruleId, ruleIds)),
    ctx.db.select().from(orderingRuleBenefits).where(inArray(orderingRuleBenefits.ruleId, ruleIds)),
    ctx.db.select().from(orderingRuleOptionDefaults).where(inArray(orderingRuleOptionDefaults.ruleId, ruleIds)),
  ]);

  const cardsByRule = new Map<string, string[]>();
  for (const rc of ruleCards) {
    const list = cardsByRule.get(rc.ruleId) ?? [];
    list.push(rc.cardId);
    cardsByRule.set(rc.ruleId, list);
  }

  const benefitsByRule = new Map<string, string[]>();
  for (const rb of ruleBenefits) {
    const list = benefitsByRule.get(rb.ruleId) ?? [];
    list.push(rb.benefitId);
    benefitsByRule.set(rb.ruleId, list);
  }

  const optionsByRule = new Map<string, Array<{ benefitId: string; optionId: string }>>();
  for (const ro of ruleOptions) {
    const list = optionsByRule.get(ro.ruleId) ?? [];
    list.push({ benefitId: ro.benefitId, optionId: ro.optionId });
    optionsByRule.set(ro.ruleId, list);
  }

  return rules.map((r) => ({
    id: r.id,
    workspaceId: r.workspaceId,
    portalAccountId: r.portalAccountId,
    name: r.name,
    enabled: r.enabled,
    priority: r.priority,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    cardIds: cardsByRule.get(r.id) ?? [],
    benefitIds: benefitsByRule.get(r.id) ?? [],
    optionDefaults: optionsByRule.get(r.id) ?? [],
  }));
}

export async function createOrderingRule(
  ctx: Ctx,
  input: {
    portalAccountId: string;
    name: string;
    enabled?: boolean;
    priority?: number;
    cardIds?: string[];
    benefitIds?: string[];
    optionDefaults?: Array<{ benefitId: string; optionId: string }>;
  },
): Promise<OrderingRuleView> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('Rule name cannot be empty');

  // Verify portal account belongs to workspace
  const [acc] = await ctx.db
    .select()
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.portalAccountId)));
  if (!acc) throw new NotFoundError('Portal account not found');
  if (!acc.active) throw new ValidationError('Cannot map cards to an inactive RuPay account');

  const rule = await ctx.db.transaction(async (tx) => {
    const [created] = await tx
      .insert(orderingRules)
      .values({
        workspaceId: ctx.workspaceId,
        portalAccountId: input.portalAccountId,
        name,
        enabled: input.enabled ?? true,
        priority: input.priority ?? 10,
      })
      .returning();

    await Promise.all([
      input.cardIds && input.cardIds.length > 0
        ? tx.insert(orderingRuleCards).values(input.cardIds.map((cid) => ({ ruleId: created.id, cardId: cid })))
        : Promise.resolve(),
      input.benefitIds && input.benefitIds.length > 0
        ? tx.insert(orderingRuleBenefits).values(input.benefitIds.map((bid) => ({ ruleId: created.id, benefitId: bid })))
        : Promise.resolve(),
      input.optionDefaults && input.optionDefaults.length > 0
        ? tx
            .insert(orderingRuleOptionDefaults)
            .values(
              input.optionDefaults.map((od) => ({
                ruleId: created.id,
                benefitId: od.benefitId,
                optionId: od.optionId,
              })),
            )
        : Promise.resolve(),
    ]);

    return created;
  });

  return {
    id: rule.id,
    workspaceId: rule.workspaceId,
    portalAccountId: rule.portalAccountId,
    name: rule.name,
    enabled: rule.enabled,
    priority: rule.priority,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
    cardIds: input.cardIds ?? [],
    benefitIds: input.benefitIds ?? [],
    optionDefaults: input.optionDefaults ?? [],
  };
}

export async function updateOrderingRule(
  ctx: Ctx,
  input: {
    id: string;
    name?: string;
    enabled?: boolean;
    priority?: number;
    cardIds?: string[];
    benefitIds?: string[];
    optionDefaults?: Array<{ benefitId: string; optionId: string }>;
  },
): Promise<void> {
  const [existing] = await ctx.db
    .select()
    .from(orderingRules)
    .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, input.id)));
  if (!existing) throw new NotFoundError('Ordering rule not found');

  const patch: Partial<typeof orderingRules.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const n = input.name.trim();
    if (!n) throw new ValidationError('Rule name cannot be empty');
    patch.name = n;
  }
  if (input.enabled !== undefined) patch.enabled = input.enabled;
  if (input.priority !== undefined) patch.priority = input.priority;

  await ctx.db.transaction(async (tx) => {
    await tx
      .update(orderingRules)
      .set(patch)
      .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, input.id)));

    await Promise.all([
      input.cardIds !== undefined
        ? tx
            .delete(orderingRuleCards)
            .where(eq(orderingRuleCards.ruleId, input.id))
            .then(() =>
              input.cardIds!.length > 0
                ? tx.insert(orderingRuleCards).values(input.cardIds!.map((cid) => ({ ruleId: input.id, cardId: cid })))
                : undefined,
            )
        : Promise.resolve(),
      input.benefitIds !== undefined
        ? tx
            .delete(orderingRuleBenefits)
            .where(eq(orderingRuleBenefits.ruleId, input.id))
            .then(() =>
              input.benefitIds!.length > 0
                ? tx.insert(orderingRuleBenefits).values(input.benefitIds!.map((bid) => ({ ruleId: input.id, benefitId: bid })))
                : undefined,
            )
        : Promise.resolve(),
      input.optionDefaults !== undefined
        ? tx
            .delete(orderingRuleOptionDefaults)
            .where(eq(orderingRuleOptionDefaults.ruleId, input.id))
            .then(() =>
              input.optionDefaults!.length > 0
                ? tx
                    .insert(orderingRuleOptionDefaults)
                    .values(
                      input.optionDefaults!.map((od) => ({
                        ruleId: input.id,
                        benefitId: od.benefitId,
                        optionId: od.optionId,
                      })),
                    )
                : undefined,
            )
        : Promise.resolve(),
    ]);
  });
}

export async function deleteOrderingRule(ctx: Ctx, id: string): Promise<void> {
  await ctx.db
    .delete(orderingRules)
    .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, id)));
}
