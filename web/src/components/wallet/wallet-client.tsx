'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  Loader2,
  RotateCcw,
  Search,
  Ticket,
  X,
} from 'lucide-react';
import { revealCodeAction, setStatusAction } from '@/actions/instances';
import { formatPeriodHeading } from '@/components/benefits/group';
import { formatDate, formatINR } from '@/components/dashboard/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { RevealedCode } from '@/domain/instances';
import type { UnusedCouponItem } from '@/domain/wallet';
import { cn } from '@/lib/utils';

const UNDO_TIMEOUT_MS = 8_000;
const COPIED_TIMEOUT_MS = 2_000;
const CODE_MASK = '••••••••';

interface UndoEntry {
  item: UnusedCouponItem;
  index: number;
}

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

export function WalletClient({ initialItems }: { initialItems: UnusedCouponItem[] }) {
  const [items, setItems] = React.useState<UnusedCouponItem[]>(initialItems);
  const [query, setQuery] = React.useState('');
  const [selectedCategory, setSelectedCategory] = React.useState<string>('ALL');
  const [selectedMerchant, setSelectedMerchant] = React.useState<string>('ALL');
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [undoBusy, setUndoBusy] = React.useState(false);
  const [undoEntry, setUndoEntry] = React.useState<UndoEntry | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [revealedById, setRevealedById] = React.useState<Record<string, RevealedCode>>({});
  const [revealingId, setRevealingId] = React.useState<string | null>(null);

  const undoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(
    () => () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  // Category chips computed from all remaining unused coupons.
  const categories = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const cat = item.benefitType.trim() || 'Other';
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [items]);

  // Reset stale category selection if the last item in it was marked used.
  React.useEffect(() => {
    if (selectedCategory !== 'ALL' && !categories.some((c) => c.name === selectedCategory)) {
      setSelectedCategory('ALL');
    }
  }, [categories, selectedCategory]);

  // Items narrowed by category (used to build merchant chips).
  const categoryItems = React.useMemo(() => {
    if (selectedCategory === 'ALL') return items;
    return items.filter((i) => (i.benefitType.trim() || 'Other') === selectedCategory);
  }, [items, selectedCategory]);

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

  const filteredItems = React.useMemo(() => {
    const q = normalize(query);
    return categoryItems.filter((item) => {
      if (selectedMerchant !== 'ALL' && item.merchant !== selectedMerchant) return false;
      if (!q) return true;
      const hay = [item.merchant, item.benefitName, item.benefitType].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [categoryItems, selectedMerchant, query]);

  const totalValue = React.useMemo(
    () => filteredItems.reduce((sum, item) => sum + item.value, 0),
    [filteredItems],
  );

  const hasActiveFilter =
    query.trim() !== '' || selectedCategory !== 'ALL' || selectedMerchant !== 'ALL';

  function clearFilters() {
    setQuery('');
    setSelectedCategory('ALL');
    setSelectedMerchant('ALL');
  }

  async function revealCode(itemId: string) {
    if (revealingId) return;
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
      setRevealingId(null);
    }
  }

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), COPIED_TIMEOUT_MS);
    } catch {
      setActionError('Copy failed. Tap and hold the code to copy manually.');
    }
  }

  function scheduleUndoDismiss() {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndoEntry(null), UNDO_TIMEOUT_MS);
  }

  async function markUsed(item: UnusedCouponItem) {
    const index = items.findIndex((x) => x.id === item.id);
    if (index < 0 || busyId) return;

    setActionError(null);
    setBusyId(item.id);
    // Clear any revealed code in memory once marked used.
    setRevealedById((prev) => {
      if (!(item.id in prev)) return prev;
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    // Optimistically hide the coupon immediately for fast counter UX.
    setItems((prev) => prev.filter((x) => x.id !== item.id));

    try {
      await setStatusAction({ instanceId: item.id, status: 'Coupon Redeemed' });
      setUndoEntry({ item, index });
      scheduleUndoDismiss();
    } catch (err) {
      // Restore the coupon in place if the server update failed.
      setItems((prev) => {
        if (prev.some((x) => x.id === item.id)) return prev;
        const next = [...prev];
        next.splice(Math.min(index, next.length), 0, item);
        return next;
      });
      setActionError(
        err instanceof Error ? err.message : 'Could not mark coupon as used. Please try again.',
      );
    } finally {
      setBusyId(null);
    }
  }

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

  return (
    <div className="space-y-4 pb-24">
      {/* Sticky quick-search & filter bar */}
      <div className="sticky top-[57px] z-20 -mx-3 border-b border-border/70 bg-background/95 px-3 pb-3 pt-1 backdrop-blur-md sm:mx-0 sm:rounded-2xl sm:border sm:px-4 sm:py-3">
        {/* Search input */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search merchant or category..."
            aria-label="Search unused coupons"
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
              count={items.length}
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
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="tabular-nums">
            <span className="font-semibold text-foreground">{filteredItems.length}</span>{' '}
            {filteredItems.length === 1 ? 'coupon' : 'coupons'}
            {totalValue > 0 && (
              <>
                {' · '}
                <span className="font-semibold text-foreground">{formatINR(totalValue)}</span> ready
              </>
            )}
          </div>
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
      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
          <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
            <Ticket className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-foreground">No unused coupons right now</h2>
          <p className="mt-1 max-w-xs text-sm text-muted-foreground">
            Coupons marked as &ldquo;Coupon Received&rdquo; (and not sold) appear here ready to use.
          </p>
          <Button asChild variant="outline" size="sm" className="mt-4">
            <Link href="/benefits">Open Benefits</Link>
          </Button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">No coupons match your filter</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={clearFilters}>
            Show all {items.length} coupons
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredItems.map((item) => (
            <CouponCard
              key={item.id}
              item={item}
              busy={busyId === item.id}
              revealed={revealedById[item.id] ?? null}
              revealing={revealingId === item.id}
              copiedKey={copiedKey}
              onReveal={() => void revealCode(item.id)}
              onCopy={copyText}
              onMarkUsed={markUsed}
            />
          ))}
        </div>
      )}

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

function CouponCard({
  item,
  busy,
  revealed,
  revealing,
  copiedKey,
  onReveal,
  onCopy,
  onMarkUsed,
}: {
  item: UnusedCouponItem;
  busy: boolean;
  revealed: RevealedCode | null;
  revealing: boolean;
  copiedKey: string | null;
  onReveal: () => void;
  onCopy: (text: string, key: string) => void;
  onMarkUsed: (item: UnusedCouponItem) => void;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-border/90 bg-card p-4 shadow-xs">
      {/* Header: Merchant + Value + Period & Expiry */}
      <div className="space-y-1.5">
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
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {item.periodLabel && (
            <span className="inline-flex shrink-0 items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
              {formatPeriodHeading({ periodLabel: item.periodLabel, frequency: 'Annual' })}
            </span>
          )}
          <ExpiryMeta expiryDate={item.expiryDate} daysUntilExpiry={item.daysUntilExpiry} />
        </div>
      </div>

      {/* Code block: masked with Reveal -> Copy after reveal */}
      {item.hasCode ? (
        revealed ? (
          revealed.number != null && revealed.pin != null ? (
            <div className="grid gap-2">
              <CodeBox
                label="Card Number"
                value={revealed.number}
                copied={copiedKey === `${item.id}:num`}
                onCopy={() => onCopy(revealed.number!, `${item.id}:num`)}
              />
              <CodeBox
                label="PIN"
                value={revealed.pin}
                copied={copiedKey === `${item.id}:pin`}
                onCopy={() => onCopy(revealed.pin!, `${item.id}:pin`)}
              />
            </div>
          ) : (
            <CodeBox
              label="Code"
              value={revealed.code}
              copied={copiedKey === `${item.id}:code`}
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
              onClick={onReveal}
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
        <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground">
          <span>No code saved yet</span>
          <Link href="/benefits" className="font-medium text-primary hover:underline">
            Add in Benefits
          </Link>
        </div>
      )}

      {/* Primary action: one-tap Mark as used */}
      <Button
        type="button"
        variant="default"
        disabled={busy}
        onClick={() => onMarkUsed(item)}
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
}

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
