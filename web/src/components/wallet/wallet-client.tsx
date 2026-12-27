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
  Ticket,
  X,
} from 'lucide-react';
import { revealCodeAction, setStatusAction, updateDetailsAction } from '@/actions/instances';
import { formatDate, formatINR } from '@/components/dashboard/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { RevealedCode } from '@/domain/instances';
import type { UpdatedExpiryEntry } from '@/domain/voucher-expiry-sync';
import type { UnusedCouponItem } from '@/domain/wallet';
import { cn } from '@/lib/utils';

const WoohooSyncDialog = dynamic(
  () => import('./woohoo-sync-dialog').then((m) => m.WoohooSyncDialog),
  { ssr: false },
);

const UNDO_TIMEOUT_MS = 8_000;
const COPIED_TIMEOUT_MS = 2_000;
const CODE_MASK = '••••••••';
const VISIBLE_STEP = 40;
const IST_ISO_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

export type WalletCouponItem = Pick<
  UnusedCouponItem,
  | 'id'
  | 'merchant'
  | 'benefitName'
  | 'benefitType'
  | 'value'
  | 'expiryDate'
  | 'daysUntilExpiry'
  | 'couponExpired'
  | 'hasCode'
>;

type CouponTab = 'active' | 'expired';

interface UndoEntry {
  item: WalletCouponItem;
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
  initialItems: WalletCouponItem[];
  initialTab?: CouponTab;
}) {
  const [items, setItems] = React.useState<WalletCouponItem[]>(initialItems);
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
  const itemsRef = React.useRef<WalletCouponItem[]>(items);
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

  const hasActiveFilter =
    query.trim() !== '' ||
    selectedCategory !== 'ALL' ||
    selectedMerchant !== 'ALL' ||
    onlyMissingExpiry;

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
    <div className="space-y-4 pb-24">
      {/* Sticky tab toggle, quick-search & filter bar */}
      <div className="sticky top-[57px] z-20 -mx-3 border-b border-border/70 bg-background/95 px-3 pb-3 pt-1 sm:mx-0 sm:rounded-2xl sm:border sm:px-4 sm:py-3">
        {/* Active vs Expired segmented toggle */}
        <div
          role="tablist"
          aria-label="Coupon expiry status"
          className="mb-2.5 grid grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1"
        >
          <button
            id="coupons-tab-active"
            type="button"
            role="tab"
            aria-selected={tab === 'active'}
            aria-controls="coupons-tabpanel"
            onClick={() => selectTab('active')}
            className={cn(
              'flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors',
              tab === 'active'
                ? 'bg-background text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span>Active</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-xs tabular-nums leading-none',
                tab === 'active'
                  ? 'bg-primary/10 text-primary'
                  : 'bg-background/70 text-muted-foreground',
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
              'flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors',
              tab === 'expired'
                ? 'bg-background text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span>Expired</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-xs tabular-nums leading-none',
                expiredItems.length > 0
                  ? tab === 'expired'
                    ? 'bg-destructive/15 text-destructive'
                    : 'bg-destructive/10 text-destructive'
                  : tab === 'expired'
                    ? 'bg-muted text-muted-foreground'
                    : 'bg-background/70 text-muted-foreground',
              )}
            >
              {expiredItems.length}
            </span>
          </button>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search merchant or category..."
            aria-label={tab === 'expired' ? 'Search expired coupons' : 'Search active coupons'}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 rounded-xl bg-muted/40 pl-9 pr-10 text-base sm:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Category chips */}
        {categories.length > 1 && (
          <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <Chip
              active={selectedCategory === 'ALL'}
              label="All"
              count={tabItems.length}
              onClick={() => {
                setSelectedCategory('ALL');
                setSelectedMerchant('ALL');
              }}
            />
            {categories.map((cat) => (
              <Chip
                key={cat.name}
                active={selectedCategory === cat.name}
                label={cat.name}
                count={cat.count}
                onClick={() => {
                  setSelectedCategory((prev) => (prev === cat.name ? 'ALL' : cat.name));
                  setSelectedMerchant('ALL');
                }}
              />
            ))}
          </div>
        )}

        {/* Merchant chips */}
        {merchants.length > 1 && (
          <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <Chip
              subtle
              active={selectedMerchant === 'ALL'}
              label="All merchants"
              count={categoryItems.length}
              onClick={() => setSelectedMerchant('ALL')}
            />
            {merchants.map((m) => (
              <Chip
                key={m.name}
                subtle
                active={selectedMerchant === m.name}
                label={m.name}
                count={m.count}
                onClick={() => setSelectedMerchant((prev) => (prev === m.name ? 'ALL' : m.name))}
              />
            ))}
          </div>
        )}

        {/* Compact status strip */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="tabular-nums">
            <span className="font-semibold text-foreground">{filteredItems.length}</span>{' '}
            {filteredItems.length === 1 ? 'coupon' : 'coupons'}
            {totalValue > 0 && (
              <>
                {' · '}
                <span className="font-semibold text-foreground">{formatINR(totalValue)}</span>{' '}
                {tab === 'expired' ? 'past expiry' : 'ready'}
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {tab === 'active' && missingExpiryCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setOnlyMissingExpiry((v) => !v)}
                  aria-pressed={onlyMissingExpiry}
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors',
                    onlyMissingExpiry
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <span>Missing expiry</span>
                  <span className="tabular-nums opacity-80">{missingExpiryCount}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSyncDialogOpen(true)}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden />
                  <span>Sync expiry</span>
                </button>
              </>
            )}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="font-medium text-primary hover:underline"
              >
                Clear filters
              </button>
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
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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

function Chip({
  active,
  subtle,
  label,
  count,
  onClick,
}: {
  active: boolean;
  subtle?: boolean;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors active:scale-[0.98]',
        subtle ? 'h-8' : 'h-9',
        active
          ? 'border-primary bg-primary text-primary-foreground shadow-2xs'
          : subtle
            ? 'border-border/70 bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
            : 'border-border bg-card text-foreground hover:bg-muted',
      )}
    >
      <span className="whitespace-nowrap">{label}</span>
      <span
        className={cn(
          'tabular-nums text-[11px]',
          active ? 'text-primary-foreground/80' : 'text-muted-foreground',
        )}
      >
        {count}
      </span>
    </button>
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
  item: WalletCouponItem;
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

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-border/90 bg-card p-4 shadow-xs">
      {/* Header: Merchant + Value + Expiry */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 truncate text-base font-semibold leading-snug text-foreground">
            {item.merchant}
          </h2>
          {item.value > 0 && (
            <span className="shrink-0 text-lg font-bold tabular-nums leading-none text-foreground">
              {formatINR(item.value)}
            </span>
          )}
        </div>

        <form onSubmit={handleExpiryFormSubmit} className="space-y-1.5">
          <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2">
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
                className="h-9 min-w-[145px] flex-1 rounded-lg bg-background px-2.5 text-sm"
              />
            ) : (
              <ExpiryMeta expiryDate={item.expiryDate} daysUntilExpiry={item.daysUntilExpiry} />
            )}

            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type={editingExpiry ? 'submit' : 'button'}
                variant={editingExpiry ? 'default' : 'outline'}
                size="sm"
                disabled={savingExpiry || busy}
                onClick={(e) => {
                  if (!editingExpiry) {
                    e.preventDefault();
                    openExpiryEditor();
                  }
                }}
                className="h-8 gap-1.5 rounded-lg px-2.5 text-xs font-semibold"
              >
                {editingExpiry ? (
                  <>
                    {savingExpiry && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save
                  </>
                ) : (
                  <>
                    <CalendarCog className="h-3.5 w-3.5" aria-hidden />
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
                      className="h-8 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      Clear date
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savingExpiry}
                    onClick={cancelExpiryEditor}
                    className="h-8 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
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
            <div className="grid gap-2">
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
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/35 px-3 py-2.5">
            <span className="font-mono text-base tracking-widest text-muted-foreground">
              {CODE_MASK}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={revealing}
              onClick={() => void onReveal(item.id)}
              className="h-10 shrink-0 gap-1.5 rounded-lg px-3 text-xs font-semibold"
            >
              {revealing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
              Reveal
            </Button>
          </div>
        )
      ) : (
        <div className="flex items-center rounded-xl border border-dashed border-border bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground">
          <span>No code saved</span>
        </div>
      )}

      {/* Primary action: one-tap Mark as used */}
      <Button
        type="button"
        variant="default"
        disabled={busy || savingExpiry}
        onClick={() => void onMarkUsed(item.id)}
        className="mt-auto h-11 w-full gap-2 rounded-xl text-sm font-semibold active:scale-[0.99]"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <CheckCircle2 className="h-4 w-4" />
        )}
        Mark as used
      </Button>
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
    <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/35 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </div>
        <div className="select-all break-all font-mono text-base font-semibold tracking-wide text-foreground">
          {value}
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onCopy}
        aria-label={`Copy ${label}`}
        className="h-10 shrink-0 gap-1.5 rounded-lg px-3 text-xs font-semibold"
      >
        {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
