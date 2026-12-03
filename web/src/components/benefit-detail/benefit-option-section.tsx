'use client';

import * as React from 'react';
import { Layers } from 'lucide-react';
import { chooseOptionAction } from '@/actions/instances';
import type { BenefitOptionView, InstanceView } from '@/domain/instances';
import { errorMessage, formatMoney } from './helpers';

export interface OptionSectionProps {
  inst: InstanceView;
  editable: boolean;
  applied: (v: InstanceView) => void;
}

export function OptionSection({ inst, editable, applied }: OptionSectionProps) {
  const [options, setOptions] = React.useState<BenefitOptionView[] | null>(inst.options ?? null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = React.useId();

  React.useEffect(() => {
    if (inst.options) {
      setOptions(inst.options);
      return;
    }
    if (!inst.generatedFromVersion) {
      setOptions([]);
    }
  }, [inst.options, inst.generatedFromVersion]);

  if (!options || options.length === 0) return null;

  async function choose(optionId: string) {
    setBusy(true);
    setError(null);
    try {
      applied(await chooseOptionAction({ instanceId: inst.id, optionId: optionId || null }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5 space-y-2">
      <div className="flex items-center gap-2">
        <Layers className="h-4 w-4 text-primary" />
        <h4 className="text-xs font-semibold text-foreground">Choose one of {options.length} offers</h4>
      </div>
      <p className="text-[11px] text-muted-foreground leading-relaxed">
        This benefit allows one redemption this period. Pick the offer you redeemed.
      </p>

      <select
        id={id}
        aria-label={`Choose one of ${options.length} offers`}
        value={inst.chosenOptionId ?? ''}
        disabled={busy || !editable}
        onChange={(e) => void choose(e.target.value)}
        className="h-9 w-full rounded-lg border border-input bg-background px-3 text-xs font-medium text-foreground shadow-xs outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:ring-1 focus:ring-primary/20 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      >
        <option value="">Not chosen yet</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.provider}: {o.offerName}
            {o.cashValue != null ? ` (${formatMoney(o.cashValue)})` : ''}
          </option>
        ))}
      </select>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
