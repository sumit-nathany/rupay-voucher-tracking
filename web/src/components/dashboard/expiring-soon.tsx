'use client';
import Link from 'next/link';
import { formatCardLabel } from '@/domain/card-label';
import { benefitLabel } from '@/components/benefits/label';
import type { InstanceListItem } from '@/domain/instance-queries';
import { useBenefitDrawer } from '@/components/benefits/use-drawer';
import { getMerchantVisual } from '@/lib/visuals';
import { benefitsAttentionHref } from './benefits-link';
import { formatDate, formatINR } from './format';

function daysLeft(expiry: string, today: string): number {
  return Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export function ExpiringSoon({ items, days, today }: { items: InstanceListItem[]; days: number; today: string }) {
  const { open, drawer } = useBenefitDrawer();
  return (
    <section className="panel">
      <div className="panel-header flex items-center justify-between gap-3 py-2.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-display text-xl font-medium tracking-tight text-foreground">⏰ Expiring soon</h2>
          <span className="text-xs text-muted-foreground">Next {days}d</span>
        </div>
        <div className="flex items-center gap-2.5 text-xs">
          {items.length > 0 && (
            <Link href={benefitsAttentionHref('expiring_soon')} className="font-medium text-primary hover:underline">
              View all
            </Link>
          )}
        </div>
      </div>
      <div className="px-5 py-1.5">
        {items.length === 0 ? (
          <p className="py-3 text-xs text-muted-foreground">🎉 No coupons expiring in the next {days} days.</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((it) => {
              const left = it.expiryDate ? daysLeft(it.expiryDate, today) : null;
              const urgent = left != null && left <= 7;
              const visual = getMerchantVisual(it.benefitProvider ?? benefitLabel(it), it.benefitType);
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() =>
                      open(
                        it.id,
                        {
                          title: `${it.benefitType}: ${benefitLabel(it)}`,
                          subtitle: formatCardLabel({ holderName: it.holderName, cardName: it.cardName, lastDigits: it.cardLastDigits }),
                        },
                        it,
                      )
                    }
                    className="group -mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base leading-none ${visual.badgeClass}`}
                      >
                        {visual.emoji}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-foreground group-hover:text-primary transition-colors">
                          {benefitLabel(it)}
                        </div>
                        <div className="truncate text-xs text-muted-foreground tabular-nums">
                          {formatCardLabel({ holderName: it.holderName, cardName: it.cardName, lastDigits: it.cardLastDigits })} · {formatINR(it.value)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                        urgent ? 'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning'
                      }`}
                      title={it.expiryDate ? formatDate(it.expiryDate) : undefined}
                    >
                      {left === 0 ? 'Today' : left === 1 ? '1d left' : `${left}d left`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {drawer}
    </section>
  );
}
