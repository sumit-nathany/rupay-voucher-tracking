import { revalidatePath } from 'next/cache';

/**
 * Centralized route revalidation scopes.
 *
 * Instead of copy-pasting `revalidatePath('/foo'); revalidatePath('/bar');`
 * in every mutation action, call `revalidateRoutes('cards')` with one of
 * the predefined scope keys.
 */

const ROUTE_SCOPES = {
  /** Card CRUD — touches nearly every route. */
  cards: ['/', '/benefits', '/coupons', '/cards', '/holders', '/overrides', '/automation'],
  /** Card automation toggle (narrow). */
  cardAutomation: ['/cards', '/automation'],
  /** Override CRUD. */
  overrides: ['/overrides', '/cards'],
  /** Portal account mutations that cascade to multiple views. */
  accounts: ['/', '/benefits', '/cards', '/automation', '/accounts'],
  /** Automation-only mutations (rules, queue, settings). */
  automation: ['/automation'],
  /** Portal account + automation (non-cascading). */
  accountsLight: ['/automation', '/accounts'],
  /** Benefit instance status changes. */
  instances: ['/', '/benefits', '/coupons'],
  /** Benefit valuation changes. */
  valuation: ['/', '/benefits', '/coupons', '/overrides', '/automation'],
  /** Reminder / notification settings. */
  reminders: ['/profile', '/', '/benefits'],
  /** Catalog admin approvals. */
  catalogAdmin: ['/admin/catalog', '/admin/catalog/edit', '/cards'],
  /** Portal account + card linking mutations. */
  cardAccounts: ['/automation', '/accounts', '/cards'],
  /** Catalog card request (workspace side). */
  catalogRequest: ['/cards'],
  /** Admin worker controls. */
  adminWorker: ['/admin/worker', '/automation'],
} as const;

export type RevalidationScope = keyof typeof ROUTE_SCOPES;

/**
 * Revalidate all routes in the given scope(s).
 *
 * @example
 * ```ts
 * revalidateRoutes('cards');
 * revalidateRoutes('automation', 'accounts');
 * ```
 */
export function revalidateRoutes(...scopes: RevalidationScope[]): void {
  const seen = new Set<string>();
  for (const scope of scopes) {
    for (const path of ROUTE_SCOPES[scope]) {
      if (!seen.has(path)) {
        seen.add(path);
        revalidatePath(path);
      }
    }
  }
}
