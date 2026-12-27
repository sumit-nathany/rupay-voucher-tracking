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
  getOrSetWorkspaceCache,
} from '@/lib/workspace-cache';
import { withAction } from './action-utils';
import type { Ctx } from '@/lib/context';
import type { ViewedPeriod } from '@/lib/periods';

function viewKey(view: ViewedPeriod): string {
  switch (view.kind) {
    case 'year':
      return `year:${view.year}`;
    case 'half':
      return `half:${view.year}:H${view.half}`;
    case 'quarter':
      return `quarter:${view.year}:Q${view.quarter}`;
    case 'month':
      return `month:${view.year}:M${view.month}`;
  }
}

/**
 * Page-load path: generate (idempotent, runs the withdrawal sweep) for the
 * viewed period first, then list, in one server action. No separate generate step.
 */
export const loadBenefitsAction = withAction(
  'loadBenefitsAction',
  async (ctx, input: Parameters<typeof q.listInstances>[1]) => {
    await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey(input.view), ctx.today, () =>
      ensureInstances(ctx, input.view),
    );
    return q.listInstances(ctx, input);
  },
);

export const loadBenefitsPageAction = withAction(
  'loadBenefitsPageAction',
  async (ctx, input: Parameters<typeof q.listInstancesPage>[1]) => {
    // Only run ensureInstances for page 1 (offset == 0) and when not scoped to "all" search.
    // If paginating (offset > 0), instances for this period were already ensured on page 1.
    if ((!input.offset || input.offset === 0) && input.scope !== 'all') {
      await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey(input.view), ctx.today, () =>
        ensureInstances(ctx, input.view),
      );
    }
    return q.listInstancesPage(ctx, input);
  },
);

/** Dashboard page-load: ensure instances for the view, then summarize. */
export const loadDashboardAction = withAction(
  'loadDashboardAction',
  async (ctx, view: Parameters<typeof q.getDashboardSummary>[1]) => {
    await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey(view), ctx.today, () =>
      ensureInstances(ctx, view),
    );
    return q.getDashboardSummary(ctx, view);
  },
);

/** Dashboard incremental stream: ensure instances and summarize current period. */
export const loadDashboardPeriodAction = withAction(
  'loadDashboardPeriodAction',
  async (ctx, view: Parameters<typeof q.getDashboardPeriodSummary>[1]) => {
    await getOrRunEnsureWithCooldown(ctx.db, ctx.workspaceId, viewKey(view), ctx.today, () =>
      ensureInstances(ctx, view),
    );
    return q.getDashboardPeriodSummary(ctx, view);
  },
);

/** Fast check whether the workspace has any cards yet (no instance generation). */
export const isWorkspaceDeskEmptyAction = withAction(
  'isWorkspaceDeskEmptyAction',
  async (ctx) => {
    return getOrSetDeskEmptyCache(ctx.db, ctx.workspaceId, () => q.isWorkspaceDeskEmpty(ctx));
  },
);

/** Dashboard incremental stream: get redeemed values for current quarter and year. */
export const loadDashboardRedeemedValuesAction = withAction(
  'loadDashboardRedeemedValuesAction',
  async (ctx, today?: string) => {
    return q.getDashboardRedeemedValues(ctx, today);
  },
);

/** Dashboard incremental stream: get vouchers expiring in the next 30 days. */
export const loadDashboardExpiringSoonAction = withAction(
  'loadDashboardExpiringSoonAction',
  async (ctx, today?: string) => {
    return q.getDashboardExpiringSoon(ctx, today);
  },
);

/** Dashboard incremental stream: get lifetime redeemed and missed totals. */
export const loadDashboardLifetimeAction = withAction(
  'loadDashboardLifetimeAction',
  async (ctx, today?: string) => {
    return q.getDashboardLifetime(ctx, today);
  },
);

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

export async function listMerchantFilterOptionsAction(input?: Parameters<typeof q.listMerchantFilterOptions>[1]) {
  return q.listMerchantFilterOptions(await getCtx(), input);
}

function filterOptionsCacheKey(input?: Parameters<typeof q.listInstanceFilterOptions>[1]): string {
  const holders = [...(input?.holderId ? [input.holderId] : []), ...(input?.holderIds ?? [])].sort().join(',');
  const cards = [...(input?.cardId ? [input.cardId] : []), ...(input?.cardIds ?? [])].sort().join(',');
  return `filterOptions:${holders}:${cards}`;
}

export async function listInstanceFilterOptionsAction(input?: Parameters<typeof q.listInstanceFilterOptions>[1]) {
  const ctx = await getCtx();
  const key = filterOptionsCacheKey(input);
  return getOrSetWorkspaceCache(ctx.db, ctx.workspaceId, key, () =>
    q.listInstanceFilterOptions(ctx, input),
  );
}
