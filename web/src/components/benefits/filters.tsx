'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { AlertTriangle, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { isLifetimeScope } from '@/components/dashboard/view-params';
import { cn } from '@/lib/utils';
import { buildActiveFilterChips } from './filter-chips';
import {
  defaultBenefitGroupMode,
  parseBenefitGroupMode,
  type BenefitGroupMode,
} from './group';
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

const nativeSelectClass =
  'h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-[inset_0_1px_2px_rgba(12,18,34,0.04)] transition-[border-color,box-shadow] duration-200 focus-visible:border-ring/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50';

const activeSelectClass = 'border-primary/50 bg-primary/5 text-primary font-medium';

interface DraftFilters {
  holders: string[];
  cards: string[];
  accounts: string[];
  statuses: string[];
  categories: string[];
  merchants: string[];
  sort: string;
  discounts: string;
  groupMode: BenefitGroupMode;
}

function FilterChecklistSection({
  id,
  label,
  options,
  selected,
  disabled = false,
  defaultOpen = false,
  onChange,
}: {
  id: string;
  label: string;
  options: FilterOption[];
  selected: string[];
  disabled?: boolean;
  defaultOpen?: boolean;
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  function toggle(optionId: string) {
    if (selectedSet.has(optionId)) {
      onChange(selected.filter((v) => v !== optionId));
    } else {
      onChange([...selected, optionId]);
    }
  }

  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-card transition-opacity',
        disabled && 'opacity-60',
      )}
    >
      <button
        id={`${id}-toggle`}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-lg"
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="truncate">{label}</span>
          {selected.length > 0 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/10 px-1.5 text-xs font-semibold text-primary">
              {selected.length}
            </span>
          )}
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div id={`${id}-panel`} className="border-t border-border px-3 pb-3 pt-2 space-y-2">
          {options.length > 7 && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                disabled={disabled}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter ${label.toLowerCase()}\u2026`}
                aria-label={`Filter ${label} options`}
                className="h-8 pl-8 text-xs"
              />
            </div>
          )}

          {selected.length > 0 && !disabled && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => onChange([])}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <X className="h-3 w-3" aria-hidden /> Clear {label.toLowerCase()}
              </button>
            </div>
          )}

          <div
            className="max-h-52 overflow-y-auto space-y-0.5 pr-1"
            role="group"
            aria-label={label}
          >
            {filteredOptions.length === 0 ? (
              <p className="py-2 text-center text-xs text-muted-foreground">No matches</p>
            ) : (
              filteredOptions.map((option) => {
                const checked = selectedSet.has(option.id);
                const optId = `${id}-opt-${option.id}`;
                return (
                  <label
                    key={option.id}
                    htmlFor={optId}
                    className={cn(
                      'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/60',
                      checked && 'bg-primary/5 text-foreground',
                      disabled && 'pointer-events-none',
                    )}
                  >
                    <Checkbox
                      id={optId}
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={() => toggle(option.id)}
                    />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Compact search + active chips bar with all refine controls inside a Filters sheet. */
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
  const { startTransition: loadingStart, sortParam, groupParam, setClientViewParams } =
    useBenefitsLoading();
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
  const lapsed = sp.get('lapsed') ?? '';
  const searchScopeRaw = sp.get('search_scope') ?? '';
  const searchScope = Boolean(urlSearch) && searchScopeRaw === 'all' ? 'all' : 'current';
  const isSearchAll = searchScope === 'all' && Boolean(urlSearch);

  const [text, setText] = useState(urlSearch);
  const [warningDismissed, setWarningDismissed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState<DraftFilters>({
    holders: holdersSelected,
    cards: cardsSelected,
    accounts: accountsSelected,
    statuses: statusesSelected,
    categories: categoriesSelected,
    merchants: merchantsSelected,
    sort: sort === 'value-asc' || sort === 'time-asc' || sort === 'time-desc' ? sort : 'value-desc',
    discounts,
    groupMode,
  });

  const spRef = useRef(sp);
  spRef.current = sp;

  function set(changes: Record<string, string>) {
    const p = new URLSearchParams(
      typeof window !== 'undefined' ? window.location.search : spRef.current.toString(),
    );
    if (!Object.prototype.hasOwnProperty.call(changes, 'page')) {
      p.delete('page');
    }
    for (const [k, v] of Object.entries(changes)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
  }

  function removeParamValue(param: string, aliases: string[] | undefined, value: string) {
    const p = new URLSearchParams(
      typeof window !== 'undefined' ? window.location.search : spRef.current.toString(),
    );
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

  function openSheet() {
    setDraft({
      holders: holdersSelected,
      cards: cardsSelected,
      accounts: accountsSelected,
      statuses: statusesSelected,
      categories: categoriesSelected,
      merchants: merchantsSelected,
      sort: sort === 'value-asc' || sort === 'time-asc' || sort === 'time-desc' ? sort : 'value-desc',
      discounts,
      groupMode,
    });
    setSheetOpen(true);
  }

  function applyDraft() {
    const nextSort = draft.sort === 'value-desc' ? '' : draft.sort;
    const nextGroup = draft.groupMode === groupDefault ? '' : draft.groupMode;
    const p = new URLSearchParams(
      typeof window !== 'undefined' ? window.location.search : spRef.current.toString(),
    );
    p.delete('page');

    const multiParams: Array<{ param: string; aliases?: string[]; values: string[] }> = [
      { param: 'holder', values: draft.holders },
      { param: 'card', values: draft.cards },
      { param: 'account', aliases: ['portal_account'], values: draft.accounts },
      { param: 'status', values: draft.statuses },
      { param: 'category', aliases: ['benefit'], values: draft.categories },
      { param: 'merchant', values: draft.merchants },
    ];
    for (const { param, aliases, values } of multiParams) {
      p.delete(param);
      for (const a of aliases ?? []) p.delete(a);
      for (const v of dedupeNonEmpty(values)) {
        p.append(param, v);
      }
    }

    if (draft.discounts) p.set('discounts', draft.discounts);
    else p.delete('discounts');

    if (!setClientViewParams) {
      if (nextSort) p.set('sort', nextSort);
      else p.delete('sort');
      if (nextGroup) p.set('group', nextGroup);
      else p.delete('group');
    } else {
      setClientViewParams({ sort: nextSort, group: nextGroup });
    }

    setSheetOpen(false);
    start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
  }

  function resetDraft() {
    setDraft({
      holders: [],
      cards: [],
      accounts: [],
      statuses: [],
      categories: [],
      merchants: [],
      sort: 'value-desc',
      discounts: '',
      groupMode: groupDefault,
    });
  }

  function clearAll() {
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
  const draftVisibleCards =
    draft.holders.length > 0
      ? cards.filter((c) => c.holderId && draft.holders.includes(c.holderId))
      : cards;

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
  const sheetActiveCount = chips.filter((c) => c.key !== 'q' && c.key !== 'search_scope').length;
  const draftActiveCount =
    draft.holders.length +
    draft.cards.length +
    draft.accounts.length +
    draft.statuses.length +
    draft.categories.length +
    draft.merchants.length +
    (draft.discounts ? 1 : 0) +
    (draft.sort !== 'value-desc' ? 1 : 0) +
    (draft.groupMode !== groupDefault ? 1 : 0);

  return (
    <div className="space-y-2.5">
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

      {/* Compact single-row toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1 sm:max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="filter-search"
            type="search"
            aria-label="Search benefits"
            placeholder={isSearchAll ? 'Search everything\u2026' : 'Search benefits\u2026'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                set({ q: text.trim() });
              }
            }}
            className="pl-9 w-full"
          />
        </div>

        {hasSearch && (
          <select
            id="filter-scope"
            aria-label="Search scope"
            value={searchScopeRaw === 'all' ? 'all' : 'current'}
            onChange={(e) => {
              if (!text.trim()) return;
              set({
                search_scope: e.target.value === 'all' ? 'all' : '',
                q: text.trim(),
              });
            }}
            className={cn(
              'h-10 w-auto rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-[inset_0_1px_2px_rgba(12,18,34,0.04)] focus-visible:border-ring/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35',
              searchScopeRaw === 'all' && activeSelectClass,
            )}
          >
            <option value="current">Current filters</option>
            <option value="all">Across everything</option>
          </select>
        )}

        <Button
          type="button"
          variant={sheetActiveCount > 0 ? 'secondary' : 'outline'}
          onClick={openSheet}
          className={cn(
            'h-10 gap-2',
            sheetActiveCount > 0 && 'border-primary/40 bg-primary/5 text-primary hover:bg-primary/10',
          )}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          <span>Filters</span>
          {sheetActiveCount > 0 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
              {sheetActiveCount}
            </span>
          )}
        </Button>

        {active && (
          <button
            type="button"
            className="inline-flex items-center gap-1 px-2 text-sm font-medium text-primary hover:underline"
            onClick={clearAll}
          >
            <X className="h-3.5 w-3.5" aria-hidden /> Clear all
          </button>
        )}
      </div>

      {/* Active filter chips */}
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

      {isSearchAll && (
        <p className="text-xs text-muted-foreground" role="status">
          Searching every period, holder, and card. Holder, card, account, status, category, merchant, and offer type filters are off.
        </p>
      )}

      {/* Filters Sheet */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="flex flex-col gap-0 p-0">
          <SheetHeader className="border-b border-border px-6 py-4 pr-12">
            <SheetTitle className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-muted-foreground" aria-hidden />
              Filters &amp; display
            </SheetTitle>
            <SheetDescription>
              Refine which benefits are shown, and how they are sorted and grouped.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
            {isSearchAll && (
              <div
                role="status"
                className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground"
              >
                Global search is active. Switch search scope to <strong>Current filters</strong> to apply holder, card, account, status, category, merchant, or offer filters.
              </div>
            )}

            {/* Display options (styled native <select> per drawer guidelines) */}
            <section className="space-y-3" aria-label="Display options">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Display
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="sheet-filter-sort" className="text-xs font-medium text-muted-foreground">
                    Sort
                  </label>
                  <select
                    id="sheet-filter-sort"
                    value={draft.sort}
                    onChange={(e) => setDraft((d) => ({ ...d, sort: e.target.value }))}
                    className={cn(nativeSelectClass, draft.sort !== 'value-desc' && activeSelectClass)}
                  >
                    <option value="value-desc">Value: high &#x2192; low</option>
                    <option value="value-asc">Value: low &#x2192; high</option>
                    <option value="time-asc">Time range: earliest &#x2192; latest</option>
                    <option value="time-desc">Time range: latest &#x2192; earliest</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="sheet-filter-group" className="text-xs font-medium text-muted-foreground">
                    Group by
                  </label>
                  <select
                    id="sheet-filter-group"
                    value={draft.groupMode}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, groupMode: e.target.value as BenefitGroupMode }))
                    }
                    className={cn(
                      nativeSelectClass,
                      draft.groupMode !== groupDefault && activeSelectClass,
                    )}
                  >
                    <option value="period">Period</option>
                    <option value="category">Category</option>
                    <option value="card">Card</option>
                    <option value="holder">Holder</option>
                    <option value="benefit">Benefit</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label htmlFor="sheet-filter-offers" className="text-xs font-medium text-muted-foreground">
                    Offers
                  </label>
                  <select
                    id="sheet-filter-offers"
                    disabled={isSearchAll}
                    value={
                      draft.discounts === '1'
                        ? 'all'
                        : draft.discounts === 'only'
                          ? 'discount-only'
                          : 'vouchers'
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      setDraft((d) => ({
                        ...d,
                        discounts: v === 'all' ? '1' : v === 'discount-only' ? 'only' : '',
                      }));
                    }}
                    className={cn(nativeSelectClass, draft.discounts && activeSelectClass)}
                  >
                    <option value="vouchers">Gift vouchers only</option>
                    <option value="all">Gift Vouchers + Discount Coupons</option>
                    <option value="discount-only">Discount coupons only</option>
                  </select>
                </div>
              </div>
            </section>

            {/* Filter checklists */}
            <section className="space-y-2.5" aria-label="Filter criteria">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Filters
              </h3>

              <FilterChecklistSection
                id="sheet-filter-holder"
                label="Holder"
                options={holders}
                selected={draft.holders}
                disabled={isSearchAll}
                defaultOpen={draft.holders.length > 0}
                onChange={(nextHolders) => {
                  setDraft((d) => ({
                    ...d,
                    holders: nextHolders,
                    cards:
                      nextHolders.length === 0
                        ? d.cards
                        : d.cards.filter((cId) => {
                            const cardOpt = cards.find((c) => c.id === cId);
                            return cardOpt?.holderId && nextHolders.includes(cardOpt.holderId);
                          }),
                  }));
                }}
              />

              <FilterChecklistSection
                id="sheet-filter-card"
                label="Card"
                options={draftVisibleCards}
                selected={draft.cards}
                disabled={isSearchAll}
                defaultOpen={draft.cards.length > 0}
                onChange={(nextCards) => setDraft((d) => ({ ...d, cards: nextCards }))}
              />

              {portalAccounts && portalAccounts.length > 0 && (
                <FilterChecklistSection
                  id="sheet-filter-account"
                  label="RuPay account"
                  options={portalAccounts}
                  selected={draft.accounts}
                  disabled={isSearchAll}
                  defaultOpen={draft.accounts.length > 0}
                  onChange={(nextAccounts) => setDraft((d) => ({ ...d, accounts: nextAccounts }))}
                />
              )}

              <FilterChecklistSection
                id="sheet-filter-status"
                label="Status"
                options={STATUS_OPTIONS.map((s) => ({ id: s, label: s }))}
                selected={draft.statuses}
                disabled={isSearchAll}
                defaultOpen={draft.statuses.length > 0}
                onChange={(nextStatuses) => setDraft((d) => ({ ...d, statuses: nextStatuses }))}
              />

              <FilterChecklistSection
                id="sheet-filter-category"
                label="Category"
                options={categories}
                selected={draft.categories}
                disabled={isSearchAll}
                defaultOpen={draft.categories.length > 0}
                onChange={(nextCategories) =>
                  setDraft((d) => ({ ...d, categories: nextCategories }))
                }
              />

              <FilterChecklistSection
                id="sheet-filter-merchant"
                label="Merchant"
                options={merchants ?? []}
                selected={draft.merchants}
                disabled={isSearchAll}
                defaultOpen={draft.merchants.length > 0}
                onChange={(nextMerchants) =>
                  setDraft((d) => ({ ...d, merchants: nextMerchants }))
                }
              />
            </section>
          </div>

          <SheetFooter className="border-t border-border bg-card px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={draftActiveCount === 0}
              onClick={resetDraft}
              className="text-muted-foreground hover:text-foreground"
            >
              Reset all
            </Button>
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSheetOpen(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={applyDraft}>
                Apply filters
              </Button>
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
