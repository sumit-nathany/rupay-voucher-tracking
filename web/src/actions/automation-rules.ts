'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import * as auto from '@/domain/automation';
import { revalidateRoutes } from './revalidation';

const ruleSchema = z.object({
  portalAccountId: z.string().uuid(),
  name: z.string().min(1, 'Rule name is required'),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(1).max(100).optional(),
  cardIds: z.array(z.string().uuid()).optional(),
  benefitIds: z.array(z.string().uuid()).optional(),
  optionDefaults: z
    .array(
      z.object({
        benefitId: z.string().uuid(),
        optionId: z.string().uuid(),
      }),
    )
    .optional(),
});

export async function createOrderingRuleAction(input: z.infer<typeof ruleSchema>) {
  const ctx = await getCtx();
  const parsed = ruleSchema.parse(input);
  const result = await auto.createOrderingRule(ctx, parsed);
  revalidateRoutes('automation');
  return result;
}

const updateRuleSchema = ruleSchema.partial().extend({ id: z.string().uuid() });

export async function updateOrderingRuleAction(input: z.infer<typeof updateRuleSchema>) {
  const ctx = await getCtx();
  const parsed = updateRuleSchema.parse(input);
  await auto.updateOrderingRule(ctx, parsed);
  revalidateRoutes('automation');
}

export async function deleteOrderingRuleAction(input: { id: string }) {
  const ctx = await getCtx();
  await auto.deleteOrderingRule(ctx, input.id);
  revalidateRoutes('automation');
}
