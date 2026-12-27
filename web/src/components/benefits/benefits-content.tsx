import { unstable_rethrow } from 'next/navigation';
import { getCard, listBankCardTypes } from '@/actions/cards';
import { listInstancesPageAction, loadBenefitsPageAction } from '@/actions/instance-queries';
import { CurationNotice } from '@/components/cards/curation-badge';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import type { AttentionBucket, InstanceListItem } from '@/domain/instance-queries';
import type { ORDER_STATUSES } from '@/domain/instances';
import type { ViewedPeriod } from '@/lib/periods';
import { EmptyState } from '@/components/layout/empty-state';
import { BenefitList } from './benefit-list';
import { SearchEmptyState } from './search-empty-state';

export type BenefitFilters = {
  holderId?: string;
  holderIds?: string[];
  cardId?: string;
  cardIds?: string[];
  portalAccountId?: string;
  portalAccountIds?: string[];
  /** Catalog benefit id or card-override id. */
  benefitId?: string;
  category?: string;
  categories?: string[];
  merchant?: string;
  merchants?: string[];
  status?: (typeof ORDER_STATUSES)[number];
  statuses?: Array<(typeof ORDER_STATUSES)[number]>;
  search?: string;
  offerFilter?: 'all' | 'discount';
  /** Not Ordered only: `1` lapsed rows, `0` still in period. */
  lapsed?: '0' | '1';
  searchScope?: 'current' | 'all';
  attentionBucket?: AttentionBucket;
};

export async function BenefitsContent({
  view,
  filters,
  filtered,
  lifetime = false,
  searchScope = 'current',
  page = 1,
  pageSize = 50,
  tableCaption,
  portalAccounts,
  portalAccountsPromise,
}: {
  view: ViewedPeriod;
  filters: BenefitFilters;
  filtered: boolean;
  lifetime?: boolean;
  searchScope?: 'current' | 'all';
  page?: number;
  pageSize?: number;
  tableCaption?: string;
  portalAccounts?: Array<{ id: string; label: string; phoneNumber?: string | null; status?: string }>;
  portalAccountsPromise?: Promise<Array<{ id: string; label: string; phoneNumber?: string | null; status?: string }>>;
}) {
  let items: InstanceListItem[];
  let total = 0;
  let resolvedAccounts = portalAccounts;
  const isAll = (searchScope === 'all' || filters.searchScope === 'all') && Boolean(filters.search);
  const offset = Math.max(0, (page - 1) * pageSize);
  try {
    const [pageData, accounts] = await Promise.all([
      loadBenefitsPageAction({
        view,
        ...filters,
        scope: isAll ? 'all' : lifetime ? 'lifetime' : undefined,
        limit: pageSize,
        offset,
      }),
      portalAccountsPromise ?? Promise.resolve(portalAccounts),
    ]);
    items = pageData.items;
    total = pageData.total;
    resolvedAccounts = accounts;
  } catch (e) {
    console.error('[BenefitsContent] failed to load benefits:', e);
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    return <ErrorPanel message={`The benefits list could not be loaded: ${msg}`} />;
  }

  if (items.length === 0) {
    if (filters.search && page === 1) {
      let allCount = 0;
      if (!isAll) {
        try {
          const allMatches = await listInstancesPageAction({
            view,
            search: filters.search,
            scope: 'all',
            limit: 1,
            offset: 0,
          });
          allCount = allMatches.total;
        } catch (err) {
          console.error('[BenefitsContent] failed to check all matches for search:', err);
        }
      }

      const hasOtherFilters = Boolean(
        filters.holderId ||
          filters.holderIds?.length ||
          filters.cardId ||
          filters.cardIds?.length ||
          filters.portalAccountId ||
          filters.portalAccountIds?.length ||
          filters.benefitId ||
          filters.category ||
          filters.categories?.length ||
          filters.merchant ||
          filters.merchants?.length ||
          filters.status ||
          filters.statuses?.length ||
          filters.offerFilter ||
          filters.lapsed,
      );

      return (
        <SearchEmptyState
          query={filters.search}
          allCount={allCount}
          hasOtherFilters={hasOtherFilters}
          isAll={isAll}
        />
      );
    }

    if (page > 1 && total > 0) {
      return (
        <BenefitList
          items={items}
          total={total}
          page={page}
          pageSize={pageSize}
          tableCaption={tableCaption}
          portalAccounts={resolvedAccounts}
        />
      );
    }

    if (filters.attentionBucket) {
      return (
        <EmptyState
          title="Nothing needs you right now"
          description="No open orders due, coupons expiring within 14 days, overdue receipts, or missed periods in this view."
        />
      );
    }

    const singleCardId =
      filters.cardId ?? (filters.cardIds?.length === 1 ? filters.cardIds[0] : undefined);
    const hasAnyStatus = Boolean(filters.status || filters.statuses?.length);
    const hasAnyCategory = Boolean(filters.category || filters.categories?.length);
    if (singleCardId && !filters.attentionBucket && !hasAnyStatus && !hasAnyCategory && !filters.lapsed) {
      try {
        const [card, bankTypes] = await Promise.all([
          getCard({ id: singleCardId }),
          listBankCardTypes(),
        ]);
        const cardType = card ? bankTypes.find((t) => t.id === card.bankCardTypeId) : undefined;
        if (cardType && (cardType.curationStatus === 'uncurated' || cardType.curationStatus === 'no_benefits')) {
          return (
            <EmptyState
              title={
                cardType.curationStatus === 'no_benefits'
                  ? 'No benefits for this card type'
                  : 'No catalog benefits entered yet'
              }
              description={
                cardType.curationStatus === 'no_benefits'
                  ? 'This card type is confirmed to have no benefits.'
                  : 'This card is unverified in the shared catalog, so no period vouchers were generated yet.'
              }
              action={
                <div className="mx-auto max-w-md text-left">
                  <CurationNotice status={cardType.curationStatus} cardId={singleCardId} />
                </div>
              }
            />
          );
        }
      } catch (err) {
        unstable_rethrow(err);
        console.error('[BenefitsContent] card curation lookup failed:', err);
      }
    }

    return (
      <EmptyState
        title={filtered ? 'No matches' : lifetime ? 'Nothing yet' : 'Nothing in this period'}
        description={
          filtered
            ? lifetime
              ? 'Try clearing a filter or pick a single period above.'
              : 'Try clearing a filter or choosing another period.'
            : 'Add a card on the Cards page — benefits appear here automatically.'
        }
      />
    );
  }
  return (
    <BenefitList
      items={items}
      total={total}
      page={page}
      pageSize={pageSize}
      tableCaption={tableCaption}
      portalAccounts={resolvedAccounts}
    />
  );
}
