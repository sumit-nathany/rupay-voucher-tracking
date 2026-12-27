import { Suspense } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { listCardLabels } from '@/actions/cards';
import {
  loadAttentionCountsAction,
  listCategoryFilterOptionsAction,
  listMerchantFilterOptionsAction,
} from '@/actions/instance-queries';
import { listHolders } from '@/actions/holders';
import { listPortalAccountsAction } from '@/actions/automation';
import { AttentionBar } from '@/components/benefits/attention-bar';
import { BenefitsContent, type BenefitFilters } from '@/components/benefits/benefits-content';
import { Filters, type FilterOption } from '@/components/benefits/filters';
import { PageSkeleton } from '@/components/dashboard/error-panel';
import { PeriodSelector } from '@/components/dashboard/period-selector';
import { isLifetimeScope, parseView, viewLabel } from '@/components/dashboard/view-params';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { BenefitsLoadingProvider } from '@/components/benefits/benefits-loading-provider';
import { formatCardLabel } from '@/domain/card-label';
import { ORDER_STATUSES } from '@/domain/instances';
import { today as istToday } from '@/lib/periods';

type Raw = string | string[] | undefined;
const first = (v: Raw) => (Array.isArray(v) ? v[0] : v) || undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadOptions(holderId?: string, cardId?: string): Promise<{
  holders: FilterOption[];
  cards: FilterOption[];
  categories: FilterOption[];
  merchants: FilterOption[];
  portalAccounts: FilterOption[];
  loadFailed: boolean;
}> {
  try {
    const [h, c, categories, merchants, accounts] = await Promise.all([
      listHolders(),
      listCardLabels(),
      listCategoryFilterOptionsAction({ holderId, cardId }),
      listMerchantFilterOptionsAction({ holderId, cardId }),
      listPortalAccountsAction(),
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
      categories,
      merchants,
      portalAccounts: accounts.filter((a) => a.active).map((a) => ({ id: a.id, label: a.label })),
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
  return <div className="h-[102px] animate-pulse rounded-lg border border-border bg-muted/40" />;
}

export const dynamic = 'force-dynamic';

export default async function BenefitsPage({ searchParams }: { searchParams: Promise<Record<string, Raw>> }) {
  const sp = await searchParams;
  const today = istToday();
  const view = parseView(sp, today);
  const lifetime = isLifetimeScope(sp);

  // Invalid filter values are ignored rather than erroring (decision: lenient URL parsing).
  const holder = first(sp.holder);
  const card = first(sp.card);
  const accountParam = first(sp.account) ?? first(sp.portal_account);
  const portalAccountId = accountParam && UUID.test(accountParam) ? accountParam : undefined;
  const status = first(sp.status);
  const q = first(sp.q)?.trim().slice(0, 100);
  const discountsRaw = first(sp.discounts);
  const offerFilter =
    discountsRaw === '1' ? 'all' : discountsRaw === 'only' ? 'discount' : ('voucher' as const);
  const lapsedRaw = first(sp.lapsed);
  const lapsed = lapsedRaw === '1' ? '1' : lapsedRaw === '0' ? '0' : undefined;
  const categoryRaw = first(sp.category) ?? first(sp.benefit);
  const category = categoryRaw?.trim() ? categoryRaw.trim() : undefined;
  const merchantRaw = first(sp.merchant);
  const merchant = merchantRaw?.trim() ? merchantRaw.trim() : undefined;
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
    holderId: holder && UUID.test(holder) ? holder : undefined,
    cardId: card && UUID.test(card) ? card : undefined,
    portalAccountId,
    category,
    merchant,
    status: ORDER_STATUSES.find((s) => s === status),
    search: q || undefined,
    offerFilter: offerFilter === 'voucher' ? undefined : offerFilter,
    lapsed,
    searchScope,
    attentionBucket: isAttentionView ? attentionBucket : undefined,
  };
  const filtered =
    Boolean(
      filters.holderId ||
        filters.cardId ||
        filters.portalAccountId ||
        filters.category ||
        filters.merchant ||
        filters.status ||
        filters.search ||
        filters.lapsed ||
        filters.attentionBucket,
    ) ||
    offerFilter !== 'voucher' ||
    lifetime ||
    searchScope === 'all';
  const optionsPromise = loadOptions(filters.holderId, filters.cardId);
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
      <ContentStage className="max-w-7xl [.nav-unpinned_&]:max-w-full [.nav-unpinned_&]:2xl:max-w-[1680px]">
        <PageHeader
          eyebrow="Work queue"
          title={isAttentionView ? 'Needs attention' : lifetime ? 'Lifetime' : viewLabel(view)}
          description={
            isAttentionView
              ? 'Open orders due soon, coupons expiring within 14 days, overdue receipts (>7d), and missed deadlines.'
              : searchScope === 'all'
                ? 'Searching across all periods, holders, cards, and offer types.'
                : lifetime
                  ? 'Every matching benefit across all periods — open a row for details, codes, and status.'
                  : 'Every benefit instance for the period — open a row for details, codes, and status.'
          }
          actions={<PeriodSelector view={view} today={today} lifetime={lifetime} />}
        />
        <Suspense fallback={null}>
          <AttentionSection
            view={view}
            active={isAttentionView}
            bucket={attentionBucket}
            countsPromise={attentionCountsPromise}
          />
        </Suspense>
        <Suspense fallback={<FiltersSkeleton />}>
          <FiltersSection optionsPromise={optionsPromise} />
        </Suspense>
        <div className="mt-10">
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

async function AttentionSection({
  view,
  active,
  bucket,
  countsPromise,
}: {
  view: ReturnType<typeof parseView>;
  active: boolean;
  bucket: 'all' | 'order_now' | 'expiring_soon' | 'awaiting_coupon' | 'lapsed';
  countsPromise: Promise<Awaited<ReturnType<typeof loadAttentionCountsAction>> | null>;
}) {
  const counts = await countsPromise;
  return <AttentionBar view={view} active={active} bucket={bucket} counts={counts} />;
}
