import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailNotConfirmedError } from '@/lib/session';

const exchangeCodeForSession = vi.fn();
const verifyOtp = vi.fn();
const getUser = vi.fn();
const resolveWorkspaceForUser = vi.fn();

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn((_url: string, _key: string, opts: { cookies: { setAll: (list: Array<{ name: string; value: string; options?: object }>) => void } }) => ({
    auth: {
      exchangeCodeForSession: async (code: string) => {
        const res = await exchangeCodeForSession(code);
        if (!res.error) opts.cookies.setAll([{ name: 'sb-test', value: 'token' }]);
        return res;
      },
      verifyOtp,
      getUser,
    },
  })),
}));

vi.mock('@/db', () => ({ db: { __mockDb: true } }));

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();
  return {
    ...actual,
    resolveWorkspaceForUser: (...args: unknown[]) => resolveWorkspaceForUser(...args),
  };
});

describe('GET /auth/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  });

  it('redirects unconfirmed users to email_not_confirmed without provisioning or setting cookies', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    getUser.mockResolvedValue({ data: { user: { id: 'u-1', email_confirmed_at: null } } });

    const { GET } = await import('./route');
    const req = new NextRequest('https://app.example.com/auth/callback?code=abc&next=/coupons');
    const res = await GET(req);

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://app.example.com/auth/login?error=email_not_confirmed');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(resolveWorkspaceForUser).not.toHaveBeenCalled();
  });

  it('provisions confirmed users and redirects to safe next path', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    getUser.mockResolvedValue({
      data: { user: { id: 'u-2', email_confirmed_at: '2026-12-27T10:00:00.000Z' } },
    });
    resolveWorkspaceForUser.mockResolvedValue({ workspaceId: 'ws-1', role: 'admin' });

    const { GET } = await import('./route');
    const req = new NextRequest('https://app.example.com/auth/callback?code=abc&next=/coupons');
    const res = await GET(req);

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://app.example.com/coupons');
    expect(resolveWorkspaceForUser).toHaveBeenCalledWith(
      { __mockDb: true },
      { id: 'u-2', email_confirmed_at: '2026-12-27T10:00:00.000Z' },
    );
  });

  it('maps EmailNotConfirmedError from resolveWorkspaceForUser to email_not_confirmed', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    getUser.mockResolvedValue({
      data: { user: { id: 'u-3', email_confirmed_at: '2026-12-27T10:00:00.000Z' } },
    });
    resolveWorkspaceForUser.mockRejectedValue(new EmailNotConfirmedError());

    const { GET } = await import('./route');
    const req = new NextRequest('https://app.example.com/auth/callback?token_hash=xyz&type=invite');
    const res = await GET(req);

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://app.example.com/auth/login?error=email_not_confirmed');
  });
});
