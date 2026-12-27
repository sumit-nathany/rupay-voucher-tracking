'use server';

import { getCtx } from '@/lib/session';
import { listUnusedCoupons } from '@/domain/wallet';

/**
 * Loads all unused (`Coupon Received`, unsold) coupons with decrypted codes
 * for the caller's workspace. Never accepts a workspace id from the caller.
 */
export async function listUnusedCouponsAction() {
  return listUnusedCoupons(await getCtx());
}
