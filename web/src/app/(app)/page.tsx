import { Suspense } from 'react';
import {
  ActionQueueSection,
  ExpiringSoonSection,
  HolderProgressSection,
  LifetimeSectionContainer,
  LedgerHeading,
  RedeemedValueSection,
  StatusCountsSection,
} from '@/components/dashboard/dashboard-content';
import {
  ActionQueueSkeleton,
  ExpiringSoonSkeleton,
  HolderProgressSkeleton,
  LifetimeSkeleton,
  RedeemedValueSkeleton,
  StatusCountsSkeleton,
} from '@/components/dashboard/dashboard-skeletons';
import { PeriodSelector } from '@/components/dashboard/period-selector';
import { parseView, viewLabel } from '@/components/dashboard/view-params';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { today as istToday } from '@/lib/periods';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const today = istToday();
  const view = parseView(sp, today);
  const viewKey = JSON.stringify(view);

  return (
    <ContentStage className="max-w-4xl">
      <PageHeader
        title={viewLabel(view)}
        actions={<PeriodSelector view={view} today={today} />}
      />

      <div className="space-y-8">
        <section aria-label="Daily briefing" className="space-y-4">
          <Suspense key={`action-${viewKey}`} fallback={<ActionQueueSkeleton />}>
            <ActionQueueSection view={view} />
          </Suspense>
          <Suspense fallback={<ExpiringSoonSkeleton />}>
            <ExpiringSoonSection today={today} view={view} />
          </Suspense>
        </section>

        <section aria-label="Ledger overview" className="space-y-4">
          <Suspense fallback={null}>
            <LedgerHeading />
          </Suspense>
          <Suspense fallback={<RedeemedValueSkeleton />}>
            <RedeemedValueSection today={today} view={view} />
          </Suspense>
          <div className="grid gap-4 lg:grid-cols-2">
            <Suspense key={`holders-${viewKey}`} fallback={<HolderProgressSkeleton />}>
              <HolderProgressSection view={view} />
            </Suspense>
            <Suspense key={`status-${viewKey}`} fallback={<StatusCountsSkeleton />}>
              <StatusCountsSection view={view} />
            </Suspense>
          </div>
        </section>

        <Suspense fallback={<LifetimeSkeleton />}>
          <LifetimeSectionContainer today={today} view={view} />
        </Suspense>
      </div>
    </ContentStage>
  );
}
