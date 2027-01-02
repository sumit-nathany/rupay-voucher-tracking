import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
  workspaces,
} from '@/db/tables';
import type { Database } from '@/lib/context';

const { cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;
const {
  automationSettings,
  portalAccounts,
  portalOrderAttempts,
  portalOrderOtpChallenges,
  portalOrderPreorderSessions,
} = automationTables;

let testDb: Database;
let closeDb: () => Promise<void>;

const mockTelegram = {
  sendMessage: vi.fn().mockResolvedValue({ success: true }),
  sendMessageWithInlineKeyboard: vi.fn().mockResolvedValue({ success: true }),
  editMessageText: vi.fn().mockResolvedValue({ success: true }),
  answerCallbackQuery: vi.fn().mockResolvedValue({ success: true }),
  sendReminderDigest: vi.fn().mockResolvedValue({ success: true }),
};

vi.mock('@/db', () => ({
  get db() {
    return testDb;
  },
}));

vi.mock('@/lib/telegram-client', () => ({
  getTelegramClient: () => mockTelegram,
}));

// Import route after mocks are configured
import { GET, POST } from './route';

describe('Telegram Webhook Route (/api/webhooks/telegram)', () => {
  beforeAll(async () => {
    const res = await createTestDb();
    testDb = res.db;
    closeDb = res.close;
  });

  afterAll(async () => {
    await closeDb();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles GET health check', async () => {
    const res = await GET();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.status).toBe('ok');
    expect(data.service).toBe('telegram-webhook');
  });

  it('links a workspace cleanly on /start <workspaceId>', async () => {
    const [ws] = await testDb.insert(workspaces).values({ name: 'Alpha Family' }).returning();

    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        message: {
          chat: { id: 111111 },
          text: `/start ${ws.id}`,
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(json.status).toBe('linked');
    expect(json.workspaceId).toBe(ws.id);
    expect(mockTelegram.sendMessage).toHaveBeenCalledWith(
      '111111',
      expect.stringContaining('Alpha Family'),
    );
  });

  it('prompts confirmation when /start attempts to link an already-linked workspace from another chat', async () => {
    const [ws] = await testDb.insert(workspaces).values({ name: 'Beta Family' }).returning();
    await testDb.insert(automationSettings).values({
      workspaceId: ws.id,
      enabled: true,
      telegramChatId: '111111',
    });

    // Another chat (222222) tries to /start with the same workspace
    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        message: {
          chat: { id: 222222 },
          text: `/start ${ws.id}`,
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(json.status).toBe('confirm_relink');
    expect(json.workspaceId).toBe(ws.id);
    expect(mockTelegram.sendMessageWithInlineKeyboard).toHaveBeenCalledWith(
      '222222',
      expect.stringContaining('already linked to another Telegram chat'),
      expect.arrayContaining([
        expect.arrayContaining([
          expect.objectContaining({ callbackData: `relink:${ws.id}` }),
          expect.objectContaining({ callbackData: 'cancel_relink' }),
        ]),
      ]),
    );
  });

  it('handles cancel_relink callback query and leaves existing binding intact', async () => {
    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        callback_query: {
          id: 'cb_cancel_1',
          data: 'cancel_relink',
          message: {
            chat: { id: 222222 },
            message_id: 888,
          },
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(json.status).toBe('relink_cancelled');
    expect(mockTelegram.answerCallbackQuery).toHaveBeenCalledWith('cb_cancel_1', 'Cancelled');
    expect(mockTelegram.editMessageText).toHaveBeenCalledWith(
      '222222',
      '888',
      expect.stringContaining('existing chat binding was kept unchanged'),
    );
  });

  it('handles relink:<workspaceId> callback query to confirm switch', async () => {
    const [ws] = await testDb.insert(workspaces).values({ name: 'Gamma Family' }).returning();
    await testDb.insert(automationSettings).values({
      workspaceId: ws.id,
      enabled: true,
      telegramChatId: '111111',
    });

    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        callback_query: {
          id: 'cb_relink_1',
          data: `relink:${ws.id}`,
          message: {
            chat: { id: 333333 },
            message_id: 999,
          },
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(json.status).toBe('relinked');
    expect(json.workspaceId).toBe(ws.id);
    expect(mockTelegram.answerCallbackQuery).toHaveBeenCalledWith('cb_relink_1', 'Chat re-linked!');
    expect(mockTelegram.editMessageText).toHaveBeenCalledWith(
      '333333',
      '999',
      expect.stringContaining('Re-linked to RuPay Tracker'),
    );
  });

  it('responds to /remind when chat is not linked to any workspace', async () => {
    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        message: {
          chat: { id: 999999 },
          text: '/remind',
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(json.status).toBe('not_linked');
    expect(mockTelegram.sendMessage).toHaveBeenCalledWith(
      '999999',
      expect.stringContaining('not linked to any RuPay Tracker workspace'),
    );
  });

  it('responds to /remind when chat is linked to a workspace', async () => {
    const [ws] = await testDb.insert(workspaces).values({ name: 'Delta Family' }).returning();
    await testDb.insert(automationSettings).values({
      workspaceId: ws.id,
      enabled: true,
      telegramChatId: '444444',
    });

    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        message: {
          chat: { id: 444444 },
          text: '/remind',
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(json.status).toBe('remind_sent');
    // Delta family has no benefits yet, so it sends the "no urgent deadlines" message
    expect(mockTelegram.sendMessage).toHaveBeenCalledWith(
      '444444',
      expect.stringContaining('No urgent deadlines'),
    );
  });

  it('extracts and records bank OTP code into pending challenge without logging it', async () => {
    const [ws] = await testDb.insert(workspaces).values({ name: 'Epsilon Family' }).returning();
    const [holder] = await testDb
      .insert(cardHolders)
      .values({ workspaceId: ws.id, name: 'Holder 1' })
      .returning();
    const [cardType] = await testDb
      .insert(bankCardTypes)
      .values({
        bankName: 'Test Bank',
        cardType: 'Select',
        displayName: 'Test Select',
        network: 'RuPay',
      })
      .returning();
    const [card] = await testDb
      .insert(cards)
      .values({
        workspaceId: ws.id,
        holderId: holder.id,
        bankCardTypeId: cardType.id,
        displayName: 'Card 1',
        lastDigits: '9999',
      })
      .returning();
    const [portalAcc] = await testDb
      .insert(portalAccounts)
      .values({
        workspaceId: ws.id,
        label: 'Account 1',
        credentialsEncrypted: 'mock-enc',
        phoneNumber: '9999999999',
        status: 'connected',
      })
      .returning();
    const [ben] = await testDb.insert(benefits).values({ bankCardTypeId: cardType.id }).returning();
    const [ver] = await testDb
      .insert(benefitCatalogVersions)
      .values({
        benefitId: ben.id,
        benefitType: 'Cab Services',
        benefitProvider: 'Uber',
        exactBenefit: 'Uber ₹250 Voucher',
        frequency: 'Quarterly',
        effectiveFrom: '2026-01-01',
      })
      .returning();
    const [inst] = await testDb
      .insert(benefitInstances)
      .values({
        workspaceId: ws.id,
        cardId: card.id,
        bankCardTypeId: cardType.id,
        benefitId: ben.id,
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        periodLabel: 'Q4 2026',
        orderDeadline: '2026-12-31',
        generatedFromVersion: ver.id,
      })
      .returning();
    const [attempt] = await testDb
      .insert(portalOrderAttempts)
      .values({
        workspaceId: ws.id,
        portalAccountId: portalAcc.id,
        instanceId: inst.id,
        state: 'submitting',
      })
      .returning();

    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 mins in future

    const [challenge] = await testDb
      .insert(portalOrderOtpChallenges)
      .values({
        attemptId: attempt.id,
        portalAccountId: portalAcc.id,
        telegramChatId: '555555',
        status: 'pending',
        expiresAt,
      })
      .returning();

    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        message: {
          chat: { id: 555555 },
          text: 'Your OTP is 482910 for transaction',
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.status).toBe('success');

    const [updated] = await testDb
      .select()
      .from(portalOrderOtpChallenges)
      .where(eq(portalOrderOtpChallenges.id, challenge.id));

    expect(updated.status).toBe('received');
    expect(updated.otpCode).toBe('482910');
    expect(mockTelegram.sendMessage).toHaveBeenCalledWith(
      '555555',
      expect.stringContaining('Received OTP'),
    );
  });

  it('shows merchant name and value on Change Benefit menu, adding category for generic offer labels', async () => {
    const [ws] = await testDb.insert(workspaces).values({ name: 'Zeta Family' }).returning();
    const [holder] = await testDb
      .insert(cardHolders)
      .values({ workspaceId: ws.id, name: 'Holder Z' })
      .returning();
    const [cardType] = await testDb
      .insert(bankCardTypes)
      .values({
        bankName: 'Zeta Bank',
        cardType: 'Select',
        displayName: 'Zeta Select',
        network: 'RuPay',
      })
      .returning();
    const [card] = await testDb
      .insert(cards)
      .values({
        workspaceId: ws.id,
        holderId: holder.id,
        bankCardTypeId: cardType.id,
        displayName: 'Card Z',
        lastDigits: '1234',
      })
      .returning();
    const [ben] = await testDb.insert(benefits).values({ bankCardTypeId: cardType.id }).returning();
    const [instCurrent] = await testDb
      .insert(benefitInstances)
      .values({
        workspaceId: ws.id,
        cardId: card.id,
        bankCardTypeId: cardType.id,
        benefitId: ben.id,
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        periodLabel: 'Q4 2026',
        orderDeadline: '2026-12-31',
      })
      .returning();

    const [session] = await testDb
      .insert(portalOrderPreorderSessions)
      .values({
        workspaceId: ws.id,
        instanceId: instCurrent.id,
        telegramChatId: '666666',
        status: 'pending',
        expiresAt: new Date(Date.now() + 90_000),
        metadata: {
          availableBenefits: [
            {
              instanceId: instCurrent.id,
              benefitType: 'OTT',
              benefitProvider: 'SonyLIV',
              exactBenefit: 'SonyLIV Annual Subscription',
              cashValue: '1499.00',
              optionCount: 1,
            },
            {
              instanceId: '00000000-0000-0000-0000-000000000002',
              benefitType: 'OTT',
              benefitProvider: 'Any one of 3 offers',
              exactBenefit: 'Choose from 3 OTT offers',
              cashValue: '250',
              optionCount: 3,
            },
            {
              instanceId: '00000000-0000-0000-0000-000000000003',
              benefitType: 'Wellness',
              benefitProvider: '',
              exactBenefit: 'Complimentary Spa Session',
              cashValue: '0.00',
              optionCount: 1,
            },
          ],
          availableBenefitIds: [
            instCurrent.id,
            '00000000-0000-0000-0000-000000000002',
            '00000000-0000-0000-0000-000000000003',
          ],
        },
      })
      .returning();

    const req = new NextRequest('http://localhost/api/webhooks/telegram', {
      method: 'POST',
      body: JSON.stringify({
        callback_query: {
          id: 'cb_bmenu_1',
          data: `preorder:bmenu:${session.id}`,
          message: {
            chat: { id: 666666 },
            message_id: 777,
          },
        },
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.status).toBe('bmenu_shown');
    expect(json.count).toBe(3);

    expect(mockTelegram.editMessageText).toHaveBeenCalledWith(
      '666666',
      '777',
      expect.stringContaining('Choose a Benefit for this Card'),
      [
        [
          {
            text: '🎬 SonyLIV (₹1499) • Current',
            callbackData: `preorder:bpick:${session.id}:0`,
          },
        ],
        [
          {
            text: '🎬 OTT · Any one of 3 offers (₹250)',
            callbackData: `preorder:bpick:${session.id}:1`,
          },
        ],
        [
          {
            text: '💆 Wellness · Complimentary Spa Session',
            callbackData: `preorder:bpick:${session.id}:2`,
          },
        ],
        [
          {
            text: '⬅️ Keep Current & Return',
            callbackData: `preorder:return:${session.id}`,
          },
        ],
      ],
    );
  });
});

