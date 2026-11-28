import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { getCtx, isSystemAdmin } from '@/lib/session';
import { automationSettings } from '@/db/schema';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { CloudWorkerControl } from '@/components/admin/cloud-worker-control';
import { getCloudWorkerStatus } from '@/lib/gcp-worker-client';

export const dynamic = 'force-dynamic';

async function CloudWorkerSection({ workspaceId }: { workspaceId: string }) {
  const ctx = await getCtx();
  const [initialStatus, [settings]] = await Promise.all([
    getCloudWorkerStatus(),
    ctx.db
      .select({ enabled: automationSettings.enabled })
      .from(automationSettings)
      .where(eq(automationSettings.workspaceId, workspaceId)),
  ]);

  return (
    <CloudWorkerControl
      initialStatus={initialStatus}
      initialWorkspaceAutomationEnabled={settings?.enabled ?? false}
    />
  );
}

function CloudWorkerSkeleton() {
  return <div className="h-72 animate-pulse rounded-2xl border border-border bg-muted/40" />;
}

export default async function AdminWorkerPage() {
  const ctx = await getCtx();
  const isAdmin = await isSystemAdmin(ctx.db, ctx.userId);
  if (!isAdmin) {
    notFound();
  }

  return (
    <ContentStage className="max-w-5xl space-y-8 sm:space-y-10 p-6 sm:p-10 [.nav-unpinned_&]:max-w-6xl [.nav-unpinned_&]:2xl:max-w-7xl">
      <PageHeader
        eyebrow="System admin"
        title="Cloud Ordering Worker"
        description="Monitor Google Cloud worker status, toggle the hourly Cloud Scheduler, and trigger batch ordering jobs on demand."
      />

      <Suspense fallback={<CloudWorkerSkeleton />}>
        <CloudWorkerSection workspaceId={ctx.workspaceId} />
      </Suspense>
    </ContentStage>
  );
}
