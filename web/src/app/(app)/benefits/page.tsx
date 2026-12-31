import { Suspense } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { listCardLabels } from '@/actions/cards';
import {
  loadAttentionCountsAction,
  listInstanceFilterOptionsAction,
} from '@/actions/instance-queries';
import { listHolders } from '@/actions/holders';
import { AttentionBuckets, AttentionPills } from '@/components/benefits/attention-bar';
import { BenefitsContent, type BenefitFilters } from '@/components/benefits/benefits-content';
import { Filters, type FilterOption } from '@/components/benefits/filters';
import { PageSkeleton } from '@/components/dashboard/error-panel';
import { PeriodSelector } from '@/components/dashboard/period-selector';
import { isLifetimeScope, parseView, viewLabel } from '@/components/dashboard/view-params';
import { ContentStage } from '@/components/layout/content-stage';
import { BenefitsLoadingProvider } from '@/components/benefits/benefits-loading-provider';
import { listActivePortalAccountOptions } from '@/domain/automation-accounts';
import { formatCardLabel } from '@/domain/card-label';
import { ORDER_STATUSES } from '@/domain/instances';
import { today as istToday } from '@/lib/periods';
import { getCtx } from '@/lib/session';

type Raw = string | string[] | undefined;
const first = (v: Raw) => (Array.isArray(v) ? v[0] : v) || undefined;
const all = (v: Raw): string[] => {
  const arr = v === undefined ? [] : Array.isArray(v) ? v : [v];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadOptions(holderIds?: string[], cardIds?: string[]): Promise<{
  holders: FilterOption[];
  cards: FilterOption[];
  categories: FilterOption[];
  merchants: FilterOption[];
  portalAccounts: FilterOption[];
  loadFailed: boolean;
}> {
  try {
    const filterInput = {
      holderIds: holderIds && holderIds.length > 0 ? holderIds : undefined,
      cardIds: cardIds && cardIds.length > 0 ? cardIds : undefined,
    };
    const [h, c, filterOptions, portalAccounts] = await Promise.all([
      listHolders(),
      listCardLabels(),
      listInstanceFilterOptionsAction(filterInput),
      getCtx().then(listActivePortalAccountOptions),
    ]);
    const holderById = new Map(h.map((x) => [x.id, x.name]));
    return {
      holders: h.map((x) => ({ id: x.id, label: x.name })),
      cards: c.map((x) => ({
        id: x.id,
        label: formatCardLabel({
          holderName: holderById.get(x.holderId),
          cardName: x.displayName,
          lastDigits: x.lastDigits,
        }),
        holderId: x.holderId,
      })),
      categories: filterOptions.categories,
      merchants: filterOptions.merchants,
      portalAccounts,
      loadFailed: false,
    };
  } catch (e) {
    unstable_rethrow(e);
    console.error('[benefits] filter options load failed:', e);
    return { holders: [], cards: [], categories: [], merchants: [], portalAccounts: [], loadFailed: true };
  }
}

async function FiltersSection({
  optionsPromise,
}: {
  optionsPromise: ReturnType<typeof loadOptions>;
}) {
  const options = await optionsPromise;
  return (
    <Filters
      holders={options.holders}
      cards={options.cards}
      categories={options.categories}
      merchants={options.merchants}
      portalAccounts={options.portalAccounts}
      loadError={options.loadFailed}
    />
  );
}

function FiltersSkeleton() {
  return <div className="h-[40px] animate-pulse rounded-lg border border-border bg-muted/40" />;
}

export const dynamic = 'force-dynamic';

export default async function BenefitsPage({ searchParams }: { searchParams: Promise<Record<string, Raw>> }) {
  const sp = await searchParams;
  const today = istToday();
  const view = parseView(sp, today);
  const lifetime = isLifetimeScope(sp);

  // Invalid filter values are ignored rather than erroring (decision: lenient URL parsing).
  const holderIds = all(sp.holder).filter((v) => UUID.test(v));
  const cardIds = all(sp.card).filter((v) => UUID.test(v));
  const portalAccountIds = all([...all(sp.account), ...all(sp.portal_account)]).filter((v) => UUID.test(v));
  const statusValues = all(sp.status)
    .map((s) => ORDER_STATUSES.find((valid) => valid === s))
    .filter((s): s is (typeof ORDER_STATUSES)[number] => Boolean(s));
  const q = first(sp.q)?.trim().slice(0, 100);
  const discountsRaw = first(sp.discounts);
  const offerFilter =
    discountsRaw === '1' ? 'all' : discountsRaw === 'only' ? 'discount' : ('voucher' as const);
  const lapsedRaw = first(sp.lapsed);
  const lapsed = lapsedRaw === '1' ? '1' : lapsedRaw === '0' ? '0' : undefined;
  const categories = all([...all(sp.category), ...all(sp.benefit)]);
  const merchants = all(sp.merchant);
  const searchScopeRaw = first(sp.search_scope);
  const searchScope = q && searchScopeRaw === 'all' ? 'all' : 'current';
  const pageRaw = Number.parseInt(first(sp.page) ?? '1', 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const pageSize = 50;
  const isAttentionView = first(sp.view) === 'attention';
  const bucketRaw = first(sp.bucket);
  const attentionBucket =
    bucketRaw === 'order_now' ||
    bucketRaw === 'expiring_soon' ||
    bucketRaw === 'awaiting_coupon' ||
    bucketRaw === 'lapsed'
      ? bucketRaw
      : 'all';
  const filters: BenefitFilters = {
    holderIds: holderIds.length > 0 ? holderIds : undefined,
    cardIds: cardIds.length > 0 ? cardIds : undefined,
    portalAccountIds: portalAccountIds.length > 0 ? portalAccountIds : undefined,
    categories: categories.length > 0 ? categories : undefined,
    merchants: merchants.length > 0 ? merchants : undefined,
    statuses: statusValues.length > 0 ? statusValues : undefined,
    search: q || undefined,
    offerFilter: offerFilter === 'voucher' ? undefined : offerFilter,
    lapsed,
    searchScope,
    attentionBucket: isAttentionView ? attentionBucket : undefined,
  };
  const filtered =
    Boolean(
      filters.holderIds?.length ||
        filters.cardIds?.length ||
        filters.portalAccountIds?.length ||
        filters.categories?.length ||
        filters.merchants?.length ||
        filters.statuses?.length ||
        filters.search ||
        filters.lapsed ||
        filters.attentionBucket,
    ) ||
    offerFilter !== 'voucher' ||
    lifetime ||
    searchScope === 'all';
  const optionsPromise = loadOptions(filters.holderIds, filters.cardIds);
  const attentionCountsPromise = loadAttentionCountsAction().catch((err) => {
    unstable_rethrow(err);
    console.error('[benefits] attention counts failed:', err);
    return null;
  });

  const periodCaption = isAttentionView
    ? 'Needs attention'
    : lifetime
      ? 'Lifetime'
      : viewLabel(view);

  return (
    <BenefitsLoadingProvider
      initialSort={first(sp.sort) ?? null}
      initialGroup={first(sp.group) ?? null}
    >
      <ContentStage className="max-w-7xl p-4 sm:px-6 sm:py-4 [.nav-unpinned_&]:max-w-full [.nav-unpinned_&]:2xl:max-w-[1680px]">
        <header className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 className="font-semibold tracking-tight text-xl leading-tight text-foreground sm:text-2xl">
              {isAttentionView ? 'Needs attention' : lifetime ? 'Lifetime' : viewLabel(view)}
            </h1>
            <Suspense fallback={null}>
              <AttentionPillsSection
                view={view}
                active={isAttentionView}
                countsPromise={attentionCountsPromise}
              />
            </Suspense>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <PeriodSelector view={view} today={today} lifetime={lifetime} />
          </div>
        </header>
        {isAttentionView && (
          <div className="mb-3">
            <Suspense fallback={null}>
              <AttentionBucketsSection
                bucket={attentionBucket}
                countsPromise={attentionCountsPromise}
              />
            </Suspense>
          </div>
        )}
        <Suspense fallback={<FiltersSkeleton />}>
          <FiltersSection optionsPromise={optionsPromise} />
        </Suspense>
        <div className="mt-4">
          <Suspense key={JSON.stringify([view, filters, lifetime, searchScope, page])} fallback={<PageSkeleton />}>
            <BenefitsContent
              view={view}
              filters={filters}
              filtered={filtered}
              lifetime={lifetime}
              searchScope={searchScope}
              page={page}
              pageSize={pageSize}
              tableCaption={`Benefit instances for ${periodCaption}`}
              portalAccountsPromise={optionsPromise.then((o) => o.portalAccounts)}
            />
          </Suspense>
        </div>
      </ContentStage>
    </BenefitsLoadingProvider>
  );
}

async function AttentionPillsSection({
  view,
  active,
  countsPromise,
}: {
  view: ReturnType<typeof parseView>;
  active: boolean;
  countsPromise: Promise<Awaited<ReturnType<typeof loadAttentionCountsAction>> | null>;
}) {
  const counts = await countsPromise;
  return <AttentionPills view={view} active={active} counts={counts} />;
}

async function AttentionBucketsSection({
  bucket,
  countsPromise,
}: {
  bucket: 'all' | 'order_now' | 'expiring_soon' | 'awaiting_coupon' | 'lapsed';
  countsPromise: Promise<Awaited<ReturnType<typeof loadAttentionCountsAction>> | null>;
}) {
  const counts = await countsPromise;
  return <AttentionBuckets bucket={bucket} counts={counts} />;
}
