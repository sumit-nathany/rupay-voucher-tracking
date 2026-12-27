'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { AlertTriangle, Filter, Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isLifetimeScope } from '@/components/dashboard/view-params';
import { buildActiveFilterChips } from './filter-chips';
import {
  defaultBenefitGroupMode,
  parseBenefitGroupMode,
  type BenefitGroupMode,
} from './group';
import { MultiSelectFilter } from './multi-select-filter';
import { STATUS_OPTIONS } from './statuses';
import { useBenefitsLoading } from './benefits-loading-provider';

export interface FilterOption {
  id: string;
  label: string;
  holderId?: string;
}

function dedupeNonEmpty(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const v = raw.trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/** URL-driven filters: holder, card, account, status, category, merchant (multi-select), text search (debounced). */
export function Filters({
  holders,
  cards,
  categories,
  merchants,
  portalAccounts,
  loadError = false,
}: {
  holders: FilterOption[];
  cards: FilterOption[];
  categories: FilterOption[];
  merchants?: FilterOption[];
  portalAccounts?: FilterOption[];
  loadError?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const { startTransition: loadingStart, sortParam, groupParam, setClientViewParams } = useBenefitsLoading();
  const [, localStart] = useTransition();
  const start = loadingStart || localStart;
  const holdersSelected = dedupeNonEmpty(sp.getAll('holder'));
  const cardsSelected = dedupeNonEmpty(sp.getAll('card'));
  const accountsSelected = dedupeNonEmpty([
    ...sp.getAll('account'),
    ...sp.getAll('portal_account'),
  ]);
  const statusesSelected = dedupeNonEmpty(sp.getAll('status'));
  const sort = sortParam ?? sp.get('sort') ?? '';
  const discounts = sp.get('discounts') ?? '';
  const categoriesSelected = dedupeNonEmpty([
    ...sp.getAll('category'),
    ...sp.getAll('benefit'),
  ]);
  const merchantsSelected = dedupeNonEmpty(sp.getAll('merchant'));
  const lifetime = isLifetimeScope({ lifetime: sp.get('lifetime') ?? undefined });
  const groupRaw = groupParam ?? sp.get('group');
  const groupMode = parseBenefitGroupMode(groupRaw) ?? defaultBenefitGroupMode(lifetime);
  const groupDefault = defaultBenefitGroupMode(lifetime);
  const urlSearch = sp.get('q') ?? '';
  const [text, setText] = useState(urlSearch);
  const [warningDismissed, setWarningDismissed] = useState(false);
  const spRef = useRef(sp);
  spRef.current = sp;

  function set(changes: Record<string, string>) {
    const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : spRef.current.toString());
    if (!Object.prototype.hasOwnProperty.call(changes, 'page')) {
      p.delete('page');
    }
    for (const [k, v] of Object.entries(changes)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
  }

  function setMulti(changes: Array<{ param: string; aliases?: string[]; values: string[] }>) {
    const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : spRef.current.toString());
    p.delete('page');
    for (const { param, aliases, values } of changes) {
      p.delete(param);
      for (const a of aliases ?? []) p.delete(a);
      for (const v of dedupeNonEmpty(values)) {
        p.append(param, v);
      }
    }
    start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
  }

  function removeParamValue(param: string, aliases: string[] | undefined, value: string) {
    const p = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : spRef.current.toString());
    p.delete('page');
    const current = dedupeNonEmpty([
      ...p.getAll(param),
      ...(aliases ?? []).flatMap((a) => p.getAll(a)),
    ]);
    p.delete(param);
    for (const a of aliases ?? []) p.delete(a);
    for (const v of current) {
      if (v !== value) p.append(param, v);
    }
    start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
  }

  function setClientOnly(changes: { sort?: string; group?: string }) {
    if (setClientViewParams) {
      setClientViewParams(changes);
    } else {
      set(changes);
    }
  }

  useEffect(() => {
    if (urlSearch !== text.trim()) {
      setText(urlSearch);
    }
  }, [urlSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const trimmed = text.trim();
    if (!trimmed) {
      if (spRef.current.get('search_scope') || spRef.current.get('q')) {
        set({ search_scope: '', q: '' });
      }
      return;
    }
    if (trimmed === urlSearch) return;
    const t = setTimeout(() => set({ q: trimmed }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const hasSearch = Boolean(text.trim());
  const visibleCards =
    holdersSelected.length > 0
      ? cards.filter((c) => c.holderId && holdersSelected.includes(c.holderId))
      : cards;
  const lapsed = sp.get('lapsed') ?? '';
  const searchScopeRaw = sp.get('search_scope') ?? '';
  const searchScope = Boolean(urlSearch) && searchScopeRaw === 'all' ? 'all' : 'current';
  const isSearchAll = searchScope === 'all' && Boolean(urlSearch);
  const chips = buildActiveFilterChips({
    holdersSelected,
    cardsSelected,
    accountsSelected,
    categoriesSelected,
    merchantsSelected,
    statusesSelected,
    discounts,
    lapsed,
    urlSearch,
    searchScope,
    sort,
    groupRaw,
    groupMode,
    groupDefault,
    holders,
    cards,
    categories,
    merchants,
    portalAccounts,
  });
  const active = chips.length > 0;

  /** Applied to a SelectTrigger when it has a non-default value selected. */
  const activeFilter = 'border-primary/50 bg-primary/5 text-primary font-medium';
  const base = 'w-full min-w-0 sm:w-fit sm:max-w-full';

  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-3">
      {loadError && !warningDismissed && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300"
        >
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Some filters couldn&apos;t be loaded.
          </span>
          <button
            type="button"
            aria-label="Dismiss filter warning"
            onClick={() => setWarningDismissed(true)}
            className="rounded p-0.5 hover:bg-amber-500/20"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Filter className="h-3.5 w-3.5" aria-hidden /> Refine list
        </div>
        {isSearchAll && (
          <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            Across everything
          </span>
        )}
        {active && (
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            onClick={() => {
              setText('');
              setClientViewParams?.({ sort: '', group: '' });
              set({
                holder: '',
                card: '',
                account: '',
                portal_account: '',
                category: '',
                benefit: '',
                merchant: '',
                status: '',
                sort: '',
                discounts: '',
                q: '',
                lapsed: '',
                group: '',
                search_scope: '',
              });
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden /> Clear all filters
          </button>
        )}
      </div>

      {active && (
        <ul className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
          {chips.map((chip) => (
            <li key={chip.key}>
              <button
                type="button"
                aria-label={`Remove ${chip.label} filter`}
                onClick={() => {
                  if (chip.key === 'q') setText('');
                  if (chip.clientOnly) {
                    setClientOnly(chip.clientOnly);
                  } else if (chip.removeParamValue) {
                    removeParamValue(
                      chip.removeParamValue.param,
                      chip.removeParamValue.aliases,
                      chip.removeParamValue.value,
                    );
                  } else {
                    set(chip.clearChanges);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-foreground shadow-2xs transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-muted-foreground">{chip.label}:</span>
                <span className="font-medium max-w-[14rem] truncate">{chip.value}</span>
                <X className="h-3 w-3 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-2">
        <div
          className={`grid grid-cols-2 gap-2 sm:flex sm:min-w-0 sm:flex-1 sm:flex-wrap sm:items-end transition-opacity ${
            isSearchAll ? 'opacity-60' : ''
          }`}
        >
          {/* Holder */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-holder" className="text-[11px] font-medium text-muted-foreground leading-none">
              Holder
            </label>
            <MultiSelectFilter
              id="filter-holder"
              ariaLabel="Holder"
              allLabel="All holders"
              options={holders}
              selected={holdersSelected}
              disabled={isSearchAll}
              className={base}
              activeClassName={activeFilter}
              onChange={(nextHolders) => {
                const nextCards =
                  nextHolders.length === 0
                    ? cardsSelected
                    : cardsSelected.filter((cId) => {
                        const cardOpt = cards.find((c) => c.id === cId);
                        return cardOpt?.holderId && nextHolders.includes(cardOpt.holderId);
                      });
                setMulti([
                  { param: 'holder', values: nextHolders },
                  { param: 'card', values: nextCards },
                ]);
              }}
            />
          </div>

          {/* Card */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-card" className="text-[11px] font-medium text-muted-foreground leading-none">
              Card
            </label>
            <MultiSelectFilter
              id="filter-card"
              ariaLabel="Card"
              allLabel="All cards"
              options={visibleCards}
              selected={cardsSelected}
              disabled={isSearchAll}
              className={base}
              activeClassName={activeFilter}
              onChange={(nextCards) => setMulti([{ param: 'card', values: nextCards }])}
            />
          </div>

          {/* RuPay Account */}
          {portalAccounts && portalAccounts.length > 0 && (
            <div className="flex flex-col gap-1">
              <label htmlFor="filter-account" className="text-[11px] font-medium text-muted-foreground leading-none">
                RuPay account
              </label>
              <MultiSelectFilter
                id="filter-account"
                ariaLabel="RuPay Account"
                allLabel="All RuPay accounts"
                options={portalAccounts}
                selected={accountsSelected}
                disabled={isSearchAll}
                className={base}
                activeClassName={activeFilter}
                onChange={(nextAccounts) =>
                  setMulti([{ param: 'account', aliases: ['portal_account'], values: nextAccounts }])
                }
              />
            </div>
          )}

          {/* Status */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-status" className="text-[11px] font-medium text-muted-foreground leading-none">
              Status
            </label>
            <MultiSelectFilter
              id="filter-status"
              ariaLabel="Status"
              allLabel="All statuses"
              options={STATUS_OPTIONS.map((s) => ({ id: s, label: s }))}
              selected={statusesSelected}
              disabled={isSearchAll}
              className={base}
              activeClassName={activeFilter}
              onChange={(nextStatuses) => setMulti([{ param: 'status', values: nextStatuses }])}
            />
          </div>

          {/* Category */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-category" className="text-[11px] font-medium text-muted-foreground leading-none">
              Category
            </label>
            <MultiSelectFilter
              id="filter-category"
              ariaLabel="Category"
              allLabel="All categories"
              options={categories}
              selected={categoriesSelected}
              disabled={isSearchAll}
              className={base}
              activeClassName={activeFilter}
              onChange={(nextCategories) =>
                setMulti([{ param: 'category', aliases: ['benefit'], values: nextCategories }])
              }
            />
          </div>

          {/* Merchant */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-merchant" className="text-[11px] font-medium text-muted-foreground leading-none">
              Merchant
            </label>
            <MultiSelectFilter
              id="filter-merchant"
              ariaLabel="Merchant"
              allLabel="All merchants"
              options={merchants ?? []}
              selected={merchantsSelected}
              disabled={isSearchAll}
              className={base}
              activeClassName={activeFilter}
              onChange={(nextMerchants) => setMulti([{ param: 'merchant', values: nextMerchants }])}
            />
          </div>

          {/* Sort */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-sort" className="text-[11px] font-medium text-muted-foreground leading-none">
              Sort
            </label>
            <Select
              value={sort === 'value-asc' || sort === 'time-asc' || sort === 'time-desc' ? sort : 'value-desc'}
              onValueChange={(v) => setClientOnly({ sort: v === 'value-desc' ? '' : v })}
            >
              <SelectTrigger id="filter-sort" aria-label="Sort by" className={`${base} ${sort && sort !== 'value-desc' ? activeFilter : ''}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="value-desc">Value: high &#x2192; low</SelectItem>
                <SelectItem value="value-asc">Value: low &#x2192; high</SelectItem>
                <SelectItem value="time-asc">Time range: earliest &#x2192; latest</SelectItem>
                <SelectItem value="time-desc">Time range: latest &#x2192; earliest</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Offer type */}
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-offers" className="text-[11px] font-medium text-muted-foreground leading-none">
              Offers
            </label>
            <Select
              disabled={isSearchAll}
              value={discounts === '1' ? 'all' : discounts === 'only' ? 'discount-only' : 'vouchers'}
              onValueChange={(v) =>
                set({ discounts: v === 'all' ? '1' : v === 'discount-only' ? 'only' : '' })
              }
            >
              <SelectTrigger
                id="filter-offers"
                aria-label="Offer type"
                disabled={isSearchAll}
                aria-disabled={isSearchAll || undefined}
                className={`${base} ${discounts ? activeFilter : ''}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="vouchers">Gift vouchers only</SelectItem>
                <SelectItem value="all">Gift Vouchers + Discount Coupons</SelectItem>
                <SelectItem value="discount-only">Discount coupons only</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex w-full flex-col gap-2 border-border border-t pt-2 sm:border-t-0 sm:pt-0 sm:ml-auto sm:w-auto sm:shrink-0 sm:border-l sm:pl-4">
          {/* Row 1: Group by */}
          <div className="flex flex-col items-stretch sm:items-end gap-1">
            <label htmlFor="filter-group" className="text-[11px] font-medium text-muted-foreground leading-none">
              Group by
            </label>
            <Select
              value={groupMode}
              onValueChange={(v) => {
                const mode = v as BenefitGroupMode;
                setClientOnly({ group: mode === groupDefault ? '' : mode });
              }}
            >
              <SelectTrigger
                id="filter-group"
                aria-label="Group by"
                className={`w-full sm:w-fit sm:self-end ${groupRaw && groupMode !== groupDefault ? activeFilter : ''}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="period">Group: period</SelectItem>
                <SelectItem value="category">Group: category</SelectItem>
                <SelectItem value="card">Group: card</SelectItem>
                <SelectItem value="holder">Group: holder</SelectItem>
                <SelectItem value="benefit">Group: benefit</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Row 2: Search input + scope */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-end gap-2">
            <div className="flex flex-col gap-1 w-full sm:w-auto">
              <label htmlFor="filter-search" className="text-[11px] font-medium text-muted-foreground leading-none">
                Search
              </label>
              <div className="relative w-full sm:w-44 focus-within:sm:w-60 transition-all duration-200">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  id="filter-search"
                  type="search"
                  aria-label="Search benefits"
                  placeholder={isSearchAll ? 'Search everything\u2026' : 'Search\u2026'}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      set({ q: text.trim() });
                    }
                  }}
                  className="pl-9 w-full"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="filter-scope" className="text-[11px] font-medium text-muted-foreground leading-none">
                Scope
              </label>
              <Select
                value={hasSearch && searchScopeRaw === 'all' ? 'all' : 'current'}
                disabled={!hasSearch}
                onValueChange={(v) => {
                  if (!text.trim()) return;
                  set({
                    search_scope: v === 'all' ? 'all' : '',
                    q: text.trim(),
                  });
                }}
              >
                <SelectTrigger
                  id="filter-scope"
                  aria-label="Search scope"
                  disabled={!hasSearch}
                  title={!hasSearch ? 'Enter search terms to search across everything' : undefined}
                  className={hasSearch && searchScopeRaw === 'all' ? activeFilter : ''}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="current">Current filters</SelectItem>
                  <SelectItem value="all">Across everything</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </div>
      {isSearchAll && (
        <p className="text-xs text-muted-foreground" role="status">
          Searching every period, holder, and card. Holder, card, account, status, category, merchant, and offer type filters are off.
        </p>
      )}
    </div>
  );
}
