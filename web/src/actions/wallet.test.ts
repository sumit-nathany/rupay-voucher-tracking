import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { createTestDb } from '@/test/db';
import { benefitInstances, cardTables, catalogTables, workspaces } from '@/db/tables';
import type { Ctx, Database } from '@/lib/context';
import { encryptCode } from '@/lib/crypto';

const { cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;

let testDb: Database;
let closeDb: () => Promise<void>;
let workspaceA: string;
let workspaceB: string;
let currentCtx: Ctx;

let couponAValidId: string;
let couponAExpiredId: string;
let couponBId: string;

const prevKey = process.env.VOUCHER_ENCRYPTION_KEY;

vi.mock('@/lib/session', () => ({
  getCtx: vi.fn(() => Promise.resolve(currentCtx)),
  getCtxAndUser: vi.fn(() => Promise.resolve({ ctx: currentCtx, user: { id: currentCtx.userId } })),
  isSystemAdmin: vi.fn(() => Promise.resolve(false)),
}));

import { listUnusedCouponsAction, syncWoohooExpiriesAction } from './wallet';

describe('Wallet Server Actions', () => {
  beforeAll(async () => {
    process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const res = await createTestDb();
    testDb = res.db;
    closeDb = res.close;

    const [wa] = await testDb.insert(workspaces).values({ name: 'Alpha Wallet WS' }).returning();
    const [wb] = await testDb.insert(workspaces).values({ name: 'Beta Wallet WS' }).returning();
    workspaceA = wa.id;
    workspaceB = wb.id;

    const [cardType] = await testDb
      .insert(bankCardTypes)
      .values({ displayName: 'Test Wallet Select', active: true })
      .returning();
    const [benefit] = await testDb
      .insert(benefits)
      .values({ bankCardTypeId: cardType.id })
      .returning();
    const [version] = await testDb
      .insert(benefitCatalogVersions)
      .values({
        benefitId: benefit.id,
        benefitType: 'Shopping',
        benefitProvider: 'Reliance Digital',
        exactBenefit: 'Reliance Digital ₹500',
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
        displayName: 'Alice Card',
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
        displayName: 'Bob Card',
        lastDigits: '9999',
        trackingFrom: '2026-01-01',
      })
      .returning();

    couponAValidId = randomUUID();
    couponAExpiredId = randomUUID();
    couponBId = randomUUID();

    await testDb.insert(benefitInstances).values([
      {
        id: couponAValidId,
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
        orderStatus: 'Coupon Received',
        expiryDate: '2026-08-15',
        codeEncrypted: encryptCode('WS-A-VALID-CODE', couponAValidId),
      },
      {
        id: couponAExpiredId,
        workspaceId: workspaceA,
        cardId: cardA.id,
        bankCardTypeId: cardType.id,
        benefitId: benefit.id,
        generatedFromVersion: version.id,
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        periodLabel: '2026-Q3',
        orderDeadline: '2026-09-30',
        instanceNumber: 2,
        orderStatus: 'Coupon Received',
        expiryDate: '2026-07-01',
        codeEncrypted: encryptCode('WS-A-EXPIRED-CODE', couponAExpiredId),
      },
      {
        id: couponBId,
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
        orderStatus: 'Coupon Received',
        expiryDate: '2026-07-20',
        codeEncrypted: encryptCode('WS-B-SECRET-CODE', couponBId),
      },
    ]);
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

  it('enforces tenant isolation: workspace A cannot see workspace B coupons and vice versa', async () => {
    const resA = await listUnusedCouponsAction();
    expect(resA.map((c) => c.id)).toEqual([couponAExpiredId, couponAValidId]);
    expect(resA.some((c) => c.id === couponBId)).toBe(false);
    expect(resA.find((c) => c.id === couponAExpiredId)!.couponExpired).toBe(true);
    expect(resA.find((c) => c.id === couponAValidId)!.couponExpired).toBe(false);
    expect(JSON.stringify(resA)).not.toContain('WS-B-SECRET-CODE');
    expect(JSON.stringify(resA)).not.toContain('WS-A-VALID-CODE');

    // Switch caller context to workspace B
    currentCtx = {
      userId: randomUUID(),
      workspaceId: workspaceB,
      role: 'admin',
      db: testDb,
      today: '2026-07-10',
    };

    const resB = await listUnusedCouponsAction();
    expect(resB.map((c) => c.id)).toEqual([couponBId]);
    expect(resB.some((c) => c.id === couponAValidId || c.id === couponAExpiredId)).toBe(false);
    expect(resB[0].hasCode).toBe(true);
    expect(JSON.stringify(resB)).not.toContain('WS-B-SECRET-CODE');
  });

  it('syncWoohooExpiriesAction returns authRequired when pasted headers are incomplete', async () => {
    const res = await syncWoohooExpiriesAction({ rawCurl: "curl 'https://wallet.woohoo.in'" });
    expect(res.authRequired).toBe(true);
    expect(res.updated).toBe(0);
    expect(res.error).toContain('authorization');
  });
});
