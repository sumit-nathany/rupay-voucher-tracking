import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
  inboundEmailTables,
  workspaces,
} from '@/db/tables';
import { NotFoundError, type Ctx, type Database } from '@/lib/context';
import { decryptCode, encryptCode } from '@/lib/crypto';

const { portalAccounts } = automationTables;
const { cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;
const { inboundMailboxes, inboundMessageMatches, inboundMessages } = inboundEmailTables;

let testDb: Database;
let closeDb: () => Promise<void>;
let workspaceA: string;
let workspaceB: string;
let currentCtx: Ctx;

let portalAccountA: string;
let portalAccountB: string;
let instanceA: string;
let instanceB: string;
let mailboxBId: string;
let msgA1: string;
let msgA2: string;
let msgB1: string;

const prevKey = process.env.VOUCHER_ENCRYPTION_KEY;

const mockRevalidatePath = vi.fn();

vi.mock('@/lib/session', () => ({
  getCtx: vi.fn(() => Promise.resolve(currentCtx)),
  getCtxAndUser: vi.fn(() => Promise.resolve({ ctx: currentCtx, user: { id: currentCtx.userId } })),
  isSystemAdmin: vi.fn(() => Promise.resolve(false)),
}));

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

import {
  acceptInboundMatchAction,
  countPendingInboundReviewsAction,
  enableInboundMailboxAction,
  listInboundMailboxesAction,
  listInboundReviewItemsAction,
  rejectInboundMessageAction,
  revokeInboundMailboxAction,
  rotateInboundMailboxAction,
} from './inbound-email';

async function seedPendingReviewMessage(opts: {
  workspaceId: string;
  mailboxId: string;
  portalAccountId: string;
  instanceId: string;
  voucherCode: string;
  merchant: string;
  senderDomain: string;
}): Promise<string> {
  const messageId = randomUUID();
  const extractedEncrypted = encryptCode(
    JSON.stringify({
      parserId: 'test-parser',
      parserVersion: '1',
      kind: 'voucher_delivery',
      merchant: opts.merchant,
      voucherCode: opts.voucherCode,
      voucherPin: '4321',
      expiryDate: '2026-12-31',
    }),
    messageId,
  );

  await testDb.insert(inboundMessages).values({
    id: messageId,
    workspaceId: opts.workspaceId,
    mailboxId: opts.mailboxId,
    portalAccountId: opts.portalAccountId,
    providerEventId: `evt-${messageId}`,
    sourceMessageKey: `key-${messageId}`,
    receivedAt: new Date('2026-07-10T10:00:00Z'),
    senderDomain: opts.senderDomain,
    subjectRedacted: `Your ${opts.merchant} voucher`,
    parseState: 'parsed',
    parserId: 'test-parser',
    parserVersion: '1',
    extractedType: 'voucher_delivery',
    extractedEncrypted,
    reviewState: 'needs_review',
    reviewReason: 'low_confidence',
    retentionExpiresAt: new Date('2026-07-17T10:00:00Z'),
  });

  await testDb.insert(inboundMessageMatches).values({
    workspaceId: opts.workspaceId,
    messageId,
    instanceId: opts.instanceId,
    confidence: 'medium',
    matchReason: 'merchant_only',
    decision: 'candidate',
  });

  return messageId;
}

describe('Inbound Email Server Actions (tenant isolation)', () => {
  beforeAll(async () => {
    process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const res = await createTestDb();
    testDb = res.db;
    closeDb = res.close;

    const [wa] = await testDb.insert(workspaces).values({ name: 'Alpha Inbound WS' }).returning();
    const [wb] = await testDb.insert(workspaces).values({ name: 'Beta Inbound WS' }).returning();
    workspaceA = wa.id;
    workspaceB = wb.id;

    const [cardType] = await testDb
      .insert(bankCardTypes)
      .values({ displayName: 'Test Inbound RuPay', active: true })
      .returning();
    const [benefit] = await testDb
      .insert(benefits)
      .values({ bankCardTypeId: cardType.id })
      .returning();
    const [version] = await testDb
      .insert(benefitCatalogVersions)
      .values({
        benefitId: benefit.id,
        benefitType: 'Food & Dining',
        benefitProvider: 'Swiggy',
        exactBenefit: 'Swiggy ₹500',
        frequency: 'Quarterly',
        defaultCashValue: '500.00',
        effectiveFrom: '2026-01-01',
      })
      .returning();

    const [holderA] = await testDb
      .insert(cardHolders)
      .values({ workspaceId: workspaceA, name: 'Alice' })
      .returning();
    const [holderB] = await testDb
      .insert(cardHolders)
      .values({ workspaceId: workspaceB, name: 'Bob' })
      .returning();

    const [cardA] = await testDb
      .insert(cards)
      .values({
        workspaceId: workspaceA,
        holderId: holderA.id,
        bankCardTypeId: cardType.id,
        displayName: 'Alice RuPay',
        lastDigits: '1111',
        trackingFrom: '2026-01-01',
      })
      .returning();
    const [cardB] = await testDb
      .insert(cards)
      .values({
        workspaceId: workspaceB,
        holderId: holderB.id,
        bankCardTypeId: cardType.id,
        displayName: 'Bob RuPay',
        lastDigits: '9999',
        trackingFrom: '2026-01-01',
      })
      .returning();

    const [pa] = await testDb
      .insert(portalAccounts)
      .values({
        workspaceId: workspaceA,
        label: 'Alice Portal',
        credentialsEncrypted: 'enc-a',
        status: 'connected',
      })
      .returning();
    portalAccountA = pa.id;

    const [pb] = await testDb
      .insert(portalAccounts)
      .values({
        workspaceId: workspaceB,
        label: 'Bob Portal',
        credentialsEncrypted: 'enc-b',
        status: 'connected',
      })
      .returning();
    portalAccountB = pb.id;

    const [mbA] = await testDb
      .insert(inboundMailboxes)
      .values({
        workspaceId: workspaceA,
        portalAccountId: portalAccountA,
        aliasToken: 'ws-a-initial-token',
        status: 'active',
      })
      .returning();

    const [mbB] = await testDb
      .insert(inboundMailboxes)
      .values({
        workspaceId: workspaceB,
        portalAccountId: portalAccountB,
        aliasToken: 'ws-b-secret-token',
        status: 'active',
      })
      .returning();
    mailboxBId = mbB.id;

    instanceA = randomUUID();
    instanceB = randomUUID();
    await testDb.insert(benefitInstances).values([
      {
        id: instanceA,
        workspaceId: workspaceA,
        cardId: cardA.id,
        bankCardTypeId: cardType.id,
        benefitId: benefit.id,
        generatedFromVersion: version.id,
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        periodLabel: '2026-Q3',
        orderDeadline: '2026-09-30',
        instanceNumber: 1,
        orderStatus: 'Ordered but Coupon not received',
      },
      {
        id: instanceB,
        workspaceId: workspaceB,
        cardId: cardB.id,
        bankCardTypeId: cardType.id,
        benefitId: benefit.id,
        generatedFromVersion: version.id,
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        periodLabel: '2026-Q3',
        orderDeadline: '2026-09-30',
        instanceNumber: 1,
        orderStatus: 'Ordered but Coupon not received',
      },
    ]);

    msgA1 = await seedPendingReviewMessage({
      workspaceId: workspaceA,
      mailboxId: mbA.id,
      portalAccountId: portalAccountA,
      instanceId: instanceA,
      voucherCode: 'WS-A-VOUCHER-111',
      merchant: 'Swiggy',
      senderDomain: 'swiggy.in',
    });

    msgA2 = await seedPendingReviewMessage({
      workspaceId: workspaceA,
      mailboxId: mbA.id,
      portalAccountId: portalAccountA,
      instanceId: instanceA,
      voucherCode: 'WS-A-VOUCHER-222',
      merchant: 'Zomato',
      senderDomain: 'zomato.com',
    });

    msgB1 = await seedPendingReviewMessage({
      workspaceId: workspaceB,
      mailboxId: mbB.id,
      portalAccountId: portalAccountB,
      instanceId: instanceB,
      voucherCode: 'WS-B-SECRET-VOUCHER',
      merchant: 'Amazon',
      senderDomain: 'amazon.in',
    });
  });

  afterAll(async () => {
    await closeDb();
    if (prevKey === undefined) delete process.env.VOUCHER_ENCRYPTION_KEY;
    else process.env.VOUCHER_ENCRYPTION_KEY = prevKey;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    currentCtx = {
      userId: randomUUID(),
      workspaceId: workspaceA,
      role: 'admin',
      db: testDb,
      today: '2026-07-10',
    };
  });

  it('prevents workspace A from enabling, rotating, or revoking workspace B portal accounts', async () => {
    await expect(enableInboundMailboxAction(portalAccountB)).rejects.toThrow(NotFoundError);
    await expect(rotateInboundMailboxAction(portalAccountB)).rejects.toThrow(NotFoundError);
    await expect(revokeInboundMailboxAction(portalAccountB)).rejects.toThrow(NotFoundError);

    expect(mockRevalidatePath).not.toHaveBeenCalled();

    // Workspace B mailbox must remain active with its original token
    const [mbB] = await testDb
      .select()
      .from(inboundMailboxes)
      .where(eq(inboundMailboxes.id, mailboxBId));
    expect(mbB.status).toBe('active');
    expect(mbB.aliasToken).toBe('ws-b-secret-token');
  });

  it('lists only the caller workspace mailboxes and supports rotate/revoke/enable for own account', async () => {
    const initialA = await listInboundMailboxesAction();
    expect(initialA).toHaveLength(1);
    expect(initialA[0].portalAccountId).toBe(portalAccountA);
    expect(initialA[0].aliasToken).toBe('ws-a-initial-token');
    expect(JSON.stringify(initialA)).not.toContain('ws-b-secret-token');

    const rotated = await rotateInboundMailboxAction(portalAccountA);
    expect(rotated.portalAccountId).toBe(portalAccountA);
    expect(rotated.aliasToken).not.toBe('ws-a-initial-token');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/accounts');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/inbox');

    vi.clearAllMocks();
    const revoked = await revokeInboundMailboxAction(portalAccountA);
    expect(revoked).toEqual({ revoked: true });
    expect(mockRevalidatePath).toHaveBeenCalledWith('/accounts');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/inbox');
    expect(await listInboundMailboxesAction()).toHaveLength(0);

    vi.clearAllMocks();
    const reenabled = await enableInboundMailboxAction(portalAccountA);
    expect(reenabled.portalAccountId).toBe(portalAccountA);
    expect(reenabled.status).toBe('active');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/accounts');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/inbox');
  });

  it('isolates listInboundReviewItemsAction and countPendingInboundReviewsAction per workspace', async () => {
    const countA = await countPendingInboundReviewsAction();
    expect(countA).toBe(2);

    const itemsA = await listInboundReviewItemsAction();
    expect(itemsA.map((i) => i.id).sort()).toEqual([msgA1, msgA2].sort());
    expect(itemsA.some((i) => i.id === msgB1)).toBe(false);
    expect(JSON.stringify(itemsA)).not.toContain('Bob Portal');
    expect(JSON.stringify(itemsA)).not.toContain('WS-B-SECRET-VOUCHER');
    expect(JSON.stringify(itemsA)).not.toContain('WS-A-VOUCHER-111');

    // Switch caller context to workspace B
    currentCtx = {
      userId: randomUUID(),
      workspaceId: workspaceB,
      role: 'admin',
      db: testDb,
      today: '2026-07-10',
    };

    expect(await countPendingInboundReviewsAction()).toBe(1);
    const itemsB = await listInboundReviewItemsAction();
    expect(itemsB.map((i) => i.id)).toEqual([msgB1]);
    expect(itemsB[0].portalAccountLabel).toBe('Bob Portal');
    expect(JSON.stringify(itemsB)).not.toContain('WS-B-SECRET-VOUCHER');
  });

  it('blocks cross-tenant accept and reject on inbound messages and benefit instances', async () => {
    // WS A cannot reject WS B's message
    await expect(rejectInboundMessageAction({ messageId: msgB1 })).rejects.toThrow(NotFoundError);

    // WS A cannot accept WS B's message onto WS A's instance
    await expect(
      acceptInboundMatchAction({ messageId: msgB1, instanceId: instanceA }),
    ).rejects.toThrow(NotFoundError);

    // WS A cannot apply WS A's message onto WS B's instance
    await expect(
      acceptInboundMatchAction({ messageId: msgA1, instanceId: instanceB }),
    ).rejects.toThrow(NotFoundError);

    expect(mockRevalidatePath).not.toHaveBeenCalled();

    // Verify WS B's message and instance remain untouched
    const [msgBRow] = await testDb
      .select()
      .from(inboundMessages)
      .where(and(eq(inboundMessages.id, msgB1), eq(inboundMessages.workspaceId, workspaceB)));
    expect(msgBRow.reviewState).toBe('needs_review');
    expect(msgBRow.extractedEncrypted).not.toBeNull();

    const [instBRow] = await testDb
      .select()
      .from(benefitInstances)
      .where(and(eq(benefitInstances.id, instanceB), eq(benefitInstances.workspaceId, workspaceB)));
    expect(instBRow.orderStatus).toBe('Ordered but Coupon not received');
    expect(instBRow.codeEncrypted).toBeNull();
  });

  it('allows workspace A to accept and reject its own review items and revalidates routes', async () => {
    const acceptRes = await acceptInboundMatchAction({
      messageId: msgA1,
      instanceId: instanceA,
    });
    expect(acceptRes.applied).toBe(true);
    expect(acceptRes.fieldsChanged).toContain('codeEncrypted');
    expect(acceptRes.fieldsChanged).toContain('orderStatus');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/inbox');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/coupons');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/benefits');

    const [instARow] = await testDb
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instanceA));
    expect(instARow.orderStatus).toBe('Coupon Received');
    expect(instARow.codeEncrypted).not.toBeNull();
    expect(decryptCode(instARow.codeEncrypted!, instanceA)).toBe('WS-A-VOUCHER-111 4321');

    vi.clearAllMocks();
    const rejectRes = await rejectInboundMessageAction({ messageId: msgA2 });
    expect(rejectRes).toEqual({ rejected: true });
    expect(mockRevalidatePath).toHaveBeenCalledWith('/inbox');
    expect(await countPendingInboundReviewsAction()).toBe(0);
  });
});
