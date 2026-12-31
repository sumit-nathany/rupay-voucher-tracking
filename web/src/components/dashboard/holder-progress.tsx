import Link from 'next/link';
import type { HolderProgress as HP } from '@/domain/instance-queries';
import type { ViewedPeriod } from '@/lib/periods';
import { benefitsViewHref } from './benefits-link';

export function HolderProgress({ view, holders }: { view: ViewedPeriod; holders: HP[] }) {
  return (
    <section className="panel h-full">
      <div className="panel-header">
        <h2 className="text-sm font-semibold text-foreground">Holder utilization</h2>
        <p className="text-xs text-muted-foreground">Redeemed vs total in this period</p>
      </div>
      <div className="panel-body">
        {holders.length === 0 ? (
          <p className="text-sm text-muted-foreground">No benefits in this period.</p>
        ) : (
          <ul className="space-y-4">
            {holders.map((h) => {
              const pct = h.total === 0 ? 0 : Math.round((h.redeemed / h.total) * 100);
              return (
                <li key={h.holderId}>
                  <Link
                    href={benefitsViewHref(view, { holderId: h.holderId })}
                    className="group block rounded-lg transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring -mx-2 px-2 py-1"
                  >
                    <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-foreground group-hover:text-primary transition-colors">{h.holderName}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {h.redeemed}/{h.total} · {pct}%
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${h.holderName} progress`}
                      aria-valuemin={0}
                      aria-valuemax={h.total}
                      aria-valuenow={h.redeemed}
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
