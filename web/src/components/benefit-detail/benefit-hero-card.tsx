'use client';

import * as React from 'react';
import { Clock, Sparkles } from 'lucide-react';
import { setStatusAction, unskipInstanceAction } from '@/actions/instances';
import type { InstanceView, OrderStatus } from '@/domain/instances';
import { Label } from '@/components/ui/label';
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

  return (
    <div className="rounded-2xl border border-border/70 bg-gradient-to-b from-muted/50 to-muted/20 p-4 space-y-3.5 shadow-xs">
      {/* Top Metrics Row */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">Value</span>
          <div className="flex items-baseline gap-2">
            <p className="text-2xl font-bold tracking-tight text-foreground">{formatMoney(inst.value ?? inst.cashValue)}</p>
            {inst.cashValue != null && inst.defaultCashValue != null && Number(inst.cashValue) !== inst.defaultCashValue && (
              <span className="text-xs text-muted-foreground">
                (instance override)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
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
                  <span className="text-muted-foreground">
                    {inst.customDefaultValue != null ? 'Workspace Default' : 'Default'}: {formatMoney(inst.defaultCashValue)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setValuationOpen(true)}
                  className="text-primary hover:underline font-medium"
                >
                  Customize valuation
                </button>
              </>
            )}
          </div>
        </div>
        <div className="text-right">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
            Order Deadline
          </span>
          <p className="text-xs font-semibold text-foreground flex items-center justify-end gap-1.5 mt-0.5">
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

      {/* Status Row */}
      <div className="space-y-1.5">
        <Label htmlFor={selectId} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Status
        </Label>

        <select
          id={selectId}
          aria-label="Order status"
          value={inst.orderStatus}
          onChange={(e) => void onStatusChange(e.target.value)}
          disabled={busy || kind === 'withdrawn'}
          className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground shadow-xs outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:ring-1 focus:ring-primary/20 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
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
