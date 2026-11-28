import type { OrderStatus } from './instances';

export const BULK_STATUS_TARGETS = [
  'Ordered but Coupon not received',
  'Skipped',
  'Not Ordered',
  'Coupon Received',
  'Coupon Redeemed',
] as const;

export type BulkStatusTarget = (typeof BULK_STATUS_TARGETS)[number];

export interface BulkActionOption {
  target: BulkStatusTarget;
  label: string;
}

export const BULK_ACTION_OPTIONS: readonly BulkActionOption[] = [
  { target: 'Ordered but Coupon not received', label: 'Mark ordered' },
  { target: 'Skipped', label: 'Skip' },
  { target: 'Not Ordered', label: 'Unskip' },
  { target: 'Coupon Received', label: 'Mark coupon received' },
  { target: 'Coupon Redeemed', label: 'Mark used' },
] as const;

const WORKFLOW_SET = new Set<OrderStatus>([
  'Not Ordered',
  'Ordered but Coupon not received',
  'Coupon Received',
  'Coupon Redeemed',
]);

/**
 * Pure transition check mirroring `assertTransition` in `instances.ts`
 * plus intuitive bulk UX rules (`Unskip` targets `Skipped` items; `Skip` targets `Not Ordered`).
 */
export function canBulkTransition(from: OrderStatus, to: BulkStatusTarget): boolean {
  if (from === 'Withdrawn') return false;
  if (from === to) return false;
  if (to === 'Skipped') return from === 'Not Ordered';
  if (from === 'Skipped') return to === 'Not Ordered';
  return WORKFLOW_SET.has(from) && WORKFLOW_SET.has(to);
}

/** Targets that are valid for EVERY currently selected row (if non-empty). */
export function getLegalBulkTargets(statuses: readonly OrderStatus[]): BulkStatusTarget[] {
  if (statuses.length === 0) return [];
  return BULK_ACTION_OPTIONS.filter((opt) =>
    statuses.every((s) =>
      opt.target === 'Not Ordered' ? s === 'Skipped' : canBulkTransition(s, opt.target),
    ),
  ).map((o) => o.target);
}
