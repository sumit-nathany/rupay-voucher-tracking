import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@/lib/context';
import {
  getOrRunEnsureWithCooldown,
  getOrSetDeskEmptyCache,
  getOrSetAttentionCountsCache,
  getOrSetWorkspaceCache,
  invalidateEnsureCooldown,
  invalidateDeskEmptyCache,
  invalidateAttentionCountsCache,
  invalidateFilterOptionsCache,
  invalidateWorkspaceCache,
} from './workspace-cache';

describe('workspace-cache', () => {
  it('deduplicates ensureInstances calls within the cooldown window', async () => {
    const fakeDb = {} as unknown as Database;
    const compute = vi.fn().mockResolvedValue({ inserted: 3, withdrawn: 0, restored: 0 });

    const res1 = await getOrRunEnsureWithCooldown(fakeDb, 'ws-1', 'quarter-2026-3', '2026-08-15', compute, 1000);
    expect(res1).toEqual({ inserted: 3, withdrawn: 0, restored: 0 });
    expect(compute).toHaveBeenCalledTimes(1);

    // Second call within TTL should return cached value without invoking compute
    const res2 = await getOrRunEnsureWithCooldown(fakeDb, 'ws-1', 'quarter-2026-3', '2026-08-15', compute, 1000);
    expect(res2).toEqual({ inserted: 3, withdrawn: 0, restored: 0 });
    expect(compute).toHaveBeenCalledTimes(1);

    // Different workspace or viewKey should invoke compute
    const res3 = await getOrRunEnsureWithCooldown(fakeDb, 'ws-2', 'quarter-2026-3', '2026-08-15', compute, 1000);
    expect(res3).toEqual({ inserted: 3, withdrawn: 0, restored: 0 });
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('invalidates ensure cooldown correctly per workspace', async () => {
    const fakeDb = {} as unknown as Database;
    const compute = vi.fn().mockResolvedValue({ inserted: 1, withdrawn: 0, restored: 0 });

    await getOrRunEnsureWithCooldown(fakeDb, 'ws-1', 'v1', '2026-08-15', compute, 5000);
    await getOrRunEnsureWithCooldown(fakeDb, 'ws-2', 'v1', '2026-08-15', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(2);

    // Invalidate ws-1 only
    invalidateEnsureCooldown(fakeDb, 'ws-1');

    await getOrRunEnsureWithCooldown(fakeDb, 'ws-1', 'v1', '2026-08-15', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(3);

    // ws-2 should still be cached
    await getOrRunEnsureWithCooldown(fakeDb, 'ws-2', 'v1', '2026-08-15', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(3);
  });

  it('caches and invalidates desk empty status', async () => {
    const fakeDb = {} as unknown as Database;
    const compute = vi.fn().mockResolvedValue(false);

    const val1 = await getOrSetDeskEmptyCache(fakeDb, 'ws-1', compute, 5000);
    expect(val1).toBe(false);
    expect(compute).toHaveBeenCalledTimes(1);

    const val2 = await getOrSetDeskEmptyCache(fakeDb, 'ws-1', compute, 5000);
    expect(val2).toBe(false);
    expect(compute).toHaveBeenCalledTimes(1);

    invalidateDeskEmptyCache(fakeDb, 'ws-1');

    await getOrSetDeskEmptyCache(fakeDb, 'ws-1', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('caches and invalidates attention counts', async () => {
    const fakeDb = {} as unknown as Database;
    const mockCounts = { total: 5, order_now: 2, expiring_soon: 1, awaiting_coupon: 1, lapsed: 1 };
    const compute = vi.fn().mockResolvedValue(mockCounts);

    const val1 = await getOrSetAttentionCountsCache(fakeDb, 'ws-1', compute, 5000);
    expect(val1).toEqual(mockCounts);
    expect(compute).toHaveBeenCalledTimes(1);

    const val2 = await getOrSetAttentionCountsCache(fakeDb, 'ws-1', compute, 5000);
    expect(val2).toEqual(mockCounts);
    expect(compute).toHaveBeenCalledTimes(1);

    invalidateAttentionCountsCache(fakeDb, 'ws-1');

    await getOrSetAttentionCountsCache(fakeDb, 'ws-1', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('invalidateWorkspaceCache invalidates all caches for the workspace', async () => {
    const fakeDb = {} as unknown as Database;
    const c1 = vi.fn().mockResolvedValue({ inserted: 0, withdrawn: 0, restored: 0 });
    const c2 = vi.fn().mockResolvedValue(false);
    const c3 = vi.fn().mockResolvedValue({ total: 1 });

    await getOrRunEnsureWithCooldown(fakeDb, 'ws-1', 'v1', '2026-08-15', c1, 5000);
    await getOrSetDeskEmptyCache(fakeDb, 'ws-1', c2, 5000);
    await getOrSetAttentionCountsCache(fakeDb, 'ws-1', c3, 5000);

    expect(c1).toHaveBeenCalledTimes(1);
    expect(c2).toHaveBeenCalledTimes(1);
    expect(c3).toHaveBeenCalledTimes(1);

    invalidateWorkspaceCache(fakeDb, 'ws-1');

    await getOrRunEnsureWithCooldown(fakeDb, 'ws-1', 'v1', '2026-08-15', c1, 5000);
    await getOrSetDeskEmptyCache(fakeDb, 'ws-1', c2, 5000);
    await getOrSetAttentionCountsCache(fakeDb, 'ws-1', c3, 5000);

    expect(c1).toHaveBeenCalledTimes(2);
    expect(c2).toHaveBeenCalledTimes(2);
    expect(c3).toHaveBeenCalledTimes(2);
  });

  it('guarantees complete isolation across distinct Database instances', async () => {
    const dbA = { id: 'dbA' } as unknown as Database;
    const dbB = { id: 'dbB' } as unknown as Database;
    const compute = vi.fn().mockResolvedValue(false);

    await getOrSetDeskEmptyCache(dbA, 'ws-1', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(1);

    // dbB must have separate cache
    await getOrSetDeskEmptyCache(dbB, 'ws-1', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('evicts oldest entries once MAX_ENTRIES (500) is exceeded', async () => {
    const fakeDb = { id: 'db-bounded' } as unknown as Database;
    const compute = vi.fn().mockResolvedValue(true);

    for (let i = 0; i < 550; i++) {
      await getOrSetDeskEmptyCache(fakeDb, `ws-${i}`, compute, 60_000);
    }
    expect(compute).toHaveBeenCalledTimes(550);

    // Newest entry (ws-549) must still be cached
    await getOrSetDeskEmptyCache(fakeDb, 'ws-549', compute, 60_000);
    expect(compute).toHaveBeenCalledTimes(550);

    // Oldest entry (ws-0) must have been evicted and recomputed
    await getOrSetDeskEmptyCache(fakeDb, 'ws-0', compute, 60_000);
    expect(compute).toHaveBeenCalledTimes(551);
  });

  it('sweeps expired entries lazily without retaining them indefinitely', async () => {
    const fakeDb = { id: 'db-sweep' } as unknown as Database;
    const compute = vi.fn().mockResolvedValue(false);

    // Seed one live entry, then insert > SWEEP_THRESHOLD expired entries
    await getOrSetDeskEmptyCache(fakeDb, 'ws-live', compute, 60_000);
    for (let i = 0; i < 400; i++) {
      await getOrSetDeskEmptyCache(fakeDb, `ws-exp-${i}`, compute, -1);
    }

    // Live entry must remain cached after sweep
    const callsBefore = compute.mock.calls.length;
    await getOrSetDeskEmptyCache(fakeDb, 'ws-live', compute, 60_000);
    expect(compute).toHaveBeenCalledTimes(callsBefore);
  });

  it('caches generic workspace entries and invalidates filterOptions per workspace', async () => {
    const fakeDb = {} as unknown as Database;
    const compute = vi.fn().mockResolvedValue({ categories: [], merchants: [], benefits: [] });

    await getOrSetWorkspaceCache(fakeDb, 'ws-1', 'filterOptions::', compute, 5000);
    await getOrSetWorkspaceCache(fakeDb, 'ws-1', 'filterOptions::', compute, 5000);
    await getOrSetWorkspaceCache(fakeDb, 'ws-2', 'filterOptions::', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(2);

    invalidateFilterOptionsCache(fakeDb, 'ws-1');
    await getOrSetWorkspaceCache(fakeDb, 'ws-1', 'filterOptions::', compute, 5000);
    await getOrSetWorkspaceCache(fakeDb, 'ws-2', 'filterOptions::', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(3);

    invalidateWorkspaceCache(fakeDb, 'ws-2');
    await getOrSetWorkspaceCache(fakeDb, 'ws-2', 'filterOptions::', compute, 5000);
    expect(compute).toHaveBeenCalledTimes(4);
  });

  it('does not repopulate invalidated filter options when an older read completes', async () => {
    const fakeDb = {} as unknown as Database;
    const { promise, resolve } = Promise.withResolvers<string>();
    const key = 'filterOptions::';
    const older = getOrSetWorkspaceCache(fakeDb, 'ws-1', key, () => promise);

    invalidateFilterOptionsCache(fakeDb, 'ws-1');
    const compute = vi.fn().mockResolvedValue('new merchant');
    await expect(getOrSetWorkspaceCache(fakeDb, 'ws-1', key, compute)).resolves.toBe('new merchant');
    resolve('old merchant');
    await older;

    await expect(getOrSetWorkspaceCache(fakeDb, 'ws-1', key, compute)).resolves.toBe('new merchant');
    expect(compute).toHaveBeenCalledOnce();
  });
});
