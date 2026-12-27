'use server';

import { eq } from 'drizzle-orm';
import { automationSettings, workspaces } from '@/db/schema';
import { getCtx, getCtxAndUser } from '@/lib/session';
import { getEmailClient, getEmailProviderStatus } from '@/lib/email-client';
import { getTelegramClient } from '@/lib/telegram-client';
import { getWhatsAppClient } from '@/lib/whatsapp-client';
import {
  buildExpiringSummaryEmail,
  computeDueReminders,
  computeExpiringVouchersSummary,
  createUnsubscribeToken,
  getWorkspaceNotificationSettings,
  listHolderNotificationPreferences,
  listRecentReminderLogs,
  updateHolderNotificationPreference,
  updateWorkspaceNotificationSettings,
  type DueReminderItem,
  type ExpiringVoucherSummaryItem,
  type ReminderChannel,
} from '@/domain/reminders';
import { revalidateRoutes } from './revalidation';

const CHANNELS_ENABLED: ReadonlySet<ReminderChannel> = new Set(['telegram', 'email']);

export async function getReminderSettingsOverviewAction() {
  const { ctx } = await getCtxAndUser();
  const [settings, holders, duePreview, recentLogs, autoRow] = await Promise.all([
    getWorkspaceNotificationSettings(ctx),
    listHolderNotificationPreferences(ctx),
    computeDueReminders(ctx, { ignoreMuted: true }),
    listRecentReminderLogs(ctx, 15),
    ctx.db
      .select({
        telegramChatId: automationSettings.telegramChatId,
        whatsappPhoneNumber: automationSettings.whatsappPhoneNumber,
      })
      .from(automationSettings)
      .where(eq(automationSettings.workspaceId, ctx.workspaceId))
      .limit(1)
      .then((r) => r[0] ?? null),
  ]);

  return {
    settings,
    holders,
    duePreviewCount: duePreview.length,
    recentLogs: recentLogs.map((l) => ({
      ...l,
      sentAt: l.sentAt ? l.sentAt.toISOString() : null,
    })),
    channels: {
      telegramConnected: Boolean(autoRow?.telegramChatId),
      // Future: WhatsApp channel (gated by CHANNELS_ENABLED until template approval)
      whatsappPhoneSet: CHANNELS_ENABLED.has('whatsapp') && Boolean(autoRow?.whatsappPhoneNumber),
      whatsappTemplateConfigured:
        CHANNELS_ENABLED.has('whatsapp') &&
        Boolean(
          process.env.WHATSAPP_REMINDER_TEMPLATE_NAME || process.env.TWILIO_REMINDER_CONTENT_SID,
        ),
      emailStatus: CHANNELS_ENABLED.has('email')
        ? getEmailProviderStatus()
        : { configured: false, provider: 'none', note: 'Email channel not yet integrated.' },
    },
  };
}

export async function updateWorkspaceNotificationSettingsAction(
  input: Parameters<typeof updateWorkspaceNotificationSettings>[1],
) {
  const ctx = await getCtx();
  const res = await updateWorkspaceNotificationSettings(ctx, input);
  revalidateRoutes('reminders');
  return res;
}

export async function updateHolderNotificationPreferenceAction(
  input: Parameters<typeof updateHolderNotificationPreference>[1],
) {
  const ctx = await getCtx();
  const res = await updateHolderNotificationPreference(ctx, input);
  revalidateRoutes('reminders');
  return res;
}

export async function sendTestReminderAction(): Promise<{
  ok: boolean;
  sentChannels: ReminderChannel[];
  errors: string[];
}> {
  const { ctx, user } = await getCtxAndUser();
  const [settings, due, ws, autoRow] = await Promise.all([
    getWorkspaceNotificationSettings(ctx),
    computeDueReminders(ctx, { ignoreMuted: true }),
    ctx.db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, ctx.workspaceId))
      .limit(1)
      .then((r) => r[0]),
    ctx.db
      .select({
        telegramChatId: automationSettings.telegramChatId,
        whatsappPhoneNumber: automationSettings.whatsappPhoneNumber,
      })
      .from(automationSettings)
      .where(eq(automationSettings.workspaceId, ctx.workspaceId))
      .limit(1)
      .then((r) => r[0] ?? null),
  ]);

  const workspaceName = ws?.name ?? 'Your Workspace';
  const sampleItems: DueReminderItem[] =
    due.length > 0
      ? due.slice(0, 5)
      : [
          {
            instanceId: '00000000-0000-0000-0000-000000000000',
            workspaceId: ctx.workspaceId,
            holderId: '00000000-0000-0000-0000-000000000000',
            holderName: 'Sample Holder',
            holderEmail: user.email ?? null,
            cardId: '00000000-0000-0000-0000-000000000000',
            cardLabel: 'Sample RuPay Card (•••• 0000)',
            benefitLabel: 'Sample Test Reminder Benefit',
            periodLabel: 'Current Period',
            orderStatus: 'Not Ordered',
            orderDeadline: ctx.today,
            expiryDate: null,
            orderDate: null,
            cashValue: 250,
            reminderType: 'order_lapse',
            daysBefore: 3,
            daysRemaining: 3,
            targetDate: ctx.today,
            offerKind: 'voucher',
          },
        ];

  const sentChannels: ReminderChannel[] = [];
  const errors: string[] = [];

  if (settings.telegramEnabled && autoRow?.telegramChatId) {
    const tgRes = await getTelegramClient().sendReminderDigest({
      chatId: autoRow.telegramChatId,
      workspaceName: `${workspaceName} (Test)`,
      items: sampleItems.map((i) => ({
        reminderType: i.reminderType,
        benefitLabel: i.benefitLabel,
        cardLabel: i.cardLabel,
        daysRemaining: i.daysRemaining,
        targetDate: i.targetDate,
      })),
    });
    if (tgRes.success) sentChannels.push('telegram');
    else if (tgRes.error) errors.push(`Telegram: ${tgRes.error}`);
  }

  if (settings.emailEnabled && user.email) {
    const expiringSummary = await computeExpiringVouchersSummary(ctx, 30);
    const emailItems: ExpiringVoucherSummaryItem[] =
      expiringSummary.length > 0
        ? expiringSummary
        : [
            {
              instanceId: '00000000-0000-0000-0000-000000000000',
              merchant: 'Sample Merchant',
              voucherName: 'Sample Test Voucher',
              expiryDate: ctx.today,
              daysRemaining: 3,
              cashValue: 250,
            },
          ];
    const token = await createUnsubscribeToken(ctx);
    const appBase = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
    const unsubscribeUrl = appBase ? `${appBase}/api/notifications/unsubscribe?token=${token}` : undefined;
    const couponsUrl = appBase ? `${appBase}/coupons` : undefined;
    const copy = buildExpiringSummaryEmail(`${workspaceName} (Test)`, emailItems, {
      couponsUrl,
      unsubscribeUrl,
    });
    const emailRes = await getEmailClient().sendDigest({
      to: [user.email],
      subject: copy.subject,
      text: copy.text,
      html: copy.html,
      unsubscribeUrl,
    });
    if (emailRes.success) sentChannels.push('email');
    else if (emailRes.error) errors.push(`Email: ${emailRes.error}`);
  }

  if (settings.whatsappEnabled && autoRow?.whatsappPhoneNumber) {
    const waRes = await getWhatsAppClient().sendTemplateDigest({
      to: autoRow.whatsappPhoneNumber,
      workspaceName: `${workspaceName} (Test)`,
      summaryText: `${sampleItems.length} sample benefit reminder(s).`,
    });
    if (waRes.success) sentChannels.push('whatsapp');
    else if (waRes.error) errors.push(`WhatsApp: ${waRes.error}`);
  }

  return {
    ok: errors.length === 0,
    sentChannels,
    errors,
  };
}
