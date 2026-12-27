import { unstable_rethrow } from 'next/navigation';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { getAutomationDashboardAction } from '@/actions/automation';
import { listCards } from '@/actions/cards';
import { listHolders } from '@/actions/holders';
import { getCtx, isSystemAdmin } from '@/lib/session';
import { sanitizeErrorMessage } from '@/lib/safe-error';
import { AutomationHeader } from '@/components/automation/automation-header';
import { AutomationDashboard } from '@/components/automation/automation-dashboard';

export const dynamic = 'force-dynamic';

export default async function AutomationPage() {
  let dashboard: Awaited<ReturnType<typeof getAutomationDashboardAction>>;
  let rawCards: Awaited<ReturnType<typeof listCards>>;
  let holders: Awaited<ReturnType<typeof listHolders>>;
  let isAdmin = false;

  try {
    const ctx = await getCtx();
    [dashboard, rawCards, holders, isAdmin] = await Promise.all([
      getAutomationDashboardAction({ includeRules: false }),
      listCards(),
      listHolders(),
      isSystemAdmin(ctx.db, ctx.userId),
    ]);
  } catch (err) {
    unstable_rethrow(err);
    console.error('[automation] page load failed:', err);
    return (
      <ContentStage className="max-w-5xl space-y-8 sm:space-y-10 p-6 sm:p-10 [.nav-unpinned_&]:max-w-6xl [.nav-unpinned_&]:2xl:max-w-7xl">
        <PageHeader
          eyebrow="Ordering"
          title="RuPay Automation"
          description="Automated portal ordering status, accounts, and priority queue."
        />
        <ErrorPanel message={sanitizeErrorMessage(err, 'Could not load automation dashboard.')} />
      </ContentStage>
    );
  }

  const holderMap = new Map(holders.map((h) => [h.id, h.name]));

  const cardsWithMappingDetails = new Set(
    dashboard.mappings
      .filter((m) => {
        if (!m.paymentDetails) return false;
        return m.paymentDetails.mode === 'saved_card'
          ? m.paymentDetails.hasCvv
          : Boolean(m.paymentDetails.maskedCardNumber && m.paymentDetails.hasCvv && m.paymentDetails.expirySummary);
      })
      .map((m) => m.cardId),
  );

  const availableCards = rawCards.map((c) => {
    const directValid = Boolean(
      c.paymentSummary &&
        (c.paymentSummary.mode === 'saved_card'
          ? c.paymentSummary.hasCvv
          : c.paymentSummary.maskedCardNumber && c.paymentSummary.hasCvv && c.paymentSummary.expirySummary),
    );
    const mappingValid = cardsWithMappingDetails.has(c.id);
    return {
      id: c.id,
      name: c.displayName,
      holderName: holderMap.get(c.holderId) ?? 'Unknown',
      lastDigits: c.lastDigits,
      hasPaymentDetails: directValid || mappingValid,
    };
  });

  const hasAttentionAccounts =
    dashboard.accounts.some(
      (a) =>
        a.status === 'needs_attention' ||
        a.status === 'credentials_expired' ||
        a.status === 'challenge_required',
    ) || dashboard.attempts.some((att) => att.state === 'uncertain');

  return (
    <ContentStage className="max-w-5xl space-y-8 sm:space-y-10 p-6 sm:p-10 [.nav-unpinned_&]:max-w-6xl [.nav-unpinned_&]:2xl:max-w-7xl">
      <AutomationHeader
        enabled={dashboard.settings.enabled}
        hasAttentionAccounts={hasAttentionAccounts}
        nextRun={dashboard.nextRun}
        isSuperAdmin={isAdmin}
      />

      <AutomationDashboard
        accounts={dashboard.accounts}
        availableCards={availableCards}
        queue={dashboard.queue}
        attempts={dashboard.attempts}
        whatsappPhoneNumber={dashboard.settings.whatsappPhoneNumber}
        telegramChatId={dashboard.settings.telegramChatId}
      />
    </ContentStage>
  );
}
