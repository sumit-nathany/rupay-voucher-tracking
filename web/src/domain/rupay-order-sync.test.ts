import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefits,
  cardHolders,
  cards,
  workspaces,
} from '@/db/schema';
import { createTestDb } from '@/test/db';
import { decryptCode } from '@/lib/crypto';
import type { Ctx } from '@/lib/context';
import {
  applyRupaySyncMerge,
  buildRupaySyncPreview,
  extractCouponCodeFromDetail,
  normalizeRupayTransactionRow,
  parseRupaySyncAuth,
} from './rupay-order-sync';

describe('rupay-order-sync helpers', () => {
  it('parses a pasted POST cURL command and rejects OPTIONS preflight', () => {
    const optionsCurl = `curl --url 'https://apirupayselect.truztee.com/api/Select/getUserCards' -X 'OPTIONS'`;
    expect(() => parseRupaySyncAuth({ rawCurl: optionsCurl })).toThrow(/OPTIONS/);

    const postCurl = `curl --url 'https://apirupayselect.truztee.com/api/Select/getUserTransactions' \\
      -b 'foo=bar; jwt=eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbklkIjoiMTIzNDUifQ.sig' \\
      -H 'sessionid: -1700000000' \\
      --data-raw '{"userid":12345}'`;
    expect(parseRupaySyncAuth({ rawCurl: postCurl })).toEqual({
      jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbklkIjoiMTIzNDUifQ.sig',
      sessionId: '-1700000000',
      userId: 12345,
    });
  });

  it('normalizes RuPay transaction rows and extracts coupon codes', () => {
    const row = normalizeRupayTransactionRow({
      id: 987,
      orderid: 'RUPS-11112222',
      servicename: 'Food Delivery',
      spname: 'Swiggy One',
      productname: '3 Month Membership',
      cdate: '2027-01-02T06:00:00Z',
      order_status: 'Success',
      tamount: 2,
    });
    expect(row).toEqual({
      transactionId: 987,
      bookingId: 'RUPS-11112222',
      serviceName: 'Food Delivery',
      providerName: 'Swiggy One',
      productName: '3 Month Membership',
      orderDate: '2027-01-02',
      rawStatus: 'Success',
      statusKind: 'success',
      amount: 2,
    });
    expect(extractCouponCodeFromDetail({ ccode: ' TEST-CODE-1234 ' })).toBe('TEST-CODE-1234');
  });
});

describe('rupay-order-sync preview & merge (tenant isolation)', () => {
  beforeEach(() => {
    process.env.VOUCHER_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });

  async function seedInstance(
    db: Ctx['db'],
    workspaceId: string,
    opts: { holderName: string; cardName: string; lastDigits: string; provider: string; status?: string },
  ) {
    await db.insert(workspaces).values({ id: workspaceId, name: workspaceId }).onConflictDoNothing();
    const [holder] = await db
      .insert(cardHolders)
      .values({ workspaceId, name: opts.holderName })
      .returning();
    const [bct] = await db
      .insert(bankCardTypes)
      .values({ displayName: `RuPay Type ${opts.cardName} ${workspaceId}` })
      .returning();
    const [card] = await db
      .insert(cards)
      .values({
        workspaceId,
        holderId: holder.id,
        bankCardTypeId: bct.id,
        displayName: opts.cardName,
        lastDigits: opts.lastDigits,
      })
      .returning();
    const [ben] = await db
      .insert(benefits)
      .values({ bankCardTypeId: bct.id })
      .returning();
    const [ver] = await db
      .insert(benefitCatalogVersions)
      .values({
        benefitId: ben.id,
        benefitType: 'Food Delivery',
        benefitProvider: opts.provider,
        exactBenefit: '3 Month Membership',
        frequency: 'Quarterly',
        instanceCount: 1,
        effectiveFrom: '2026-01-01',
      })
      .returning();
    const [inst] = await db
      .insert(benefitInstances)
      .values({
        workspaceId,
        cardId: card.id,
        bankCardTypeId: bct.id,
        benefitId: ben.id,
        generatedFromVersion: ver.id,
        periodStart: '2027-01-01',
        periodEnd: '2027-03-31',
        periodLabel: '2027-Q1',
        orderStatus: opts.status ?? 'Not Ordered',
        orderDeadline: '2027-03-31',
      })
      .returning();
    return inst;
  }

  it('matches within workspace, encrypts codes, and isolates tenants', async () => {
    const db = (await createTestDb()).db as unknown as Ctx['db'];
    const wsA = '00000000-0000-4000-8000-00000000000a';
    const wsB = '00000000-0000-4000-8000-00000000000b';

    const instA = await seedInstance(db, wsA, {
      holderName: 'Alice',
      cardName: 'PNB Select',
      lastDigits: '1234',
      provider: 'Swiggy One',
    });
    const instB = await seedInstance(db, wsB, {
      holderName: 'Bob',
      cardName: 'PNB Select',
      lastDigits: '5678',
      provider: 'Swiggy One',
    });

    const ctxA: Ctx = { userId: 'u-a', workspaceId: wsA, role: 'admin', db, today: '2027-01-02' };

    const preview = await buildRupaySyncPreview(ctxA, [
      {
        transactionId: 101,
        bookingId: 'RUPS-AAAA0001',
        serviceName: 'Food Delivery',
        providerName: 'Swiggy One',
        productName: '3 Month Membership',
        orderDate: '2027-01-02',
        rawStatus: 'Success',
        statusKind: 'success',
        amount: 2,
        couponCode: 'SECRET-SWIGGY-99',
      },
      {
        transactionId: 102,
        bookingId: 'RUPS-FAIL0002',
        serviceName: 'Food Delivery',
        providerName: 'Swiggy One',
        productName: '3 Month Membership',
        orderDate: '2027-01-02',
        rawStatus: 'Failure',
        statusKind: 'failure',
        amount: 2,
        couponCode: null,
      },
    ]);

    expect(preview.counts.update).toBe(1);
    expect(preview.counts.ignored).toBe(1);
    expect(preview.rows[0].targetInstanceId).toBe(instA.id);
    expect(preview.rows[0].maskedCouponCode).toBe('••••Y-99');

    // Merge into A succeeds; attempting to merge into B's instance must fail
    const mergeRes = await applyRupaySyncMerge(ctxA, [
      {
        instanceId: instA.id,
        bookingId: 'RUPS-AAAA0001',
        orderDate: '2027-01-02',
        targetStatus: 'Coupon Received',
        couponCode: 'SECRET-SWIGGY-99',
      },
      {
        instanceId: instB.id,
        bookingId: 'RUPS-BBBB0002',
        orderDate: '2027-01-02',
        targetStatus: 'Coupon Received',
        couponCode: 'CROSS-TENANT',
      },
    ]);

    expect(mergeRes.applied).toBe(1);
    expect(mergeRes.codesImported).toBe(1);
    expect(mergeRes.errors).toHaveLength(1);

    const [updatedA] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instA.id));
    expect(updatedA.orderStatus).toBe('Coupon Received');
    expect(updatedA.rupayBookingId).toBe('RUPS-AAAA0001');
    expect(updatedA.codeEncrypted).toBeTruthy();
    expect(decryptCode(updatedA.codeEncrypted!, instA.id)).toBe('SECRET-SWIGGY-99');

    const [untouchedB] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instB.id));
    expect(untouchedB.orderStatus).toBe('Not Ordered');
    expect(untouchedB.rupayBookingId).toBeNull();
    expect(untouchedB.codeEncrypted).toBeNull();
  });
});
