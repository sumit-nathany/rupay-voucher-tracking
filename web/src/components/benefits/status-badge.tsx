import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { InstanceListItem } from '@/domain/instance-queries';
import { PORTAL_REFUSAL_LABELS, type PortalRefusalCode } from '@/domain/portal-refusal';
import { getStatusEmoji } from '@/lib/visuals';

/**
 * Status chip. Decision (spec silent on styling): Lapsed (missed, Not Ordered
 * past period end) is red with a clock icon; Withdrawn is dashed-outline grey
 * with a ban icon; Skipped is plain muted with strike-through-free slashed
 * circle icon. Active Not Ordered stays a neutral outline.
 *
 * A portal refusal overrides the workflow status: the benefit was never
 * ordered, and the reason it was not is the portal's, not the user's — so the
 * chip says so rather than saying "Not ordered" as if it were still to do.
 * See REQUIREMENTS.md §6 and RH#16.
 */
export function StatusBadge({
  item,
  className,
}: {
  item: Pick<
    InstanceListItem,
    'status' | 'lapsed' | 'soldFor' | 'portalRefusal' | 'portalRefusalSource'
  > & { couponExpired?: boolean };
  className?: string;
}) {
  const { status, lapsed, couponExpired, soldFor, portalRefusal, portalRefusalSource } = item;

  const emoji = getStatusEmoji({ status, lapsed, couponExpired, soldFor, portalRefusal });

  if (portalRefusal) {
    const source = portalRefusalSource === 'bank' ? 'Bank' : 'RuPay';
    return (
      <Badge variant="warning" className={className}>
        <span aria-hidden>{emoji}</span>
        {source}: {PORTAL_REFUSAL_LABELS[portalRefusal as PortalRefusalCode]}
      </Badge>
    );
  }

  if (lapsed) {
    return (
      <Badge variant="destructive" className={className}>
        <span aria-hidden>{emoji}</span> Lapsed
      </Badge>
    );
  }

  if (couponExpired) {
    return (
      <Badge variant="destructive" className={className}>
        <span aria-hidden>{emoji}</span> Expired
      </Badge>
    );
  }
  switch (status) {
    case 'Withdrawn':
      return (
        <Badge variant="outline" className={cn('border-dashed text-muted-foreground', className)}>
          <span aria-hidden>{emoji}</span> Withdrawn
        </Badge>
      );
    case 'Skipped':
      return (
        <Badge variant="secondary" className={cn('text-muted-foreground', className)}>
          <span aria-hidden>{emoji}</span> Skipped
        </Badge>
      );
    case 'Not Ordered':
      return (
        <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap', className)}>
          <span aria-hidden>{emoji}</span>
          Not ordered
        </span>
      );
    case 'Ordered but Coupon not received':
      return <Badge variant="warning" className={className}><span aria-hidden>{emoji}</span> Ordered, awaiting coupon</Badge>;
    case 'Coupon Received':
      return <Badge variant="default" className={className}><span aria-hidden>{emoji}</span> {soldFor != null ? 'Received · sold' : 'Coupon received'}</Badge>;
    case 'Coupon Redeemed':
      return <Badge variant="success" className={className}><span aria-hidden>{emoji}</span> {soldFor != null ? 'Sold' : 'Redeemed'}</Badge>;
  }
}
