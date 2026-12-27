import type { Database } from '@/lib/context';
import { invalidateEnsureCooldown } from './workspace-cache';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface CatalogCache {
  entries: Map<string, CacheEntry<unknown>>;
  inFlight: Map<string, Promise<unknown>>;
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
const dbCacheStore = new WeakMap<object, CatalogCache>();

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ENTRIES = 500;
const SWEEP_THRESHOLD = 256;

function setBoundedEntry(
  map: Map<string, CacheEntry<unknown>>,
  key: string,
  value: unknown,
  expiresAt: number,
  now: number,
): void {
  if (map.size >= SWEEP_THRESHOLD) {
    for (const [k, v] of map) {
      if (v.expiresAt <= now) {
        map.delete(k);
      }
    }
  }
  map.delete(key);
  map.set(key, { value, expiresAt });
  if (map.size > MAX_ENTRIES) {
    let overflow = map.size - MAX_ENTRIES;
    for (const k of map.keys()) {
      map.delete(k);
      if (--overflow <= 0) break;
    }
  }
}

export async function getOrSetCatalogCache<T>(
  db: Database,
  key: string,
  compute: () => Promise<T>,
  ttlMs: number = DEFAULT_TTL_MS,
): Promise<T> {
  const dbKey = db as object;
  let cache = dbCacheStore.get(dbKey);
  if (!cache) {
    cache = { entries: new Map(), inFlight: new Map() };
    dbCacheStore.set(dbKey, cache);
  }

  const { entries, inFlight } = cache;
  const now = Date.now();
  const cached = entries.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;

  const request = compute()
    .then((value) => {
      // An invalidation detaches old reads so they cannot repopulate the cache.
      if (dbCacheStore.get(dbKey) === cache) {
        setBoundedEntry(entries, key, value, now + ttlMs, now);
      }
      return value;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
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
