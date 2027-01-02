import { cache } from 'react';
import { unstable_rethrow } from 'next/navigation';
import {
  isWorkspaceDeskEmptyAction,
  loadDashboardExpiringSoonAction,
  loadDashboardLifetimeAction,
  loadDashboardPeriodAction,
  loadDashboardRedeemedValuesAction,
} from '@/actions/instance-queries';
import type { DashboardSummary } from '@/domain/instance-queries';
import type { ViewedPeriod } from '@/lib/periods';
import { WelcomeOnboardingCard } from './welcome-onboarding-card';
import { ActionQueueCards } from './action-queue-cards';
import { ErrorPanel } from './error-panel';
import { ExpiringSoon } from './expiring-soon';
import { HolderProgress } from './holder-progress';
import { LifetimeSection } from './lifetime-section';
import { RedeemedValueCards } from './redeemed-value-cards';
import { StatusCounts } from './status-counts';

// Deduplicate period query across sibling server components in the same render pass
const getPeriodData = cache(async (view: ViewedPeriod) => {
  return await loadDashboardPeriodAction(view);
});

// Fast, non-blocking check so independent Suspense sections don't wait on ensureInstances
const getIsDeskEmpty = cache(async () => {
  return await isWorkspaceDeskEmptyAction();
});

export async function ActionQueueSection({ view }: { view: ViewedPeriod }) {
  try {
    const s = await getPeriodData(view);
    if (s.isDeskEmpty) {
      return <WelcomeOnboardingCard />;
    }
    return (
      <>
        <div className="space-y-1 border-b border-border pb-3">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Your ledger</p>
          <h2 className="font-display text-2xl font-medium tracking-tight text-foreground">✨ Daily briefing</h2>
          <p className="text-sm text-muted-foreground">Review benefits to order and coupons ready to use.</p>
        </div>
        <ActionQueueCards view={view} s={s as unknown as DashboardSummary} />
      </>
    );
  } catch (e) {
    console.error('[ActionQueueSection] failed:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`Action queue could not be loaded: ${msg}`} />;
  }
}

export async function RedeemedValueSection({ today, view }: { today: string; view?: ViewedPeriod }) {
  try {
    const [isEmpty, s] = await Promise.all([
      view ? getIsDeskEmpty() : Promise.resolve(false),
      loadDashboardRedeemedValuesAction(today),
    ]);
    if (isEmpty) return null;
    return <RedeemedValueCards s={s as unknown as DashboardSummary} today={today} />;
  } catch (e) {
    console.error('[RedeemedValueSection] failed:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`Redeemed values could not be loaded: ${msg}`} />;
  }
}

export async function StatusCountsSection({ view }: { view: ViewedPeriod }) {
  try {
    const s = await getPeriodData(view);
    if (s.isDeskEmpty) return null;
    return <StatusCounts view={view} s={s as unknown as DashboardSummary} />;
  } catch (e) {
    console.error('[StatusCountsSection] failed:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`Status breakdown could not be loaded: ${msg}`} />;
  }
}

export async function HolderProgressSection({ view }: { view: ViewedPeriod }) {
  try {
    const s = await getPeriodData(view);
    if (s.isDeskEmpty) return null;
    return <HolderProgress view={view} holders={s.perHolder} />;
  } catch (e) {
    console.error('[HolderProgressSection] failed:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`Holder progress could not be loaded: ${msg}`} />;
  }
}

export async function ExpiringSoonSection({ today, view }: { today: string; view?: ViewedPeriod }) {
  try {
    const [isEmpty, s] = await Promise.all([
      view ? getIsDeskEmpty() : Promise.resolve(false),
      loadDashboardExpiringSoonAction(today),
    ]);
    if (isEmpty) return null;
    return <ExpiringSoon items={s.expiringSoon} days={s.expiringWithinDays} today={today} />;
  } catch (e) {
    console.error('[ExpiringSoonSection] failed:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`Expiring vouchers could not be loaded: ${msg}`} />;
  }
}

export async function LifetimeSectionContainer({ today, view }: { today?: string; view?: ViewedPeriod }) {
  try {
    const [isEmpty, s] = await Promise.all([
      view ? getIsDeskEmpty() : Promise.resolve(false),
      loadDashboardLifetimeAction(today),
    ]);
    if (isEmpty) return null;
    return <LifetimeSection s={s as unknown as DashboardSummary} />;
  } catch (e) {
    console.error('[LifetimeSectionContainer] failed:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`Lifetime summary could not be loaded: ${msg}`} />;
  }
}

export async function LedgerHeading() {
  try {
    if (await getIsDeskEmpty()) return null;
    return (
      <div className="space-y-1 border-b border-border pb-3">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Value &amp; activity</p>
        <h2 className="font-display text-2xl font-medium tracking-tight text-foreground">📈 Ledger overview</h2>
      </div>
    );
  } catch (e) {
    console.error('[LedgerHeading] failed:', e);
    unstable_rethrow(e);
    return <ErrorPanel message="Ledger overview could not be loaded." />;
  }
}
