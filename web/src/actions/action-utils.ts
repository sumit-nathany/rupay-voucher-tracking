import { getCtx } from '@/lib/session';
import type { Ctx } from '@/lib/context';

/**
 * Wraps a server action with `getCtx()` + structured error logging.
 *
 * Reduces the per-action boilerplate from:
 * ```ts
 * export async function fooAction(...) {
 *   try {
 *     const ctx = await getCtx();
 *     return await domainFn(ctx, ...);
 *   } catch (err) {
 *     console.error('[fooAction]', err);
 *     throw err;
 *   }
 * }
 * ```
 * to:
 * ```ts
 * export const fooAction = withAction('fooAction', (ctx) => domainFn(ctx, ...));
 * ```
 *
 * The wrapper:
 * 1. Calls `getCtx()` to resolve the authenticated session.
 * 2. Passes the `Ctx` to the inner function.
 * 3. On error, logs `[label] <error>` and rethrows.
 */
export function withAction<TArgs extends unknown[], TResult>(
  label: string,
  fn: (ctx: Ctx, ...args: TArgs) => Promise<TResult>,
): (...args: TArgs) => Promise<TResult> {
  return async (...args: TArgs): Promise<TResult> => {
    try {
      const ctx = await getCtx();
      return await fn(ctx, ...args);
    } catch (err) {
      console.error(`[${label}]`, err);
      throw err;
    }
  };
}
