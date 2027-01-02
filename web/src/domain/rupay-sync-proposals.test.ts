import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { portalAccounts, rupaySyncProposals, workspaces } from '@/db/schema';
import type { Ctx, Database } from '@/lib/context';
import { decryptCode } from '@/lib/crypto';
import { createTestDb } from '@/test/db';
import type { RupayTransactionWithCode } from './rupay-order-sync';
import {
  dismissRupaySyncProposals,
  listPendingRupaySyncProposals,
  markRupaySyncProposalsMerged,
  upsertRupaySyncProposals,
} from './rupay-sync-proposals';

const TEST_KEY = Buffer.alloc(32, 0x5a).toString('base64');

describe('rupay-sync-proposals', () => {
  let db: Database;
  let close: () => Promise<void>;
  let prevKey: string | undefined;

  let wsAId: string;
  let wsBId: string;
  let acctAId: string;
  let acctBId: string;
  let ctxA: Ctx;
  let ctxB: Ctx;

  beforeAll(async () => {
    prevKey = process.env.VOUCHER_ENCRYPTION_KEY;
    process.env.VOUCHER_ENCRYPTION_KEY = TEST_KEY;

    const testDb = await createTestDb();
    db = testDb.db;
    close = testDb.close;

    const [wsA] = await db.insert(workspaces).values({ name: 'WS A' }).returning();
    const [wsB] = await db.insert(workspaces).values({ name: 'WS B' }).returning();
    wsAId = wsA.id;
    wsBId = wsB.id;

    const [acctA] = await db
      .insert(portalAccounts)
      .values({
        workspaceId: wsAId,
        label: 'Account A',
        credentialsEncrypted: 'enc-a',
      })
      .returning();
    const [acctB] = await db
      .insert(portalAccounts)
      .values({
        workspaceId: wsBId,
        label: 'Account B',
        credentialsEncrypted: 'enc-b',
      })
      .returning();
    acctAId = acctA.id;
    acctBId = acctB.id;

    ctxA = { userId: 'user-a', workspaceId: wsAId, role: 'admin', db, today: '2027-01-02' };
    ctxB = { userId: 'user-b', workspaceId: wsBId, role: 'admin', db, today: '2027-01-02' };
  });

  afterAll(async () => {
    if (prevKey === undefined) {
      delete process.env.VOUCHER_ENCRYPTION_KEY;
    } else {
      process.env.VOUCHER_ENCRYPTION_KEY = prevKey;
    }
    await close();
  });

  it('inserts success proposals, encrypts coupon code with row id, and skips non-success rows', async () => {
    const txs: RupayTransactionWithCode[] = [
      {
        transactionId: 1001,
        bookingId: 'RUPS-SYNCTEST-1',
        serviceName: 'OTT',
        providerName: 'Amazon Prime',
        productName: 'Prime 1 Year',
        orderDate: '2027-01-01',
        rawStatus: 'Success',
        statusKind: 'success',
        amount: 2,
        couponCode: 'SECRET-CODE-9876',
      },
      {
        transactionId: 1002,
        bookingId: 'RUPS-SYNCTEST-FAIL',
        serviceName: 'OTT',
        providerName: 'SonyLIV',
        productName: 'SonyLIV Annual',
        orderDate: '2027-01-01',
        rawStatus: 'Failure',
        statusKind: 'failure',
        amount: 2,
        couponCode: null,
      },
    ];

    const res = await upsertRupaySyncProposals(ctxA, acctAId, txs);
    expect(res).toEqual({ inserted: 1, updated: 0, skipped: 1 });

    // Stored encrypted, never plaintext.
    const [rawRow] = await db
      .select()
      .from(rupaySyncProposals)
      .where(
        and(
          eq(rupaySyncProposals.workspaceId, wsAId),
          eq(rupaySyncProposals.bookingId, 'RUPS-SYNCTEST-1'),
        ),
      );
    expect(rawRow).toBeDefined();
    expect(rawRow.codeEncrypted).toBeTruthy();
    expect(rawRow.codeEncrypted).not.toContain('SECRET-CODE-9876');
    expect(decryptCode(rawRow.codeEncrypted!, rawRow.id)).toBe('SECRET-CODE-9876');

    // List returns masked indicator only — never plaintext.
    const list = await listPendingRupaySyncProposals(ctxA, acctAId);
    expect(list).toHaveLength(1);
    expect(list[0].hasCouponCode).toBe(true);
    expect(list[0].maskedCouponCode).toBe('••••');
    expect(JSON.stringify(list)).not.toContain('SECRET-CODE-9876');
  });

  it('dedupes repeated syncs and fills missing codeEncrypted on pending rows', async () => {
    const initial: RupayTransactionWithCode[] = [
      {
        transactionId: 2001,
        bookingId: 'RUPS-DEDUPE-1',
        serviceName: 'Health',
        providerName: 'Thyrocare',
        productName: 'Aarogyam Basic',
        orderDate: '2027-01-02',
        rawStatus: 'Success',
        statusKind: 'success',
        amount: 2,
        couponCode: null,
      },
    ];

    const first = await upsertRupaySyncProposals(ctxA, acctAId, initial);
    expect(first).toEqual({ inserted: 1, updated: 0, skipped: 0 });

    const second = await upsertRupaySyncProposals(ctxA, acctAId, [
      { ...initial[0], couponCode: 'LATER-CODE-4321' },
    ]);
    expect(second).toEqual({ inserted: 0, updated: 1, skipped: 0 });

    const rows = await db
      .select()
      .from(rupaySyncProposals)
      .where(
        and(
          eq(rupaySyncProposals.workspaceId, wsAId),
          eq(rupaySyncProposals.bookingId, 'RUPS-DEDUPE-1'),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0].codeEncrypted).toBeTruthy();
    expect(decryptCode(rows[0].codeEncrypted!, rows[0].id)).toBe('LATER-CODE-4321');
  });

  it('never re-opens dismissed or merged proposals on subsequent syncs', async () => {
    const txDismiss: RupayTransactionWithCode = {
      transactionId: 3001,
      bookingId: 'RUPS-DISMISS-1',
      serviceName: 'Gym',
      providerName: 'Cult',
      productName: 'Cultpass',
      orderDate: '2027-01-02',
      rawStatus: 'Success',
      statusKind: 'success',
      amount: 2,
      couponCode: 'CODE-D',
    };
    const txMerge: RupayTransactionWithCode = {
      transactionId: 3002,
      bookingId: 'RUPS-MERGE-1',
      serviceName: 'Gym',
      providerName: 'Cult',
      productName: 'Cultpass 2',
      orderDate: '2027-01-02',
      rawStatus: 'Success',
      statusKind: 'success',
      amount: 2,
      couponCode: 'CODE-M',
    };

    await upsertRupaySyncProposals(ctxA, acctAId, [txDismiss, txMerge]);
    const pending = await listPendingRupaySyncProposals(ctxA, acctAId);
    const dRow = pending.find((r) => r.bookingId === 'RUPS-DISMISS-1')!;
    const mRow = pending.find((r) => r.bookingId === 'RUPS-MERGE-1')!;

    expect(await dismissRupaySyncProposals(ctxA, [dRow.id])).toEqual({ updated: 1 });
    expect(await markRupaySyncProposalsMerged(ctxA, [mRow.id])).toEqual({ updated: 1 });

    // Re-syncing those same booking IDs must skip both.
    const resync = await upsertRupaySyncProposals(ctxA, acctAId, [txDismiss, txMerge]);
    expect(resync).toEqual({ inserted: 0, updated: 0, skipped: 2 });

    const remaining = await listPendingRupaySyncProposals(ctxA, acctAId);
    expect(remaining.some((r) => r.id === dRow.id)).toBe(false);
    expect(remaining.some((r) => r.id === mRow.id)).toBe(false);
  });

  it('enforces strict tenant isolation across workspaces', async () => {
    const txB: RupayTransactionWithCode = {
      transactionId: 4001,
      bookingId: 'RUPS-WSB-1',
      serviceName: 'Spa',
      providerName: 'O2 Spa',
      productName: 'Therapy',
      orderDate: '2027-01-02',
      rawStatus: 'Success',
      statusKind: 'success',
      amount: 2,
      couponCode: 'WSB-SECRET',
    };

    // Workspace A cannot upsert into Workspace B's portal account.
    await expect(upsertRupaySyncProposals(ctxA, acctBId, [txB])).rejects.toThrow(
      /not found in this workspace/i,
    );

    // Workspace B creates its own proposal.
    expect(await upsertRupaySyncProposals(ctxB, acctBId, [txB])).toEqual({
      inserted: 1,
      updated: 0,
      skipped: 0,
    });

    const bList = await listPendingRupaySyncProposals(ctxB);
    expect(bList).toHaveLength(1);
    const bProposalId = bList[0].id;

    // Workspace A cannot read, dismiss, or merge Workspace B's proposal.
    const aList = await listPendingRupaySyncProposals(ctxA);
    expect(aList.some((r) => r.id === bProposalId)).toBe(false);

    const aFiltered = await listPendingRupaySyncProposals(ctxA, acctBId);
    expect(aFiltered).toHaveLength(0);

    expect(await dismissRupaySyncProposals(ctxA, [bProposalId])).toEqual({ updated: 0 });
    expect(await markRupaySyncProposalsMerged(ctxA, [bProposalId])).toEqual({ updated: 0 });

    // Workspace B's proposal is still pending.
    const bListAfter = await listPendingRupaySyncProposals(ctxB);
    expect(bListAfter).toHaveLength(1);
    expect(bListAfter[0].id).toBe(bProposalId);
  });
});
