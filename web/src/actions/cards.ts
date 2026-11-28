'use server';
import { revalidatePath } from 'next/cache';
import { getCtx } from '@/lib/session';
import * as d from '@/domain/workspace-data';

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
function revalidateCardRoutes() {
  revalidatePath('/');
  revalidatePath('/benefits');
  revalidatePath('/cards');
  revalidatePath('/holders');
  revalidatePath('/overrides');
  revalidatePath('/automation');
}

export async function createCard(input: unknown) {
  const res = await d.createCard(await getCtx(), input);
  revalidateCardRoutes();
  return res;
}
export async function updateCard(input: unknown) {
  const res = await d.updateCard(await getCtx(), input);
  revalidateCardRoutes();
  return res;
}
export async function deleteCard(input: unknown) {
  const res = await d.deleteCard(await getCtx(), input);
  revalidateCardRoutes();
  return res;
}

export async function toggleCardAutomationAction(input: { cardId: string; enabled: boolean }) {
  const ctx = await getCtx();
  const res = await d.updateCard(ctx, { id: input.cardId, automationEnabled: input.enabled });
  revalidateCardRoutes();
  return res;
}
