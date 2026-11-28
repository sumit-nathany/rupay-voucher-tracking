'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import * as worker from '@/domain/automation-worker';
import { revalidateRoutes } from './revalidation';

const resolveAttemptSchema = z.object({
  attemptId: z.string().uuid(),
  resolution: z.enum(['confirmed', 'resolved_no_order']),
  bookingReference: z.string().nullable().optional(),
});

export async function resolveUncertainAttemptAction(input: z.infer<typeof resolveAttemptSchema>) {
  const ctx = await getCtx();
  const parsed = resolveAttemptSchema.parse(input);
  await worker.resolveUncertainAttempt(ctx, parsed);
  revalidateRoutes('automation', 'instances');
}
