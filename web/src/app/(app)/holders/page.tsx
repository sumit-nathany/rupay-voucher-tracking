import { unstable_rethrow } from 'next/navigation';
import { listBankCardTypes, listCardLabels } from '@/actions/cards';
import { listHolders } from '@/actions/holders';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { HolderDetailSheet } from '@/components/holders/holder-detail-sheet';
import { HolderFormSheet } from '@/components/holders/holder-form';
import { ContentStage } from '@/components/layout/content-stage';
import { EmptyState } from '@/components/layout/empty-state';
import { ListSearchBar } from '@/components/layout/list-search-bar';
import { PageHeader } from '@/components/layout/page-header';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export const dynamic = 'force-dynamic';

type Raw = string | string[] | undefined;
const first = (v: Raw) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function HoldersPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, Raw>>;
}) {
  const sp = searchParams ? await searchParams : {};
  const q = first(sp.q)?.trim().toLowerCase() ?? '';
  const statusFilter = first(sp.status) ?? 'all';

  let holders: Awaited<ReturnType<typeof listHolders>> = [];
  let cards: Awaited<ReturnType<typeof listCardLabels>> = [];
  let types: Awaited<ReturnType<typeof listBankCardTypes>> = [];

  try {
    [holders, cards, types] = await Promise.all([
      listHolders(),
      listCardLabels(),
      listBankCardTypes(),
    ]);
  } catch (err) {
    unstable_rethrow(err);
    console.error('[holders] page load failed:', err);
    return (
      <ContentStage className="max-w-3xl [.nav-unpinned_&]:max-w-4xl">
        <PageHeader
          eyebrow="People"
          title="Holders"
          description="Labels for who holds each card — family, friends, or yourself."
          actions={<HolderFormSheet />}
        />
        <ErrorPanel message={sanitizeErrorMessage(err, 'Could not load holders.')} />
      </ContentStage>
    );
  }

  const typeNameById = new Map(types.map((t) => [t.id, t.displayName]));

  const cardsByHolder = new Map<string, Array<{
    id: string;
    displayName: string;
    lastDigits: string | null;
    bankCardTypeName: string;
    trackingFrom: string;
    active: boolean;
  }>>();

  for (const c of cards) {
    const list = cardsByHolder.get(c.holderId) ?? [];
    list.push({
      id: c.id,
      displayName: c.displayName,
      lastDigits: c.lastDigits,
      bankCardTypeName: typeNameById.get(c.bankCardTypeId) ?? 'Card',
      trackingFrom: c.trackingFrom,
      active: c.active ?? true,
    });
    cardsByHolder.set(c.holderId, list);
  }

  const visibleHolders = holders.filter((h) => {
    const isActive = h.active ?? true;
    if (statusFilter === 'active' && !isActive) return false;
    if (statusFilter === 'inactive' && isActive) return false;
    if (!q) return true;
    return [h.name, h.email ?? ''].join(' ').toLowerCase().includes(q);
  });

  return (
    <ContentStage className="max-w-3xl [.nav-unpinned_&]:max-w-4xl">
      <PageHeader
        eyebrow="People"
        title="Holders"
        description="Labels for who holds each card — family, friends, or yourself."
        actions={<HolderFormSheet />}
      />

      {holders.length > 0 && (
        <ListSearchBar
          placeholder="Search holders by name or email…"
          statusLabel="Holder status"
          statusOptions={[
            { value: 'all', label: 'All holders' },
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
          ]}
        />
      )}

      {holders.length === 0 ? (
        <EmptyState title="No holders yet" description="Add yourself or a family member, then attach cards." />
      ) : visibleHolders.length === 0 ? (
        <EmptyState title="No holders match your filter" description="Try clearing the search or switching the status filter." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {visibleHolders.map((h) => {
            const holderCards = cardsByHolder.get(h.id) ?? [];
            return (
              <li key={h.id}>
                <HolderDetailSheet
                  holder={{ id: h.id, name: h.name, email: h.email, active: h.active ?? true }}
                  cards={holderCards}
                />
              </li>
            );
          })}
        </ul>
      )}
    </ContentStage>
  );
}
