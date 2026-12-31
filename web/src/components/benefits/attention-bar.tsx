import Link from 'next/link';
import { BellRing } from 'lucide-react';
import type { AttentionBucket, AttentionBucketCounts } from '@/domain/instance-queries';
import type { ViewedPeriod } from '@/lib/periods';
import { viewToParams } from '@/components/dashboard/view-params';
import { cn } from '@/lib/utils';

const BUCKETS: ReadonlyArray<{
  key: AttentionBucket;
  label: string;
  countKey: keyof AttentionBucketCounts;
}> = [
  { key: 'all', label: 'All needing action', countKey: 'total' },
  { key: 'order_now', label: 'Order now', countKey: 'order_now' },
  { key: 'expiring_soon', label: 'Expiring soon (14d)', countKey: 'expiring_soon' },
  { key: 'awaiting_coupon', label: 'Awaiting coupon (>7d)', countKey: 'awaiting_coupon' },
  { key: 'lapsed', label: 'Lapsed', countKey: 'lapsed' },
];

export function AttentionPills({
  view,
  active,
  counts,
}: {
  view: ViewedPeriod;
  active: boolean;
  counts: AttentionBucketCounts | null;
}) {
  const periodQs = new URLSearchParams(viewToParams(view)).toString();
  const allBenefitsHref = periodQs ? `/benefits?${periodQs}` : '/benefits';

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="navigation" aria-label="Saved queue views">
      <Link
        href={allBenefitsHref}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
          !active
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
        )}
      >
        All benefits
      </Link>
      <Link
        href="/benefits?view=attention"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
          active
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
        )}
      >
        <BellRing className="h-3.5 w-3.5" aria-hidden />
        Needs attention
        {counts && (
          <span
            className={cn(
              'ml-0.5 rounded-full px-1.5 py-0.2 text-[11px] font-semibold tabular-nums',
              active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-foreground',
            )}
          >
            {counts.total}
          </span>
        )}
      </Link>
    </div>
  );
}

export function AttentionBuckets({
  bucket,
  counts,
}: {
  bucket: AttentionBucket;
  counts: AttentionBucketCounts | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1.5">
      {BUCKETS.map((b) => {
        const selected = bucket === b.key;
        const href =
          b.key === 'all' ? '/benefits?view=attention' : `/benefits?view=attention&bucket=${b.key}`;
        const count = counts ? counts[b.countKey] : null;
        return (
          <Link
            key={b.key}
            href={href}
            aria-current={selected ? 'page' : undefined}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors',
              selected
                ? 'bg-background text-foreground shadow-2xs ring-1 ring-border'
                : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
            )}
          >
            <span>{b.label}</span>
            {count !== null && (
              <span className="rounded bg-muted px-1.5 py-0.2 text-[11px] tabular-nums text-muted-foreground">
                {count}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}

export function AttentionBar({
  view,
  active,
  bucket,
  counts,
}: {
  view: ViewedPeriod;
  active: boolean;
  bucket: AttentionBucket;
  counts: AttentionBucketCounts | null;
}) {
  return (
    <div className="mb-3 space-y-2">
      <AttentionPills view={view} active={active} counts={counts} />
      {active && <AttentionBuckets bucket={bucket} counts={counts} />}
    </div>
  );
}
