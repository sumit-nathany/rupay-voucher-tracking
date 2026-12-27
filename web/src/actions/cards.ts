'use server';
import { getCtx } from '@/lib/session';
import * as d from '@/domain/cards-data';
import { invalidateEnsureCooldown, invalidateWorkspaceCache } from '@/lib/workspace-cache';
import { revalidateRoutes } from './revalidation';

export async function listCardVariants() {
  return d.listCardVariants(await getCtx());
}
export async function listBankCardTypes() {
  return d.listBankCardTypes(await getCtx());
}
export async function listCards(input?: unknown) {
  return d.listCards(await getCtx(), input);
}
export async function listCardLabels(input?: unknown) {
  return d.listCardLabels(await getCtx(), input);
}
export async function getCard(input: unknown) {
  return d.getCard(await getCtx(), input);
}

export async function createCard(input: unknown) {
  const ctx = await getCtx();
  const res = await d.createCard(ctx, input);
  invalidateWorkspaceCache(ctx.db, ctx.workspaceId);
  revalidateRoutes('cards');
  return res;
}
export async function updateCard(input: unknown) {
  const ctx = await getCtx();
  const res = await d.updateCard(ctx, input);
  invalidateEnsureCooldown(ctx.db, ctx.workspaceId);
  revalidateRoutes('cards');
  return res;
}
export async function deleteCard(input: unknown) {
  const ctx = await getCtx();
  const res = await d.deleteCard(ctx, input);
  invalidateWorkspaceCache(ctx.db, ctx.workspaceId);
  revalidateRoutes('cards');
  return res;
}

export async function toggleCardAutomationAction(input: { cardId: string; enabled: boolean }) {
  const ctx = await getCtx();
  const res = await d.updateCard(ctx, { id: input.cardId, automationEnabled: input.enabled });
  revalidateRoutes('cardAutomation');
  return res;
}
