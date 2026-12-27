/**
 * Session layer: the ONLY place a Ctx is constructed in production.
 *
 * Identity is the Supabase auth user id (never email). '@/db' and
 * 'next/headers' are imported lazily so provisionWorkspace() can be unit
 * tested against PGlite without DATABASE_URL or a Next request scope.
 */
import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import type { JwtPayload, SupabaseClient, User } from '@supabase/supabase-js';
import { eq } from 'drizzle-orm';
import { systemAdmins, workspaceMembers, workspaces } from '@/db/schema';
import { AuthzError, type Ctx, type Database } from '@/lib/context';
import { today } from '@/lib/periods';

export interface Membership {
  workspaceId: string;
  role: 'admin' | 'member';
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const AUTH_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const AUTH_CACHE_MAX_ENTRIES = 500;
const AUTH_CACHE_SWEEP_THRESHOLD = 256;

const membershipCacheStore = new WeakMap<Database, Map<string, CacheEntry<Membership>>>();
const systemAdminCacheStore = new WeakMap<Database, Map<string, CacheEntry<boolean>>>();

function setBoundedAuthEntry<T>(
  store: WeakMap<Database, Map<string, CacheEntry<T>>>,
  db: Database,
  key: string,
  value: T,
  ttlMs: number = AUTH_CACHE_TTL_MS,
): void {
  let map = store.get(db);
  if (!map) {
    map = new Map();
    store.set(db, map);
  }
  const now = Date.now();
  if (map.size >= AUTH_CACHE_SWEEP_THRESHOLD) {
    for (const [k, v] of map) {
      if (v.expiresAt <= now) {
        map.delete(k);
      }
    }
  }
  map.delete(key);
  map.set(key, { value, expiresAt: now + ttlMs });
  if (map.size > AUTH_CACHE_MAX_ENTRIES) {
    let overflow = map.size - AUTH_CACHE_MAX_ENTRIES;
    for (const k of map.keys()) {
      map.delete(k);
      if (--overflow <= 0) break;
    }
  }
}

function getBoundedAuthEntry<T>(
  store: WeakMap<Database, Map<string, CacheEntry<T>>>,
  db: Database,
  key: string,
): { hit: true; value: T } | { hit: false } {
  const map = store.get(db);
  if (!map) return { hit: false };
  const entry = map.get(key);
  if (!entry) return { hit: false };
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return { hit: false };
  }
  return { hit: true, value: entry.value };
}

export function invalidateMembershipCache(db: Database, userId?: string): void {
  if (!userId) {
    membershipCacheStore.delete(db);
    return;
  }
  membershipCacheStore.get(db)?.delete(userId);
}

export function invalidateSystemAdminCache(db: Database, userId?: string): void {
  if (!userId) {
    systemAdminCacheStore.delete(db);
    return;
  }
  systemAdminCacheStore.get(db)?.delete(userId);
}

async function findMembership(db: Database, userId: string): Promise<Membership | null> {
  const cached = getBoundedAuthEntry(membershipCacheStore, db, userId);
  if (cached.hit) return cached.value;
  const [m] = await db
    .select({ workspaceId: workspaceMembers.workspaceId, role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId));
  if (!m) return null;
  const membership: Membership = { workspaceId: m.workspaceId, role: m.role as Membership['role'] };
  setBoundedAuthEntry(membershipCacheStore, db, userId, membership);
  return membership;
}

class LostRace extends Error {}

/**
 * Resolve user -> workspace, creating workspace + owner membership (role
 * 'admin') in ONE transaction on first login. Idempotent and race-safe: the
 * loser of a concurrent first-login hits workspace_members.user_id UNIQUE,
 * rolls its workspace insert back (no orphan) and returns the winner's row.
 */
export async function provisionWorkspace(db: Database, userId: string): Promise<Membership> {
  const existing = await findMembership(db, userId);
  if (existing) return existing;
  try {
    const created = await db.transaction(async (tx) => {
      const [ws] = await tx.insert(workspaces).values({ name: 'My workspace' }).returning({ id: workspaces.id });
      const inserted = await tx
        .insert(workspaceMembers)
        .values({ workspaceId: ws.id, userId, role: 'admin' })
        .onConflictDoNothing({ target: workspaceMembers.userId })
        .returning({ workspaceId: workspaceMembers.workspaceId });
      if (inserted.length === 0) throw new LostRace(); // roll back the orphan workspace
      return { workspaceId: ws.id, role: 'admin' as const };
    });
    setBoundedAuthEntry(membershipCacheStore, db, userId, created);
    return created;
  } catch (e) {
    if (!(e instanceof LostRace)) throw e;
    const winner = await findMembership(db, userId);
    if (!winner) throw new Error('Workspace provisioning failed');
    return winner;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isSystemAdmin = cache(async (db: Database, userId: string): Promise<boolean> => {
  if (!UUID_REGEX.test(userId)) return false;
  const cached = getBoundedAuthEntry(systemAdminCacheStore, db, userId);
  if (cached.hit) return cached.value;
  const [row] = await db.select({ id: systemAdmins.id }).from(systemAdmins).where(eq(systemAdmins.userId, userId));
  const value = !!row;
  setBoundedAuthEntry(systemAdminCacheStore, db, userId, value);
  return value;
});

/** Gate for shared-catalog writes. Keyed on auth user id, never email. */
export async function requireSystemAdmin(ctx: Ctx): Promise<void> {
  if (!(await isSystemAdmin(ctx.db, ctx.userId))) throw new AuthzError('System admin only');
}

/** Cookie-bound Supabase server client (Server Actions / Route Handlers / RSC). */
export async function createSupabaseServerClient() {
  const { cookies } = await import('next/headers');
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Called from a Server Component: cookie writes are ignored; middleware refreshes the session.
        }
      },
    },
  });
}

/** Build the request Ctx from the Supabase session. Throws AuthzError if unauthenticated. */
export async function getCtx(): Promise<Ctx> {
  const { ctx } = await getCtxAndUser();
  return ctx;
}

export const EMAIL_NOT_CONFIRMED_MESSAGE = 'Confirm your email to continue.';

export class EmailNotConfirmedError extends AuthzError {
  constructor(message = EMAIL_NOT_CONFIRMED_MESSAGE) {
    super(message);
    this.name = 'EmailNotConfirmedError';
  }
}

/** Minimal verified user identity derived from JWT claims (or authoritative getUser fallback). */
export interface SessionUser {
  id: string;
  email?: string;
  email_confirmed_at?: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
}

/** Reject unconfirmed Supabase users before resolving or provisioning a workspace. */
export function assertEmailConfirmed(user: Pick<User, 'email_confirmed_at'>): void {
  if (!user.email_confirmed_at) throw new EmailNotConfirmedError();
}

/** Construct a SessionUser from verified Supabase JWT claims returned by getClaims(). */
export function sessionUserFromClaims(claims: JwtPayload): SessionUser {
  const userMetadata =
    claims.user_metadata && typeof claims.user_metadata === 'object'
      ? (claims.user_metadata as Record<string, unknown>)
      : {};
  const appMetadata =
    claims.app_metadata && typeof claims.app_metadata === 'object'
      ? (claims.app_metadata as Record<string, unknown>)
      : {};

  let emailConfirmedAt: string | undefined;
  if (typeof claims.email_confirmed_at === 'string' && claims.email_confirmed_at.length > 0) {
    emailConfirmedAt = claims.email_confirmed_at;
  } else if (userMetadata.email_verified === true) {
    emailConfirmedAt =
      typeof claims.iat === 'number' && Number.isFinite(claims.iat)
        ? new Date(claims.iat * 1000).toISOString()
        : 'verified';
  }

  return {
    id: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : undefined,
    email_confirmed_at: emailConfirmedAt,
    user_metadata: userMetadata,
    app_metadata: appMetadata,
  };
}

/**
 * Verify the request session locally via ES256 JWKS (`getClaims()`, ~0.8 ms cached).
 * Falls back to authoritative `getUser()` only when the JWT omits `email_verified`
 * and `email_confirmed_at` so confirmed users on legacy tokens are never locked out.
 */
export async function resolveSessionUser(
  supabase: Pick<SupabaseClient, 'auth'>,
): Promise<SessionUser> {
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) throw new AuthzError('Not authenticated');

  const claimsUser = sessionUserFromClaims(data.claims);
  if (claimsUser.email_confirmed_at) return claimsUser;

  // Explicit false in JWT claims: reject immediately without a network round-trip.
  if (claimsUser.user_metadata.email_verified === false) {
    throw new EmailNotConfirmedError();
  }

  // Claim missing (e.g. legacy token or non-standard provider): verify authoritatively.
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) throw new AuthzError('Not authenticated');
  assertEmailConfirmed(userData.user);
  return {
    id: userData.user.id,
    email: userData.user.email,
    email_confirmed_at: userData.user.email_confirmed_at,
    user_metadata: userData.user.user_metadata ?? {},
    app_metadata: userData.user.app_metadata ?? {},
  };
}

/** Enforce confirmed email before resolving/provisioning workspace membership. */
export async function resolveWorkspaceForUser(
  db: Database,
  user: Pick<User, 'id' | 'email_confirmed_at'>,
): Promise<Membership> {
  assertEmailConfirmed(user);
  return provisionWorkspace(db, user.id);
}

/** Build Ctx and return the verified session user in one call. Throws AuthzError if unauthenticated. */
export const getCtxAndUser = cache(async (): Promise<{ ctx: Ctx; user: SessionUser }> => {
  const supabase = await createSupabaseServerClient();
  const user = await resolveSessionUser(supabase);
  assertEmailConfirmed(user);
  const { db } = await import('@/db');
  const m = await resolveWorkspaceForUser(db, user);
  return {
    ctx: { userId: user.id, workspaceId: m.workspaceId, role: m.role, db, today: today() },
    user,
  };
});
