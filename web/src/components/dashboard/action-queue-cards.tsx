import Link from 'next/link';
import { ArrowUpRight, Clock, Package, Ticket } from 'lucide-react';
import type { DashboardSummary } from '@/domain/instance-queries';
import type { ViewedPeriod } from '@/lib/periods';
import { cn } from '@/lib/utils';
import { benefitsStatusHref } from './benefits-link';
import { formatINR } from './format';

const CARDS = [
  {
    key: 'needOrder' as const,
    status: 'Not Ordered' as const,
    lapsed: '0' as const,
    countKey: 'needOrderCount' as const,
    title: 'Needs ordering',
    icon: Package,
    iconClass: 'text-primary',
    badgeClass: 'bg-primary/10 text-primary',
  },
  {
    key: 'awaitingCoupon' as const,
    status: 'Ordered but Coupon not received' as const,
    countKey: 'awaitingCouponCount' as const,
    title: 'Awaiting coupon',
    icon: Clock,
    iconClass: 'text-warning',
    badgeClass: 'bg-warning/10 text-warning',
  },
  {
    key: 'couponToUse' as const,
    href: '/coupons' as const,
    countKey: 'couponToUseCount' as const,
    title: 'Coupon in hand',
    icon: Ticket,
    iconClass: 'text-primary',
    badgeClass: 'bg-primary/10 text-primary',
  },
];

export function ActionQueueCards({ view, s }: { view: ViewedPeriod; s: DashboardSummary }) {
  return (
    <section aria-label="Action queue" className="grid gap-3 md:grid-cols-3">
      {CARDS.map((c) => {
        const value = s.actionValues[c.key];
        const count = s.actionValues[c.countKey];
        const Icon = c.icon;
        const href =
          'href' in c && c.href
            ? c.href
            : benefitsStatusHref(view, c.status!, 'lapsed' in c && c.lapsed ? { lapsed: c.lapsed } : undefined);
        return (
          <Link
            key={c.key}
            href={href}
            className={cn(
              "group flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/45 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              c.key === 'needOrder' && "border-primary/30 bg-primary/5",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg', c.badgeClass)}>
                  <Icon className={cn('h-4 w-4 shrink-0', c.iconClass)} aria-hidden />
                </span>
                {c.title}
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden />
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <p className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">{formatINR(value)}</p>
              <span className="text-xs text-muted-foreground tabular-nums">
                {count} {count === 1 ? 'benefit' : 'benefits'}
              </span>
            </div>
          </Link>
        );
      })}
    </section>
  );
}
