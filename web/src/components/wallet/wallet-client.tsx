'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarClock,
  CalendarCog,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Ticket,
  X,
} from 'lucide-react';
import { revealCodeAction, setStatusAction, updateDetailsAction } from '@/actions/instances';
import { formatDate, formatINR } from '@/components/dashboard/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { RevealedCode } from '@/domain/instances';
import type { UpdatedExpiryEntry } from '@/domain/voucher-expiry-sync';
import type { CouponListItem } from '@/domain/wallet';
import { cn } from '@/lib/utils';
import { VisualTile } from '@/components/ui/visual-tile';
import { getMerchantVisual } from '@/lib/visuals';

const WoohooSyncDialog = dynamic(
  () => import('./woohoo-sync-dialog').then((m) => m.WoohooSyncDialog),
  { ssr: false },
);

const UNDO_TIMEOUT_MS = 8_000;
const COPIED_TIMEOUT_MS = 2_000;
const CODE_MASK = '••••••••';
const VISIBLE_STEP = 40;
const IST_ISO_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

type CouponTab = 'active' | 'expired';

interface UndoEntry {
  item: CouponListItem;
  index: number;
}

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

function getTodayIstIso(): string {
  return IST_ISO_FORMATTER.format(new Date());
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function WalletClient({
  initialItems,
  initialTab = 'active',
}: {
  initialItems: CouponListItem[];
  initialTab?: CouponTab;
}) {
  const [items, setItems] = React.useState<CouponListItem[]>(initialItems);
  const [tab, setTab] = React.useState<CouponTab>(initialTab);
  const [query, setQuery] = React.useState('');
  const [selectedCategory, setSelectedCategory] = React.useState<string>('ALL');
  const [selectedMerchant, setSelectedMerchant] = React.useState<string>('ALL');
  const [onlyMissingExpiry, setOnlyMissingExpiry] = React.useState(false);
  const [visibleCount, setVisibleCount] = React.useState(VISIBLE_STEP);
  const [syncDialogOpen, setSyncDialogOpen] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [undoBusy, setUndoBusy] = React.useState(false);
  const [undoEntry, setUndoEntry] = React.useState<UndoEntry | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [revealedById, setRevealedById] = React.useState<Record<string, RevealedCode>>({});
  const [revealingId, setRevealingId] = React.useState<string | null>(null);

  const undoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemsRef = React.useRef<CouponListItem[]>(items);
  const busyIdRef = React.useRef<string | null>(busyId);
  const revealingIdRef = React.useRef<string | null>(revealingId);

  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  React.useEffect(() => {
    busyIdRef.current = busyId;
  }, [busyId]);

  React.useEffect(() => {
    revealingIdRef.current = revealingId;
  }, [revealingId]);

  React.useEffect(() => {
    setVisibleCount(VISIBLE_STEP);
  }, [tab, query, selectedCategory, selectedMerchant, onlyMissingExpiry]);

  React.useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  React.useEffect(
    () => () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  function selectTab(nextTab: CouponTab) {
    setTab(nextTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (nextTab === 'expired') {
        url.searchParams.set('tab', 'expired');
      } else {
        url.searchParams.delete('tab');
      }
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    }
  }

  const activeItems = React.useMemo(
    () =>
      items
        .filter((item) => !item.couponExpired)
        .sort((a, b) => {
          if (a.expiryDate === b.expiryDate) {
            return a.merchant.localeCompare(b.merchant) || a.id.localeCompare(b.id);
          }
          if (!a.expiryDate) return 1;
          if (!b.expiryDate) return -1;
          return a.expiryDate.localeCompare(b.expiryDate);
        }),
    [items],
  );

  const expiredItems = React.useMemo(
    () =>
      items
        .filter((item) => item.couponExpired)
        .sort(
          (a, b) =>
            (b.expiryDate ?? '').localeCompare(a.expiryDate ?? '') ||
            a.merchant.localeCompare(b.merchant) ||
            a.id.localeCompare(b.id),
        ),
    [items],
  );

  const tabItems = tab === 'expired' ? expiredItems : activeItems;

  const missingExpiryCount = React.useMemo(
    () => activeItems.filter((i) => i.expiryDate == null).length,
    [activeItems],
  );

  React.useEffect(() => {
    if (tab !== 'active' || missingExpiryCount === 0) {
      setOnlyMissingExpiry(false);
    }
  }, [tab, missingExpiryCount]);

  // Category chips computed from coupons in the active tab.
  const categories = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of tabItems) {
      const cat = item.benefitType.trim() || 'Other';
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [tabItems]);

  // Reset stale category selection if switching tabs or removing the last item in it.
  React.useEffect(() => {
    if (selectedCategory !== 'ALL' && !categories.some((c) => c.name === selectedCategory)) {
      setSelectedCategory('ALL');
    }
  }, [categories, selectedCategory]);

  // Items narrowed by category (used to build merchant chips).
  const categoryItems = React.useMemo(() => {
    if (selectedCategory === 'ALL') return tabItems;
    return tabItems.filter((i) => (i.benefitType.trim() || 'Other') === selectedCategory);
  }, [tabItems, selectedCategory]);

  // Merchant chips computed dynamically from the selected category.
  const merchants = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of categoryItems) {
      counts.set(item.merchant, (counts.get(item.merchant) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [categoryItems]);

  React.useEffect(() => {
    if (selectedMerchant !== 'ALL' && !merchants.some((m) => m.name === selectedMerchant)) {
      setSelectedMerchant('ALL');
    }
  }, [merchants, selectedMerchant]);

  const haystackById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      map.set(item.id, `${item.merchant} ${item.benefitName} ${item.benefitType}`.toLowerCase());
    }
    return map;
  }, [items]);

  const filteredItems = React.useMemo(() => {
    const q = normalize(query);
    return categoryItems.filter((item) => {
      if (onlyMissingExpiry && item.expiryDate != null) return false;
      if (selectedMerchant !== 'ALL' && item.merchant !== selectedMerchant) return false;
      if (!q) return true;
      return (haystackById.get(item.id) ?? '').includes(q);
    });
  }, [categoryItems, onlyMissingExpiry, selectedMerchant, query, haystackById]);

  const visibleItems = React.useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const remainingCount = filteredItems.length - visibleItems.length;

  const copiedSepIdx = copiedKey ? copiedKey.lastIndexOf(':') : -1;
  const copiedItemId = copiedSepIdx >= 0 ? copiedKey!.slice(0, copiedSepIdx) : null;
  const copiedField = copiedSepIdx >= 0 ? copiedKey!.slice(copiedSepIdx + 1) : null;

  const totalValue = React.useMemo(
    () => filteredItems.reduce((sum, item) => sum + item.value, 0),
    [filteredItems],
  );

  const activeFilterCount =
    (selectedCategory !== 'ALL' ? 1 : 0) +
    (selectedMerchant !== 'ALL' ? 1 : 0) +
    (onlyMissingExpiry ? 1 : 0);

  const hasActiveFilter = query.trim() !== '' || activeFilterCount > 0;

  function clearFilters() {
    setQuery('');
    setSelectedCategory('ALL');
    setSelectedMerchant('ALL');
    setOnlyMissingExpiry(false);
  }

  const applySyncedExpiries = React.useCallback((entries: UpdatedExpiryEntry[]) => {
    const byId = new Map(entries.map((e) => [e.id, e]));
    setItems((prev) =>
      prev.map((x) => {
        const hit = byId.get(x.id);
        if (!hit) return x;
        return {
          ...x,
          expiryDate: hit.expiryDate,
          daysUntilExpiry: hit.daysUntilExpiry,
          couponExpired: hit.daysUntilExpiry < 0,
        };
      }),
    );
  }, []);

  const revealCode = React.useCallback(async (itemId: string) => {
    if (revealingIdRef.current) return;
    revealingIdRef.current = itemId;
    setActionError(null);
    setRevealingId(itemId);
    try {
      const result = await revealCodeAction(itemId);
      if (!result) {
        setActionError('No code is stored for this coupon.');
        return;
      }
      setRevealedById((prev) => ({ ...prev, [itemId]: result }));
    } catch {
      setActionError('Could not reveal the code. Please try again.');
    } finally {
      revealingIdRef.current = null;
      setRevealingId(null);
    }
  }, []);

  const copyText = React.useCallback(async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), COPIED_TIMEOUT_MS);
    } catch {
      setActionError('Copy failed. Tap and hold the code to copy manually.');
    }
  }, []);

  const scheduleUndoDismiss = React.useCallback(() => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndoEntry(null), UNDO_TIMEOUT_MS);
  }, []);

  const markUsed = React.useCallback(
    async (itemId: string) => {
      const currentItems = itemsRef.current;
      const index = currentItems.findIndex((x) => x.id === itemId);
      if (index < 0 || busyIdRef.current) return;
      const item = currentItems[index];

      busyIdRef.current = itemId;
      setActionError(null);
      setBusyId(itemId);
      // Clear any revealed code in memory once marked used.
      setRevealedById((prev) => {
        if (!(itemId in prev)) return prev;
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      // Optimistically hide the coupon immediately for fast counter UX.
      setItems((prev) => prev.filter((x) => x.id !== itemId));

      try {
        await setStatusAction({ instanceId: itemId, status: 'Coupon Redeemed' });
        setUndoEntry({ item, index });
        scheduleUndoDismiss();
      } catch (err) {
        // Restore the coupon in place if the server update failed.
        setItems((prev) => {
          if (prev.some((x) => x.id === itemId)) return prev;
          const next = [...prev];
          next.splice(Math.min(index, next.length), 0, item);
          return next;
        });
        setActionError(
          err instanceof Error ? err.message : 'Could not mark coupon as used. Please try again.',
        );
      } finally {
        busyIdRef.current = null;
        setBusyId(null);
      }
    },
    [scheduleUndoDismiss],
  );

  async function undoMarkUsed() {
    if (!undoEntry || undoBusy) return;
    const target = undoEntry;
    setUndoBusy(true);
    setActionError(null);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);

    try {
      await setStatusAction({ instanceId: target.item.id, status: 'Coupon Received' });
      setItems((prev) => {
        if (prev.some((x) => x.id === target.item.id)) return prev;
        const next = [...prev];
        next.splice(Math.min(target.index, next.length), 0, target.item);
        return next;
      });
      setUndoEntry(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not undo. Check the Benefits page.',
      );
      scheduleUndoDismiss();
    } finally {
      setUndoBusy(false);
    }
  }

  const saveExpiry = React.useCallback(async (instanceId: string, nextExpiry: string | null) => {
    const updated = await updateDetailsAction({
      instanceId,
      expiryDate: nextExpiry,
    });
    const savedExpiry = updated.expiryDate ?? null;
    const todayIst = getTodayIstIso();
    const nextDays = savedExpiry ? diffDaysIso(todayIst, savedExpiry) : null;
    const nextExpired = nextDays !== null && nextDays < 0;

    setItems((prev) =>
      prev.map((x) =>
        x.id === instanceId
          ? {
              ...x,
              expiryDate: savedExpiry,
              daysUntilExpiry: nextDays,
              couponExpired: nextExpired,
            }
          : x,
      ),
    );
  }, []);

  return (
    <div className="space-y-5 pb-24">
      <section aria-label="Coupon ledger summary" className="grid grid-cols-[0.75fr_1.5fr_0.75fr] divide-x divide-border/70 rounded-2xl border border-border bg-card px-2 py-3 sm:grid-cols-3 sm:px-4 sm:py-4">
        <div className="min-w-0 px-2 sm:px-4">
          <p className="eyebrow">Active</p>
          <p className="mt-1 font-display text-2xl tabular-nums text-primary sm:text-3xl">{activeItems.length}</p>
          <p className="text-xs text-muted-foreground">Ready to use</p>
        </div>
        <div className="min-w-0 px-2 sm:px-4">
          <p className="eyebrow">Value</p>
          <p className="mt-1 whitespace-nowrap font-display text-base tabular-nums text-foreground min-[380px]:text-xl sm:text-3xl">
            {formatINR(activeItems.reduce((sum, item) => sum + item.value, 0))}
          </p>
          <p className="text-xs text-muted-foreground">Active coupons</p>
        </div>
        <div className="min-w-0 px-2 sm:px-4">
          <p className="eyebrow">Expired</p>
          <p className="mt-1 font-display text-2xl tabular-nums text-foreground sm:text-3xl">{expiredItems.length}</p>
          <p className="text-xs text-muted-foreground">For review</p>
        </div>
      </section>
      {/* Coupon filters */}
      <div className="sticky top-[48px] z-20 -mx-4 border-b border-border/70 bg-background/95 px-4 py-2.5 backdrop-blur-md sm:top-[57px] sm:mx-0 sm:rounded-xl sm:border sm:px-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Active vs Expired segmented toggle */}
          <div
            role="tablist"
            aria-label="Coupon expiry status"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-muted/70 p-0.5"
          >
            <button
              id="coupons-tab-active"
              type="button"
              role="tab"
              aria-selected={tab === 'active'}
              aria-controls="coupons-tabpanel"
              onClick={() => selectTab('active')}
              className={cn(
                'inline-flex h-10 items-center gap-1 rounded-md px-1.5 text-xs font-medium transition-colors min-[380px]:px-2.5 sm:h-8',
                tab === 'active'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>Active</span>
              <span
                className={cn(
                  'tabular-nums text-[11px]',
                  tab === 'active' ? 'text-primary font-semibold' : 'text-muted-foreground',
                )}
              >
                {activeItems.length}
              </span>
            </button>
            <button
              id="coupons-tab-expired"
              type="button"
              role="tab"
              aria-selected={tab === 'expired'}
              aria-controls="coupons-tabpanel"
              onClick={() => selectTab('expired')}
              className={cn(
                'inline-flex h-10 items-center gap-1 rounded-md px-1.5 text-xs font-medium transition-colors min-[380px]:px-2.5 sm:h-8',
                tab === 'expired'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>Expired</span>
              <span
                className={cn(
                  'tabular-nums text-[11px]',
                  expiredItems.length > 0 ? 'text-destructive font-semibold' : 'text-muted-foreground',
                )}
              >
                {expiredItems.length}
              </span>
            </button>
          </div>

          {/* Search input */}
          <div className="relative order-first min-w-0 basis-full sm:order-none sm:min-w-[180px] sm:max-w-xs sm:flex-1 sm:basis-auto">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search merchant or category..."
              aria-label={tab === 'expired' ? 'Search expired coupons' : 'Search active coupons'}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-11 rounded-lg bg-card pl-8 pr-8 text-base sm:h-9 sm:text-sm"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filters popover */}
          {(categories.length > 1 || merchants.length > 1 || (tab === 'active' && missingExpiryCount > 0)) && (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant={activeFilterCount > 0 ? 'secondary' : 'outline'}
                  size="sm"
                  className={cn(
                    'h-10 gap-1 rounded-lg px-2 text-xs font-medium min-[380px]:px-3 sm:h-9',
                    activeFilterCount > 0 && 'border-primary/30 bg-primary/10 text-primary hover:bg-primary/15',
                  )}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" sideOffset={6} className="w-72 space-y-3 rounded-xl p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground">Filter coupons</span>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                {categories.length > 1 && (
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-muted-foreground">Category</span>
                    <select
                      value={selectedCategory}
                      onChange={(e) => {
                        setSelectedCategory(e.target.value);
                        setSelectedMerchant('ALL');
                      }}
                      className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                    >
                      <option value="ALL">All categories ({tabItems.length})</option>
                      {categories.map((cat) => (
                        <option key={cat.name} value={cat.name}>
                          {cat.name} ({cat.count})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {merchants.length > 1 && (
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-muted-foreground">Merchant</span>
                    <select
                      value={selectedMerchant}
                      onChange={(e) => setSelectedMerchant(e.target.value)}
                      className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                    >
                      <option value="ALL">All merchants ({categoryItems.length})</option>
                      {merchants.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name} ({m.count})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {tab === 'active' && missingExpiryCount > 0 && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/70 px-2.5 py-2 text-xs">
                    <span className="text-foreground">Missing expiry only</span>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums text-muted-foreground">{missingExpiryCount}</span>
                      <input
                        type="checkbox"
                        checked={onlyMissingExpiry}
                        onChange={(e) => setOnlyMissingExpiry(e.target.checked)}
                        className="h-4 w-4 rounded border-border accent-primary"
                      />
                    </span>
                  </label>
                )}
              </PopoverContent>
            </Popover>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Reset
            </button>
          )}

          <div className="ml-auto flex items-center gap-2.5">
            <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
              <strong className="font-semibold text-foreground">{filteredItems.length}</strong>
              {totalValue > 0 && <> · {formatINR(totalValue)}</>}
            </span>
            {tab === 'active' && missingExpiryCount > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSyncDialogOpen(true)}
                aria-label={`Sync expiry for ${missingExpiryCount} coupons`}
                className="h-10 gap-1 rounded-lg px-1.5 text-xs font-medium min-[380px]:px-2.5 sm:h-9"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                <span className="hidden sm:inline">Sync expiry</span>
                <span className="tabular-nums text-muted-foreground">{missingExpiryCount}</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Action error banner */}
      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="shrink-0 opacity-80 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Coupon list */}
      <div
        id="coupons-tabpanel"
        role="tabpanel"
        aria-labelledby={tab === 'expired' ? 'coupons-tab-expired' : 'coupons-tab-active'}
      >
        {tabItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
            <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Ticket className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold text-foreground">
              {tab === 'expired' ? 'No expired coupons' : 'No active unused coupons'}
            </h2>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">
              {tab === 'expired'
                ? 'Received coupons past their expiry date show up here so you can verify or fix dates.'
                : 'Coupons marked as “Coupon Received” (and not sold) with no expiry or an upcoming expiry appear here ready to use.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {tab === 'active' && expiredItems.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => selectTab('expired')}
                >
                  View {expiredItems.length} expired
                </Button>
              )}
              <Button asChild variant="outline" size="sm">
                <Link href="/benefits">Open Benefits</Link>
              </Button>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
            <p className="text-sm font-medium text-foreground">No coupons match your filter</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={clearFilters}>
              Show all {tabItems.length} {tab === 'expired' ? 'expired ' : ''}coupons
            </Button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {visibleItems.map((item) => (
                <CouponCard
                  key={item.id}
                  item={item}
                  busy={busyId === item.id}
                  revealed={revealedById[item.id] ?? null}
                  revealing={revealingId === item.id}
                  copiedField={copiedItemId === item.id ? copiedField : null}
                  onReveal={revealCode}
                  onCopy={copyText}
                  onMarkUsed={markUsed}
                  onSaveExpiry={saveExpiry}
                />
              ))}
            </div>
            {remainingCount > 0 && (
              <div className="mt-4 flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setVisibleCount((prev) => prev + VISIBLE_STEP)}
                  className="h-10 rounded-xl px-5 text-sm font-medium"
                >
                  Show more ({remainingCount} remaining)
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Undo bar after marking used */}
      {undoEntry && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-3 bottom-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-border bg-foreground px-4 py-3 text-background shadow-lg sm:bottom-6"
        >
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span className="truncate">
              Marked <strong className="font-semibold">{undoEntry.item.merchant}</strong> as used
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={undoBusy}
            onClick={() => void undoMarkUsed()}
            className="h-8 shrink-0 gap-1.5 rounded-lg px-3 text-xs font-semibold"
          >
            {undoBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            Undo
          </Button>
        </div>
      )}
      {syncDialogOpen && (
        <WoohooSyncDialog
          open={syncDialogOpen}
          onOpenChange={setSyncDialogOpen}
          missingExpiryCount={missingExpiryCount}
          onUpdated={applySyncedExpiries}
        />
      )}
    </div>
  );
}

function ExpiryMeta({
  expiryDate,
  daysUntilExpiry,
}: {
  expiryDate: string | null;
  daysUntilExpiry: number | null;
}) {
  if (!expiryDate) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>No expiry date</span>
      </div>
    );
  }

  const formatted = formatDate(expiryDate);
  let label = `Expires ${formatted}`;
  let tone = 'text-muted-foreground';

  if (daysUntilExpiry != null) {
    if (daysUntilExpiry < 0) {
      label = `Expired ${formatted}`;
      tone = 'font-medium text-destructive';
    } else if (daysUntilExpiry === 0) {
      label = `Expires today · ${formatted}`;
      tone = 'font-medium text-destructive';
    } else if (daysUntilExpiry <= 7) {
      label = `Expires ${formatted} · ${daysUntilExpiry}d left`;
      tone = 'font-medium text-destructive';
    } else if (daysUntilExpiry <= 30) {
      label = `Expires ${formatted} · ${daysUntilExpiry}d left`;
      tone = 'font-medium text-warning';
    }
  }

  return (
    <div className={cn('flex items-center gap-1.5 text-xs tabular-nums', tone)}>
      <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

const CouponCard = React.memo(function CouponCard({
  item,
  busy,
  revealed,
  revealing,
  copiedField,
  onReveal,
  onCopy,
  onMarkUsed,
  onSaveExpiry,
}: {
  item: CouponListItem;
  busy: boolean;
  revealed: RevealedCode | null;
  revealing: boolean;
  copiedField: string | null;
  onReveal: (itemId: string) => void;
  onCopy: (text: string, key: string) => void;
  onMarkUsed: (itemId: string) => void;
  onSaveExpiry: (instanceId: string, nextExpiry: string | null) => Promise<void>;
}) {
  const [editingExpiry, setEditingExpiry] = React.useState(false);
  const [draftExpiry, setDraftExpiry] = React.useState(item.expiryDate ?? '');
  const [savingExpiry, setSavingExpiry] = React.useState(false);
  const [expiryError, setExpiryError] = React.useState<string | null>(null);
  const dateInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!editingExpiry) {
      setDraftExpiry(item.expiryDate ?? '');
    }
  }, [item.expiryDate, editingExpiry]);

  React.useEffect(() => {
    if (editingExpiry) {
      dateInputRef.current?.focus();
    }
  }, [editingExpiry]);

  const expiryActionLabel = item.couponExpired
    ? 'Fix expiry'
    : item.expiryDate == null
      ? 'Set expiry'
      : 'Edit expiry';

  function openExpiryEditor() {
    setDraftExpiry(item.expiryDate ?? '');
    setExpiryError(null);
    setEditingExpiry(true);
  }

  function cancelExpiryEditor() {
    setDraftExpiry(item.expiryDate ?? '');
    setExpiryError(null);
    setEditingExpiry(false);
  }

  async function submitExpiry(nextDate: string | null) {
    if (savingExpiry) return;
    setExpiryError(null);
    setSavingExpiry(true);
    try {
      await onSaveExpiry(item.id, nextDate);
      setEditingExpiry(false);
    } catch (err) {
      setExpiryError(err instanceof Error ? err.message : 'Could not update expiry date.');
    } finally {
      setSavingExpiry(false);
    }
  }

  function handleExpiryFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingExpiry) return;
    void submitExpiry(draftExpiry.trim() || null);
  }

  const merchantVisual = getMerchantVisual(item.merchant, item.benefitType);

  return (
    <article className="group flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-xs transition-shadow hover:shadow-sm sm:p-6">
      <div className="space-y-4">
        {/* Bold voucher hero: large merchant logo + name + value */}
        <div className="flex items-center gap-4 sm:gap-5">
          <VisualTile
            image={merchantVisual.image}
            emoji={merchantVisual.emoji}
            badgeClass={merchantVisual.badgeClass}
            size="lg"
            className="h-20 w-20 rounded-2xl p-2 text-4xl sm:h-28 sm:w-28 sm:p-2.5 sm:text-5xl"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 className="break-words font-display text-2xl leading-tight text-foreground sm:text-[26px]">
              {item.merchant}
            </h2>
            {item.value > 0 && (
              <p className="font-display text-2xl tabular-nums leading-none text-primary sm:text-3xl">
                {formatINR(item.value)}
              </p>
            )}
          </div>
        </div>
        <form onSubmit={handleExpiryFormSubmit} className="space-y-1">
          <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-t border-dashed border-border/80 pt-3">
            {editingExpiry ? (
              <Input
                ref={dateInputRef}
                type="date"
                value={draftExpiry}
                onChange={(e) => {
                  setDraftExpiry(e.target.value);
                  setExpiryError(null);
                }}
                aria-label="Expiry date"
                disabled={savingExpiry}
                className="h-8 min-w-[140px] flex-1 rounded-lg bg-background px-2 text-xs"
              />
            ) : (
              <ExpiryMeta expiryDate={item.expiryDate} daysUntilExpiry={item.daysUntilExpiry} />
            )}

            <div className="flex shrink-0 items-center gap-1">
              <Button
                type={editingExpiry ? 'submit' : 'button'}
                variant={editingExpiry ? 'default' : 'ghost'}
                size="sm"
                disabled={savingExpiry || busy}
                onClick={(e) => {
                  if (!editingExpiry) {
                    e.preventDefault();
                    openExpiryEditor();
                  }
                }}
                className={cn(
                  'h-7 gap-1 rounded-md px-2 text-[11px] font-medium',
                  !editingExpiry && 'text-muted-foreground hover:text-foreground',
                )}
              >
                {editingExpiry ? (
                  <>
                    {savingExpiry && <Loader2 className="h-3 w-3 animate-spin" />}
                    Save
                  </>
                ) : (
                  <>
                    <CalendarCog className="h-3 w-3" aria-hidden />
                    {expiryActionLabel}
                  </>
                )}
              </Button>

              {editingExpiry && (
                <>
                  {(item.expiryDate != null || draftExpiry !== '') && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={savingExpiry}
                      onClick={() => void submitExpiry(null)}
                      className="h-7 rounded-md px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Clear
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savingExpiry}
                    onClick={cancelExpiryEditor}
                    className="h-7 rounded-md px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </Button>
                </>
              )}
            </div>
          </div>

          {expiryError && (
            <p role="alert" className="text-xs text-destructive">
              {expiryError}
            </p>
          )}
        </form>
      </div>

      {/* Code block: masked with Reveal -> Copy after reveal */}
      {item.hasCode ? (
        revealed ? (
          revealed.number != null && revealed.pin != null ? (
            <div className="grid gap-1.5">
              <CodeBox
                label="Card Number"
                value={revealed.number}
                copied={copiedField === 'num'}
                onCopy={() => onCopy(revealed.number!, `${item.id}:num`)}
              />
              <CodeBox
                label="PIN"
                value={revealed.pin}
                copied={copiedField === 'pin'}
                onCopy={() => onCopy(revealed.pin!, `${item.id}:pin`)}
              />
            </div>
          ) : (
            <CodeBox
              label="Code"
              value={revealed.code}
              copied={copiedField === 'code'}
              onCopy={() => onCopy(revealed.code, `${item.id}:code`)}
            />
          )
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/35 px-3 py-1.5">
            <span className="font-mono text-sm tracking-widest text-muted-foreground" aria-hidden>
              {CODE_MASK}
            </span>
            <span className="mr-auto hidden text-[11px] text-muted-foreground min-[380px]:inline">Code hidden</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={revealing}
              onClick={() => void onReveal(item.id)}
              className="h-10 shrink-0 gap-1 rounded-md px-2 text-sm font-medium text-foreground hover:bg-background sm:h-7 sm:text-xs"
            >
              {revealing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              Reveal
            </Button>
          </div>
        )
      ) : (
        <div className="flex h-10 items-center rounded-lg border border-dashed border-border/80 bg-muted/20 px-3 text-xs text-muted-foreground">
          <span>No code saved</span>
        </div>
      )}

      {revealed && (
        <Button
          type="button"
          variant="outline"
          disabled={busy || savingExpiry}
          onClick={() => void onMarkUsed(item.id)}
          className="mt-auto h-11 w-full gap-1.5 rounded-lg border-border/90 text-sm font-medium text-foreground hover:border-primary hover:bg-primary hover:text-primary-foreground active:scale-[0.99] sm:h-9 sm:text-xs"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5" />
          )}
          Mark as used
        </Button>
      )}
    </article>
  );
});

function CodeBox({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/35 px-3 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          {label}
        </div>
        <div className="select-all break-all font-mono text-sm font-semibold tracking-wide text-foreground">
          {value}
        </div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onCopy}
        aria-label={`Copy ${label}`}
        className="h-10 shrink-0 gap-1 rounded-md px-2 text-sm font-medium hover:bg-background sm:h-7 sm:text-xs"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
