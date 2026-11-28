'use server';
// Thin wrappers. Never accept a workspace id; getCtx() derives it from the session.
import { cache } from 'react';
import { getCtx } from '@/lib/session';
import { ensureInstances } from '@/domain/generation';
import * as q from '@/domain/instance-queries';
import {
  getOrRunEnsureWithCooldown,
  getOrSetDeskEmptyCache,
  getOrSetAttentionCountsCache,
} from '@/lib/workspace-cache';
import type { Ctx } from '@/lib/context';

/**
 * Page-load path: generate (idempotent, runs the withdrawal sweep) for the
 * viewed period first, then list, in one server action. No separate generate step.
 */
export async function loadBenefitsAction(input: Parameters<typeof q.listInstances>[1]) {
  try {
    const ctx = await getCtx();
    const viewKey = JSON.stringify(input.view);
    await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey, ctx.today, () =>
      ensureInstances(ctx, input.view),
    );
    return await q.listInstances(ctx, input);
  } catch (err) {
    console.error('[loadBenefitsAction] failed:', err);
    throw err;
  }
}

export async function loadBenefitsPageAction(input: Parameters<typeof q.listInstancesPage>[1]) {
  try {
    const ctx = await getCtx();
    // Only run ensureInstances for page 1 (offset == 0) and when not scoped to "all" search.
    // If paginating (offset > 0), instances for this period were already ensured on page 1.
    if ((!input.offset || input.offset === 0) && input.scope !== 'all') {
      const viewKey = JSON.stringify(input.view);
      await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey, ctx.today, () =>
        ensureInstances(ctx, input.view),
      );
    }
    return await q.listInstancesPage(ctx, input);
  } catch (err) {
    console.error('[loadBenefitsPageAction] failed:', err);
    throw err;
  }
}

/** Dashboard page-load: ensure instances for the view, then summarize. */
export async function loadDashboardAction(view: Parameters<typeof q.getDashboardSummary>[1]) {
  try {
    const ctx = await getCtx();
    const viewKey = JSON.stringify(view);
    await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey, ctx.today, () =>
      ensureInstances(ctx, view),
    );
    return await q.getDashboardSummary(ctx, view);
  } catch (err) {
    console.error('[loadDashboardAction] failed:', err);
    throw err;
  }
}

/** Dashboard incremental stream: ensure instances and summarize current period. */
export async function loadDashboardPeriodAction(view: Parameters<typeof q.getDashboardPeriodSummary>[1]) {
  try {
    const ctx = await getCtx();
    const viewKey = JSON.stringify(view);
    await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey, ctx.today, () =>
      ensureInstances(ctx, view),
    );
    return await q.getDashboardPeriodSummary(ctx, view);
  } catch (err) {
    console.error('[loadDashboardPeriodAction] failed:', err);
    throw err;
  }
}

/** Fast check whether the workspace has any cards yet (no instance generation). */
export async function isWorkspaceDeskEmptyAction(): Promise<boolean> {
  try {
    const ctx = await getCtx();
    return await getOrSetDeskEmptyCache(ctx.db, ctx.workspaceId, () => q.isWorkspaceDeskEmpty(ctx));
  } catch (err) {
    console.error('[isWorkspaceDeskEmptyAction] failed:', err);
    throw err;
  }
}

/** Dashboard incremental stream: get redeemed values for current quarter and year. */
export async function loadDashboardRedeemedValuesAction(today?: string) {
  try {
    const ctx = await getCtx();
    return await q.getDashboardRedeemedValues(ctx, today);
  } catch (err) {
    console.error('[loadDashboardRedeemedValuesAction] failed:', err);
    throw err;
  }
}

/** Dashboard incremental stream: get vouchers expiring in the next 30 days. */
export async function loadDashboardExpiringSoonAction(today?: string) {
  try {
    const ctx = await getCtx();
    return await q.getDashboardExpiringSoon(ctx, today);
  } catch (err) {
    console.error('[loadDashboardExpiringSoonAction] failed:', err);
    throw err;
  }
}

/** Dashboard incremental stream: get lifetime redeemed and missed totals. */
export async function loadDashboardLifetimeAction(today?: string) {
  try {
    const ctx = await getCtx();
    return await q.getDashboardLifetime(ctx, today);
  } catch (err) {
    console.error('[loadDashboardLifetimeAction] failed:', err);
    throw err;
  }
}

/** Read-only variants (no generation), e.g. for refreshing after an edit. */
export async function listInstancesAction(input: Parameters<typeof q.listInstances>[1]) {
  return q.listInstances(await getCtx(), input);
}
export async function listInstancesPageAction(input: Parameters<typeof q.listInstancesPage>[1]) {
  return q.listInstancesPage(await getCtx(), input);
}
export async function getDashboardSummaryAction(view: Parameters<typeof q.getDashboardSummary>[1]) {
  return q.getDashboardSummary(await getCtx(), view);
}

export async function listBenefitFilterOptionsAction(input?: Parameters<typeof q.listBenefitFilterOptions>[1]) {
  return q.listBenefitFilterOptions(await getCtx(), input);
}

const getCachedAttentionBucketCounts = cache(async (ctx: Ctx) => {
  return getOrSetAttentionCountsCache(ctx.db, ctx.workspaceId, () => q.getAttentionBucketCounts(ctx));
});

export async function loadAttentionCountsAction() {
  const ctx = await getCtx();
  return getCachedAttentionBucketCounts(ctx);
}

export async function listCategoryFilterOptionsAction(input?: Parameters<typeof q.listCategoryFilterOptions>[1]) {
  return q.listCategoryFilterOptions(await getCtx(), input);
}

