'use server';

import { eq } from 'drizzle-orm';
import { automationSettings, workspaces } from '@/db/schema';
import { getCtx, getCtxAndUser } from '@/lib/session';
import { getEmailClient, getEmailProviderStatus } from '@/lib/email-client';
import { getTelegramClient } from '@/lib/telegram-client';
import { getWhatsAppClient } from '@/lib/whatsapp-client';
import {
  buildExpiringSummaryEmail,
  computeDailySummary,
  computeDueReminders,
  createUnsubscribeToken,
  getWorkspaceNotificationSettings,
  listHolderNotificationPreferences,
  listRecentReminderLogs,
  updateHolderNotificationPreference,
  updateWorkspaceNotificationSettings,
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
  const [settings, summary, ws, autoRow] = await Promise.all([
    getWorkspaceNotificationSettings(ctx),
    computeDailySummary(ctx, 30),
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
  const hasReal =
    summary.expiring.length > 0 ||
    summary.orderDeadlines.length > 0 ||
    summary.staleOrders.length > 0;
  const emailItems: ExpiringVoucherSummaryItem[] = hasReal
    ? summary.expiring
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
  const orderDeadlines = hasReal ? summary.orderDeadlines : [];
  const staleOrders = hasReal ? summary.staleOrders : [];
  const appBase = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  const couponsUrl = appBase ? `${appBase}/coupons` : undefined;
  const benefitsUrl = appBase ? `${appBase}/benefits?view=attention` : undefined;

  const sentChannels: ReminderChannel[] = [];
  const errors: string[] = [];

  if (settings.telegramEnabled && autoRow?.telegramChatId) {
    const tgItems = [
      ...emailItems.map((i) => ({
        reminderType: 'expiry' as const,
        benefitLabel: i.voucherName,
        merchant: i.merchant,
        cardLabel: '',
        daysRemaining: i.daysRemaining,
        targetDate: i.expiryDate,
      })),
      ...orderDeadlines.map((i) => ({
        reminderType: 'order_lapse' as const,
        benefitLabel: i.benefitName,
        merchant: i.merchant,
        cardLabel: '',
        daysRemaining: i.daysCount,
        targetDate: i.targetDate,
      })),
      ...staleOrders.map((i) => ({
        reminderType: 'stale_order' as const,
        benefitLabel: i.benefitName,
        merchant: i.merchant,
        cardLabel: '',
        daysRemaining: -i.daysCount,
        targetDate: i.targetDate,
      })),
    ];
    const tgRes = await getTelegramClient().sendReminderDigest({
      chatId: autoRow.telegramChatId,
      workspaceName: `${workspaceName} (Test)`,
      items: tgItems,
      dashboardUrl: couponsUrl,
    });
    if (tgRes.success) sentChannels.push('telegram');
    else if (tgRes.error) errors.push(`Telegram: ${tgRes.error}`);
  }

  if (settings.emailEnabled && user.email) {
    const token = await createUnsubscribeToken(ctx);
    const unsubscribeUrl = appBase ? `${appBase}/api/notifications/unsubscribe?token=${token}` : undefined;
    const copy = buildExpiringSummaryEmail(`${workspaceName} (Test)`, emailItems, {
      orderDeadlines,
      staleOrders,
      couponsUrl,
      benefitsUrl,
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
    const total = emailItems.length + orderDeadlines.length + staleOrders.length;
    const waRes = await getWhatsAppClient().sendTemplateDigest({
      to: autoRow.whatsappPhoneNumber,
      workspaceName: `${workspaceName} (Test)`,
      summaryText: `${total} sample benefit reminder(s).`,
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
