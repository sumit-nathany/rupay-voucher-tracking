'use server';

import { revalidatePath } from 'next/cache';
import {
  dismissRupaySyncProposals,
  listPendingRupaySyncProposals,
  type PendingRupaySyncProposal,
} from '@/domain/rupay-sync-proposals';
import { getCtx } from '@/lib/session';

export async function listPendingRupaySyncProposalsAction(
  portalAccountId?: string | null,
): Promise<PendingRupaySyncProposal[]> {
  const ctx = await getCtx();
  return listPendingRupaySyncProposals(ctx, portalAccountId);
}

export async function dismissRupaySyncProposalsAction(
  proposalIds: string[],
): Promise<{ updated: number }> {
  const ctx = await getCtx();
  const res = await dismissRupaySyncProposals(ctx, proposalIds);
  if (res.updated > 0) {
    revalidatePath('/accounts');
  }
  return res;
}
