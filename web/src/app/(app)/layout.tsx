import { getAttentionBucketCounts } from '@/domain/instance-queries';
import { getCtxAndUser, isSystemAdmin } from '@/lib/session';
import { AppShell } from './app-shell';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { ctx, user } = await getCtxAndUser();
  const [showAdmin, attentionCounts] = await Promise.all([
    isSystemAdmin(ctx.db, ctx.userId),
    getAttentionBucketCounts(ctx).catch(() => null),
  ]);
  return (
    <AppShell
      showAdmin={showAdmin}
      attentionCounts={attentionCounts}
      user={{
        email: user.email ?? null,
        role: ctx.role,
        isSystemAdmin: showAdmin,
      }}
    >
      {children}
    </AppShell>
  );
}
