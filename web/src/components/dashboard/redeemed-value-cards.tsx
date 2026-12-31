import Link from 'next/link';
import { ArrowRight, Banknote } from 'lucide-react';
import type { DashboardSummary } from '@/domain/instance-queries';
import {
  benefitsRedeemedThisQuarterHref,
  benefitsRedeemedThisYearHref,
} from './benefits-link';
import { formatINR } from './format';

export function RedeemedValueCards({ s, today }: { s: DashboardSummary; today: string }) {
  const qCount = s.redeemedThisQuarterCount;
  const yCount = s.redeemedThisYearCount;
  const sharePct =
    s.redeemedThisYear > 0
      ? Math.min(100, Math.round((s.redeemedThisQuarter / s.redeemedThisYear) * 100))
      : 0;

  return (
    <section
      aria-label="Redeemed value"
      className="panel overflow-hidden"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">
        {/* Primary verdict: redeemed this quarter */}
        <Link
          href={benefitsRedeemedThisQuarterHref(today)}
          className="group md:col-span-2 flex flex-col justify-between gap-3 p-5 sm:p-6 transition-colors hover:bg-muted/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Banknote className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
              Total value redeemed this quarter
            </div>
            <div className="flex flex-wrap items-baseline gap-3">
              <p className="font-sans text-4xl sm:text-5xl font-semibold tracking-tight leading-none tabular-nums text-foreground">
                {formatINR(s.redeemedThisQuarter)}
              </p>
              <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary">
                {qCount} {qCount === 1 ? 'benefit' : 'benefits'}
              </span>
            </div>
            {s.redeemedThisYear > 0 && (
              <div className="pt-1.5 max-w-md space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                    style={{ width: `${sharePct}%` }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  {sharePct}% of this year&apos;s redeemed value · based on today
                </p>
              </div>
            )}
          </div>
          <p className="flex items-center gap-1 text-xs font-medium text-primary">
            {qCount === 0 ? 'View benefits' : `Inspect ${qCount} redeemed benefit${qCount === 1 ? '' : 's'}`}
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </p>
        </Link>

        {/* Secondary verdict: redeemed this year */}
        <Link
          href={benefitsRedeemedThisYearHref(today)}
          className="group flex flex-col justify-between gap-3 p-5 sm:p-6 bg-secondary/45 transition-colors hover:bg-secondary/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">
              Redeemed this year
            </p>
            <p className="font-sans text-2xl sm:text-3xl font-semibold tracking-tight leading-tight tabular-nums text-foreground">
              {formatINR(s.redeemedThisYear)}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {yCount === 0 ? 'No benefits redeemed yet' : `${yCount} benefit${yCount === 1 ? '' : 's'} year-to-date`}
            </p>
          </div>
          <p className="flex items-center gap-1 text-xs font-medium text-primary">
            View year-to-date
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </p>
        </Link>
      </div>
    </section>
  );
}
