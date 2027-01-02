'use client';

import * as React from 'react';
import { Clock, Sparkles } from 'lucide-react';
import { setStatusAction, unskipInstanceAction } from '@/actions/instances';
import type { InstanceView, OrderStatus } from '@/domain/instances';
import { Label } from '@/components/ui/label';
import { VisualTile } from '@/components/ui/visual-tile';
import { getMerchantVisual } from '@/lib/visuals';
import { CustomValuationDialog } from './custom-valuation-dialog';
import { WORKFLOW_STATUSES, errorMessage, formatDate, formatMoney, statusKind } from './helpers';

export interface HeroCardProps {
  inst: InstanceView;
  applied: (v: InstanceView) => void;
  reload: () => Promise<void>;
  title?: string;
  subtitle?: string;
}

export function HeroCard({ inst, applied, reload, title, subtitle }: HeroCardProps) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [valuationOpen, setValuationOpen] = React.useState(false);
  const kind = statusKind(inst.orderStatus);
  const selectId = React.useId();

  async function run(fn: () => Promise<InstanceView>) {
    setBusy(true);
    setError(null);
    try {
      applied(await fn());
    } catch (e) {
      setError(errorMessage(e));
      void reload();
    } finally {
      setBusy(false);
    }
  }

  async function onStatusChange(next: string) {
    if (next === inst.orderStatus) return;
    if (kind === 'skipped' && next === 'Not Ordered') {
      await run(() => unskipInstanceAction(inst.id));
      return;
    }
    await run(() => setStatusAction({ instanceId: inst.id, status: next as OrderStatus }));
  }

  const options =
    kind === 'withdrawn'
      ? (['Withdrawn'] as const)
      : kind === 'skipped'
      ? (['Skipped', 'Not Ordered'] as const)
      : WORKFLOW_STATUSES;
  const benefitDisplayName = inst.benefitName || title || 'Benefit';
  const visual = getMerchantVisual(inst.benefitProvider ?? benefitDisplayName, inst.benefitType);

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-xs">
      {/* Top Metrics Row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <VisualTile
            image={visual.image}
            emoji={visual.emoji}
            badgeClass={visual.badgeClass}
            size="lg"
            className="mt-0.5"
          />
          <div className="min-w-0">
            <span className="text-xs font-medium text-muted-foreground">Benefit value</span>
          <div className="flex items-baseline gap-2 mt-0.5">
            <p className="font-sans text-2xl font-semibold tracking-tight tabular-nums text-foreground">
              {formatMoney(inst.value ?? inst.cashValue)}
            </p>
            {inst.cashValue != null && inst.defaultCashValue != null && Number(inst.cashValue) !== inst.defaultCashValue && (
              <span className="text-xs text-muted-foreground">
                (override)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs">
            {inst.cashValue != null &&
            (inst.defaultCashValue == null || Number(inst.cashValue) !== inst.defaultCashValue) ? (
              <>
                <span className="text-primary font-medium flex items-center gap-1">
                  <Sparkles className="h-3 w-3" /> Custom valuation
                </span>
                {inst.defaultCashValue != null && (
                  <span className="text-muted-foreground">
                    (Default: {formatMoney(inst.defaultCashValue)})
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setValuationOpen(true)}
                  className="text-muted-foreground hover:text-foreground underline underline-offset-2 ml-0.5"
                >
                  Change
                </button>
              </>
            ) : (
              <>
                {inst.defaultCashValue != null && (
                  <span className="text-muted-foreground tabular-nums">
                    {inst.customDefaultValue != null ? 'Workspace Default' : 'Default'}: {formatMoney(inst.defaultCashValue)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setValuationOpen(true)}
                  className="text-primary hover:underline font-medium"
                >
                  Customize
                </button>
              </>
            )}
          </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          <span className="text-xs font-medium text-muted-foreground">
            Order deadline
          </span>
          <p className="text-xs font-semibold tabular-nums text-foreground flex items-center justify-end gap-1.5 mt-1">
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            {formatDate(inst.orderDeadline)}
          </p>
        </div>
      </div>

      <CustomValuationDialog
        open={valuationOpen}
        onOpenChange={setValuationOpen}
        instanceId={inst.id}
        benefitName={benefitDisplayName}
        benefitType={inst.benefitType}
        benefitProvider={inst.benefitProvider || subtitle}
        defaultCashValue={inst.defaultCashValue}
        currentCashValue={inst.cashValue != null ? Number(inst.cashValue) : null}
        onSaved={(newVal) => {
          applied({
            ...inst,
            cashValue: newVal != null ? String(newVal) : null,
            value: newVal ?? inst.defaultCashValue ?? 0,
          });
          void reload();
        }}
      />

      <div className="h-px bg-border/60" />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Label htmlFor={selectId} className="shrink-0 text-xs font-semibold text-foreground">
          Update status
        </Label>

        <select
          id={selectId}
          aria-label="Order status"
          value={inst.orderStatus}
          onChange={(e) => void onStatusChange(e.target.value)}
          disabled={busy || kind === 'withdrawn'}
          className="h-9 min-w-[12rem] flex-1 rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground shadow-xs outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:ring-1 focus:ring-primary/20 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
        >
          {options.map((s) => {
            const needsCode = s === 'Coupon Received' && !inst.hasCode && inst.orderStatus !== 'Coupon Received';
            return (
              <option key={s} value={s} disabled={needsCode}>
                {needsCode ? `${s} (add code first)` : s}
              </option>
            );
          })}
        </select>
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
