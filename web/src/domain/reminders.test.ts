import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTestDb } from '@/test/db';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
  workspaces,
} from '@/db/tables';
import { encryptCode } from '@/lib/crypto';
import { AuthzError, NotFoundError, type Ctx } from '@/lib/context';
import {
  DEFAULT_DAYS_BEFORE,
  buildDigestCopy,
  buildExpiringSummaryEmail,
  computeDueReminders,
  createUnsubscribeToken,
  dispatchDueRemindersForWorkspace,
  evaluateInstanceReminders,
  redeemUnsubscribeToken,
  updateHolderNotificationPreference,
  updateWorkspaceNotificationSettings,
} from './reminders';

const { cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;
const { automationSettings, portalAccounts, portalOrderAttempts } = automationTables;

let db: Ctx['db'];
let close: () => Promise<void>;
let A: Ctx;
let B: Ctx;
let holderA: string;
let holderB: string;
let cardA: string;
let cardB: string;
let typeId: string;
let benefitId: string;
let versionId: string;

beforeAll(async () => {
  process.env.VOUCHER_ENCRYPTION_KEY = process.env.VOUCHER_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'Family Alpha' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'Family Beta' }).returning();
  A = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2026-06-24' };
  B = { userId: randomUUID(), workspaceId: wb.id, role: 'admin', db, today: '2026-06-24' };

  const [t] = await db.insert(bankCardTypes).values({ displayName: 'HDFC RuPay Select' }).returning();
  typeId = t.id;
  const [ben] = await db.insert(benefits).values({ bankCardTypeId: typeId }).returning();
  benefitId = ben.id;
  const [ver] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId,
      benefitType: 'Shopping',
      benefitProvider: 'BigBasket',
      exactBenefit: 'BigBasket Rs 250 Voucher',
      frequency: 'Quarterly',
      effectiveFrom: '2026-01-01',
    })
    .returning();
  versionId = ver.id;

  const [hA] = await db
    .insert(cardHolders)
    .values({ workspaceId: wa.id, name: 'Papa', email: 'papa@example.com' })
    .returning();
  const [hB] = await db
    .insert(cardHolders)
    .values({ workspaceId: wb.id, name: 'Bob', email: 'bob@example.com' })
    .returning();
  holderA = hA.id;
  holderB = hB.id;

  const [cA] = await db
    .insert(cards)
    .values({ workspaceId: wa.id, holderId: holderA, bankCardTypeId: typeId, displayName: 'HDFC Select', lastDigits: '1111' })
    .returning();
  const [cB] = await db
    .insert(cards)
    .values({ workspaceId: wb.id, holderId: holderB, bankCardTypeId: typeId, displayName: 'HDFC Select', lastDigits: '2222' })
    .returning();
  cardA = cA.id;
  cardB = cB.id;
});

afterAll(() => close());

describe('default expiry schedule', () => {
  it('honours custom reminder thresholds', () => {
    const row = {
      instanceId: 'custom', orderStatus: 'Coupon Received' as const, soldFor: null,
      orderDeadline: '2026-06-30', expiryDate: '2026-06-26', orderDate: '2026-06-01',
      portalRefusal: null, archived: false, cardActive: true, hasActiveAttempt: false,
    };
    expect(evaluateInstanceReminders(row, { daysBefore: [2], staleOrderDays: 7 }, '2026-06-24'))
      .toMatchObject([{ reminderType: 'expiry', daysBefore: 2 }]);
    expect(evaluateInstanceReminders(row, { daysBefore: [1], staleOrderDays: 7 }, '2026-06-24'))
      .toEqual([]);
  });
  it('defaults to 30, 15, 7, 3, and 1 days before expiry', () => {
    expect(DEFAULT_DAYS_BEFORE).toEqual([30, 15, 7, 3, 1]);
    for (const [offset, expiryDate] of [
      [30, '2026-07-24'],
      [15, '2026-07-09'],
      [7, '2026-07-01'],
      [3, '2026-06-27'],
      [1, '2026-06-25'],
    ] as const) {
      const hits = evaluateInstanceReminders(
        {
          instanceId: 'i-1',
          orderStatus: 'Coupon Received',
          soldFor: null,
          orderDeadline: '2026-06-30',
          expiryDate,
          orderDate: '2026-06-01',
          portalRefusal: null,
          archived: false,
          cardActive: true,
          hasActiveAttempt: false,
        },
        { daysBefore: [...DEFAULT_DAYS_BEFORE], staleOrderDays: 7 },
        '2026-06-24',
      );
      expect(hits).toEqual([
        { reminderType: 'expiry', daysBefore: offset, daysRemaining: offset, targetDate: expiryDate },
      ]);
    }
  });
});

describe('proactive reminders domain (A-01)', () => {
  it('detects order_lapse, expiry (soldFor NULL only), and stale_order while excluding skipped, sold, refused, in-flight, and past-expired', async () => {
    const orderDueId = randomUUID();
    const expiringId = randomUUID();
    const soldExpiringId = randomUUID();
    const staleId = randomUUID();
    const refusedId = randomUUID();
    const skippedId = randomUUID();
    const inFlightId = randomUUID();
    const pastExpiredId = randomUUID();
    const otherTenantId = randomUUID();

    const secretCode = 'SECRET-VOUCHER-9999';
    const bookingId = 'RUPS-SECRET-BOOKING-888';

    await db.insert(benefitInstances).values([
      // 1. Order lapse: due in 7 days -> HIT!
      {
        id: orderDueId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 1,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Not Ordered',
        orderDeadline: '2026-07-01', // 7 days from today 2026-06-24
      },
      // 2. Expiring coupon with soldFor = null, expires in 3 days -> HIT!
      {
        id: expiringId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 2,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Coupon Received',
        orderDeadline: '2026-07-01',
        expiryDate: '2026-06-27', // 3 days
        soldFor: null,
        codeEncrypted: encryptCode(secretCode, expiringId),
        rupayBookingId: bookingId,
      },
      // 3. Sold coupon (soldFor set!) -> MUST EXCLUDE!
      {
        id: soldExpiringId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 3,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Coupon Received',
        orderDeadline: '2026-07-01',
        expiryDate: '2026-06-27',
        soldFor: '200.00',
      },
      // 4. Stale order (>7 days open) -> HIT!
      {
        id: staleId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 4,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Ordered but Coupon not received',
        orderDate: '2026-06-10', // 14 days ago >= 7
        orderDeadline: '2026-07-01',
      },
      // 5. Refused on portal -> EXCLUDE order_lapse
      {
        id: refusedId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 5,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Not Ordered',
        orderDeadline: '2026-07-01',
        portalRefusal: 'benefit_unavailable',
      },
      // 6. Skipped -> EXCLUDE
      {
        id: skippedId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 6,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Skipped',
        orderDeadline: '2026-07-01',
      },
      // 7. In-flight automation attempt -> EXCLUDE
      {
        id: inFlightId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 7,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Not Ordered',
        orderDeadline: '2026-07-01',
      },
      // 8. Past-expired -> EXCLUDE
      {
        id: pastExpiredId,
        workspaceId: A.workspaceId,
        cardId: cardA,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 8,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Coupon Received',
        orderDeadline: '2026-07-01',
        expiryDate: '2026-06-20',
      },
      // 9. Tenant B row -> must not appear in A's computeDueReminders
      {
        id: otherTenantId,
        workspaceId: B.workspaceId,
        cardId: cardB,
        bankCardTypeId: typeId,
        benefitId,
        generatedFromVersion: versionId,
        instanceNumber: 1,
        periodStart: '2026-04-01',
        periodEnd: '2026-06-30',
        periodLabel: '2026-Q2',
        orderStatus: 'Not Ordered',
        orderDeadline: '2026-07-01',
      },
    ]);

    const [acct] = await db
      .insert(portalAccounts)
      .values({ workspaceId: A.workspaceId, label: 'Portal A', credentialsEncrypted: 'enc_stub' })
      .returning();

    await db.insert(portalOrderAttempts).values({
      workspaceId: A.workspaceId,
      instanceId: inFlightId,
      portalAccountId: acct.id,
      state: 'submitting',
    });

    const dueA = await computeDueReminders(A);
    const idsA = dueA.map((d) => d.instanceId).sort();
    expect(idsA).toEqual([expiringId, orderDueId, staleId].sort());

    const digest = buildDigestCopy('Family Alpha', dueA, 'https://app.test/unsub', 'https://app.test/benefits');
    expect(digest.text).not.toContain(secretCode);
    expect(digest.text).not.toContain(bookingId);
    expect(digest.html).not.toContain(secretCode);
    expect(digest.html).not.toContain(bookingId);

    // Double dispatch is idempotent via reminder_log unique constraint
    await db.insert(automationSettings).values({
      workspaceId: A.workspaceId,
      enabled: true,
      telegramChatId: '123456',
    });

    let sentTelegramCount = 0;
    let sentEmailCount = 0;
    const emailRecipients: string[][] = [];
    const senders = {
      telegram: {
        sendMessage: async () => ({ success: true }),
        sendMessageWithInlineKeyboard: async () => ({ success: true }),
        editMessageText: async () => ({ success: true }),
        answerCallbackQuery: async () => ({ success: true }),
        sendOtpPrompt: async () => ({ success: true }),
        sendBookingConfirmation: async () => ({ success: true }),
        sendOrderAttempt: async () => ({ success: true }),
        sendOrderFailure: async () => ({ success: true }),
        sendOrderFailureWithScreenshot: async () => ({ success: true }),
        sendReminderDigest: async () => {
          sentTelegramCount += 1;
          return { success: true };
        },
        sendVoucherAutoUpdated: async () => ({ success: true }),
        sendInboundReviewRequired: async () => ({ success: true }),
      },
      email: {
        provider: 'mock' as const,
        sendDigest: async (payload: { to: string[] }) => {
          sentEmailCount += 1;
          emailRecipients.push(payload.to);
          return { success: true, provider: 'mock' as const };
        },
      },
    };

    const firstRun = await dispatchDueRemindersForWorkspace(A, senders, {
      force: true,
      fallbackEmails: ['owner@example.com'],
    });
    expect(firstRun.sentCount).toBe(3);
    expect(sentTelegramCount).toBe(1);
    expect(sentEmailCount).toBe(1);
    expect(emailRecipients).toEqual([['owner@example.com']]);

    const secondRun = await dispatchDueRemindersForWorkspace(A, senders, { force: true });
    expect(secondRun.sentCount).toBe(0);
    expect(sentTelegramCount).toBe(1);
    expect(sentEmailCount).toBe(1);
  });

  it('formats daily expiring summary email with merchant, voucher, expiry, and no codes', () => {
    const copy = buildExpiringSummaryEmail(
      'Family Alpha',
      [
        {
          instanceId: 'i-1',
          merchant: 'Decathlon',
          voucherName: 'Decathlon ₹500 Voucher',
          expiryDate: '2026-06-27',
          daysRemaining: 3,
          cashValue: 500,
        },
      ],
      { couponsUrl: 'https://example.app/coupons' },
    );
    expect(copy.subject).toBe('RuPay Tracker: 1 voucher expiring soon');
    expect(copy.html).toContain('Decathlon');
    expect(copy.html).toContain('27 Jun 2026');
    expect(copy.html).toContain('3 days left');
    expect(copy.html).toContain('₹500');
    expect(copy.html).toContain('https://example.app/coupons');
    expect(copy.html).not.toContain('SECRET-VOUCHER');
    expect(copy.text).toContain('Decathlon');
  });

  it('enforces tenant isolation, admin role on workspace settings, and one-click unsubscribe tokens', async () => {
    await expect(
      updateWorkspaceNotificationSettings({ ...A, role: 'member' }, { muted: true }),
    ).rejects.toBeInstanceOf(AuthzError);

    await expect(
      updateHolderNotificationPreference(B, { holderId: holderA, emailEnabled: false }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const raw = await createUnsubscribeToken(A);
    const redeemed = await redeemUnsubscribeToken(db, raw);
    expect(redeemed?.workspaceId).toBe(A.workspaceId);

    // One-time use only
    const reused = await redeemUnsubscribeToken(db, raw);
    expect(reused).toBeNull();
  });
});
