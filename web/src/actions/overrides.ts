'use server';
import { getCtx } from '@/lib/session';
import * as d from '@/domain/overrides-data';
import { findRedundantAddOverrides } from '@/domain/redundant-overrides';
import { invalidateEnsureCooldown } from '@/lib/workspace-cache';
import { revalidateRoutes } from './revalidation';

export async function listOverrides(input?: unknown) {
  return d.listOverrides(await getCtx(), input);
}
export async function listRedundantOverridesAction() {
  return findRedundantAddOverrides(await getCtx());
}
export async function getOverride(input: unknown) {
  return d.getOverride(await getCtx(), input);
}
export async function createOverride(input: unknown) {
  const ctx = await getCtx();
  const res = await d.createOverride(ctx, input);
  invalidateEnsureCooldown(ctx.db, ctx.workspaceId);
  revalidateRoutes('overrides');
  return res;
}
export async function updateOverride(input: unknown) {
  const ctx = await getCtx();
  const res = await d.updateOverride(ctx, input);
  invalidateEnsureCooldown(ctx.db, ctx.workspaceId);
  revalidateRoutes('overrides');
  return res;
}
export async function setOverrideActive(input: unknown) {
  const ctx = await getCtx();
  const res = await d.setOverrideActive(ctx, input);
  invalidateEnsureCooldown(ctx.db, ctx.workspaceId);
  revalidateRoutes('overrides');
  return res;
}
export async function deleteOverride(input: unknown) {
  const ctx = await getCtx();
  const res = await d.deleteOverride(ctx, input);
  invalidateEnsureCooldown(ctx.db, ctx.workspaceId);
  revalidateRoutes('overrides');
  return res;
}
