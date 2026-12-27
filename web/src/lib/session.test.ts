import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JwtPayload, SupabaseClient } from '@supabase/supabase-js';
import { createTestDb } from '@/test/db';
import { systemAdmins, workspaceMembers, workspaces } from '@/db/schema';
import { AuthzError, type Ctx, type Database } from '@/lib/context';
import {
  EMAIL_NOT_CONFIRMED_MESSAGE,
  EmailNotConfirmedError,
  assertEmailConfirmed,
  invalidateMembershipCache,
  invalidateSystemAdminCache,
  isSystemAdmin,
  provisionWorkspace,
  requireSystemAdmin,
  resolveSessionUser,
  resolveWorkspaceForUser,
  sessionUserFromClaims,
} from './session';

let db: Database;
let close: () => Promise<void>;
beforeAll(async () => ({ db, close } = await createTestDb()));
afterAll(() => close());

describe('provisionWorkspace', () => {
  it('creates workspace + admin membership once, idempotently', async () => {
    const u = crypto.randomUUID();
    const a = await provisionWorkspace(db, u);
    const b = await provisionWorkspace(db, u);
    expect(b).toEqual(a);
    expect(a.role).toBe('admin');
  });
  it('is race-safe: concurrent first logins yield one workspace, no orphans', async () => {
    const before = (await db.select().from(workspaces)).length;
    const u = crypto.randomUUID();
    const rs = await Promise.all([1, 2, 3, 4].map(() => provisionWorkspace(db, u)));
    expect(new Set(rs.map((r) => r.workspaceId)).size).toBe(1);
    expect((await db.select().from(workspaces)).length).toBe(before + 1);
    expect((await db.select().from(workspaceMembers)).filter((m) => m.userId === u).length).toBe(1);
  });
  it('different users get different workspaces', async () => {
    const a = await provisionWorkspace(db, crypto.randomUUID());
    const b = await provisionWorkspace(db, crypto.randomUUID());
    expect(a.workspaceId).not.toBe(b.workspaceId);
  });
});

describe('requireSystemAdmin', () => {
  it('allows listed user id, rejects others', async () => {
    const admin = crypto.randomUUID();
    await db.insert(systemAdmins).values({ userId: admin });
    const mk = (userId: string) => ({ userId, workspaceId: crypto.randomUUID(), role: 'admin', db, today: '2026-10-09' }) as Ctx;
    await expect(requireSystemAdmin(mk(admin))).resolves.toBeUndefined();
    await expect(requireSystemAdmin(mk(crypto.randomUUID()))).rejects.toBeInstanceOf(AuthzError);
  });
});

describe('email confirmation gate', () => {
  it('assertEmailConfirmed allows confirmed users and rejects missing timestamps', () => {
    expect(() => assertEmailConfirmed({ email_confirmed_at: '2026-12-27T10:00:00.000Z' })).not.toThrow();
    expect(() => assertEmailConfirmed({ email_confirmed_at: undefined })).toThrow(EmailNotConfirmedError);
    expect(() => assertEmailConfirmed({ email_confirmed_at: '' })).toThrow(EMAIL_NOT_CONFIRMED_MESSAGE);
    try {
      assertEmailConfirmed({ email_confirmed_at: undefined });
    } catch (err) {
      expect(err).toBeInstanceOf(AuthzError);
      expect(err).toBeInstanceOf(EmailNotConfirmedError);
    }
  });

  it('resolveWorkspaceForUser rejects unconfirmed users without creating a workspace', async () => {
    const before = (await db.select().from(workspaces)).length;
    const u = crypto.randomUUID();
    await expect(resolveWorkspaceForUser(db, { id: u, email_confirmed_at: undefined })).rejects.toBeInstanceOf(
      EmailNotConfirmedError,
    );
    expect((await db.select().from(workspaces)).length).toBe(before);
    expect((await db.select().from(workspaceMembers)).filter((m) => m.userId === u).length).toBe(0);
  });

  it('resolveWorkspaceForUser blocks existing members if email is unconfirmed', async () => {
    const u = crypto.randomUUID();
    await provisionWorkspace(db, u);
    await expect(resolveWorkspaceForUser(db, { id: u, email_confirmed_at: undefined })).rejects.toBeInstanceOf(
      EmailNotConfirmedError,
    );
  });

  it('resolveWorkspaceForUser provisions confirmed users and stays race-safe', async () => {
    const before = (await db.select().from(workspaces)).length;
    const u = crypto.randomUUID();
    const rs = await Promise.all(
      [1, 2, 3].map(() => resolveWorkspaceForUser(db, { id: u, email_confirmed_at: '2026-12-27T10:00:00.000Z' })),
    );
    expect(new Set(rs.map((r) => r.workspaceId)).size).toBe(1);
    expect((await db.select().from(workspaces)).length).toBe(before + 1);
  });
});

function mockAuthClient(overrides: {
  getClaims?: () => Promise<unknown>;
  getUser?: () => Promise<unknown>;
}): Pick<SupabaseClient, 'auth'> {
  return {
    auth: {
      getClaims: overrides.getClaims ?? vi.fn(),
      getUser: overrides.getUser ?? vi.fn(),
    } as unknown as SupabaseClient['auth'],
  };
}

function makeClaims(partial: Partial<JwtPayload> = {}): JwtPayload {
  return {
    iss: 'https://example.supabase.co/auth/v1',
    sub: '11111111-1111-1111-1111-111111111111',
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: 1735300000,
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: 1735300000 }],
    session_id: '22222222-2222-2222-2222-222222222222',
    email: 'user@example.com',
    role: 'authenticated',
    app_metadata: { provider: 'email' },
    user_metadata: { email_verified: true, full_name: 'Test User' },
    ...partial,
  };
}

describe('resolveSessionUser (getClaims fast path)', () => {
  it('returns verified SessionUser locally without calling getUser() when email_verified is true', async () => {
    const getUser = vi.fn();
    const claims = makeClaims();
    const supabase = mockAuthClient({
      getClaims: vi.fn().mockResolvedValue({ data: { claims }, error: null }),
      getUser,
    });

    const user = await resolveSessionUser(supabase);
    expect(user.id).toBe(claims.sub);
    expect(user.email).toBe('user@example.com');
    expect(user.email_confirmed_at).toBe(new Date(1735300000 * 1000).toISOString());
    expect(user.user_metadata).toEqual({ email_verified: true, full_name: 'Test User' });
    expect(user.app_metadata).toEqual({ provider: 'email' });
    expect(getUser).not.toHaveBeenCalled();
  });

  it('preserves explicit email_confirmed_at claim when present', () => {
    const user = sessionUserFromClaims(
      makeClaims({
        email_confirmed_at: '2026-12-01T08:00:00.000Z',
        user_metadata: {},
      }),
    );
    expect(user.email_confirmed_at).toBe('2026-12-01T08:00:00.000Z');
  });

  it('rejects expired/invalid JWTs when getClaims() returns an error or missing sub', async () => {
    const expired = mockAuthClient({
      getClaims: vi.fn().mockResolvedValue({ data: null, error: new Error('JWT expired') }),
    });
    await expect(resolveSessionUser(expired)).rejects.toBeInstanceOf(AuthzError);

    const noSub = mockAuthClient({
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { email: 'a@b.com' } }, error: null }),
    });
    await expect(resolveSessionUser(noSub)).rejects.toBeInstanceOf(AuthzError);
  });

  it('rejects explicitly unconfirmed JWTs (email_verified: false) without calling getUser()', async () => {
    const getUser = vi.fn();
    const supabase = mockAuthClient({
      getClaims: vi.fn().mockResolvedValue({
        data: { claims: makeClaims({ user_metadata: { email_verified: false } }) },
        error: null,
      }),
      getUser,
    });
    await expect(resolveSessionUser(supabase)).rejects.toBeInstanceOf(EmailNotConfirmedError);
    expect(getUser).not.toHaveBeenCalled();
  });

  it('falls back to getUser() when email_verified and email_confirmed_at are absent from claims', async () => {
    const getUserConfirmed = vi.fn().mockResolvedValue({
      data: {
        user: {
          id: '11111111-1111-1111-1111-111111111111',
          email: 'user@example.com',
          email_confirmed_at: '2026-12-27T10:00:00.000Z',
          user_metadata: {},
          app_metadata: { provider: 'email' },
        },
      },
      error: null,
    });
    const confirmed = await resolveSessionUser(
      mockAuthClient({
        getClaims: vi.fn().mockResolvedValue({
          data: { claims: makeClaims({ user_metadata: {} }) },
          error: null,
        }),
        getUser: getUserConfirmed,
      }),
    );
    expect(getUserConfirmed).toHaveBeenCalledTimes(1);
    expect(confirmed.email_confirmed_at).toBe('2026-12-27T10:00:00.000Z');

    const getUserUnconfirmed = vi.fn().mockResolvedValue({
      data: {
        user: {
          id: '11111111-1111-1111-1111-111111111111',
          email: 'user@example.com',
          email_confirmed_at: undefined,
          user_metadata: {},
          app_metadata: {},
        },
      },
      error: null,
    });
    await expect(
      resolveSessionUser(
        mockAuthClient({
          getClaims: vi.fn().mockResolvedValue({
            data: { claims: makeClaims({ user_metadata: {} }) },
            error: null,
          }),
          getUser: getUserUnconfirmed,
        }),
      ),
    ).rejects.toBeInstanceOf(EmailNotConfirmedError);
    expect(getUserUnconfirmed).toHaveBeenCalledTimes(1);
  });
});

describe('session TTL cache', () => {
  it('caches membership with 0 DB queries on warm hit, supports invalidation and expiry', async () => {
    vi.useFakeTimers();
    try {
      const u = crypto.randomUUID();
      const first = await provisionWorkspace(db, u);
      const spy = vi.spyOn(db, 'select');

      // Warm hit: 0 DB queries
      const second = await provisionWorkspace(db, u);
      expect(second).toEqual(first);
      expect(spy).not.toHaveBeenCalled();

      // Invalidation forces a DB re-read
      invalidateMembershipCache(db, u);
      const third = await provisionWorkspace(db, u);
      expect(third).toEqual(first);
      expect(spy).toHaveBeenCalledTimes(1);

      // Warm hit again: still 1 query total
      await provisionWorkspace(db, u);
      expect(spy).toHaveBeenCalledTimes(1);

      // After 5-min TTL expiry: re-queries DB
      vi.advanceTimersByTime(5 * 60 * 1000 + 1);
      await provisionWorkspace(db, u);
      expect(spy).toHaveBeenCalledTimes(2);
      spy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('caches isSystemAdmin with 0 DB queries on warm hit, supports invalidation and expiry', async () => {
    vi.useFakeTimers();
    try {
      const admin = crypto.randomUUID();
      const nonAdmin = crypto.randomUUID();
      await db.insert(systemAdmins).values({ userId: admin });

      const spy = vi.spyOn(db, 'select');
      expect(await isSystemAdmin(db, admin)).toBe(true);
      expect(await isSystemAdmin(db, nonAdmin)).toBe(false);
      expect(spy).toHaveBeenCalledTimes(2);

      // Warm hits: 0 additional DB queries
      expect(await isSystemAdmin(db, admin)).toBe(true);
      expect(await isSystemAdmin(db, nonAdmin)).toBe(false);
      expect(spy).toHaveBeenCalledTimes(2);

      // Invalidate single user: only that user re-queries
      invalidateSystemAdminCache(db, admin);
      expect(await isSystemAdmin(db, admin)).toBe(true);
      expect(await isSystemAdmin(db, nonAdmin)).toBe(false);
      expect(spy).toHaveBeenCalledTimes(3);

      // After 5-min TTL expiry: both re-query
      vi.advanceTimersByTime(5 * 60 * 1000 + 1);
      expect(await isSystemAdmin(db, admin)).toBe(true);
      expect(await isSystemAdmin(db, nonAdmin)).toBe(false);
      expect(spy).toHaveBeenCalledTimes(5);

      // Full invalidation clears all entries
      invalidateSystemAdminCache(db);
      expect(await isSystemAdmin(db, admin)).toBe(true);
      expect(spy).toHaveBeenCalledTimes(6);
      spy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
