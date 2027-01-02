'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import {
  applyRupayOrderSyncAction,
  previewRupayOrderSyncAction,
} from '@/actions/rupay-order-sync';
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

const CATEGORY_META: Record<SyncRowCategory, { label: string; emoji: string; badgeClass: string }> = {
  update: {
    label: 'Ready to update',
    emoji: '✅',
    badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  ambiguous: {
    label: 'Pick a card',
    emoji: '🤔',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  },
  conflict: {
    label: 'Conflict',
    emoji: '⚠️',
    badgeClass: 'bg-destructive/12 text-destructive',
  },
  unmatched: {
    label: 'Unmatched',
    emoji: '❓',
    badgeClass: 'bg-muted text-muted-foreground',
  },
  in_sync: {
    label: 'In sync',
    emoji: '👍',
    badgeClass: 'bg-muted text-muted-foreground',
  },
  ignored: {
    label: 'Skipped',
    emoji: '⏭️',
    badgeClass: 'bg-muted text-muted-foreground',
  },
};

export function RupayOrderSyncDialog({
  open,
  onOpenChange,
  accounts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: PortalAccountView[];
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<Step>('connect');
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
  const [showSkipped, setShowSkipped] = React.useState(false);
  const [mergeResult, setMergeResult] = React.useState<RupaySyncMergeResult | null>(null);

  function resetAll() {
    setStep('connect');
    setError(null);
    setPreview(null);
    setSelectedKeys(new Set());
    setChosenTargetByKey({});
    setMergeResult(null);
    setShowSkipped(false);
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
      setPreview(res);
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
      setStep('review');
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
          chosenOptionId: row.changes.chosenOptionId ?? cand?.matchedOptionId ?? null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (items.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const res = await applyRupayOrderSyncAction({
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
  const selectedCount = React.useMemo(() => {
    if (!preview) return 0;
    return preview.rows.filter(
      (r) => selectedKeys.has(r.key) && Boolean(chosenTargetByKey[r.key] ?? r.targetInstanceId),
    ).length;
  }, [preview, selectedKeys, chosenTargetByKey]);

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-display font-medium">
            <RefreshCw className="h-4 w-4 text-primary" aria-hidden />
            Sync RuPay orders
          </DialogTitle>
          <DialogDescription className="text-xs">
            Preview your RuPay Select booking history and merge only the updates you approve.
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
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-emerald-500/12 px-2.5 py-1 font-medium text-emerald-700 dark:text-emerald-300">
                ✅ {preview.counts.update} ready
              </span>
              {preview.counts.ambiguous > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-800 dark:text-amber-300">
                  🤔 {preview.counts.ambiguous} pick card
                </span>
              )}
              {preview.counts.conflict > 0 && (
                <span className="rounded-full bg-destructive/12 px-2.5 py-1 font-medium text-destructive">
                  ⚠️ {preview.counts.conflict} conflicts
                </span>
              )}
              {preview.counts.unmatched > 0 && (
                <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
                  ❓ {preview.counts.unmatched} unmatched
                </span>
              )}
              <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
                {preview.counts.in_sync} in sync · {preview.counts.ignored} failed/cancelled
              </span>
            </div>

            {actionableRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                🎉 Everything from RuPay is already in sync with your ledger!
              </div>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                {actionableRows.map((row) => {
                  const meta = CATEGORY_META[row.category];
                  const visual = getMerchantVisual(row.providerName || row.productName, row.serviceName);
                  const chosenId = chosenTargetByKey[row.key] ?? row.targetInstanceId ?? '';
                  const canCheck = row.category !== 'unmatched' && Boolean(chosenId);
                  const checked = canCheck && selectedKeys.has(row.key);

                  return (
                    <li key={row.key} className="space-y-2 p-3.5">
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canCheck}
                          onChange={() => toggleRow(row.key)}
                          aria-label={`Select ${row.providerName || row.productName} (${row.bookingId})`}
                          className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-primary cursor-pointer disabled:opacity-40"
                        />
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
                            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', meta.badgeClass)}>
                              {meta.emoji} {meta.label}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                            <span className="font-mono">{row.bookingId}</span>
                            {row.orderDate && <span>· {row.orderDate}</span>}
                            {row.hasCouponCode && (
                              <span className="font-medium text-primary">
                                · Code {row.maskedCouponCode}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">{row.reason}</p>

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
                              Matches: <strong>{row.targetSummary.holderName}</strong> · {row.targetSummary.cardLabel} ({row.targetSummary.periodLabel})
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {quietRows.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowSkipped((v) => !v)}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground underline underline-offset-2"
                >
                  {showSkipped ? 'Hide' : 'Show'} {quietRows.length} in-sync / failed orders
                </button>
                {showSkipped && (
                  <ul className="mt-2 divide-y divide-border/70 rounded-xl border border-border/70 bg-muted/20 text-xs">
                    {quietRows.map((row) => (
                      <li key={row.key} className="flex items-center justify-between gap-2 px-3 py-2 text-muted-foreground">
                        <span className="truncate">
                          {row.providerName || row.serviceName}: {row.productName} ({row.orderDate ?? 'no date'})
                        </span>
                        <span className="shrink-0 font-mono text-[11px]">{row.rawStatus}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <Button type="button" variant="ghost" onClick={resetAll} disabled={busy}>
                Back
              </Button>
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
