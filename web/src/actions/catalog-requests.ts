'use server';

import { revalidatePath } from 'next/cache';
import { getCtx } from '@/lib/session';
import * as d from '@/domain/catalog-requests';

export async function createCatalogCardTypeRequestAction(
  input: Parameters<typeof d.createCatalogCardTypeRequest>[1],
) {
  const res = await d.createCatalogCardTypeRequest(await getCtx(), input);
  revalidatePath('/cards');
  return res;
}

export async function listWorkspaceCatalogRequestsAction() {
  return d.listWorkspaceCatalogRequests(await getCtx());
}

export async function listPendingCatalogRequestsForAdminAction() {
  return d.listPendingCatalogRequestsForAdmin(await getCtx());
}

export async function approveCatalogCardTypeRequestAction(
  input: Parameters<typeof d.approveCatalogCardTypeRequest>[1],
) {
  const res = await d.approveCatalogCardTypeRequest(await getCtx(), input);
  revalidatePath('/admin/catalog');
  revalidatePath('/admin/catalog/edit');
  revalidatePath('/cards');
  return res;
}

export async function rejectCatalogCardTypeRequestAction(
  input: Parameters<typeof d.rejectCatalogCardTypeRequest>[1],
) {
  await d.rejectCatalogCardTypeRequest(await getCtx(), input);
  revalidatePath('/admin/catalog');
  revalidatePath('/admin/catalog/edit');
}
