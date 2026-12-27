import { describe, expect, it, vi } from 'vitest';
import { getOrSetCatalogCache, invalidateCatalogCache } from './catalog-cache';
import type { Database } from './context';

describe('catalog in-memory caching (catalog-cache)', () => {
  it('caches computation and serves subsequent requests from memory', async () => {
    const db = { id: 'db-1' } as unknown as Database;
    const computeFn = vi.fn().mockResolvedValue([{ id: 'card-1', name: 'Select' }]);

    // First call computes
    const res1 = await getOrSetCatalogCache(db, 'bank_card_types', computeFn);
    expect(res1).toEqual([{ id: 'card-1', name: 'Select' }]);
    expect(computeFn).toHaveBeenCalledTimes(1);

    // Second call hits cache
    const res2 = await getOrSetCatalogCache(db, 'bank_card_types', computeFn);
    expect(res2).toEqual([{ id: 'card-1', name: 'Select' }]);
    expect(computeFn).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight read per key and database', async () => {
    const db = {} as Database;
    const otherDb = {} as Database;
    let finish!: (value: string) => void;
    const read = new Promise<string>((resolve) => { finish = resolve; });
    const compute = vi.fn(() => read);
    const requests = Array.from({ length: 8 }, () => getOrSetCatalogCache(db, 'cards', compute));

    expect(compute).toHaveBeenCalledTimes(1);
    await expect(getOrSetCatalogCache(db, 'variants', async () => 'variants')).resolves.toBe('variants');
    await expect(getOrSetCatalogCache(otherDb, 'cards', async () => 'other cards')).resolves.toBe('other cards');

    finish('cards');
    await expect(Promise.all(requests)).resolves.toEqual(Array(8).fill('cards'));
  });

  it('clears a rejected in-flight read so the next caller can retry', async () => {
    const db = {} as Database;
    const error = new Error('Database unavailable');
    const compute = vi.fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce('cards');

    const results = await Promise.allSettled([
      getOrSetCatalogCache(db, 'cards', compute),
      getOrSetCatalogCache(db, 'cards', compute),
    ]);
    expect(results).toEqual(Array(2).fill({ status: 'rejected', reason: error }));
    expect(compute).toHaveBeenCalledTimes(1);
    await expect(getOrSetCatalogCache(db, 'cards', compute)).resolves.toBe('cards');
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('starts a new read after invalidation and preserves it when an old read finishes later', async () => {
    const db = {} as Database;
    let finishOldRead!: (value: string) => void;
    const oldRead = new Promise<string>((resolve) => { finishOldRead = resolve; });
    const oldRequest = getOrSetCatalogCache(db, 'cards', () => oldRead);

    invalidateCatalogCache(db);
    const compute = vi.fn().mockResolvedValue('fresh cards');
    await expect(getOrSetCatalogCache(db, 'cards', compute)).resolves.toBe('fresh cards');

    finishOldRead('old cards');
    await expect(oldRequest).resolves.toBe('old cards');
    await expect(getOrSetCatalogCache(db, 'cards', compute)).resolves.toBe('fresh cards');
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('invalidates cache cleanly on mutation', async () => {
    const db = { id: 'db-2' } as unknown as Database;
    let counter = 1;
    const computeFn = vi.fn().mockImplementation(async () => [{ count: counter++ }]);

    const res1 = await getOrSetCatalogCache(db, 'variants', computeFn);
    expect(res1).toEqual([{ count: 1 }]);

    invalidateCatalogCache(db);

    const res2 = await getOrSetCatalogCache(db, 'variants', computeFn);
    expect(res2).toEqual([{ count: 2 }]);
    expect(computeFn).toHaveBeenCalledTimes(2);
  });

  it('isolates cache per database instance (no cross-tenant or cross-test bleed)', async () => {
    const dbA = { id: 'db-a' } as unknown as Database;
    const dbB = { id: 'db-b' } as unknown as Database;

    const fnA = vi.fn().mockResolvedValue(['item-a']);
    const fnB = vi.fn().mockResolvedValue(['item-b']);

    const resA = await getOrSetCatalogCache(dbA, 'catalog_key', fnA);
    const resB = await getOrSetCatalogCache(dbB, 'catalog_key', fnB);

    expect(resA).toEqual(['item-a']);
    expect(resB).toEqual(['item-b']);
    expect(fnA).toHaveBeenCalledTimes(1);
    expect(fnB).toHaveBeenCalledTimes(1);
  });

  it('recomputes when TTL has expired', async () => {
    const db = { id: 'db-3' } as unknown as Database;
    let callCount = 0;
    const computeFn = vi.fn().mockImplementation(async () => ++callCount);

    // Set TTL = -1ms so it immediately expires
    const res1 = await getOrSetCatalogCache(db, 'short_lived', computeFn, -1);
    expect(res1).toBe(1);

    const res2 = await getOrSetCatalogCache(db, 'short_lived', computeFn, -1);
    expect(res2).toBe(2);
    expect(computeFn).toHaveBeenCalledTimes(2);
  });

  it('measures TTL from when a read starts', async () => {
    const db = {} as Database;
    vi.useFakeTimers();
    try {
      const compute = vi.fn()
        .mockImplementationOnce(async () => {
          vi.advanceTimersByTime(2);
          return 'old cards';
        })
        .mockResolvedValueOnce('fresh cards');

      await expect(getOrSetCatalogCache(db, 'cards', compute, 1)).resolves.toBe('old cards');
      await expect(getOrSetCatalogCache(db, 'cards', compute, 1)).resolves.toBe('fresh cards');
      expect(compute).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('evicts oldest entries once MAX_ENTRIES (500) is exceeded', async () => {
    const db = { id: 'db-bounded' } as unknown as Database;
    const computeFn = vi.fn().mockImplementation(async () => 'val');

    for (let i = 0; i < 550; i++) {
      await getOrSetCatalogCache(db, `k-${i}`, computeFn, 60_000);
    }
    expect(computeFn).toHaveBeenCalledTimes(550);

    // Newest entry (k-549) must still be cached
    await getOrSetCatalogCache(db, 'k-549', computeFn, 60_000);
    expect(computeFn).toHaveBeenCalledTimes(550);

    // Oldest entry (k-0) must have been evicted and recomputed
    await getOrSetCatalogCache(db, 'k-0', computeFn, 60_000);
    expect(computeFn).toHaveBeenCalledTimes(551);
  });

  it('sweeps expired entries lazily while preserving live entries', async () => {
    const db = { id: 'db-sweep' } as unknown as Database;
    const computeFn = vi.fn().mockImplementation(async () => 'ok');

    await getOrSetCatalogCache(db, 'live-key', computeFn, 60_000);
    for (let i = 0; i < 400; i++) {
      await getOrSetCatalogCache(db, `exp-${i}`, computeFn, -1);
    }

    const callsBefore = computeFn.mock.calls.length;
    await getOrSetCatalogCache(db, 'live-key', computeFn, 60_000);
    expect(computeFn).toHaveBeenCalledTimes(callsBefore);
  });
});
