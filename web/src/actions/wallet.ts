'use server';

import { getCtx } from '@/lib/session';
import { listUnusedCoupons } from '@/domain/wallet';

/**
 * Loads all unused (`Coupon Received`, unsold) coupons for the caller's
 * workspace. Codes stay encrypted until explicitly revealed via `revealCodeAction`.
 */
export async function listUnusedCouponsAction() {
  return listUnusedCoupons(await getCtx());
}
