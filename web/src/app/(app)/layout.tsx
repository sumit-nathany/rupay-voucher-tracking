import { Suspense } from 'react';
import { Bell } from 'lucide-react';
import { countPendingInboundReviewsAction } from '@/actions/inbound-email';
import { loadAttentionCountsAction } from '@/actions/instance-queries';
import { AttentionBell } from '@/components/layout/attention-bell';
import { Button } from '@/components/ui/button';
import { getCtxAndUser, isSystemAdmin } from '@/lib/session';
import { AppShell } from './app-shell';

function AttentionBellFallback() {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="relative h-8 w-8 text-muted-foreground"
      aria-label="Attention notifications"
      disabled
    >
      <Bell className="h-4 w-4" aria-hidden />
    </Button>
  );
}

async function AttentionBellSlot() {
  const [attentionCounts, pendingInboundReviews] = await Promise.all([
    loadAttentionCountsAction().catch((err) => {
      console.error('[AppLayout] loadAttentionCountsAction failed:', err);
      return null;
    }),
    countPendingInboundReviewsAction().catch((err) => {
      console.error('[AppLayout] countPendingInboundReviewsAction failed:', err);
      return 0;
    }),
  ]);
  return <AttentionBell counts={attentionCounts} pendingInboundReviews={pendingInboundReviews} />;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { ctx, user } = await getCtxAndUser();
  const showAdmin = await isSystemAdmin(ctx.db, ctx.userId);
  return (
    <AppShell
      showAdmin={showAdmin}
      attentionBell={
        <Suspense fallback={<AttentionBellFallback />}>
          <AttentionBellSlot />
        </Suspense>
      }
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
