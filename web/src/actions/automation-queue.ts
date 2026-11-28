'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import * as queueDomain from '@/domain/ordering-queue';
import { revalidateRoutes } from './revalidation';

const queueFilterSchema = z.object({
  cardId: z.string().uuid().optional(),
  portalAccountId: z.string().uuid().optional(),
  category: z.string().trim().optional(),
}).optional();

export async function listOrderingQueueAction(filter?: z.infer<typeof queueFilterSchema>) {
  const ctx = await getCtx();
  const parsed = filter ? queueFilterSchema.parse(filter) : undefined;
  return queueDomain.listOrderingQueue(ctx, parsed);
}

const populateQueueSchema = z.object({
  strategy: z.enum(['nearest_expiring', 'highest_value']).optional(),
  filter: queueFilterSchema,
});

export async function populateAndSortQueueAction(input?: z.infer<typeof populateQueueSchema>) {
  const ctx = await getCtx();
  const parsed = input ? populateQueueSchema.parse(input) : undefined;
  const result = await queueDomain.populateAndSortQueue(ctx, parsed?.strategy, parsed?.filter);
  revalidateRoutes('automation');
  return result;
}

const updateQueueItemSchema = z.object({
  instanceId: z.string().uuid(),
  enabled: z.boolean().optional(),
  chosenOptionId: z.string().uuid().nullable().optional(),
  portalAccountId: z.string().uuid().nullable().optional(),
  position: z.number().int().min(0).optional(),
});

export async function updateQueueItemAction(input: z.infer<typeof updateQueueItemSchema>) {
  const ctx = await getCtx();
  const parsed = updateQueueItemSchema.parse(input);
  await queueDomain.updateQueueItem(ctx, parsed);
  revalidateRoutes('automation');
}

const moveQueueItemSchema = z.object({
  instanceId: z.string().uuid(),
  direction: z.enum(['up', 'down']),
  currentInstanceIds: z.array(z.string().uuid()).optional(),
});

export async function moveQueueItemAction(input: z.infer<typeof moveQueueItemSchema>) {
  const ctx = await getCtx();
  const parsed = moveQueueItemSchema.parse(input);
  await queueDomain.moveQueueItem(ctx, parsed.instanceId, parsed.direction, parsed.currentInstanceIds);
  revalidateRoutes('automation');
}

const reorderQueueSchema = z.object({
  orderedInstanceIds: z.array(z.string().uuid()),
});

export async function reorderQueueAction(input: z.infer<typeof reorderQueueSchema>) {
  const ctx = await getCtx();
  const parsed = reorderQueueSchema.parse(input);
  await queueDomain.reorderQueue(ctx, parsed.orderedInstanceIds);
  revalidateRoutes('automation');
}

const moveQueueItemToTopSchema = z.object({
  instanceId: z.string().uuid(),
});

export async function moveQueueItemToTopAction(input: z.infer<typeof moveQueueItemToTopSchema>) {
  const ctx = await getCtx();
  const parsed = moveQueueItemToTopSchema.parse(input);
  await queueDomain.moveQueueItemToTop(ctx, parsed.instanceId);
  revalidateRoutes('automation');
}
