import Link from 'next/link';
import { ArrowRight, Clock, Package, Ticket } from 'lucide-react';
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
    iconClass: 'text-destructive',
    badgeClass: 'bg-destructive/10 text-destructive',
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
    <section aria-label="Action queue" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
            className="panel group flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5 transition-all hover:border-foreground/20 hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="min-w-0 space-y-1">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Icon className={cn('h-3.5 w-3.5 shrink-0', c.iconClass)} aria-hidden />
                {c.title}
              </span>
              <div className="flex items-baseline gap-2">
                <p className="font-semibold tracking-tight text-2xl tabular-nums text-foreground">{formatINR(value)}</p>
                <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums', c.badgeClass)}>
                  {count}
                </span>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-all group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
          </Link>
        );
      })}
    </section>
  );
}
