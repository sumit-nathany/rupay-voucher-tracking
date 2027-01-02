/**
 * Domain logic for automated RuPay Select order sync proposals.
 *
 * The cloud worker saves fetched `Success` orders into `app.rupay_sync_proposals`
 * so the user can review and merge or dismiss them from the web app.
 *
 * Security invariants:
 * - Strictly workspace-scoped via `Ctx.workspaceId`.
 * - Voucher codes are encrypted at rest with AES-256-GCM bound to the proposal row ID.
 * - `listPendingRupaySyncProposals` never decrypts codes — masked indicator only.
 * - Never logs voucher codes, booking IDs, tokens, phone numbers, or emails.
 * - Never imports `@/db` or reads session/env directly.
 */
import crypto from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { portalAccounts, rupaySyncProposals } from '@/db/schema';
import type { Ctx } from '@/lib/context';
import { encryptCode } from '@/lib/crypto';
import type { RupayTransactionWithCode } from './rupay-order-sync';

export type RupayProposalStatus = 'pending' | 'merged' | 'dismissed';

export interface PendingRupaySyncProposal {
  id: string;
  portalAccountId: string;
  portalAccountLabel: string;
  bookingId: string;
  transactionId: string | null;
  serviceName: string;
  providerName: string;
  productName: string;
  orderDate: string | null;
  rawStatus: string;
  /** Whether an encrypted voucher code is stored (never decrypted in list view). */
  hasCouponCode: boolean;
  /** Always masked placeholder when a code is stored; never plaintext. */
  maskedCouponCode: string | null;
  proposalStatus: RupayProposalStatus;
  fetchedAt: Date;
}

export interface UpsertRupayProposalsResult {
  inserted: number;
  updated: number;
  skipped: number;
}

/**
 * Upserts fetched RuPay transactions into `app.rupay_sync_proposals` for the
 * given workspace + portal account.
 *
 * - Only `statusKind === 'success'` rows with a non-empty `bookingId` are saved.
 * - Repeated syncs dedupe cleanly on `(workspace_id, portal_account_id, booking_id)`.
 * - Previously `merged` or `dismissed` proposals are never re-opened.
 * - If a `pending` row is missing `codeEncrypted` and the new fetch includes a
 *   code, the code is encrypted with the row ID and saved.
 */
export async function upsertRupaySyncProposals(
  ctx: Ctx,
  portalAccountId: string,
  transactions: RupayTransactionWithCode[],
): Promise<UpsertRupayProposalsResult> {
  const [account] = await ctx.db
    .select({ id: portalAccounts.id })
    .from(portalAccounts)
    .where(
      and(
        eq(portalAccounts.workspaceId, ctx.workspaceId),
        eq(portalAccounts.id, portalAccountId),
      ),
    )
    .limit(1);

  if (!account) {
    throw new Error('Portal account not found in this workspace.');
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const now = new Date();

  for (const tx of transactions) {
    const bookingId = tx.bookingId?.trim();
    if (tx.statusKind !== 'success' || !bookingId) {
      skipped++;
      continue;
    }

    const txIdStr = tx.transactionId != null ? String(tx.transactionId).trim() || null : null;
    const trimmedCode = tx.couponCode?.trim() || null;

    const [existing] = await ctx.db
      .select({
        id: rupaySyncProposals.id,
        proposalStatus: rupaySyncProposals.proposalStatus,
        codeEncrypted: rupaySyncProposals.codeEncrypted,
        transactionId: rupaySyncProposals.transactionId,
        serviceName: rupaySyncProposals.serviceName,
        providerName: rupaySyncProposals.providerName,
        productName: rupaySyncProposals.productName,
        orderDate: rupaySyncProposals.orderDate,
      })
      .from(rupaySyncProposals)
      .where(
        and(
          eq(rupaySyncProposals.workspaceId, ctx.workspaceId),
          eq(rupaySyncProposals.portalAccountId, portalAccountId),
          eq(rupaySyncProposals.bookingId, bookingId),
        ),
      )
      .limit(1);

    if (existing) {
      if (existing.proposalStatus !== 'pending') {
        skipped++;
        continue;
      }

      const nextCodeEncrypted =
        !existing.codeEncrypted && trimmedCode
          ? encryptCode(trimmedCode, existing.id)
          : undefined;

      await ctx.db
        .update(rupaySyncProposals)
        .set({
          fetchedAt: now,
          rawStatus: tx.rawStatus,
          ...(txIdStr && !existing.transactionId ? { transactionId: txIdStr } : {}),
          ...(tx.serviceName && !existing.serviceName ? { serviceName: tx.serviceName } : {}),
          ...(tx.providerName && !existing.providerName ? { providerName: tx.providerName } : {}),
          ...(tx.productName && !existing.productName ? { productName: tx.productName } : {}),
          ...(tx.orderDate && !existing.orderDate ? { orderDate: tx.orderDate } : {}),
          ...(nextCodeEncrypted ? { codeEncrypted: nextCodeEncrypted } : {}),
        })
        .where(
          and(
            eq(rupaySyncProposals.workspaceId, ctx.workspaceId),
            eq(rupaySyncProposals.id, existing.id),
            eq(rupaySyncProposals.proposalStatus, 'pending'),
          ),
        );

      updated++;
      continue;
    }

    const newId = crypto.randomUUID();
    const codeEncrypted = trimmedCode ? encryptCode(trimmedCode, newId) : null;

    const insertedRows = await ctx.db
      .insert(rupaySyncProposals)
      .values({
        id: newId,
        workspaceId: ctx.workspaceId,
        portalAccountId,
        bookingId,
        transactionId: txIdStr,
        serviceName: tx.serviceName,
        providerName: tx.providerName,
        productName: tx.productName,
        orderDate: tx.orderDate,
        rawStatus: tx.rawStatus,
        codeEncrypted,
        proposalStatus: 'pending',
        fetchedAt: now,
      })
      .onConflictDoNothing({
        target: [
          rupaySyncProposals.workspaceId,
          rupaySyncProposals.portalAccountId,
          rupaySyncProposals.bookingId,
        ],
      })
      .returning({ id: rupaySyncProposals.id });

    if (insertedRows.length > 0) {
      inserted++;
    } else {
      skipped++;
    }
  }

  return { inserted, updated, skipped };
}

/**
 * Lists pending RuPay sync proposals for the workspace (optionally filtered to
 * one portal account). Never decrypts stored voucher codes.
 */
export async function listPendingRupaySyncProposals(
  ctx: Ctx,
  portalAccountId?: string | null,
): Promise<PendingRupaySyncProposal[]> {
  const conditions = [
    eq(rupaySyncProposals.workspaceId, ctx.workspaceId),
    eq(rupaySyncProposals.proposalStatus, 'pending'),
  ];
  if (portalAccountId) {
    conditions.push(eq(rupaySyncProposals.portalAccountId, portalAccountId));
  }

  const rows = await ctx.db
    .select({
      id: rupaySyncProposals.id,
      portalAccountId: rupaySyncProposals.portalAccountId,
      portalAccountLabel: portalAccounts.label,
      bookingId: rupaySyncProposals.bookingId,
      transactionId: rupaySyncProposals.transactionId,
      serviceName: rupaySyncProposals.serviceName,
      providerName: rupaySyncProposals.providerName,
      productName: rupaySyncProposals.productName,
      orderDate: rupaySyncProposals.orderDate,
      rawStatus: rupaySyncProposals.rawStatus,
      codeEncrypted: rupaySyncProposals.codeEncrypted,
      proposalStatus: rupaySyncProposals.proposalStatus,
      fetchedAt: rupaySyncProposals.fetchedAt,
    })
    .from(rupaySyncProposals)
    .innerJoin(
      portalAccounts,
      and(
        eq(portalAccounts.workspaceId, ctx.workspaceId),
        eq(portalAccounts.id, rupaySyncProposals.portalAccountId),
      ),
    )
    .where(and(...conditions))
    .orderBy(desc(rupaySyncProposals.orderDate), desc(rupaySyncProposals.fetchedAt));

  return rows.map((row) => {
    const hasCouponCode = Boolean(row.codeEncrypted);
    return {
      id: row.id,
      portalAccountId: row.portalAccountId,
      portalAccountLabel: row.portalAccountLabel,
      bookingId: row.bookingId,
      transactionId: row.transactionId,
      serviceName: row.serviceName,
      providerName: row.providerName,
      productName: row.productName,
      orderDate: row.orderDate,
      rawStatus: row.rawStatus,
      hasCouponCode,
      maskedCouponCode: hasCouponCode ? '••••' : null,
      proposalStatus: row.proposalStatus as RupayProposalStatus,
      fetchedAt: row.fetchedAt,
    };
  });
}

async function resolveProposals(
  ctx: Ctx,
  proposalIds: string[],
  nextStatus: 'merged' | 'dismissed',
): Promise<{ updated: number }> {
  const cleanIds = [...new Set(proposalIds.map((id) => id.trim()).filter(Boolean))];
  if (cleanIds.length === 0) return { updated: 0 };

  const updatedRows = await ctx.db
    .update(rupaySyncProposals)
    .set({
      proposalStatus: nextStatus,
      resolvedAt: new Date(),
    })
    .where(
      and(
        eq(rupaySyncProposals.workspaceId, ctx.workspaceId),
        inArray(rupaySyncProposals.id, cleanIds),
        eq(rupaySyncProposals.proposalStatus, 'pending'),
      ),
    )
    .returning({ id: rupaySyncProposals.id });

  return { updated: updatedRows.length };
}

/** Workspace-scoped dismiss of pending proposals. */
export async function dismissRupaySyncProposals(
  ctx: Ctx,
  proposalIds: string[],
): Promise<{ updated: number }> {
  return resolveProposals(ctx, proposalIds, 'dismissed');
}

/** Workspace-scoped mark pending proposals as merged. */
export async function markRupaySyncProposalsMerged(
  ctx: Ctx,
  proposalIds: string[],
): Promise<{ updated: number }> {
  return resolveProposals(ctx, proposalIds, 'merged');
}
