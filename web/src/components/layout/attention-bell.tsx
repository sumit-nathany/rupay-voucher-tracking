'use client';

import * as React from 'react';
import Link from 'next/link';
import { Bell, CalendarClock, Clock, AlertCircle, Mail, Ticket } from 'lucide-react';
import type { AttentionBucketCounts } from '@/domain/instance-queries';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export function AttentionBell({
  counts,
  pendingInboundReviews = 0,
}: {
  counts: AttentionBucketCounts | null;
  pendingInboundReviews?: number;
}) {
  const [open, setOpen] = React.useState(false);

  const safeInboundReviews = Math.max(0, pendingInboundReviews);
  const benefitTotal = counts?.total ?? 0;
  const total = benefitTotal + safeInboundReviews;

  const urgentCount =
    (counts ? counts.order_now + counts.expiring_soon + counts.awaiting_coupon : 0) +
    safeInboundReviews;

  const ariaLabel =
    total > 0
      ? safeInboundReviews > 0 && benefitTotal === 0
        ? `${safeInboundReviews} inbound emails need review`
        : `${urgentCount} urgent, ${total} total items in the attention centre`
      : 'Attention notifications';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative h-8 w-8 text-muted-foreground hover:text-foreground"
          aria-label={ariaLabel}
        >
          <Bell className="h-4 w-4" aria-hidden />
          {urgentCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[10px] font-bold leading-none text-white">
              {urgentCount > 99 ? '99+' : urgentCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3 space-y-2.5">
        <div className="flex items-center justify-between border-b border-border/60 pb-2">
          <div><p className="text-xs font-semibold text-foreground">Attention centre</p><p className="mt-1 text-[11px] text-muted-foreground">{urgentCount} urgent · {total} total across periods</p></div>
          <Link
            href="/profile#reminders"
            onClick={() => setOpen(false)}
            className="text-[11px] font-medium text-primary hover:underline"
          >
            Settings
          </Link>
        </div>

        {total === 0 ? (
          <p className="py-3 text-center text-xs text-muted-foreground">
            All caught up! Nothing needs urgent action right now.
          </p>
        ) : (
          <ul className="space-y-1 text-xs">
            {safeInboundReviews > 0 && (
              <li>
                <Link
                  href="/inbox"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
                >
                  <span className="flex items-center gap-2 text-foreground font-medium">
                    <Mail className="h-3.5 w-3.5 text-primary" aria-hidden /> Emails to review
                  </span>
                  <span className="font-mono font-semibold">{safeInboundReviews}</span>
                </Link>
              </li>
            )}
            {counts && (
              <>
                <li>
                  <Link
                    href="/benefits?view=attention&bucket=order_now"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
                  >
                    <span className="flex items-center gap-2 text-foreground">
                      <CalendarClock className="h-3.5 w-3.5 text-warning" aria-hidden /> Benefits to order
                    </span>
                    <span className="font-mono font-semibold">{counts.order_now}</span>
                  </Link>
                </li>
                <li>
                  <Link
                    href="/benefits?view=attention&bucket=expiring_soon"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
                  >
                    <span className="flex items-center gap-2 text-foreground">
                      <Ticket className="h-3.5 w-3.5 text-destructive" aria-hidden /> Coupons expiring (14d)
                    </span>
                    <span className="font-mono font-semibold">{counts.expiring_soon}</span>
                  </Link>
                </li>
                <li>
                  <Link
                    href="/benefits?view=attention&bucket=awaiting_coupon"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
                  >
                    <span className="flex items-center gap-2 text-foreground">
                      <Clock className="h-3.5 w-3.5 text-sky-600" aria-hidden /> Awaiting coupon (&gt;7d)
                    </span>
                    <span className="font-mono font-semibold">{counts.awaiting_coupon}</span>
                  </Link>
                </li>
                <li>
                  <Link
                    href="/benefits?view=attention&bucket=lapsed"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
                  >
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <AlertCircle className="h-3.5 w-3.5" aria-hidden /> Missed benefit periods
                    </span>
                    <span className="font-mono">{counts.lapsed}</span>
                  </Link>
                </li>
              </>
            )}
          </ul>
        )}

        <div className="border-t border-border/60 pt-2">
          <Link
            href="/benefits?view=attention"
            onClick={() => setOpen(false)}
            className="block text-center text-xs font-semibold text-primary hover:underline"
          >
            Open full attention queue &rarr;
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
