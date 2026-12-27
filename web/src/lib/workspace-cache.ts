import type { Database } from '@/lib/context';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Scoped in-memory workspace cache keyed by Database instance.
 *
 * Guarantees:
 * 1. In production: the single pooled database connection object is the key,
 *    caching lightweight reads (desk empty, attention counts, ensure cooldowns)
 *    across user requests on the same connection.
 * 2. In Vitest/PGlite: each test gets its own isolated cache map that is automatically
 *    garbage-collected when the test database closes, ensuring zero cross-test leakage.
 * 3. Granular cache invalidation on mutations (cards, overrides, instances).
 */
const dbWorkspaceStore = new WeakMap<object, Map<string, CacheEntry<unknown>>>();

const DEFAULT_ENSURE_COOLDOWN_MS = 60 * 1000; // 60 seconds
const DEFAULT_DESK_EMPTY_TTL_MS = 2 * 60 * 1000; // 2 minutes
const DEFAULT_ATTENTION_TTL_MS = 15 * 1000; // 15 seconds
const DEFAULT_FILTER_OPTIONS_TTL_MS = 60 * 1000; // 60 seconds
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

function getOrCreateStore(db: Database): Map<string, CacheEntry<unknown>> {
  const key = db as object;
  let map = dbWorkspaceStore.get(key);
  if (!map) {
    map = new Map();
    dbWorkspaceStore.set(key, map);
  }
  return map;
}

export async function getOrRunEnsureWithCooldown<T>(
  db: Database,
  workspaceId: string,
  viewKey: string,
  today: string,
  run: () => Promise<T>,
  ttlMs: number = DEFAULT_ENSURE_COOLDOWN_MS,
): Promise<T> {
  const map = getOrCreateStore(db);
  const cacheKey = `ensure:${workspaceId}:${viewKey}:${today}`;
  const now = Date.now();
  const cached = map.get(cacheKey) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const result = await run();
  setBoundedEntry(map, cacheKey, result, now + ttlMs, now);
  return result;
}

export async function getOrSetDeskEmptyCache(
  db: Database,
  workspaceId: string,
  compute: () => Promise<boolean>,
  ttlMs: number = DEFAULT_DESK_EMPTY_TTL_MS,
): Promise<boolean> {
  const map = getOrCreateStore(db);
  const cacheKey = `deskEmpty:${workspaceId}`;
  const now = Date.now();
  const cached = map.get(cacheKey) as CacheEntry<boolean> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const result = await compute();
  setBoundedEntry(map, cacheKey, result, now + ttlMs, now);
  return result;
}

export async function getOrSetAttentionCountsCache<T>(
  db: Database,
  workspaceId: string,
  compute: () => Promise<T>,
  ttlMs: number = DEFAULT_ATTENTION_TTL_MS,
): Promise<T> {
  return getOrSetWorkspaceCache(db, workspaceId, 'attention', compute, ttlMs);
}

export async function getOrSetWorkspaceCache<T>(
  db: Database,
  workspaceId: string,
  key: string,
  compute: () => Promise<T>,
  ttlMs: number = DEFAULT_FILTER_OPTIONS_TTL_MS,
): Promise<T> {
  const map = getOrCreateStore(db);
  const cacheKey = `${key}:${workspaceId}`;
  const now = Date.now();
  const cached = map.get(cacheKey) as CacheEntry<Promise<T>> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  // Store the in-flight read so invalidation can discard it before it completes.
  const result = compute();
  setBoundedEntry(map, cacheKey, result, now + ttlMs, now);
  try {
    return await result;
  } catch (error) {
    if (map.get(cacheKey)?.value === result) map.delete(cacheKey);
    throw error;
  }
}

export function invalidateEnsureCooldown(db?: Database, workspaceId?: string): void {
  if (!db) return;
  const map = dbWorkspaceStore.get(db as object);
  if (!map) return;
  if (!workspaceId) {
    for (const key of map.keys()) {
      if (key.startsWith('ensure:')) {
        map.delete(key);
      }
    }
    return;
  }
  const prefix = `ensure:${workspaceId}:`;
  for (const key of map.keys()) {
    if (key.startsWith(prefix)) {
      map.delete(key);
    }
  }
}

export function invalidateDeskEmptyCache(db?: Database, workspaceId?: string): void {
  if (!db) return;
  const map = dbWorkspaceStore.get(db as object);
  if (!map) return;
  if (!workspaceId) {
    for (const key of map.keys()) {
      if (key.startsWith('deskEmpty:')) {
        map.delete(key);
      }
    }
    return;
  }
  map.delete(`deskEmpty:${workspaceId}`);
}

export function invalidateAttentionCountsCache(db?: Database, workspaceId?: string): void {
  if (!db) return;
  const map = dbWorkspaceStore.get(db as object);
  if (!map) return;
  if (!workspaceId) {
    for (const key of map.keys()) {
      if (key.startsWith('attention:')) {
        map.delete(key);
      }
    }
    return;
  }
  map.delete(`attention:${workspaceId}`);
}

export function invalidateFilterOptionsCache(db?: Database, workspaceId?: string): void {
  if (!db) return;
  const map = dbWorkspaceStore.get(db as object);
  if (!map) return;
  if (!workspaceId) {
    for (const key of map.keys()) {
      if (key.startsWith('filterOptions:')) {
        map.delete(key);
      }
    }
    return;
  }
  const suffix = `:${workspaceId}`;
  for (const key of map.keys()) {
    if (key.startsWith('filterOptions:') && key.endsWith(suffix)) {
      map.delete(key);
    }
  }
}

export function invalidateWorkspaceCache(db?: Database, workspaceId?: string): void {
  invalidateEnsureCooldown(db, workspaceId);
  invalidateDeskEmptyCache(db, workspaceId);
  invalidateAttentionCountsCache(db, workspaceId);
  invalidateFilterOptionsCache(db, workspaceId);
}
