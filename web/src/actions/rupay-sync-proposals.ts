'use server';

import { and, eq, inArray } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { rupaySyncProposals } from '@/db/schema';
import {
  applyRupaySyncMerge,
  buildRupaySyncPreview,
  type RupaySyncMergeResult,
  type RupaySyncMergeSelection,
  type RupaySyncPreview,
  type RupayTransactionWithCode,
} from '@/domain/rupay-order-sync';
import {
  dismissRupaySyncProposals,
  listPendingRupaySyncProposals,
  markRupaySyncProposalsMerged,
  type PendingRupaySyncProposal,
} from '@/domain/rupay-sync-proposals';
import type { OrderStatus } from '@/domain/instances';
import { decryptCode } from '@/lib/crypto';
import { getCtx } from '@/lib/session';

export async function listPendingRupaySyncProposalsAction(
  portalAccountId?: string | null,
): Promise<PendingRupaySyncProposal[]> {
  const ctx = await getCtx();
  return listPendingRupaySyncProposals(ctx, portalAccountId);
}

export async function dismissRupaySyncProposalsAction(
  proposalIds: string[],
): Promise<{ updated: number }> {
  const ctx = await getCtx();
  const res = await dismissRupaySyncProposals(ctx, proposalIds);
  if (res.updated > 0) {
    revalidatePath('/accounts');
  }
  return res;
}

/**
 * Builds a diff preview directly from pending proposals stored in the database
 * (no RuPay session or cURL paste required). Never sends plaintext codes to
 * the client.
 */
export async function previewPendingRupaySyncProposalsAction(
  portalAccountId?: string | null,
): Promise<RupaySyncPreview> {
  const ctx = await getCtx();
  const pending = await listPendingRupaySyncProposals(ctx, portalAccountId);

  const transactions: RupayTransactionWithCode[] = pending.map((p) => ({
    transactionId: p.transactionId,
    bookingId: p.bookingId,
    serviceName: p.serviceName,
    providerName: p.providerName,
    productName: p.productName,
    orderDate: p.orderDate,
    rawStatus: p.rawStatus,
    statusKind: 'success',
    amount: null,
    // Keep plaintext code off the preview path; use sentinel mask only when present.
    couponCode: p.hasCouponCode ? 'STORED' : null,
  }));

  const preview = await buildRupaySyncPreview(ctx, transactions, portalAccountId);
  // Ensure masked code indicator never echoes the sentinel string.
  for (const row of preview.rows) {
    if (row.hasCouponCode) {
      row.maskedCouponCode = '••••';
    }
    if (row.changes.couponCode?.willSet) {
      row.changes.couponCode.masked = '••••';
    }
  }
  return preview;
}

export interface MergePendingProposalItem {
  bookingId: string;
  instanceId: string;
  chosenOptionId?: string | null;
  overwriteCode?: boolean;
}

/**
 * Merges user-approved pending proposals into `benefit_instances`.
 * Decrypts `code_encrypted` strictly server-side inside the merge call so
 * plaintext voucher codes never transit through the browser.
 */
export async function mergePendingRupaySyncProposalsAction(
  items: MergePendingProposalItem[],
): Promise<RupaySyncMergeResult> {
  const ctx = await getCtx();
  if (!items || items.length === 0) {
    return { applied: 0, codesImported: 0, skipped: 0, errors: [] };
  }

  const bookingIds = [...new Set(items.map((i) => i.bookingId.trim()).filter(Boolean))];
  const proposalRows = await ctx.db
    .select({
      id: rupaySyncProposals.id,
      portalAccountId: rupaySyncProposals.portalAccountId,
      bookingId: rupaySyncProposals.bookingId,
      orderDate: rupaySyncProposals.orderDate,
      codeEncrypted: rupaySyncProposals.codeEncrypted,
    })
    .from(rupaySyncProposals)
    .where(
      and(
        eq(rupaySyncProposals.workspaceId, ctx.workspaceId),
        eq(rupaySyncProposals.proposalStatus, 'pending'),
        inArray(rupaySyncProposals.bookingId, bookingIds),
      ),
    );

  const byBooking = new Map(proposalRows.map((p) => [p.bookingId, p]));
  const selections: RupaySyncMergeSelection[] = [];
  const mergedProposalIds: string[] = [];

  for (const item of items) {
    const proposal = byBooking.get(item.bookingId.trim());
    if (!proposal) continue;

    let plaintextCode: string | null = null;
    if (proposal.codeEncrypted) {
      try {
        plaintextCode = decryptCode(proposal.codeEncrypted, proposal.id);
      } catch {
        plaintextCode = null;
      }
    }

    const targetStatus: OrderStatus = plaintextCode
      ? 'Coupon Received'
      : 'Ordered but Coupon not received';

    selections.push({
      instanceId: item.instanceId,
      bookingId: proposal.bookingId,
      orderDate: proposal.orderDate,
      targetStatus,
      couponCode: plaintextCode,
      overwriteCode: item.overwriteCode,
      portalAccountId: proposal.portalAccountId,
      chosenOptionId: item.chosenOptionId ?? null,
    });
    mergedProposalIds.push(proposal.id);
  }

  const res = await applyRupaySyncMerge(ctx, selections);

  if (mergedProposalIds.length > 0 && res.errors.length === 0) {
    await markRupaySyncProposalsMerged(ctx, mergedProposalIds);
  } else if (res.applied > 0) {
    const failedInstanceIds = new Set(res.errors.map((e) => e.instanceId));
    const succeededProposalIds = selections
      .map((s, idx) => (!failedInstanceIds.has(s.instanceId) ? mergedProposalIds[idx] : null))
      .filter((id): id is string => Boolean(id));
    if (succeededProposalIds.length > 0) {
      await markRupaySyncProposalsMerged(ctx, succeededProposalIds);
    }
  }

  if (res.applied > 0) {
    revalidatePath('/');
    revalidatePath('/benefits');
    revalidatePath('/coupons');
    revalidatePath('/accounts');
  }

  return res;
}
