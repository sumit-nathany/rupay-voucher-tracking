'use server';

import { revalidatePath } from 'next/cache';
import { getCtx } from '@/lib/session';
import {
  acceptInboundMatch,
  countPendingInboundReviews,
  enableInboundMailbox,
  listInboundMailboxes,
  listInboundReviewItems,
  rejectInboundMessage,
  revokeInboundMailbox,
  rotateInboundMailbox,
  type InboundMailboxView,
  type InboundReviewItemView,
} from '@/domain/inbound-email';

export async function listInboundMailboxesAction(): Promise<InboundMailboxView[]> {
  const ctx = await getCtx();
  return listInboundMailboxes(ctx);
}

export async function enableInboundMailboxAction(
  portalAccountId: string,
): Promise<InboundMailboxView> {
  const ctx = await getCtx();
  const mailbox = await enableInboundMailbox(ctx, portalAccountId);
  revalidatePath('/accounts');
  revalidatePath('/inbox');
  return mailbox;
}

export async function rotateInboundMailboxAction(
  portalAccountId: string,
): Promise<InboundMailboxView> {
  const ctx = await getCtx();
  const mailbox = await rotateInboundMailbox(ctx, portalAccountId);
  revalidatePath('/accounts');
  revalidatePath('/inbox');
  return mailbox;
}

export async function revokeInboundMailboxAction(
  portalAccountId: string,
): Promise<{ revoked: boolean }> {
  const ctx = await getCtx();
  const result = await revokeInboundMailbox(ctx, portalAccountId);
  revalidatePath('/accounts');
  revalidatePath('/inbox');
  return result;
}

export async function listInboundReviewItemsAction(): Promise<InboundReviewItemView[]> {
  const ctx = await getCtx();
  return listInboundReviewItems(ctx);
}

export async function countPendingInboundReviewsAction(): Promise<number> {
  const ctx = await getCtx();
  return countPendingInboundReviews(ctx);
}

export async function acceptInboundMatchAction(input: {
  messageId: string;
  instanceId: string;
}): Promise<{ applied: boolean; fieldsChanged: string[] }> {
  const ctx = await getCtx();
  const result = await acceptInboundMatch(ctx, input);
  revalidatePath('/inbox');
  revalidatePath('/coupons');
  revalidatePath('/benefits');
  return result;
}

export async function rejectInboundMessageAction(input: {
  messageId: string;
}): Promise<{ rejected: boolean }> {
  const ctx = await getCtx();
  const result = await rejectInboundMessage(ctx, input);
  revalidatePath('/inbox');
  return result;
}
