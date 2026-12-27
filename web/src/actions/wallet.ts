'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import {
  syncMissingExpiriesFromWoohoo,
  type SyncMissingExpiriesResult,
} from '@/domain/voucher-expiry-sync';
import { listUnusedCoupons } from '@/domain/wallet';
import { parseWoohooSessionFromText } from '@/lib/voucher-check';
import { revalidateRoutes } from './revalidation';

const syncWoohooInputSchema = z
  .object({
    rawCurl: z.string().max(16_000).optional(),
    authorization: z.string().min(1).max(8_000).optional(),
    xAuthToken: z.string().min(1).max(8_000).optional(),
    xUserEmail: z.string().min(1).max(200).optional(),
    addMissing: z.boolean().optional(),
  })
  .strict();

/**
 * Loads all unused (`Coupon Received`, unsold) coupons for the caller's
 * workspace. Codes stay encrypted until explicitly revealed via `revealCodeAction`.
 */
export async function listUnusedCouponsAction() {
  return listUnusedCoupons(await getCtx());
}

/**
 * Fill-only Woohoo wallet sync for the caller's workspace.
 * Never overwrites existing `expiry_date` values and never logs or persists
 * session tokens, card numbers, or PINs.
 */
export async function syncWoohooExpiriesAction(
  input: z.input<typeof syncWoohooInputSchema>,
): Promise<SyncMissingExpiriesResult> {
  const ctx = await getCtx();
  const parsed = syncWoohooInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error('Invalid Woohoo sync request.');
  }

  const p = parsed.data;
  const session =
    p.authorization && p.xAuthToken && p.xUserEmail
      ? {
          authorization: p.authorization.trim(),
          xAuthToken: p.xAuthToken.trim(),
          xUserEmail: p.xUserEmail.trim(),
        }
      : p.rawCurl
        ? parseWoohooSessionFromText(p.rawCurl)
        : null;

  if (!session) {
    return {
      checked: 0,
      updated: 0,
      noExpiryReturned: 0,
      skippedNoPin: 0,
      decryptFailed: 0,
      notInWallet: 0,
      added: 0,
      addFailed: 0,
      authRequired: true,
      error:
        'Could not find authorization, x-auth-token, and x-user-email headers in what you pasted.',
      updatedItems: [],
    };
  }

  const result = await syncMissingExpiriesFromWoohoo(ctx, session, {
    addMissing: Boolean(p.addMissing),
  });

  if (result.updated > 0) {
    revalidateRoutes('instances');
  }
  return result;
}
