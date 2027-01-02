import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefits,
  cardHolders,
  cards,
  workspaces,
} from '@/db/schema';
import { NotFoundError, type Ctx } from '@/lib/context';
import { createTestDb } from '@/test/db';
import { ensureInstances } from './generation';
import {
  getInstance,
  recordSale,
  revealCode,
  setCode,
  setStatus,
  updateDetails,
} from './instances';

// Unmocked end-to-end test of the two-stage Benefit -> Coupon lifecycle
// against real PGlite + real AES-256-GCM encryption + real tenant isolation.

process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');

let db: Ctx['db'];
let close: () => Promise<void>;
let ctxA: Ctx;
let ctxB: Ctx;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'Lifecycle WS A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'Lifecycle WS B' }).returning();

  ctxA = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2027-01-02' };
  ctxB = { userId: randomUUID(), workspaceId: wb.id, role: 'admin', db, today: '2027-01-02' };

  const [bct] = await db
    .insert(bankCardTypes)
    .values({ displayName: 'HDFC RuPay Select E2E' })
    .returning();

  const freqs = [
    { frequency: 'Monthly', provider: 'Swiggy', exact: 'Swiggy Monthly Voucher', value: '150.00' },
    { frequency: 'Quarterly', provider: 'Reliance Digital', exact: 'RD Quarterly', value: '250.00' },
    { frequency: '6 months', provider: 'Amazon', exact: 'Amazon Half-Yearly', value: '500.00' },
    { frequency: 'Annual', provider: 'Cult.fit', exact: 'Cult Annual', value: '1000.00' },
  ] as const;

  for (const f of freqs) {
    const [b] = await db.insert(benefits).values({ bankCardTypeId: bct.id }).returning();
    await db.insert(benefitCatalogVersions).values({
      benefitId: b.id,
      benefitType: 'Lifestyle',
      benefitProvider: f.provider,
      exactBenefit: f.exact,
      frequency: f.frequency,
      defaultCashValue: f.value,
      effectiveFrom: '2027-01-01',
    });
  }

  const [holderA] = await db
    .insert(cardHolders)
    .values({ workspaceId: wa.id, name: 'Alice' })
    .returning();

  await db.insert(cards).values({
    workspaceId: wa.id,
    holderId: holderA.id,
    bankCardTypeId: bct.id,
    displayName: 'HDFC Select Primary',
    lastDigits: '4242',
    trackingFrom: '2027-01-01',
  });
});

afterAll(async () => {
  await close();
});

describe('benefit-to-coupon lifecycle end-to-end', () => {
  it('generates instances idempotently across frequencies, encrypts codes, enforces tenant isolation, and completes lifecycle', async () => {
    const first = await ensureInstances(ctxA, { kind: 'quarter', year: 2027, quarter: 1 });
    expect(first.inserted).toBe(4);

    // Re-running generation must never duplicate instances
    const second = await ensureInstances(ctxA, { kind: 'quarter', year: 2027, quarter: 1 });
    expect(second.inserted).toBe(0);

    const rows = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.workspaceId, ctxA.workspaceId));
    expect(rows).toHaveLength(4);

    const monthlyInst = rows.find((r) => r.periodLabel === 'Jan 2027') ?? rows[0];
    const secretCode = 'SWIGGY-E2E-7788-9900';

    // Stage 1: Order placed
    await setStatus(ctxA, { instanceId: monthlyInst.id, status: 'Ordered but Coupon not received' });
    await updateDetails(ctxA, {
      instanceId: monthlyInst.id,
      orderDate: '2027-01-02',
      rupayBookingId: 'RUPS-LIFE0001',
      expiryDate: '2027-06-30',
    });

    // Stage 2: Coupon received + encrypted at rest (code required before marking Coupon Received)
    await setCode(ctxA, { instanceId: monthlyInst.id, code: secretCode });
    await setStatus(ctxA, { instanceId: monthlyInst.id, status: 'Coupon Received' });

    const [rawRow] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, monthlyInst.id));
    expect(rawRow.codeEncrypted).toBeTruthy();
    expect(rawRow.codeEncrypted).not.toContain(secretCode);

    // Default read never exposes plaintext code
    const view = await getInstance(ctxA, monthlyInst.id);
    expect(view.hasCode).toBe(true);
    expect(JSON.stringify(view)).not.toContain(secretCode);

    // Tenant isolation: Workspace B cannot read or reveal Workspace A's coupon
    await expect(getInstance(ctxB, monthlyInst.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(revealCode(ctxB, monthlyInst.id)).rejects.toBeInstanceOf(NotFoundError);

    // Workspace A can explicitly reveal
    const revealed = await revealCode(ctxA, monthlyInst.id);
    expect(revealed?.code).toBe(secretCode);

    // Mark redeemed and record sale
    await setStatus(ctxA, { instanceId: monthlyInst.id, status: 'Coupon Redeemed' });
    const sold = await recordSale(ctxA, { instanceId: monthlyInst.id, soldFor: 120 });
    expect(sold.orderStatus).toBe('Coupon Redeemed');
    expect(sold.soldFor).toBe('120.00');
  });
});
