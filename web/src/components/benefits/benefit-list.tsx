'use client';
import { memo, useCallback, useEffect, useId, useMemo, useState, useTransition } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckSquare, Gift, Loader2, X } from 'lucide-react';
import { bulkSetStatusAction } from '@/actions/instances';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatINR } from '@/components/dashboard/format';
import {
  BULK_ACTION_OPTIONS,
  getLegalBulkTargets,
  type BulkStatusTarget,
} from '@/domain/bulk-status';
import type { InstanceListItem } from '@/domain/instance-queries';
import { messageFor } from '@/components/holders/form-kit';
import { cn } from '@/lib/utils';
import { formatCardLabel } from '@/domain/card-label';
import { getBankVisual, getCategoryVisual, getMerchantVisual } from '@/lib/visuals';
import { VisualTile } from '@/components/ui/visual-tile';
import { benefitLabel } from './label';
import { isLifetimeScope } from '@/components/dashboard/view-params';
import { formatDate } from '@/components/benefit-detail/helpers';
import {
  groupBenefitItems,
  parseSort,
  resolveBenefitGroupMode,
  sortBenefitItems,
} from './group';
import { StatusBadge } from './status-badge';
import { useBenefitDrawer } from './use-drawer';
import { useBenefitsLoading } from './benefits-loading-provider';
import {
  ALL_COLUMNS,
  clearSavedColumnsPreference,
  getContextLabel,
  getDefaultColumnsForContext,
  loadSavedColumns,
  parseColumnsParam,
  resolveContextKey,
  saveColumnsPreference,
  type BenefitViewContext,
  type ColumnDefinition,
  type ColumnId,
} from './columns';
import { ColumnPicker } from './column-picker';
import { BenefitsPager } from './benefits-pager';

interface RowProps {
  it: InstanceListItem;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string, l?: { title: string; subtitle: string }, initial?: InstanceListItem) => void;
  activeColumns: ColumnDefinition[];
  gridTemplate: string;
  hasCol: (id: ColumnId) => boolean;
}

const Row = memo(function Row({
  it,
  selected,
  onToggleSelect,
  onOpen,
  activeColumns,
  gridTemplate,
  hasCol,
}: RowProps) {
  const muted = it.status === 'Withdrawn' || it.status === 'Skipped';
  const cardLabel = formatCardLabel({
    holderName: it.holderName,
    cardName: it.cardName,
    lastDigits: it.cardLastDigits,
  });
  const label = benefitLabel(it);
  const categoryVisual = getCategoryVisual(it.benefitType);
  const merchantVisual = getMerchantVisual(it.benefitProvider ?? label, it.benefitType);
  const bankVisual = getBankVisual(it.cardName);
  const accessibleRowName = `Open details: ${label}, ${formatINR(it.value)}, on ${cardLabel}, status ${it.status}`;

  const openDrawer = () =>
    onOpen(
      it.id,
      {
        title: `${it.benefitType}: ${label}`,
        subtitle: `${cardLabel}${it.rupayBookingId ? ` · Booking: ${it.rupayBookingId}` : ''}`,
      },
      it,
    );

  const primaryTriggerColumnId = hasCol('benefit') ? 'benefit' : activeColumns[0]?.id;

  return (
    <li
      role="row"
      aria-selected={selected}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('input, button, a')) return;
        openDrawer();
      }}
      className={cn(
        'w-full cursor-pointer px-4 py-2.5 text-left transition-colors duration-150 hover:bg-primary/[0.06] focus-within:bg-primary/[0.04]',
        'md:grid md:items-center md:gap-4',
        selected && 'bg-primary/[0.04]',
        muted && 'opacity-70',
      )}
      style={{
        gridTemplateColumns: gridTemplate,
      }}
    >
      {/* Desktop selection checkbox cell */}
      <div role="cell" className="hidden md:flex items-center justify-center">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(it.id)}
          aria-label={`Select ${label} on ${cardLabel}`}
          className="h-4 w-4 rounded border-border accent-primary cursor-pointer"
        />
      </div>

      {/* Desktop grid columns */}
      {activeColumns.map((col) => {
        const isTriggerCol = col.id === primaryTriggerColumnId;
        switch (col.id) {
          case 'category':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-sm text-muted-foreground md:flex md:items-center md:gap-1.5" title={it.benefitType}>
                <VisualTile
                  image={categoryVisual.image}
                  emoji={categoryVisual.emoji}
                  badgeClass={categoryVisual.tintClass}
                  size="xs"
                />
                {isTriggerCol ? (
                  <button
                    type="button"
                    aria-label={accessibleRowName}
                    onClick={openDrawer}
                    className="truncate text-left hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                  >
                    {it.benefitType}
                  </button>
                ) : (
                  <span className="truncate">{it.benefitType}</span>
                )}
              </div>
            );

          case 'benefit':
            return (
              <div
                key={col.id}
                role="cell"
                className={cn(
                  'hidden min-w-0 text-sm font-semibold md:flex md:items-center md:gap-2.5',
                  it.status === 'Withdrawn' && 'line-through decoration-muted-foreground/60',
                )}
                title={label}
              >
                <VisualTile
                  image={merchantVisual.image}
                  emoji={merchantVisual.emoji}
                  badgeClass={merchantVisual.badgeClass}
                  size="sm"
                  className="h-8 w-8"
                />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    aria-label={accessibleRowName}
                    onClick={openDrawer}
                    className="block max-w-full truncate rounded text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {label}
                  </button>
                  {it.benefitProvider && it.benefitProvider !== label && (
                    <span className="block truncate text-xs font-normal text-muted-foreground" title={it.benefitProvider}>
                      {it.benefitProvider}
                    </span>
                  )}
                </div>
              </div>
            );

          case 'card':
            return (
              <div
                key={col.id}
                role="cell"
                className="hidden min-w-0 text-sm md:flex md:items-center md:gap-2"
                title={[cardLabel, it.portalAccountLabel, it.rupayBookingId ? `Booking: ${it.rupayBookingId}` : null].filter(Boolean).join(' · ')}
              >
                {bankVisual.logo ? (
                  <span
                    aria-hidden
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br p-1 shadow-2xs',
                      bankVisual.gradient,
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={bankVisual.logo} alt="" className="max-h-full max-w-full object-contain" />
                  </span>
                ) : (
                  <span
                    aria-hidden
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-[9px] font-bold text-white shadow-2xs',
                      bankVisual.gradient,
                    )}
                  >
                    {bankVisual.short.slice(0, 3)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{it.holderName || 'Cardholder'}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {it.cardName}{it.cardLastDigits ? ` ·· ${it.cardLastDigits}` : ''}
                  </span>
                </div>
              </div>
            );

          case 'rupayBookingId':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs md:block">
                {it.rupayBookingId ? (
                  <span
                    className="inline-flex max-w-full truncate items-center rounded border border-border/70 bg-muted/80 px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground"
                    title={it.rupayBookingId}
                  >
                    {it.rupayBookingId}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground/40">—</span>
                )}
              </div>
            );

          case 'portalAccount':
            return (
              <div
                key={col.id}
                role="cell"
                className="hidden min-w-0 truncate text-xs text-muted-foreground md:block"
                title={it.portalAccountLabel ?? ''}
              >
                {it.portalAccountLabel ?? <span className="text-muted-foreground/40">—</span>}
              </div>
            );

          case 'period':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs font-medium text-muted-foreground md:block">
                {it.periodLabel}
              </div>
            );

          case 'orderDate':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs text-muted-foreground md:block">
                {formatDate(it.orderDate)}
              </div>
            );

          case 'expiryDate':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs text-muted-foreground md:block">
                {formatDate(it.expiryDate)}
              </div>
            );

          case 'deadline':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs text-muted-foreground md:block">
                {formatDate(it.orderDeadline)}
              </div>
            );

          case 'frequency':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs text-muted-foreground md:block">
                {it.frequency}
              </div>
            );

          case 'value':
            return (
              <div key={col.id} role="cell" className="hidden text-right text-sm font-medium tabular-nums text-foreground md:block">
                {formatINR(it.value)}
              </div>
            );

          case 'status':
            return (
              <div key={col.id} role="cell" className="hidden md:flex flex-wrap items-center justify-end gap-1.5">
                {it.hasCode && (
                  <span
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-primary/80"
                    title="Voucher code stored"
                    aria-label="Voucher code stored"
                  >
                    <Gift className="h-3.5 w-3.5" aria-hidden />
                  </span>
                )}
                {it.offerKind === 'discount' && (
                  <Badge variant="secondary" title="Discount coupon — not a standard gift voucher">
                    Discount
                  </Badge>
                )}
                <StatusBadge item={it} />
              </div>
            );

          case 'comments':
            return (
              <div key={col.id} role="cell" className="hidden min-w-0 truncate text-xs text-muted-foreground md:block" title={it.comments ?? ''}>
                {it.comments || <span className="text-muted-foreground/40">—</span>}
              </div>
            );

          default:
            return null;
        }
      })}

      {/* Mobile card layout (< md) */}
      <div className="flex items-start gap-3 md:hidden">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(it.id)}
          aria-label={`Select ${label} on ${cardLabel}`}
          className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-primary cursor-pointer"
        />
        <button
          type="button"
          aria-label={accessibleRowName}
          onClick={openDrawer}
          className="min-w-0 flex-1 space-y-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="flex min-w-0 items-start gap-2">
              <VisualTile
                image={merchantVisual.image}
                emoji={merchantVisual.emoji}
                badgeClass={merchantVisual.badgeClass}
                size="sm"
                className="mt-0.5"
              />
              <span
                className={cn(
                  'min-w-0 text-sm font-medium',
                  it.status === 'Withdrawn' && 'line-through decoration-muted-foreground/60',
                )}
              >
                {label}
              </span>
            </span>
            <span className="shrink-0 text-sm font-medium tabular-nums">{formatINR(it.value)}</span>
          </div>
          <div className="text-xs text-muted-foreground">{categoryVisual.emoji} {it.benefitType}{it.benefitProvider ? ` · ${it.benefitProvider}` : ''}</div>
          <div className="text-xs text-muted-foreground">
            {cardLabel}
            {it.portalAccountLabel ? ` · ${it.portalAccountLabel}` : ''}
          </div>
          {it.rupayBookingId && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <span className="text-[11px] text-muted-foreground">RuPay Tag ID:</span>
              <span className="inline-flex rounded border border-border/70 bg-muted/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                {it.rupayBookingId}
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <StatusBadge item={it} />
            {it.offerKind === 'discount' && (
              <Badge variant="secondary" title="Discount coupon — not a standard gift voucher">
                Discount
              </Badge>
            )}
            {it.hasCode && (
              <Badge variant="outline" title="A voucher code is stored">
                <Gift className="h-3 w-3" aria-hidden /> Code
              </Badge>
            )}
          </div>
        </button>
      </div>
    </li>
  );
});

export function BenefitList({
  items,
  total,
  page = 1,
  pageSize = 50,
  tableCaption = 'Benefit instances',
  portalAccounts,
}: {
  items: InstanceListItem[];
  total?: number;
  page?: number;
  pageSize?: number;
  tableCaption?: string;
  portalAccounts?: Array<{ id: string; label: string; phoneNumber?: string | null; status?: string }>;
}) {
  const captionId = useId();
  const { open, drawer } = useBenefitDrawer({ portalAccounts });
  const { sortParam, groupParam } = useBenefitsLoading();
  const sp = useSearchParams();
  const filterKey = sp.toString();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkPending, startBulkTransition] = useTransition();
  const [bulkNotice, setBulkNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Clear selection whenever URL filters/page change so hidden rows are never acted upon.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey]);

  // A refresh can replace the rows without changing the URL.
  useEffect(() => {
    const visibleIds = new Set(items.map((item) => item.id));
    setSelectedIds((previous) => {
      const remaining = new Set([...previous].filter((id) => visibleIds.has(id)));
      return remaining.size === previous.size ? previous : remaining;
    });
  }, [items]);
  const sort = parseSort(sortParam ?? sp.get('sort'));
  const lifetime = isLifetimeScope({ lifetime: sp.get('lifetime') ?? undefined });
  const groupMode = resolveBenefitGroupMode(groupParam ?? sp.get('group'), lifetime);
  const statusParam = sp.get('status');
  const searchScopeParam = sp.get('search_scope');
  const portalAccountIdParam = sp.get('account') ?? sp.get('portal_account');
  const urlColsParam = sp.get('cols');

  const viewCtx: BenefitViewContext = useMemo(
    () => ({
      status: statusParam,
      lifetime,
      searchScope: searchScopeParam,
      portalAccountId: portalAccountIdParam,
    }),
    [statusParam, lifetime, searchScopeParam, portalAccountIdParam],
  );

  const defaultColumnIds = useMemo(() => getDefaultColumnsForContext(viewCtx), [viewCtx]);
  const contextLabel = useMemo(() => getContextLabel(viewCtx), [viewCtx]);
  const contextKey = useMemo(() => resolveContextKey(viewCtx), [viewCtx]);

  // Resolve active columns: URL param takes highest precedence, then localStorage, then context default
  const [activeColumnIds, setActiveColumnIds] = useState<ColumnId[]>(() => {
    const fromUrl = parseColumnsParam(urlColsParam);
    if (fromUrl) return fromUrl;
    return defaultColumnIds;
  });

  // Keep columns aligned with view changes and saved preferences
  useEffect(() => {
    const fromUrl = parseColumnsParam(urlColsParam);
    if (fromUrl) {
      setActiveColumnIds(fromUrl);
      return;
    }
    const saved = loadSavedColumns(viewCtx);
    if (saved) {
      setActiveColumnIds(saved);
    } else {
      setActiveColumnIds(defaultColumnIds);
    }
  }, [contextKey, urlColsParam, defaultColumnIds, viewCtx]);

  const activeColumnSet = useMemo(() => new Set(activeColumnIds), [activeColumnIds]);
  const hasCol = useCallback((id: ColumnId) => activeColumnSet.has(id), [activeColumnSet]);

  // Maintain canonical order based on ALL_COLUMNS
  const activeColumns = useMemo(
    () => ALL_COLUMNS.filter((col) => activeColumnSet.has(col.id)),
    [activeColumnSet],
  );

  const gridTemplate = useMemo(
    () => `2rem ${activeColumns.map((c) => c.gridWidth).join(' ')}`,
    [activeColumns],
  );

  const minWidthPx = useMemo(
    () => Math.max(760, 36 + activeColumns.reduce((sum, c) => sum + c.minWidthPx, 0)),
    [activeColumns],
  );

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const itemStatusById = useMemo(
    () => new Map(items.map((it) => [it.id, it.status])),
    [items],
  );
  const selectedStatuses = useMemo(
    () => Array.from(selectedIds).map((id) => itemStatusById.get(id)).filter((s): s is InstanceListItem['status'] => Boolean(s)),
    [selectedIds, itemStatusById],
  );
  const legalBulkSet = useMemo(
    () => new Set(getLegalBulkTargets(selectedStatuses)),
    [selectedStatuses],
  );

  const runBulkAction = (target: BulkStatusTarget) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkNotice(null);
    startBulkTransition(async () => {
      try {
        const res = await bulkSetStatusAction({ instanceIds: ids, status: target });
        setSelectedIds(new Set());
        setBulkNotice({
          kind: 'ok',
          text: `${res.updatedCount} ${res.updatedCount === 1 ? 'benefit' : 'benefits'} updated to "${res.status}".`,
        });
      } catch (err) {
        setBulkNotice({
          kind: 'err',
          text: messageFor(err, 'Bulk update failed — no benefits were modified.'),
        });
      }
    });
  };

  const isCustomized = useMemo(() => {
    if (activeColumnIds.length !== defaultColumnIds.length) return true;
    return activeColumnIds.some((id, idx) => id !== defaultColumnIds[idx]);
  }, [activeColumnIds, defaultColumnIds]);

  const handleToggleColumn = (id: ColumnId, enabled: boolean) => {
    const nextSet = new Set(activeColumnIds);
    if (enabled) {
      nextSet.add(id);
    } else {
      if (nextSet.size <= 1) return; // Prevent hiding all columns
      nextSet.delete(id);
    }
    const ordered = ALL_COLUMNS.filter((c) => nextSet.has(c.id)).map((c) => c.id);
    setActiveColumnIds(ordered);
    saveColumnsPreference(viewCtx, ordered);
  };

  const handleResetToDefaults = () => {
    clearSavedColumnsPreference(viewCtx);
    setActiveColumnIds(defaultColumnIds);
  };

  const groups = useMemo(
    () =>
      groupBenefitItems(items, groupMode, sort).map((g) => ({
        ...g,
        items: sortBenefitItems(g.items, sort),
      })),
    [items, groupMode, sort],
  );

  const totalMatches = total ?? items.length;
  const startRow = totalMatches === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(totalMatches, (page - 1) * pageSize + items.length);

  return (
    <div className="space-y-3">
      {/* Table toolbar: counts + column customization */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-live="polite"
            className="text-xs tabular-nums text-muted-foreground"
          >
            {totalMatches > pageSize
              ? `${startRow}\u2013${endRow} of ${totalMatches}`
              : `${totalMatches} ${totalMatches === 1 ? 'benefit' : 'benefits'}`}
          </span>
          {viewCtx.status === 'Ordered' && (
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              RuPay Tag ID included
            </span>
          )}
        </div>
        <ColumnPicker
          allColumns={ALL_COLUMNS}
          activeColumnIds={activeColumnIds}
          defaultColumnIds={defaultColumnIds}
          contextLabel={contextLabel}
          isCustomized={isCustomized}
          onToggleColumn={handleToggleColumn}
          onResetToDefaults={handleResetToDefaults}
        />
      </div>

      {bulkNotice && (
        <div
          role={bulkNotice.kind === 'err' ? 'alert' : 'status'}
          className={cn(
            'flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium',
            bulkNotice.kind === 'err'
              ? 'border-destructive/40 bg-destructive/10 text-destructive'
              : 'border-primary/30 bg-primary/10 text-primary dark:text-primary',
          )}
        >
          <span>{bulkNotice.text}</span>
          <button
            type="button"
            aria-label="Dismiss status message"
            onClick={() => setBulkNotice(null)}
            className="rounded p-0.5 hover:bg-black/5"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      <p id={captionId} className="sr-only">
        {tableCaption}
      </p>

      <div className="space-y-5">
        {groups.map((g) => {
          const allGroupSelected = g.items.length > 0 && g.items.every((it) => selectedIds.has(it.id));
          return (
            <section key={g.key} aria-labelledby={`g-${g.key}`}>
              <div className="mb-2 flex items-center justify-between gap-3 pb-1">
                <h2 id={`g-${g.key}`} className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  {g.title}
                </h2>
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                  {g.items.length}
                </span>
              </div>
              <div
                className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs"
                role="table"
                aria-labelledby={`g-${g.key}`}
                aria-describedby={captionId}
              >
                <div role="rowgroup" className="hidden md:block">
                  <div
                    role="row"
                    className="grid items-center gap-4 border-b border-border bg-muted/55 px-4 py-2.5 text-xs font-semibold text-muted-foreground md:min-w-[var(--benefits-min-w)]"
                    style={
                      {
                        gridTemplateColumns: gridTemplate,
                        '--benefits-min-w': `${minWidthPx}px`,
                      } as React.CSSProperties
                    }
                  >
                    <div role="columnheader" className="flex items-center justify-center">
                      <input
                        type="checkbox"
                        checked={allGroupSelected}
                        onChange={() => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (allGroupSelected) {
                              for (const item of g.items) next.delete(item.id);
                            } else {
                              for (const item of g.items) next.add(item.id);
                            }
                            return next;
                          });
                        }}
                        aria-label={`Select all in ${g.title}`}
                        className="h-4 w-4 rounded border-border accent-primary cursor-pointer"
                      />
                    </div>
                    {activeColumns.map((col) => (
                      <div
                        key={col.id}
                        role="columnheader"
                        className={cn(col.align === 'right' ? 'text-right' : 'text-left')}
                      >
                        {col.label}
                      </div>
                    ))}
                  </div>
                </div>
                <ul
                  role="rowgroup"
                  className="divide-y divide-border/80 md:min-w-[var(--benefits-min-w)]"
                  style={{ '--benefits-min-w': `${minWidthPx}px` } as React.CSSProperties}
                >
                  {g.items.map((it) => (
                    <Row
                      key={it.id}
                      it={it}
                      selected={selectedIds.has(it.id)}
                      onToggleSelect={toggleSelect}
                      onOpen={open}
                      activeColumns={activeColumns}
                      gridTemplate={gridTemplate}
                      hasCol={hasCol}
                    />
                  ))}
                </ul>
              </div>
            </section>
          );
        })}
      </div>

      {selectedIds.size > 0 && (
        <div
          role="region"
          aria-label="Bulk status actions"
          className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-background/95 p-3 shadow-lg backdrop-blur"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <CheckSquare className="h-4 w-4 text-primary" aria-hidden />
            <span>{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="ml-1 text-muted-foreground underline hover:text-foreground"
            >
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {BULK_ACTION_OPTIONS.map((opt) => {
              const allowed = legalBulkSet.has(opt.target);
              return (
                <Button
                  key={opt.target}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!allowed || bulkPending}
                  onClick={() => runBulkAction(opt.target)}
                >
                  {bulkPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                  {opt.label}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {total !== undefined && <BenefitsPager total={total} page={page} pageSize={pageSize} />}
      {drawer}
    </div>
  );
}
