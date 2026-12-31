import { listPortalAccountsAction, listPortalCardMappingsAction } from '@/actions/automation';
import { listCards } from '@/actions/cards';
import { listHolders } from '@/actions/holders';
import { listInboundMailboxesAction } from '@/actions/inbound-email';
import { AccountsView } from '@/components/accounts/accounts-view';
import { AccountFormSheet } from '@/components/accounts/account-form-sheet';
import { ContentStage } from '@/components/layout/content-stage';
import { EmptyState } from '@/components/layout/empty-state';
import { ListSearchBar } from '@/components/layout/list-search-bar';
import { PageHeader } from '@/components/layout/page-header';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import type { PortalAccountView, PortalCardMappingView } from '@/domain/automation';
import type { InboundMailboxView } from '@/domain/inbound-email';
import type { CardOption } from '@/components/automation/mapping-dialogs';

export const dynamic = 'force-dynamic';

type Raw = string | string[] | undefined;
const first = (v: Raw) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function AccountsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, Raw>>;
}) {
  const sp = searchParams ? await searchParams : {};
  const q = first(sp.q)?.trim().toLowerCase() ?? '';
  const statusFilter = first(sp.status) ?? 'all';

  let accounts: PortalAccountView[] = [];
  let mappings: PortalCardMappingView[] = [];
  let availableCards: CardOption[] = [];
  let mailboxes: Record<string, InboundMailboxView> = {};

  try {
    const [fetchedAccounts, fetchedMappings, rawCards, holders, fetchedMailboxes] = await Promise.all([
      listPortalAccountsAction(),
      listPortalCardMappingsAction(),
      listCards(),
      listHolders(),
      listInboundMailboxesAction().catch((err) => {
        console.error('[AccountsPage] inbound mailboxes', err);
        return [] as InboundMailboxView[];
      }),
    ]);

    accounts = fetchedAccounts;
    mappings = fetchedMappings;

    const mailboxMap: Record<string, InboundMailboxView> = {};
    for (const mb of fetchedMailboxes) {
      if (mb.portalAccountId) {
        mailboxMap[mb.portalAccountId] = mb;
      }
    }
    mailboxes = mailboxMap;

    const holderMap = new Map(holders.map((h) => [h.id, h.name]));
    const cardsWithMappingDetails = new Set(
      mappings
        .filter((m) => {
          if (!m.paymentDetails) return false;
          return m.paymentDetails.mode === 'saved_card'
            ? m.paymentDetails.hasCvv
            : Boolean(m.paymentDetails.maskedCardNumber && m.paymentDetails.hasCvv && m.paymentDetails.expirySummary);
        })
        .map((m) => m.cardId),
    );

    availableCards = rawCards.map((c) => {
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
  } catch (err) {
    console.error('[AccountsPage]', err);
    return (
      <ContentStage className="max-w-6xl space-y-6 [.nav-unpinned_&]:max-w-7xl [.nav-unpinned_&]:2xl:max-w-[1536px]">
        <PageHeader
          eyebrow="Accounts"
          title="RuPay Accounts"
          description="RuPay portal accounts used for automated ordering."
          actions={<AccountFormSheet />}
        />
        <ErrorPanel message={err instanceof Error ? err.message : String(err)} />
      </ContentStage>
    );
  }

  const visibleAccounts = accounts.filter((a) => {
    if (statusFilter === 'active' && !a.active) return false;
    if (statusFilter === 'inactive' && a.active) return false;
    if (statusFilter === 'attention' && (a.status === 'connected' || a.status === 'paused')) return false;
    if (!q) return true;
    return [a.label, a.phoneNumber ?? '', a.status].join(' ').toLowerCase().includes(q);
  });

  return (
    <ContentStage className="max-w-6xl space-y-6 [.nav-unpinned_&]:max-w-7xl [.nav-unpinned_&]:2xl:max-w-[1536px]">
      <PageHeader
        eyebrow="Accounts"
        title="RuPay Accounts"
        description="RuPay portal accounts used for automated ordering."
        actions={<AccountFormSheet />}
      />

      {accounts.length > 0 && (
        <ListSearchBar
          placeholder="Search accounts by label or phone number…"
          statusLabel="Account status"
          statusOptions={[
            { value: 'all', label: 'All accounts' },
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Paused / Inactive' },
            { value: 'attention', label: 'Needs attention' },
          ]}
        />
      )}

      {accounts.length === 0 ? (
        <EmptyState title="No accounts yet" description="Add a RuPay portal account to enable automated ordering." />
      ) : visibleAccounts.length === 0 ? (
        <EmptyState title="No accounts match your filter" description="Try clearing the search or status filter." />
      ) : (
        <AccountsView
          accounts={visibleAccounts}
          mappings={mappings}
          availableCards={availableCards}
          mailboxes={mailboxes}
        />
      )}
    </ContentStage>
  );
}