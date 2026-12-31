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
    description: 'Place these benefits before the order deadline.',
    noun: 'benefit' as const,
    icon: Package,
    iconClass: 'text-destructive',
    badgeClass: 'bg-destructive/10 text-destructive',
  },
  {
    key: 'awaitingCoupon' as const,
    status: 'Ordered but Coupon not received' as const,
    countKey: 'awaitingCouponCount' as const,
    title: 'Awaiting coupon',
    description: 'Ordered — waiting for the voucher from the bank.',
    noun: 'benefit' as const,
    icon: Clock,
    iconClass: 'text-warning',
    badgeClass: 'bg-warning/10 text-warning',
  },
  {
    key: 'couponToUse' as const,
    href: '/coupons' as const,
    countKey: 'couponToUseCount' as const,
    title: 'Coupon in hand',
    description: 'Unused coupons across all periods — use before expiry.',
    noun: 'coupon' as const,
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
            className="panel group flex cursor-pointer flex-col justify-between gap-4 p-5 transition-all hover:border-foreground/20 hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Icon className={cn('h-4 w-4 shrink-0', c.iconClass)} aria-hidden />
                  {c.title}
                </span>
                <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums', c.badgeClass)}>
                  {count}
                </span>
              </div>
              <p className="font-semibold tracking-tight text-2xl sm:text-3xl tabular-nums text-foreground">{formatINR(value)}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{c.description}</p>
            </div>
            <p className="flex items-center gap-1 text-xs font-medium text-primary">
              {count === 0 ? `View ${c.noun}s` : `View ${count} ${c.noun}${count === 1 ? '' : 's'}`}
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </p>
          </Link>
        );
      })}
    </section>
  );
}
