import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { benefitInstances, cardTables, catalogTables, workspaces } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { encryptCode } from '@/lib/crypto';
import { listCouponItems, listUnusedCoupons } from './wallet';

const { benefitValueOverrides, cardBenefitOverrides, cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefitOptions, benefits } = catalogTables;

let db: Ctx['db'];
let close: () => Promise<void>;
let A: Ctx;
let B: Ctx;
let typeId: string;
let cardA: string;
let cardB: string;
let shopVer: { benefitId: string; versionId: string };
let foodVer: { benefitId: string; versionId: string };
let n = 0;

let idSoonest: string;
let idLater: string;
let idNoExpiry: string;
let idNoCode: string;
let idWorkspaceB: string;

const prevKey = process.env.VOUCHER_ENCRYPTION_KEY;

async function mkVersion(
  benefitType: string,
  provider: string | null,
  exactBenefit: string,
  value: string,
) {
  const [b] = await db.insert(benefits).values({ bankCardTypeId: typeId }).returning();
  const [v] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId: b.id,
      benefitType,
      benefitProvider: provider,
      exactBenefit,
      frequency: 'Quarterly',
      defaultCashValue: value,
      effectiveFrom: '2026-01-01',
    })
    .returning();
  return { benefitId: b.id, versionId: v.id };
}

async function mkInstance(opts: {
  ws: Ctx;
  cardId: string;
  ver?: { benefitId: string; versionId: string };
  overrideId?: string;
  chosenOptionId?: string;
  cashValue?: string;
  status?: string;
  soldFor?: string | null;
  expiryDate?: string | null;
  archived?: boolean;
  plainCode?: string | null;
}) {
  n += 1;
  const id = randomUUID();
  const codeEncrypted = opts.plainCode != null ? encryptCode(opts.plainCode, id) : null;

  await db.insert(benefitInstances).values({
    id,
    workspaceId: opts.ws.workspaceId,
    cardId: opts.cardId,
    bankCardTypeId: typeId,
    benefitId: opts.ver?.benefitId,
    generatedFromVersion: opts.ver?.versionId,
    overrideId: opts.overrideId,
    chosenOptionId: opts.chosenOptionId,
    cashValue: opts.cashValue,
    periodStart: '2026-07-01',
    periodEnd: '2026-09-30',
    periodLabel: '2026-Q3',
    orderDeadline: '2026-09-30',
    instanceNumber: n,
    orderStatus: opts.status ?? 'Coupon Received',
    soldFor: opts.soldFor ?? null,
    expiryDate: opts.expiryDate ?? null,
    archived: opts.archived ?? false,
    codeEncrypted,
  });
  return id;
}

beforeAll(async () => {
  process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'WS-A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'WS-B' }).returning();
  A = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2026-07-10' };
  B = { userId: randomUUID(), workspaceId: wb.id, role: 'admin', db, today: '2026-07-10' };

  const [t] = await db.insert(bankCardTypes).values({ displayName: 'Test Select' }).returning();
  typeId = t.id;
  shopVer = await mkVersion('Shopping', 'Reliance Digital', 'Reliance Digital ₹500', '500.00');
  foodVer = await mkVersion('Food', 'Zomato', 'Zomato Gold Voucher', '250.00');

  const [hA] = await db
    .insert(cardHolders)
    .values({ workspaceId: A.workspaceId, name: 'Alice' })
    .returning();
  const [hB] = await db
    .insert(cardHolders)
    .values({ workspaceId: B.workspaceId, name: 'Bob' })
    .returning();
  const [cA] = await db
    .insert(cards)
    .values({
      workspaceId: A.workspaceId,
      holderId: hA.id,
      bankCardTypeId: typeId,
      displayName: 'Alice Card',
      lastDigits: '1111',
      trackingFrom: '2026-01-01',
    })
    .returning();
  const [cB] = await db
    .insert(cards)
    .values({
      workspaceId: B.workspaceId,
      holderId: hB.id,
      bankCardTypeId: typeId,
      displayName: 'Bob Card',
      lastDigits: '9999',
      trackingFrom: '2026-01-01',
    })
    .returning();
  cardA = cA.id;
  cardB = cB.id;

  idSoonest = await mkInstance({
    ws: A,
    cardId: cardA,
    ver: shopVer,
    expiryDate: '2026-07-15',
    plainCode: '6000123456789012 4321',
  });
  idLater = await mkInstance({
    ws: A,
    cardId: cardA,
    ver: foodVer,
    expiryDate: '2026-08-20',
    plainCode: 'ZOMATO-SINGLE-CODE',
  });
  idNoExpiry = await mkInstance({
    ws: A,
    cardId: cardA,
    ver: shopVer,
    expiryDate: null,
    plainCode: 'NO-EXP-CODE',
  });
  idNoCode = await mkInstance({
    ws: A,
    cardId: cardA,
    ver: foodVer,
    expiryDate: '2026-09-01',
    plainCode: null,
  });

  // Excluded in workspace A
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, status: 'Not Ordered' });
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, status: 'Ordered but Coupon not received' });
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, status: 'Coupon Redeemed' });
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, status: 'Skipped' });
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, status: 'Withdrawn' });
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, soldFor: '400.00' });
  await mkInstance({ ws: A, cardId: cardA, ver: shopVer, archived: true });

  // Tenant isolation row in workspace B
  idWorkspaceB = await mkInstance({
    ws: B,
    cardId: cardB,
    ver: shopVer,
    expiryDate: '2026-07-12',
    plainCode: 'SECRET-WS-B-CODE',
  });
});

afterAll(async () => {
  await close();
  if (prevKey === undefined) delete process.env.VOUCHER_ENCRYPTION_KEY;
  else process.env.VOUCHER_ENCRYPTION_KEY = prevKey;
});

describe('listUnusedCoupons', () => {
  it('returns only received, unsold, unarchived coupons for the workspace ordered by expiry', async () => {
    const res = await listUnusedCoupons(A);
    expect(res.map((r) => r.id)).toEqual([idSoonest, idLater, idNoCode, idNoExpiry]);
  });

  it('exposes hasCode without decrypting or returning plaintext/ciphertext', async () => {
    const res = await listUnusedCoupons(A);
    const soonest = res.find((r) => r.id === idSoonest)!;
    expect(soonest.merchant).toBe('Reliance Digital');
    expect(soonest.benefitType).toBe('Shopping');
    expect(soonest.value).toBe(500);
    expect(soonest.daysUntilExpiry).toBe(5);
    expect(soonest.hasCode).toBe(true);
    expect('code' in soonest).toBe(false);
    expect('codeEncrypted' in soonest).toBe(false);

    const noCode = res.find((r) => r.id === idNoCode)!;
    expect(noCode.hasCode).toBe(false);
  });

  it('enforces strict tenant isolation between workspaces', async () => {
    const resA = await listUnusedCoupons(A);
    const resB = await listUnusedCoupons(B);

    expect(resA.some((r) => r.id === idWorkspaceB)).toBe(false);
    expect(resB.map((r) => r.id)).toEqual([idWorkspaceB]);
  });

  it('flags couponExpired only for strictly past expiry dates relative to ctx.today', async () => {
    const atDefault = await listUnusedCoupons(A);
    expect(atDefault.find((r) => r.id === idSoonest)!.couponExpired).toBe(false);
    expect(atDefault.find((r) => r.id === idLater)!.couponExpired).toBe(false);
    expect(atDefault.find((r) => r.id === idNoExpiry)!.couponExpired).toBe(false);

    // Boundary: expiryDate === ctx.today is not expired (daysUntilExpiry === 0).
    const onExpiryDay = await listUnusedCoupons({ ...A, today: '2026-07-15' });
    const soonestToday = onExpiryDay.find((r) => r.id === idSoonest)!;
    expect(soonestToday.daysUntilExpiry).toBe(0);
    expect(soonestToday.couponExpired).toBe(false);
    expect(onExpiryDay.find((r) => r.id === idNoExpiry)!.couponExpired).toBe(false);

    // Strictly past: idSoonest (2026-07-15 < 2026-07-20) is expired; future & null remain false.
    const past = await listUnusedCoupons({ ...A, today: '2026-07-20' });
    const soonestPast = past.find((r) => r.id === idSoonest)!;
    expect(soonestPast.daysUntilExpiry).toBe(-5);
    expect(soonestPast.couponExpired).toBe(true);
    expect(past.find((r) => r.id === idLater)!.couponExpired).toBe(false);
    expect(past.find((r) => r.id === idNoExpiry)!.couponExpired).toBe(false);
  });

  it('drops coupon from wallet once marked redeemed', async () => {
    await db
      .update(benefitInstances)
      .set({ orderStatus: 'Coupon Redeemed' })
      .where(eq(benefitInstances.id, idNoExpiry));

    const after = await listUnusedCoupons(A);
    expect(after.some((r) => r.id === idNoExpiry)).toBe(false);
  });
});

describe('listCouponItems', () => {
  it('preserves the page fields, valuation, and ordering for the caller’s workspace', async () => {
    const [option] = await db
      .insert(benefitOptions)
      .values({
        versionId: foodVer.versionId,
        provider: ' Bistro ',
        offerName: 'Bistro gift card',
        cashValue: '300.00',
      })
      .returning();
    const [override] = await db
      .insert(cardBenefitOverrides)
      .values({
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        kind: 'add',
        benefitType: 'Travel',
        exactBenefit: 'Ride voucher',
        frequency: 'Quarterly',
        instanceCount: 1,
        defaultCashValue: '200.00',
      })
      .returning();
    await db.insert(benefitValueOverrides).values([
      { workspaceId: A.workspaceId, benefitName: 'Bistro gift card', customValue: '275.00' },
      { workspaceId: B.workspaceId, benefitName: 'Bistro gift card', customValue: '1.00' },
    ]);

    const chosenId = await mkInstance({
      ws: A,
      cardId: cardA,
      ver: foodVer,
      chosenOptionId: option.id,
      expiryDate: '2026-07-04',
    });
    const addedId = await mkInstance({
      ws: A,
      cardId: cardA,
      overrideId: override.id,
      cashValue: '125.00',
    });

    const items = await listCouponItems(A);
    const richItems = await listUnusedCoupons(A);
    expect(items).toEqual(richItems.map(({
      id, merchant, benefitName, benefitType, value, expiryDate, daysUntilExpiry, couponExpired, hasCode,
    }) => ({
      id, merchant, benefitName, benefitType, value, expiryDate, daysUntilExpiry, couponExpired, hasCode,
    })));
    expect(items[0]).toEqual({
      id: chosenId,
      merchant: 'Bistro',
      benefitName: 'Bistro gift card',
      benefitType: 'Food',
      value: 275,
      expiryDate: '2026-07-04',
      daysUntilExpiry: -6,
      couponExpired: true,
      hasCode: false,
    });
    expect(items.at(-1)).toEqual({
      id: addedId,
      merchant: 'Ride voucher',
      benefitName: 'Ride voucher',
      benefitType: 'Travel',
      value: 125,
      expiryDate: null,
      daysUntilExpiry: null,
      couponExpired: false,
      hasCode: false,
    });
    expect(items.slice(0, 4).map(({ id }) => id)).toEqual([chosenId, idSoonest, idLater, idNoCode]);
    expect((await listCouponItems(B)).map(({ id }) => id)).toEqual([idWorkspaceB]);
  });
});
