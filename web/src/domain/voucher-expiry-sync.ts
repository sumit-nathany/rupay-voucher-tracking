import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { benefitInstances } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { decryptCode } from '@/lib/crypto';
import {
  addCardToWoohooWallet,
  fetchAllWoohooBrandCards,
  parseCodeAndPin,
  type WoohooBrandCard,
  type WoohooSession,
} from '@/lib/woohoo-client';
import { checkVoucher, type VoucherCheckContext } from '@/lib/voucher-check';

export interface SyncMissingExpiriesOptions {
  /**
   * When true, registers unmatched 4–6 digit PIN cards in the Woohoo wallet
   * (`addCardToWallet`) before re-fetching expiries. Note: adding binds the
   * card to that Woohoo account. Defaults to false (read-only).
   */
  addMissing?: boolean;
  /** Optional delay between `addCardToWoohooWallet` calls (ms). */
  delayMs?: number;
  /** Injectable fetch implementation for tests. */
  fetchFn?: typeof fetch;
}

export interface UpdatedExpiryEntry {
  id: string;
  expiryDate: string;
  daysUntilExpiry: number;
}

export interface SyncMissingExpiriesResult {
  /** Total unused received vouchers missing an expiry date with a saved code. */
  checked: number;
  /** Number of rows whose `expiry_date` was newly filled. */
  updated: number;
  /** Rows matched/added where the card had no expiry date returned yet. */
  noExpiryReturned: number;
  /** Vouchers without a 4–6 digit numeric PIN (not eligible for Woohoo). */
  skippedNoPin: number;
  /** Rows whose encrypted code could not be decrypted. */
  decryptFailed: number;
  /** PIN vouchers not found in Woohoo wallet (when `addMissing` is false). */
  notInWallet: number;
  /** PIN vouchers newly added to Woohoo wallet (when `addMissing` is true). */
  added: number;
  /** PIN vouchers Woohoo rejected when attempting to add. */
  addFailed: number;
  /** True if Woohoo rejected the session (HTTP 401/403). */
  authRequired: boolean;
  /** Safe error message (never contains tokens, card numbers, or PINs). */
  error: string | null;
  /** Rows updated during this run (for immediate in-place UI updates). */
  updatedItems: UpdatedExpiryEntry[];
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('HTTP 401') ||
    msg.includes('HTTP 403') ||
    msg.toLowerCase().includes('session rejected')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildWalletIndex(cards: WoohooBrandCard[]): Map<string, WoohooBrandCard> {
  const byNumber = new Map<string, WoohooBrandCard>();
  for (const card of cards) {
    byNumber.set(card.cardNumber.trim(), card);
  }
  return byNumber;
}

/**
 * Fill-only expiry sync against Woohoo wallet GraphQL API.
 *
 * Strictly only queries and updates unused (`Coupon Received`, unsold,
 * unarchived) vouchers in `ctx.workspaceId` where `expiry_date IS NULL`.
 * Existing expiry dates are never overwritten.
 */
export async function syncMissingExpiriesFromWoohoo(
  ctx: Ctx,
  session: WoohooSession,
  options: SyncMissingExpiriesOptions = {},
): Promise<SyncMissingExpiriesResult> {
  const addMissing = Boolean(options.addMissing);
  const delayMs = options.delayMs ?? 300;
  const fetchFn = options.fetchFn;

  const result: SyncMissingExpiriesResult = {
    checked: 0,
    updated: 0,
    noExpiryReturned: 0,
    skippedNoPin: 0,
    decryptFailed: 0,
    notInWallet: 0,
    added: 0,
    addFailed: 0,
    authRequired: false,
    error: null,
    updatedItems: [],
  };

  const rows = await ctx.db
    .select({
      id: benefitInstances.id,
      codeEncrypted: benefitInstances.codeEncrypted,
    })
    .from(benefitInstances)
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        eq(benefitInstances.orderStatus, 'Coupon Received'),
        isNull(benefitInstances.soldFor),
        isNull(benefitInstances.expiryDate),
        isNotNull(benefitInstances.codeEncrypted),
      ),
    )
    .orderBy(asc(benefitInstances.id));

  result.checked = rows.length;
  if (rows.length === 0) return result;

  const eligible: Array<{ id: string; number: string; pin: string }> = [];
  for (const row of rows) {
    if (!row.codeEncrypted) continue;
    let plaintext: string;
    try {
      plaintext = decryptCode(row.codeEncrypted, row.id);
    } catch {
      result.decryptFailed += 1;
      continue;
    }

    const parsed = parseCodeAndPin(plaintext);
    if (!parsed) {
      result.skippedNoPin += 1;
      continue;
    }
    eligible.push({ id: row.id, number: parsed.number, pin: parsed.pin });
  }

  if (eligible.length === 0) return result;

  let walletCards: WoohooBrandCard[];
  try {
    walletCards = await fetchAllWoohooBrandCards(session, { fetchFn });
  } catch (err) {
    result.authRequired = isAuthError(err);
    result.error = result.authRequired
      ? 'Woohoo session expired or rejected (HTTP 401/403). Paste fresh session tokens.'
      : err instanceof Error
        ? err.message
        : 'Failed to reach Woohoo wallet.';
    return result;
  }

  let walletByNumber = buildWalletIndex(walletCards);
  const pendingUpdates = new Map<string, string>();
  const addedCards: Array<{ id: string; number: string }> = [];

  for (let i = 0; i < eligible.length; i++) {
    const item = eligible[i];
    const match = walletByNumber.get(item.number);
    if (match) {
      if (match.expiryDateIst) {
        pendingUpdates.set(item.id, match.expiryDateIst);
      } else {
        result.noExpiryReturned += 1;
      }
      continue;
    }

    if (!addMissing) {
      result.notInWallet += 1;
      continue;
    }

    let addSucceeded = false;
    try {
      const addRes = await addCardToWoohooWallet(session, item.number, item.pin, { fetchFn });
      if (addRes.ok) {
        addSucceeded = true;
        result.added += 1;
        addedCards.push({ id: item.id, number: item.number });
      } else {
        result.addFailed += 1;
      }
    } catch (err) {
      if (isAuthError(err)) {
        result.authRequired = true;
        result.error = 'Woohoo session expired during sync. Paste fresh session tokens.';
        break;
      }
      result.addFailed += 1;
    }

    if (delayMs > 0 && addSucceeded && i < eligible.length - 1) await sleep(delayMs);
  }

  if (addedCards.length > 0 && !result.authRequired) {
    try {
      walletCards = await fetchAllWoohooBrandCards(session, { fetchFn });
      walletByNumber = buildWalletIndex(walletCards);
      for (const added of addedCards) {
        const match = walletByNumber.get(added.number);
        if (match?.expiryDateIst) {
          pendingUpdates.set(added.id, match.expiryDateIst);
        } else {
          result.noExpiryReturned += 1;
        }
      }
    } catch (err) {
      result.authRequired = isAuthError(err);
      result.error = err instanceof Error ? err.message : 'Failed to refresh Woohoo wallet.';
    }
  }

  if (pendingUpdates.size === 0) return result;

  // Fill-only batched DB update: re-assert `expiry_date IS NULL` and
  // `workspace_id = ctx.workspaceId` so existing dates can never be overwritten.
  const nowIso = new Date().toISOString();
  const pendingEntries = Array.from(pendingUpdates.entries());
  const valuesSql = sql.join(
    pendingEntries.map(([id, expiryDate]) => sql`(${id}::uuid, ${expiryDate}::date)`),
    sql`, `,
  );
  const rawRes = await ctx.db.execute(sql`
    UPDATE app.benefit_instances AS bi
       SET expiry_date = v.expiry_date::date,
           updated_at = ${nowIso}::timestamptz
      FROM (VALUES ${valuesSql}) AS v(id, expiry_date)
     WHERE bi.id = v.id::uuid
       AND bi.workspace_id = ${ctx.workspaceId}::uuid
       AND bi.archived = false
       AND bi.expiry_date IS NULL
    RETURNING bi.id, bi.expiry_date::text AS expiry_date
  `);
  const rowsUpdated = (Array.isArray(rawRes) ? rawRes : (rawRes as { rows?: Array<{ id: string; expiry_date: string | null }> }).rows) ?? [];
  const applied: UpdatedExpiryEntry[] = [];
  for (const row of rowsUpdated) {
    if (row && row.expiry_date) {
      applied.push({
        id: row.id,
        expiryDate: row.expiry_date,
        daysUntilExpiry: diffDaysIso(ctx.today, row.expiry_date),
      });
    }
  }

  result.updated = applied.length;
  result.updatedItems = applied;
  return result;
}

/**
 * Best-effort, fill-only expiry lookup for a single instance right after a
 * voucher code is saved. Never throws and never overwrites an existing
 * `expiry_date`.
 */
export async function tryFillExpiryForInstance(
  ctx: Ctx,
  input: { instanceId: string; code: string; merchant: string },
  context: VoucherCheckContext = {},
): Promise<string | null> {
  const [current] = await ctx.db
    .select({ id: benefitInstances.id, expiryDate: benefitInstances.expiryDate })
    .from(benefitInstances)
    .where(
      and(
        eq(benefitInstances.id, input.instanceId),
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
      ),
    )
    .limit(1);

  if (!current || current.expiryDate != null) return null;

  let checkResult;
  try {
    checkResult = await checkVoucher(
      {
        merchant: input.merchant,
        code: input.code,
        allowAccountBind: false,
      },
      context,
    );
  } catch {
    return null;
  }

  if (!checkResult.expiryDateIst) return null;

  const [updated] = await ctx.db
    .update(benefitInstances)
    .set({ expiryDate: checkResult.expiryDateIst, updatedAt: new Date() })
    .where(
      and(
        eq(benefitInstances.id, input.instanceId),
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        isNull(benefitInstances.expiryDate),
      ),
    )
    .returning({ expiryDate: benefitInstances.expiryDate });

  return updated?.expiryDate ?? null;
}
