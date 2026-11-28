import type { Database } from '@/lib/context';
import { invalidateEnsureCooldown } from './workspace-cache';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Scoped in-memory catalog cache keyed by Database instance.
 *
 * Guarantees:
 * 1. In production: the single pooled database connection object is the key,
 *    caching shared catalog lookups across all concurrent user sessions.
 * 2. In Vitest/PGlite: each test gets its own isolated cache map that is automatically
 *    garbage-collected when the test database closes, ensuring zero cross-test leakage.
 * 3. Cache can be invalidated anytime via `invalidateCatalogCache(db)`.
 */
const dbCacheStore = new WeakMap<object, Map<string, CacheEntry<unknown>>>();

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function getOrSetCatalogCache<T>(
  db: Database,
  key: string,
  compute: () => Promise<T>,
  ttlMs: number = DEFAULT_TTL_MS,
): Promise<T> {
  const dbKey = db as object;
  let map = dbCacheStore.get(dbKey);
  if (!map) {
    map = new Map();
    dbCacheStore.set(dbKey, map);
  }

  const now = Date.now();
  const cached = map.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const value = await compute();
  map.set(key, { value, expiresAt: now + ttlMs });
  return value;
}

export function invalidateCatalogCache(db?: Database): void {
  if (db) {
    dbCacheStore.delete(db as object);
    invalidateEnsureCooldown(db);
  }
  try {
    // Optional Next.js App Router cache invalidation tag
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nextCache = require('next/cache');
    if (typeof nextCache?.revalidateTag === 'function') {
      nextCache.revalidateTag('catalog');
    }
  } catch {
    // Expected outside Next.js request contexts (e.g. CLI, vitest)
  }
}
