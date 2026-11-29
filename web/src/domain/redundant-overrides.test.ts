import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTestDb } from '@/test/db';
import { cardTables, catalogTables, workspaces } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { findRedundantAddOverrides, isFuzzyBenefitMatch } from './redundant-overrides';

const { cardBenefitOverrides, cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;

let db: Ctx['db'];
let close: () => Promise<void>;
let A: Ctx;
let B: Ctx;
let typeId: string;
let cardA: string;
let cardB: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'B' }).returning();
  A = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2026-07-10' };
  B = { userId: randomUUID(), workspaceId: wb.id, role: 'admin', db, today: '2026-07-10' };
  const [t] = await db.insert(bankCardTypes).values({ displayName: 'HDFC Select' }).returning();
  typeId = t.id;
  const [hA] = await db.insert(cardHolders).values({ workspaceId: wa.id, name: 'Papa' }).returning();
  const [hB] = await db.insert(cardHolders).values({ workspaceId: wb.id, name: 'Bob' }).returning();
  const [cA] = await db
    .insert(cards)
    .values({ workspaceId: wa.id, holderId: hA.id, bankCardTypeId: typeId, displayName: 'HDFC Select', lastDigits: '1234' })
    .returning();
  const [cB] = await db
    .insert(cards)
    .values({ workspaceId: wb.id, holderId: hB.id, bankCardTypeId: typeId, displayName: 'HDFC Select', lastDigits: '9999' })
    .returning();
  cardA = cA.id;
  cardB = cB.id;
});

afterAll(() => close());

describe('redundant add-override detection', () => {
  it('detects fuzzy matches with active catalog benefits while isolating tenants', async () => {
    expect(
      isFuzzyBenefitMatch(
        { benefitType: 'Cab', benefitProvider: 'Uber', exactBenefit: 'Uber Rs 100 Voucher' },
        { benefitType: 'Cab', benefitProvider: 'Uber', exactBenefit: 'Uber Voucher ₹100' },
      ),
    ).toBe(true);

    const [ben] = await db.insert(benefits).values({ bankCardTypeId: typeId }).returning();
    await db.insert(benefitCatalogVersions).values({
      benefitId: ben.id,
      benefitType: 'Shopping',
      benefitProvider: 'BigBasket',
      exactBenefit: 'BigBasket ₹250 Voucher',
      frequency: 'Quarterly',
      effectiveFrom: '2026-01-01',
    });

    await db.insert(cardBenefitOverrides).values([
      {
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        kind: 'add',
        active: true,
        benefitType: 'Shopping',
        benefitProvider: 'BigBasket',
        exactBenefit: 'Big Basket 250 Gift Card',
        frequency: 'Quarterly',
        instanceCount: 1,
      },
      {
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        kind: 'add',
        active: true,
        benefitType: 'Golf',
        benefitProvider: 'Truztee Golf',
        exactBenefit: 'Complimentary Golf Lesson',
        frequency: 'Annual',
        instanceCount: 1,
      },
      {
        workspaceId: B.workspaceId,
        cardId: cardB,
        bankCardTypeId: typeId,
        kind: 'add',
        active: true,
        benefitType: 'Shopping',
        benefitProvider: 'BigBasket',
        exactBenefit: 'BigBasket 250',
        frequency: 'Quarterly',
        instanceCount: 1,
      },
    ]);

    const matchesA = await findRedundantAddOverrides(A);
    expect(matchesA).toHaveLength(1);
    expect(matchesA[0].cardId).toBe(cardA);
    expect(matchesA[0].overrideLabel).toContain('Big Basket');
    expect(matchesA[0].matchedCatalogLabel).toContain('BigBasket');
  });
});
