/**
 * Session layer: the ONLY place a Ctx is constructed in production.
 *
 * Identity is the Supabase auth user id (never email). '@/db' and
 * 'next/headers' are imported lazily so provisionWorkspace() can be unit
 * tested against PGlite without DATABASE_URL or a Next request scope.
 */
import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import { eq } from 'drizzle-orm';
import { systemAdmins, workspaceMembers, workspaces } from '@/db/schema';
import { AuthzError, type Ctx, type Database } from '@/lib/context';
import { today } from '@/lib/periods';

export interface Membership {
  workspaceId: string;
  role: 'admin' | 'member';
}

async function findMembership(db: Database, userId: string): Promise<Membership | null> {
  const [m] = await db
    .select({ workspaceId: workspaceMembers.workspaceId, role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId));
  return m ? { workspaceId: m.workspaceId, role: m.role as Membership['role'] } : null;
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
    return await db.transaction(async (tx) => {
      const [ws] = await tx.insert(workspaces).values({ name: 'My workspace' }).returning({ id: workspaces.id });
      const inserted = await tx
        .insert(workspaceMembers)
        .values({ workspaceId: ws.id, userId, role: 'admin' })
        .onConflictDoNothing({ target: workspaceMembers.userId })
        .returning({ workspaceId: workspaceMembers.workspaceId });
      if (inserted.length === 0) throw new LostRace(); // roll back the orphan workspace
      return { workspaceId: ws.id, role: 'admin' as const };
    });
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
  const [row] = await db.select({ id: systemAdmins.id }).from(systemAdmins).where(eq(systemAdmins.userId, userId));
  return !!row;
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

/** Reject unconfirmed Supabase users before resolving or provisioning a workspace. */
export function assertEmailConfirmed(user: Pick<User, 'email_confirmed_at'>): void {
  if (!user.email_confirmed_at) throw new EmailNotConfirmedError();
}

/** Enforce confirmed email before resolving/provisioning workspace membership. */
export async function resolveWorkspaceForUser(
  db: Database,
  user: Pick<User, 'id' | 'email_confirmed_at'>,
): Promise<Membership> {
  assertEmailConfirmed(user);
  return provisionWorkspace(db, user.id);
}

/** Build Ctx and return the Supabase Auth user in one call. Throws AuthzError if unauthenticated. */
export const getCtxAndUser = cache(async (): Promise<{ ctx: Ctx; user: User }> => {
  const supabase = await createSupabaseServerClient();
  // getUser() validates the JWT with Supabase Auth; getSession() would trust the cookie.
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new AuthzError('Not authenticated');
  assertEmailConfirmed(data.user);
  const { db } = await import('@/db');
  // Resolve workspace membership and warm the React-cached system-admin check in parallel.
  const [m] = await Promise.all([
    resolveWorkspaceForUser(db, data.user),
    isSystemAdmin(db, data.user.id),
  ]);
  return {
    ctx: { userId: data.user.id, workspaceId: m.workspaceId, role: m.role, db, today: today() },
    user: data.user,
  };
});
