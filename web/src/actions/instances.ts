'use server';
// Thin wrappers. `getCtx` is provided by src/lib/session.ts (written by another
// agent): assumed signature `getCtx(): Promise<Ctx>`. Never accepts workspace_id.
import { getCtx } from '@/lib/session';
import * as d from '@/domain/instances';
import { tryFillExpiryForInstance } from '@/domain/voucher-expiry-sync';
import { getWoohooSessionFromEnv } from '@/lib/voucher-check';
import { invalidateAttentionCountsCache, invalidateFilterOptionsCache } from '@/lib/workspace-cache';
import { revalidateRoutes } from './revalidation';

export async function getInstanceAction(instanceId: string) {
  return d.getInstance(await getCtx(), instanceId);
}
export async function revealCodeAction(instanceId: string) {
  return d.revealCode(await getCtx(), instanceId);
}
export async function setStatusAction(input: Parameters<typeof d.setStatus>[1]) {
  const ctx = await getCtx();
  const res = await d.setStatus(ctx, input);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  return res;
}
export async function bulkSetStatusAction(input: Parameters<typeof d.bulkSetInstanceStatus>[1]) {
  const ctx = await getCtx();
  const res = await d.bulkSetInstanceStatus(ctx, input);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  revalidateRoutes('instances');
  return res;
}
export async function skipInstanceAction(instanceId: string) {
  const ctx = await getCtx();
  const res = await d.skipInstance(ctx, instanceId);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  return res;
}
export async function unskipInstanceAction(instanceId: string) {
  const ctx = await getCtx();
  const res = await d.unskipInstance(ctx, instanceId);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  return res;
}
export async function recordSaleAction(input: Parameters<typeof d.recordSale>[1]) {
  const ctx = await getCtx();
  const res = await d.recordSale(ctx, input);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  return res;
}
export async function updateDetailsAction(input: Parameters<typeof d.updateDetails>[1]) {
  const ctx = await getCtx();
  const res = await d.updateDetails(ctx, input);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  revalidateRoutes('instances');
  return res;
}
export async function dismissPortalRefusalAction(instanceId: string) {
  const ctx = await getCtx();
  const res = await d.dismissPortalRefusal(ctx, instanceId);
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  return res;
}
export async function setCodeAction(input: Parameters<typeof d.setCode>[1]) {
  const ctx = await getCtx();
  const res = await d.setCode(ctx, input);
  let next = res;
  if (input.code != null && res.expiryDate == null) {
    const woohooSession = getWoohooSessionFromEnv();
    if (woohooSession) {
      const filled = await tryFillExpiryForInstance(
        ctx,
        {
          instanceId: res.id,
          code: input.code,
          merchant: res.benefitProvider ?? res.benefitName,
        },
        { woohooSession },
      );
      if (filled) {
        next = { ...res, expiryDate: filled };
      }
    }
  }
  invalidateAttentionCountsCache(ctx.db, ctx.workspaceId);
  revalidateRoutes('instances');
  return next;
}
export async function getInstanceOptionsAction(instanceId: string) {
  return d.getInstanceOptions(await getCtx(), instanceId);
}
export async function chooseOptionAction(input: Parameters<typeof d.chooseOption>[1]) {
  const ctx = await getCtx();
  const result = await d.chooseOption(ctx, input);
  invalidateFilterOptionsCache(ctx.db, ctx.workspaceId);
  return result;
}
