import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  automationSettings,
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefits,
  cardHolders,
  cards,
  workspaceNotificationSettings,
  workspaces,
} from '@/db/schema';
import type { Ctx } from '@/lib/context';
import { encryptCode } from '@/lib/crypto';
import type { EmailClient } from '@/lib/email-client';
import { formatReminderDigestMarkdown, type TelegramClient } from '@/lib/telegram-client';
import { createTestDb } from '@/test/db';
import { dispatchDueRemindersForWorkspace } from './reminders';

// Unmocked end-to-end test of the reminder sweep across urgent states,
// cross-workspace isolation, secret redaction, and daily deduplication.

process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');

let db: Ctx['db'];
let close: () => Promise<void>;
let ctxA: Ctx;
let wsBId: string;

const SECRET_CODE_A = 'SECRET-VOUCHER-A-1111';
const SECRET_CODE_B = 'SECRET-VOUCHER-B-9999';

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'Sweep WS A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'Sweep WS B' }).returning();
  wsBId = wb.id;

  ctxA = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2027-01-10' };

  await db.insert(automationSettings).values([
    { workspaceId: wa.id, enabled: true, telegramChatId: '100001' },
    { workspaceId: wb.id, enabled: true, telegramChatId: '200002' },
  ]);

  await db.insert(workspaceNotificationSettings).values([
    {
      workspaceId: wa.id,
      emailEnabled: true,
      telegramEnabled: true,
      inAppEnabled: true,
      digestHourIst: 9,
      daysBefore: [30, 15, 7, 3, 1],
      staleOrderDays: 7,
    },
    {
      workspaceId: wb.id,
      emailEnabled: true,
      telegramEnabled: true,
      inAppEnabled: true,
      digestHourIst: 9,
      daysBefore: [30, 15, 7, 3, 1],
      staleOrderDays: 7,
    },
  ]);

  const [bct] = await db
    .insert(bankCardTypes)
    .values({ displayName: 'PNB RuPay Select Sweep' })
    .returning();

  const [b] = await db.insert(benefits).values({ bankCardTypeId: bct.id }).returning();
  const [bv] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId: b.id,
      benefitType: 'Shopping',
      benefitProvider: 'Amazon',
      exactBenefit: 'Amazon Gift Card',
      frequency: 'Monthly',
      defaultCashValue: '250.00',
      effectiveFrom: '2026-01-01',
    })
    .returning();

  const [holderA] = await db
    .insert(cardHolders)
    .values({ workspaceId: wa.id, name: 'Alice' })
    .returning();
  const [holderB] = await db
    .insert(cardHolders)
    .values({ workspaceId: wb.id, name: 'BobOtherTenant' })
    .returning();

  const [cardA] = await db
    .insert(cards)
    .values({
      workspaceId: wa.id,
      holderId: holderA.id,
      bankCardTypeId: bct.id,
      displayName: 'Alice Card',
      lastDigits: '1111',
      trackingFrom: '2026-01-01',
    })
    .returning();
  const [cardB] = await db
    .insert(cards)
    .values({
      workspaceId: wb.id,
      holderId: holderB.id,
      bankCardTypeId: bct.id,
      displayName: 'Bob Secret Card',
      lastDigits: '9999',
      trackingFrom: '2026-01-01',
    })
    .returning();

  const expiringId = randomUUID();
  const otherWsId = randomUUID();

  await db.insert(benefitInstances).values([
    // 1. Order deadline approaching (3 days away)
    {
      id: randomUUID(),
      workspaceId: wa.id,
      cardId: cardA.id,
      bankCardTypeId: bct.id,
      benefitId: b.id,
      generatedFromVersion: bv.id,
      periodStart: '2027-01-01',
      periodEnd: '2027-01-13',
      periodLabel: 'Jan 2027',
      orderDeadline: '2027-01-13',
      orderStatus: 'Not Ordered',
      instanceNumber: 1,
    },
    // 2. Expiring voucher (3 days away, encrypted code must NEVER leak)
    {
      id: expiringId,
      workspaceId: wa.id,
      cardId: cardA.id,
      bankCardTypeId: bct.id,
      benefitId: b.id,
      generatedFromVersion: bv.id,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      periodLabel: 'Dec 2026',
      orderDeadline: '2026-12-31',
      orderStatus: 'Coupon Received',
      expiryDate: '2027-01-13',
      codeEncrypted: encryptCode(SECRET_CODE_A, expiringId),
      instanceNumber: 2,
    },
    // 3. Stale ordered-but-not-received (10 days old)
    {
      id: randomUUID(),
      workspaceId: wa.id,
      cardId: cardA.id,
      bankCardTypeId: bct.id,
      benefitId: b.id,
      generatedFromVersion: bv.id,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      periodLabel: 'Nov 2026',
      orderDeadline: '2026-11-30',
      orderStatus: 'Ordered but Coupon not received',
      orderDate: '2026-12-31',
      instanceNumber: 3,
    },
    // 4. Another workspace's expiring voucher (must NEVER appear in WS A digest)
    {
      id: otherWsId,
      workspaceId: wsBId,
      cardId: cardB.id,
      bankCardTypeId: bct.id,
      benefitId: b.id,
      generatedFromVersion: bv.id,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      periodLabel: 'Dec 2026',
      orderDeadline: '2026-12-31',
      orderStatus: 'Coupon Received',
      expiryDate: '2027-01-13',
      codeEncrypted: encryptCode(SECRET_CODE_B, otherWsId),
      instanceNumber: 4,
    },
  ]);
});

afterAll(async () => {
  await close();
});

describe('reminder sweep end-to-end', () => {
  it('dispatches digests with no secret or cross-workspace leakage and deduplicates repeat runs', async () => {
    const emailCalls: string[] = [];
    const telegramCalls: string[] = [];

    const senders = {
      email: {
        sendDigest: vi.fn(async (env: { subject: string; text: string; html: string }) => {
          emailCalls.push(`${env.subject}\n${env.text}\n${env.html}`);
          return { success: true };
        }),
      } as unknown as EmailClient,
      telegram: {
        sendReminderDigest: vi.fn(
          async (opts: Parameters<TelegramClient['sendReminderDigest']>[0]) => {
            telegramCalls.push(formatReminderDigestMarkdown(opts));
            return { success: true, messageId: 'tg-digest-1' };
          },
        ),
      } as unknown as TelegramClient,
    };

    const first = await dispatchDueRemindersForWorkspace(ctxA, senders, {
      force: true,
      fallbackEmails: ['alice@example.com'],
      appBaseUrl: 'https://cardperks.in',
    });

    expect(first.dueCount).toBeGreaterThanOrEqual(3);
    expect(first.sentCount).toBeGreaterThanOrEqual(1);
    expect(emailCalls.length).toBeGreaterThanOrEqual(1);
    expect(telegramCalls.length).toBeGreaterThanOrEqual(1);

    const allOutbound = [...emailCalls, ...telegramCalls].join('\n');
    expect(allOutbound).not.toContain(SECRET_CODE_A);
    expect(allOutbound).not.toContain(SECRET_CODE_B);
    expect(allOutbound).not.toContain('BobOtherTenant');
    expect(allOutbound).not.toContain('Bob Secret Card');

    // Repeat run on the same day must not send duplicate digests
    emailCalls.length = 0;
    telegramCalls.length = 0;
    const second = await dispatchDueRemindersForWorkspace(ctxA, senders, {
      force: true,
      fallbackEmails: ['alice@example.com'],
      appBaseUrl: 'https://cardperks.in',
    });
    expect(second.sentCount).toBe(0);
  });
});
