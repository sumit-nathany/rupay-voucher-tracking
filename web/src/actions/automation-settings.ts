'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import * as auto from '@/domain/automation';
import * as queueDomain from '@/domain/ordering-queue';
import { getTelegramClient } from '@/lib/telegram-client';
import { revalidateRoutes } from './revalidation';

export async function getAutomationDashboardAction(options?: { includeRules?: boolean }) {
  const ctx = await getCtx();
  // Run queue sync alongside independent reads first so getNextEligibleRunTime
  // observes freshly synced ordering_queue_items without racing.
  const [settings, accounts, mappings, rules, attempts, queue] = await Promise.all([
    auto.getAutomationSettings(ctx),
    auto.listPortalAccounts(ctx),
    auto.listPortalCardMappings(ctx),
    options?.includeRules === false ? [] : auto.listOrderingRules(ctx),
    auto.listAutomationAttempts(ctx, 30),
    queueDomain.listOrderingQueue(ctx),
  ]);
  const nextRunInfo = await auto.getNextEligibleRunTime(ctx.db, ctx.workspaceId);

  return {
    settings: {
      ...settings,
      workspaceId: ctx.workspaceId,
    },
    accounts,
    mappings,
    rules,
    attempts,
    nextRun: {
      eligibleNow: nextRunInfo.eligibleNow,
      nextRunAt: nextRunInfo.nextRunAt ? nextRunInfo.nextRunAt.toISOString() : null,
      accountLabel: nextRunInfo.accountLabel,
      eligibleAccounts:
        nextRunInfo.eligibleAccounts ??
        (nextRunInfo.accountLabel ? [{ id: '', label: nextRunInfo.accountLabel }] : []),
      reason: nextRunInfo.reason,
    },
    queue,
  };
}

const saveSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  whatsappPhoneNumber: z.string().optional().nullable(),
  telegramChatId: z.string().optional().nullable(),
});

export async function saveAutomationSettingsAction(input: z.infer<typeof saveSettingsSchema>) {
  const ctx = await getCtx();
  const parsed = saveSettingsSchema.parse(input);
  const result = await auto.saveAutomationSettings(ctx, parsed);
  revalidateRoutes('automation');
  return result;
}

export async function sendTestTelegramMessageAction(input?: { chatId?: string }) {
  const ctx = await getCtx();
  let chatId = input?.chatId?.trim();
  if (!chatId) {
    const settings = await auto.getAutomationSettings(ctx);
    chatId = settings.telegramChatId || undefined;
  }

  if (!chatId) {
    return { success: false, error: 'No Telegram Chat ID found. Please save your Telegram Chat ID or connect via the Telegram bot link first.' };
  }

  const tg = getTelegramClient();
  const res = await tg.sendMessage(
    chatId,
    `🎉 *RuPay Voucher Tracker*: Connection successful!\n\n` +
      `Your Telegram account is connected to your workspace. When an automated voucher order requires an OTP from your bank, you will receive the prompt directly in this chat. Just reply with the OTP to complete the booking.`,
  );

  return res;
}

export async function triggerManualOrderAction() {
  const ctx = await getCtx();
  await auto.requestManualAutomationRun(ctx);
  revalidateRoutes('automation');
  return { success: true };
}
