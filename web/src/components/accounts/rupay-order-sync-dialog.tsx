'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  RefreshCw,
  SkipForward,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import {
  applyRupayOrderSyncAction,
  previewRupayOrderSyncAction,
} from '@/actions/rupay-order-sync';
import {
  dismissRupaySyncProposalsAction,
  listPendingRupaySyncProposalsAction,
  mergePendingRupaySyncProposalsAction,
  previewPendingRupaySyncProposalsAction,
} from '@/actions/rupay-sync-proposals';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { VisualTile } from '@/components/ui/visual-tile';
import type { PortalAccountView } from '@/domain/automation';
import type {
  RupaySyncMergeResult,
  RupaySyncPreview,
  RupaySyncPreviewRow,
  SyncRowCategory,
} from '@/domain/rupay-order-sync';
import { getMerchantVisual } from '@/lib/visuals';
import { cn } from '@/lib/utils';

type Step = 'connect' | 'review' | 'done';
type ReviewTab = 'actionable' | 'update' | 'conflict' | 'ambiguous' | 'unmatched' | 'quiet';

const CATEGORY_META: Record<SyncRowCategory, { label: string; icon: LucideIcon; badgeClass: string }> = {
  update: {
    label: 'Ready to update',
    icon: CheckCircle2,
    badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  ambiguous: {
    label: 'Pick a card',
    icon: HelpCircle,
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  },
  conflict: {
    label: 'Conflict',
    icon: AlertTriangle,
    badgeClass: 'bg-destructive/12 text-destructive',
  },
  unmatched: {
    label: 'Unmatched',
    icon: HelpCircle,
    badgeClass: 'bg-muted text-muted-foreground',
  },
  in_sync: {
    label: 'In sync',
    icon: CheckCircle2,
    badgeClass: 'bg-muted text-muted-foreground',
  },
  ignored: {
    label: 'Skipped',
    icon: SkipForward,
    badgeClass: 'bg-muted text-muted-foreground',
  },
};

function FieldDiffGrid({
  row,
  overwriteCode,
  onToggleOverwriteCode,
}: {
  row: RupaySyncPreviewRow;
  overwriteCode: boolean;
  onToggleOverwriteCode?: (next: boolean) => void;
}) {
  const { changes, targetSummary, hasCouponCode, maskedCouponCode } = row;
  const items: Array<{
    key: string;
    label: string;
    from: string;
    to: string;
    isConflict?: boolean;
  }> = [];

  if (changes.bookingId) {
    items.push({
      key: 'bookingId',
      label: 'Booking ID',
      from: changes.bookingId.from ?? 'Not set',
      to: changes.bookingId.to,
      isConflict: Boolean(changes.bookingId.from && changes.bookingId.from !== changes.bookingId.to),
    });
  }
  if (changes.orderDate) {
    items.push({
      key: 'orderDate',
      label: 'Order date',
      from: changes.orderDate.from ?? 'Not set',
      to: changes.orderDate.to,
      isConflict: Boolean(changes.orderDate.from && changes.orderDate.from !== changes.orderDate.to),
    });
  }
  if (changes.status) {
    items.push({
      key: 'status',
      label: 'Status',
      from: changes.status.from,
      to: changes.status.to,
    });
  }
  if (changes.couponCode?.willSet) {
    items.push({
      key: 'code',
      label: 'Voucher code',
      from: changes.couponCode.hasExisting ? 'Existing code' : 'None stored',
      to: changes.couponCode.masked ?? 'New encrypted code',
    });
  }
  if (changes.portalAccount) {
    items.push({
      key: 'account',
      label: 'Portal account',
      from: 'Unlinked',
      to: 'Link to selected account',
    });
  }
  if (changes.chosenOptionId) {
    items.push({
      key: 'option',
      label: 'Benefit option',
      from: 'Not chosen',
      to: row.providerName || row.productName || 'Matched offer',
    });
  }

  const hasExistingCodeAndNewCode = Boolean(targetSummary?.hasCode && hasCouponCode);

  if (items.length === 0 && !hasExistingCodeAndNewCode) {
    return null;
  }

  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-border/75 bg-muted/25 p-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Changes that will be applied
      </p>
      <div className="space-y-1.5">
        {items.map((item) => (
          <div
            key={item.key}
            className={cn(
              'flex flex-wrap items-center gap-1.5 rounded-md px-2 py-1 text-xs',
              item.isConflict
                ? 'bg-destructive/10 text-foreground ring-1 ring-destructive/25'
                : 'bg-background/80 text-foreground ring-1 ring-border/60',
            )}
          >
            <span className="font-semibold text-muted-foreground">{item.label}:</span>
            <span
              className={cn(
                'tabular-nums',
                item.isConflict ? 'text-destructive font-medium' : 'text-muted-foreground line-through decoration-muted-foreground/50',
              )}
            >
              {item.from}
            </span>
            <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
            <span
              className={cn(
                'font-medium tabular-nums',
                item.isConflict ? 'text-foreground' : 'text-emerald-700 dark:text-emerald-300',
              )}
            >
              {item.to}
            </span>
            {item.isConflict && (
              <span className="ml-auto rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">
                Conflict
              </span>
            )}
          </div>
        ))}
        {hasExistingCodeAndNewCode && onToggleOverwriteCode && (
          <label className="flex cursor-pointer items-center gap-2 rounded-md bg-background/80 px-2 py-1.5 text-xs ring-1 ring-border/60">
            <input
              type="checkbox"
              checked={overwriteCode}
              onChange={(e) => onToggleOverwriteCode(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-border accent-primary"
            />
            <span className="text-muted-foreground">
              Replace existing voucher code with RuPay code{' '}
              <strong className="font-mono text-foreground">{maskedCouponCode}</strong>
            </span>
          </label>
        )}
      </div>
    </div>
  );
}

export function RupayOrderSyncDialog({
  open,
  onOpenChange,
  accounts,
  pendingProposalCount = 0,
  autoLoadPending = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: PortalAccountView[];
  pendingProposalCount?: number;
  autoLoadPending?: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<Step>('connect');
  const [reviewSource, setReviewSource] = React.useState<'manual' | 'proposals'>('manual');
  const [activeTab, setActiveTab] = React.useState<ReviewTab>('actionable');
  const [mode, setMode] = React.useState<'curl' | 'fields'>('curl');
  const [rawCurl, setRawCurl] = React.useState('');
  const [jwt, setJwt] = React.useState('');
  const [sessionId, setSessionId] = React.useState('');
  const [userId, setUserId] = React.useState('');
  const [portalAccountId, setPortalAccountId] = React.useState<string>('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<RupaySyncPreview | null>(null);
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(new Set());
  const [chosenTargetByKey, setChosenTargetByKey] = React.useState<Record<string, string>>({});
  const [overwriteCodeByKey, setOverwriteCodeByKey] = React.useState<Record<string, boolean>>({});
  const [mergeResult, setMergeResult] = React.useState<RupaySyncMergeResult | null>(null);

  function hydratePreview(res: RupaySyncPreview, source: 'manual' | 'proposals') {
    setPreview(res);
    setReviewSource(source);
    const preselected = new Set<string>();
    const targets: Record<string, string> = {};
    for (const row of res.rows) {
      if (row.targetInstanceId) targets[row.key] = row.targetInstanceId;
      if (row.defaultSelected && row.targetInstanceId) {
        preselected.add(row.key);
      }
    }
    setSelectedKeys(preselected);
    setChosenTargetByKey(targets);
    setOverwriteCodeByKey({});
    setActiveTab('actionable');
    setStep('review');
  }

  const loadPendingProposals = React.useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await previewPendingRupaySyncProposalsAction(portalAccountId || null);
      hydratePreview(res, 'proposals');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load pending proposals.');
    } finally {
      setBusy(false);
    }
  }, [portalAccountId]);

  React.useEffect(() => {
    if (open && autoLoadPending && step === 'connect' && !busy && !preview) {
      void loadPendingProposals();
    }
  }, [open, autoLoadPending, step, busy, preview, loadPendingProposals]);

  function resetAll() {
    setStep('connect');
    setReviewSource('manual');
    setActiveTab('actionable');
    setError(null);
    setPreview(null);
    setSelectedKeys(new Set());
    setChosenTargetByKey({});
    setOverwriteCodeByKey({});
    setMergeResult(null);
  }

  function handleClose(nextOpen: boolean) {
    if (!nextOpen && !busy) {
      resetAll();
      // Clear ephemeral credentials from UI state on close
      setRawCurl('');
      setJwt('');
      setSessionId('');
      setUserId('');
    }
    onOpenChange(nextOpen);
  }

  function authPayload() {
    return mode === 'curl'
      ? { rawCurl, portalAccountId: portalAccountId || null }
      : { jwt, sessionId, userId, portalAccountId: portalAccountId || null };
  }

  async function handlePreview(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await previewRupayOrderSyncAction(authPayload());
      hydratePreview(res, 'manual');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch RuPay orders.');
    } finally {
      setBusy(false);
    }
  }

  function toggleRow(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function setConflictDecision(row: RupaySyncPreviewRow, useRupay: boolean) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (useRupay) next.add(row.key);
      else next.delete(row.key);
      return next;
    });
  }

  function selectTarget(row: RupaySyncPreviewRow, instanceId: string) {
    setChosenTargetByKey((prev) => ({ ...prev, [row.key]: instanceId }));
    if (instanceId) {
      setSelectedKeys((prev) => new Set(prev).add(row.key));
    } else {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        next.delete(row.key);
        return next;
      });
    }
  }

  function selectAllVisible(rows: RupaySyncPreviewRow[], select: boolean) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const row of rows) {
        const chosenId = chosenTargetByKey[row.key] ?? row.targetInstanceId;
        if (row.category === 'unmatched' || row.category === 'ignored' || row.category === 'in_sync') continue;
        if (!chosenId) continue;
        if (select) next.add(row.key);
        else next.delete(row.key);
      }
      return next;
    });
  }

  async function handleMerge() {
    if (!preview || busy) return;
    const items = preview.rows
      .filter((row) => selectedKeys.has(row.key))
      .map((row) => {
        const instanceId = chosenTargetByKey[row.key] ?? row.targetInstanceId;
        if (!instanceId) return null;
        const cand = row.candidates.find((c) => c.instanceId === instanceId);
        return {
          instanceId,
          transactionId: row.transactionId,
          bookingId: row.bookingId,
          orderDate: row.orderDate,
          hasCouponCode: row.hasCouponCode,
          overwriteCode: Boolean(overwriteCodeByKey[row.key]),
          chosenOptionId: row.changes.chosenOptionId ?? cand?.matchedOptionId ?? null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (items.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const res =
        reviewSource === 'proposals'
          ? await mergePendingRupaySyncProposalsAction(
              items.map((item) => ({
                bookingId: item.bookingId,
                instanceId: item.instanceId,
                chosenOptionId: item.chosenOptionId,
                overwriteCode: item.overwriteCode,
              })),
            )
          : await applyRupayOrderSyncAction({
              ...authPayload(),
              items,
            });
      setMergeResult(res);
      setStep('done');
      if (res.applied > 0) {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply selected updates.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDismissAllPending() {
    if (busy || reviewSource !== 'proposals') return;
    setBusy(true);
    setError(null);
    try {
      const pending = await listPendingRupaySyncProposalsAction(portalAccountId || null);
      if (pending.length > 0) {
        await dismissRupaySyncProposalsAction(pending.map((p) => p.id));
        router.refresh();
      }
      handleClose(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to dismiss proposals.');
    } finally {
      setBusy(false);
    }
  }

  const actionableRows = React.useMemo(
    () =>
      preview?.rows.filter((r) =>
        ['update', 'ambiguous', 'conflict', 'unmatched'].includes(r.category),
      ) ?? [],
    [preview],
  );
  const quietRows = React.useMemo(
    () => preview?.rows.filter((r) => r.category === 'in_sync' || r.category === 'ignored') ?? [],
    [preview],
  );

  const visibleRows = React.useMemo(() => {
    if (!preview) return [];
    switch (activeTab) {
      case 'actionable':
        return actionableRows;
      case 'update':
        return preview.rows.filter((r) => r.category === 'update');
      case 'conflict':
        return preview.rows.filter((r) => r.category === 'conflict');
      case 'ambiguous':
        return preview.rows.filter((r) => r.category === 'ambiguous');
      case 'unmatched':
        return preview.rows.filter((r) => r.category === 'unmatched');
      case 'quiet':
        return quietRows;
    }
  }, [preview, activeTab, actionableRows, quietRows]);

  const selectedCount = React.useMemo(() => {
    if (!preview) return 0;
    return preview.rows.filter(
      (r) => selectedKeys.has(r.key) && Boolean(chosenTargetByKey[r.key] ?? r.targetInstanceId),
    ).length;
  }, [preview, selectedKeys, chosenTargetByKey]);

  const tabs: Array<{ id: ReviewTab; label: string; count: number; highlight?: 'warning' | 'danger' }> = preview
    ? [
        { id: 'actionable', label: 'All changes', count: actionableRows.length },
        { id: 'update', label: 'Ready', count: preview.counts.update },
        ...(preview.counts.conflict > 0
          ? [{ id: 'conflict' as const, label: 'Conflicts', count: preview.counts.conflict, highlight: 'danger' as const }]
          : []),
        ...(preview.counts.ambiguous > 0
          ? [{ id: 'ambiguous' as const, label: 'Pick card', count: preview.counts.ambiguous, highlight: 'warning' as const }]
          : []),
        ...(preview.counts.unmatched > 0
          ? [{ id: 'unmatched' as const, label: 'Unmatched', count: preview.counts.unmatched }]
          : []),
        { id: 'quiet', label: 'In sync / skipped', count: quietRows.length },
      ]
    : [];

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-display font-medium">
            <RefreshCw className="h-4 w-4 text-primary" aria-hidden />
            Sync RuPay orders
          </DialogTitle>
          <DialogDescription className="text-xs">
            Preview every field change and review conflicts before merging.
            Session tokens are used once in memory and never stored.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        {step === 'connect' && (
          <form onSubmit={(e) => void handlePreview(e)} className="space-y-4">
            {pendingProposalCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">
                      {pendingProposalCount} auto-synced{' '}
                      {pendingProposalCount === 1 ? 'order' : 'orders'} waiting for review
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Fetched automatically by the worker — no session paste needed.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void loadPendingProposals()}
                >
                  {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                  Review pending
                </Button>
              </div>
            )}
            {accounts.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="rupay-sync-account" className="text-xs">
                  Portal account (optional — improves card matching)
                </Label>
                <select
                  id="rupay-sync-account"
                  value={portalAccountId}
                  onChange={(e) => setPortalAccountId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">Any account</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setMode('curl')}
                className={cn(
                  'rounded-md py-1.5 transition-colors',
                  mode === 'curl'
                    ? 'bg-card text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Paste POST cURL
              </button>
              <button
                type="button"
                onClick={() => setMode('fields')}
                className={cn(
                  'rounded-md py-1.5 transition-colors',
                  mode === 'fields'
                    ? 'bg-card text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Enter fields
              </button>
            </div>

            {mode === 'curl' ? (
              <div className="space-y-1.5">
                <Label htmlFor="rupay-sync-curl" className="text-xs">
                  Logged-in POST cURL from RuPay Select (DevTools → Network)
                </Label>
                <Textarea
                  id="rupay-sync-curl"
                  value={rawCurl}
                  onChange={(e) => setRawCurl(e.target.value)}
                  placeholder="curl --url 'https://apirupayselect.truztee.com/api/Select/getUserCards' ..."
                  rows={5}
                  className="font-mono text-xs"
                />
              </div>
            ) : (
              <div className="grid gap-3">
                <div className="space-y-1">
                  <Label htmlFor="rupay-sync-jwt" className="text-xs">jwt cookie</Label>
                  <Input id="rupay-sync-jwt" value={jwt} onChange={(e) => setJwt(e.target.value)} placeholder="eyJ..." />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="rupay-sync-sid" className="text-xs">sessionid header</Label>
                    <Input id="rupay-sync-sid" value={sessionId} onChange={(e) => setSessionId(e.target.value)} placeholder="-179..." />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="rupay-sync-uid" className="text-xs">userid</Label>
                    <Input id="rupay-sync-uid" value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="230759" />
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => handleClose(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                Preview changes
              </Button>
            </div>
          </form>
        )}

        {step === 'review' && preview && (
          <div className="space-y-4">
            {/* Filter tabs so users can review updates & conflicts cleanly */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                      activeTab === tab.id
                        ? 'border-primary bg-primary/10 text-primary'
                        : tab.highlight === 'danger'
                          ? 'border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10'
                          : tab.highlight === 'warning'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums opacity-80">{tab.count}</span>
                  </button>
                ))}
              </div>
              {activeTab !== 'quiet' && activeTab !== 'unmatched' && visibleRows.length > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => selectAllVisible(visibleRows, true)}
                    className="font-medium text-primary hover:underline"
                  >
                    Select all
                  </button>
                  <span className="text-muted-foreground/50">·</span>
                  <button
                    type="button"
                    onClick={() => selectAllVisible(visibleRows, false)}
                    className="text-muted-foreground hover:text-foreground hover:underline"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {visibleRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                {activeTab === 'actionable'
                  ? 'Everything from RuPay is already in sync with your ledger.'
                  : 'No orders in this section.'}
              </div>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                {visibleRows.map((row) => {
                  const meta = CATEGORY_META[row.category];
                  const visual = getMerchantVisual(row.providerName || row.productName, row.serviceName);
                  const chosenId = chosenTargetByKey[row.key] ?? row.targetInstanceId ?? '';
                  const isQuiet = row.category === 'in_sync' || row.category === 'ignored';
                  const canCheck = !isQuiet && row.category !== 'unmatched' && Boolean(chosenId);
                  const checked = canCheck && selectedKeys.has(row.key);
                  const isConflict = row.category === 'conflict';

                  return (
                    <li
                      key={row.key}
                      className={cn(
                        'space-y-2 p-3.5 transition-colors',
                        isConflict && 'bg-destructive/[0.03]',
                        checked && !isConflict && 'bg-primary/[0.02]',
                      )}
                    >
                      <div className="flex items-start gap-3">
                        {!isQuiet && (
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!canCheck}
                            onChange={() => toggleRow(row.key)}
                            aria-label={`Select ${row.providerName || row.productName} (${row.bookingId})`}
                            className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-primary cursor-pointer disabled:opacity-40"
                          />
                        )}
                        <VisualTile
                          image={visual.image}
                          emoji={visual.emoji}
                          badgeClass={visual.badgeClass}
                          size="md"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {row.providerName || row.serviceName}: {row.productName}
                            </span>
                            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', meta.badgeClass)}>
                              <meta.icon className="h-3 w-3 shrink-0" aria-hidden />
                              {meta.label}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                            <span className="font-mono">{row.bookingId}</span>
                            {row.orderDate && <span>· {row.orderDate}</span>}
                            <span>· {row.rawStatus}</span>
                          </div>

                          {row.category === 'ambiguous' ? (
                            <select
                              value={chosenId}
                              onChange={(e) => selectTarget(row, e.target.value)}
                              className="mt-1.5 h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground"
                            >
                              <option value="">Choose which card/benefit this order belongs to…</option>
                              {row.candidates.map((c) => (
                                <option key={c.instanceId} value={c.instanceId}>
                                  {c.holderName} · {c.cardLabel} · {c.periodLabel} ({c.currentStatus})
                                </option>
                              ))}
                            </select>
                          ) : row.targetSummary ? (
                            <p className="text-xs text-foreground/85">
                              Matched to: <strong>{row.targetSummary.holderName}</strong> · {row.targetSummary.cardLabel} ({row.targetSummary.periodLabel})
                            </p>
                          ) : row.category === 'unmatched' ? (
                            <p className="text-xs text-muted-foreground">{row.reason}</p>
                          ) : null}

                          {/* Explicit conflict resolution toggle */}
                          {isConflict && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="text-[11px] font-medium text-muted-foreground">Resolution:</span>
                              <button
                                type="button"
                                onClick={() => setConflictDecision(row, false)}
                                className={cn(
                                  'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                                  !checked
                                    ? 'border-foreground/30 bg-background text-foreground shadow-2xs'
                                    : 'border-transparent text-muted-foreground hover:text-foreground',
                                )}
                              >
                                Keep current values
                              </button>
                              <button
                                type="button"
                                onClick={() => setConflictDecision(row, true)}
                                className={cn(
                                  'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                                  checked
                                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                                    : 'border-transparent text-muted-foreground hover:text-foreground',
                                )}
                              >
                                Overwrite with RuPay
                              </button>
                            </div>
                          )}

                          {/* Detailed field-by-field change preview */}
                          {!isQuiet && row.category !== 'unmatched' && (
                            <FieldDiffGrid
                              row={row}
                              overwriteCode={Boolean(overwriteCodeByKey[row.key])}
                              onToggleOverwriteCode={(next) =>
                                setOverwriteCodeByKey((prev) => ({ ...prev, [row.key]: next }))
                              }
                            />
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" onClick={resetAll} disabled={busy}>
                  Back
                </Button>
                {reviewSource === 'proposals' && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => void handleDismissAllPending()}
                    disabled={busy}
                  >
                    Dismiss all
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => handleClose(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleMerge()}
                  disabled={busy || selectedCount === 0}
                >
                  {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                  Apply {selectedCount} {selectedCount === 1 ? 'change' : 'changes'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {step === 'done' && mergeResult && (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-foreground">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="space-y-1">
                <p className="font-semibold">Sync complete</p>
                <p className="text-xs text-muted-foreground">
                  Updated <strong>{mergeResult.applied}</strong>{' '}
                  {mergeResult.applied === 1 ? 'benefit' : 'benefits'}
                  {mergeResult.codesImported > 0
                    ? ` (imported ${mergeResult.codesImported} encrypted voucher ${mergeResult.codesImported === 1 ? 'code' : 'codes'})`
                    : ''}
                  {mergeResult.skipped > 0 ? `, skipped ${mergeResult.skipped}` : ''}.
                </p>
              </div>
            </div>

            {mergeResult.errors.length > 0 && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                <p className="font-medium">{mergeResult.errors.length} update(s) could not be applied:</p>
                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                  {mergeResult.errors.map((e) => (
                    <li key={e.instanceId}>{e.message}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end">
              <Button type="button" onClick={() => handleClose(false)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
