'use client';

import * as React from 'react';
import { IndianRupee, Loader2, Pencil } from 'lucide-react';
import { recordSaleAction } from '@/actions/instances';
import type { InstanceView } from '@/domain/instances';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { canRecordSale, errorMessage, formatMoney, parseMoney } from './helpers';

export interface SaleSectionProps {
  inst: InstanceView;
  applied: (v: InstanceView) => void;
  reload: () => Promise<void>;
}

export function SaleSection({ inst, applied, reload }: SaleSectionProps) {
  const hasSale = inst.soldFor != null;
  const [value, setValue] = React.useState(inst.soldFor ?? '');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState(hasSale);
  const id = React.useId();
  const prevIdRef = React.useRef(inst.id);

  React.useEffect(() => {
    const idChanged = prevIdRef.current !== inst.id;
    prevIdRef.current = inst.id;
    if (idChanged || !expanded) {
      setValue(inst.soldFor ?? '');
      setExpanded(inst.soldFor != null);
    }
  }, [inst.id, inst.soldFor, expanded]);

  if (!canRecordSale(inst.orderStatus)) return null;

  async function save(raw: string) {
    const p = parseMoney(raw);
    if (!p.ok) {
      setError(p.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const v = await recordSaleAction({ instanceId: inst.id, soldFor: p.value });
      setValue(v.soldFor ?? '');
      setExpanded(v.soldFor != null);
      applied(v);
    } catch (e) {
      setError(errorMessage(e));
      void reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-2.5 shadow-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <IndianRupee className="h-3.5 w-3.5" />
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">Sale Tracking</h4>
          </div>
        </div>
        {hasSale && !expanded && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setExpanded(true)}
          >
            <Pencil className="h-3 w-3" /> Edit
          </Button>
        )}
      </div>

      {!expanded ? (
        <div className="flex items-center justify-between rounded-xl border border-dashed border-border/80 bg-muted/20 px-3.5 py-2.5">
          <span className="text-xs text-muted-foreground">
            {hasSale ? `Sold for ${formatMoney(inst.soldFor)}` : 'Did you sell this voucher?'}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs font-medium text-primary hover:underline"
            onClick={() => setExpanded(true)}
          >
            {hasSale ? 'Edit sale' : 'Record sale'}
          </Button>
        </div>
      ) : (
        <form
          className="space-y-2.5 pt-1"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save(value);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={id} className="text-xs font-medium text-foreground">
              Amount received (₹)
            </Label>
            <Input
              id={id}
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="e.g. 450"
              className="h-9 text-xs"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-err` : undefined}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
              disabled={busy}
              onClick={() => {
                setValue(inst.soldFor ?? '');
                setExpanded(hasSale);
              }}
            >
              Cancel
            </Button>
            {hasSale && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs text-destructive hover:bg-destructive/10"
                disabled={busy}
                onClick={() => void save('')}
              >
                Clear sale
              </Button>
            )}
            <Button type="submit" size="sm" className="h-8 text-xs font-medium" disabled={busy || value.trim() === ''}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save sale
            </Button>
          </div>

          {error && <p id={`${id}-err`} role="alert" className="text-xs text-destructive">{error}</p>}
        </form>
      )}
    </div>
  );
}
