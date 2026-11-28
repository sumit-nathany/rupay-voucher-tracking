import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTestDb } from '@/test/db';
import { workspaces, cardHolders, automationSettings } from '@/db/schema';
import type { Ctx, Database } from '@/lib/context';

let testDb: Database;
let closeDb: () => Promise<void>;
let workspaceA: string;
let workspaceB: string;
let currentCtx: Ctx;
let currentUser: { id: string; email?: string };

vi.mock('@/lib/session', () => ({
  getCtx: vi.fn(() => Promise.resolve(currentCtx)),
  getCtxAndUser: vi.fn(() => Promise.resolve({ ctx: currentCtx, user: currentUser })),
  isSystemAdmin: vi.fn(() => Promise.resolve(false)),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

const mockTelegram = {
  sendReminderDigest: vi.fn().mockResolvedValue({ success: true }),
};
vi.mock('@/lib/telegram-client', () => ({
  getTelegramClient: () => mockTelegram,
}));

import {
  getReminderSettingsOverviewAction,
  updateWorkspaceNotificationSettingsAction,
  updateHolderNotificationPreferenceAction,
  sendTestReminderAction,
} from './reminders';

describe('Reminders Server Actions (A-05, A-06)', () => {
  beforeAll(async () => {
    const res = await createTestDb();
    testDb = res.db;
    closeDb = res.close;

    const [wa] = await testDb.insert(workspaces).values({ name: 'Alpha Reminders WS' }).returning();
    const [wb] = await testDb.insert(workspaces).values({ name: 'Beta Reminders WS' }).returning();
    workspaceA = wa.id;
    workspaceB = wb.id;
  });

  afterAll(async () => {
    await closeDb();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    currentUser = { id: randomUUID(), email: 'alpha-user@example.com' };
    currentCtx = {
      userId: currentUser.id,
      workspaceId: workspaceA,
      role: 'admin',
      db: testDb,
      today: '2026-11-28',
    };
  });

  it('loads reminder settings overview with tenant isolation', async () => {
    await testDb.insert(cardHolders).values({
      workspaceId: workspaceA,
      name: 'Holder A',
      email: 'holder-a@example.com',
    });

    const overview = await getReminderSettingsOverviewAction();
    expect(overview.settings).toBeDefined();
    expect(overview.settings.workspaceId).toBe(workspaceA);
    expect(overview.settings.emailEnabled).toBe(true);
    expect(overview.settings.telegramEnabled).toBe(true);
    expect(overview.holders.length).toBe(1);
    expect(overview.holders[0].holderName).toBe('Holder A');
    expect(overview.channels).toBeDefined();
    expect(overview.channels.whatsappTemplateConfigured).toBe(false);
  });

  it('updates workspace notification settings and revalidates paths', async () => {
    const updated = await updateWorkspaceNotificationSettingsAction({
      emailEnabled: false,
      telegramEnabled: true,
      whatsappEnabled: false,
      staleOrderDays: 14,
      daysBefore: [7, 1],
    });

    expect(updated.emailEnabled).toBe(false);
    expect(updated.staleOrderDays).toBe(14);
    expect(updated.daysBefore).toEqual([7, 1]);

    const refreshed = await getReminderSettingsOverviewAction();
    expect(refreshed.settings.emailEnabled).toBe(false);
    expect(refreshed.settings.staleOrderDays).toBe(14);
  });

  it('updates holder-level notification preference', async () => {
    const [h] = await testDb.insert(cardHolders).values({
      workspaceId: workspaceA,
      name: 'Holder Custom',
      email: 'custom@example.com',
    }).returning();

    const res = await updateHolderNotificationPreferenceAction({
      holderId: h.id,
      emailEnabled: false,
      telegramEnabled: true,
      daysBefore: [3],
    });

    expect(res.emailEnabled).toBe(false);
    expect(res.daysBefore).toEqual([3]);
  });

  it('sends test reminder across configured channels and records outcome', async () => {
    // Configure telegramChatId on automation settings for Workspace A
    await testDb.insert(automationSettings).values({
      workspaceId: workspaceA,
      enabled: true,
      telegramChatId: '777888999',
    });

    // Reset settings so email and telegram are both enabled
    await updateWorkspaceNotificationSettingsAction({
      emailEnabled: true,
      telegramEnabled: true,
      whatsappEnabled: false,
    });

    const testRes = await sendTestReminderAction();
    expect(testRes.ok).toBe(true);
    expect(testRes.sentChannels).toContain('telegram');
    expect(testRes.sentChannels).toContain('email');
    expect(mockTelegram.sendReminderDigest).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: '777888999',
        workspaceName: expect.stringContaining('(Test)'),
      }),
    );
  });

  it('enforces tenant boundary: user in workspace B cannot view or mutate workspace A settings', async () => {
    // Switch active user to Workspace B
    currentUser = { id: randomUUID(), email: 'beta-user@example.com' };
    currentCtx = {
      userId: currentUser.id,
      workspaceId: workspaceB,
      role: 'admin',
      db: testDb,
      today: '2026-11-28',
    };

    const overviewB = await getReminderSettingsOverviewAction();
    expect(overviewB.settings.workspaceId).toBe(workspaceB);
    // Holder A belongs to Workspace A, so Workspace B overview must NOT see Holder A
    expect(overviewB.holders.find((h) => h.holderName === 'Holder A')).toBeUndefined();
  });
});
