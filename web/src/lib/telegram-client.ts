import fs from 'fs';
import path from 'path';

/**
 * Telegram Bot Client Service
 * 100% Free, unlimited, instantaneous messaging for OTP prompts and confirmations.
 */

export interface TelegramSendOtpOptions {
  chatId: string;
  cardName: string;
  cardLast4?: string;
  portalAccountLabel?: string;
  benefitName: string;
  provider?: string;
  category?: string;
  voucherValue?: number | string;
  amount?: number;
  timeoutMinutes?: number;
  isRetry?: boolean;
  errorMessage?: string;
}

export interface TelegramConfirmationOptions {
  chatId: string;
  cardName: string;
  cardLast4?: string;
  portalAccountLabel?: string;
  benefitName: string;
  provider?: string;
  category?: string;
  voucherValue?: number | string;
  bookingRef: string;
}

export interface TelegramOrderAttemptOptions {
  chatId: string;
  cardName: string;
  cardLast4?: string;
  cardHolderName?: string;
  portalAccountLabel?: string;
  benefitName: string;
  provider?: string;
  category?: string;
  voucherValue?: number | string;
}

export interface TelegramOrderFailureOptions {
  chatId: string;
  cardName?: string;
  cardLast4?: string;
  portalAccountLabel?: string;
  benefitName?: string;
  provider?: string;
  category?: string;
  voucherValue?: number | string;
  reason: string;
  errorDetail?: string;
}

export interface TelegramOrderFailureWithScreenshotOptions extends TelegramOrderFailureOptions {
  screenshotBuffer: Buffer;
}

export interface TelegramDigestItem {
  reminderType: 'expiry' | 'order_lapse' | 'stale_order';
  benefitLabel: string;
  cardLabel: string;
  daysRemaining: number;
  targetDate: string | null;
  merchant?: string;
}

export interface TelegramDigestOptions {
  chatId: string;
  workspaceName: string;
  items: TelegramDigestItem[];
  dashboardUrl?: string;
}

export interface TelegramVoucherAutoUpdatedOptions {
  chatId: string;
  merchant: string;
  bookingId?: string | null;
  cardLabel?: string;
  cardLast4?: string;
  cashValue?: number | string | null;
  expiryDate?: string | null;
  orderStatus: string;
  appUrl?: string;
}

export interface TelegramInboundReviewOptions {
  chatId: string;
  senderDomain?: string | null;
  merchant?: string | null;
  bookingId?: string | null;
  reasonLabel: string;
  appUrl?: string;
}

function summarizeByMerchant(rows: TelegramDigestItem[]): Array<{ label: string; count: number; minDays: number; maxAbsDays: number }> {
  const byName = new Map<string, { count: number; minDays: number; maxAbsDays: number }>();
  for (const r of rows) {
    const raw = (r.merchant && r.merchant.trim()) || r.benefitLabel.split('·').pop()?.trim() || r.benefitLabel;
    const cur = byName.get(raw) ?? {
      count: 0,
      minDays: r.daysRemaining,
      maxAbsDays: Math.abs(r.daysRemaining),
    };
    cur.count += 1;
    cur.minDays = Math.min(cur.minDays, r.daysRemaining);
    cur.maxAbsDays = Math.max(cur.maxAbsDays, Math.abs(r.daysRemaining));
    byName.set(raw, cur);
  }
  return Array.from(byName.entries())
    .map(([label, v]) => ({ label, ...v }))
    .sort((a, b) => b.count - a.count || a.minDays - b.minDays);
}

/**
 * Formats a compact, phone-readable Telegram daily summary grouped by merchant
 * (e.g. "• Reliance Digital ×10 — soonest 3d"). Never includes voucher codes,
 * booking references, or phone numbers.
 */
export function formatReminderDigestMarkdown(options: TelegramDigestOptions): string {
  const orderDue = options.items.filter((i) => i.reminderType === 'order_lapse');
  const expiring = options.items.filter((i) => i.reminderType === 'expiry');
  const stale = options.items.filter((i) => i.reminderType === 'stale_order');

  const lines: string[] = [
    `🔔 *RuPay Tracker Reminders — ${options.workspaceName}*`,
    '',
  ];

  const appendSummaryGroup = (
    title: string,
    rows: TelegramDigestItem[],
    suffix: (g: { count: number; minDays: number; maxAbsDays: number }) => string,
  ) => {
    if (rows.length === 0) return;
    lines.push(`${title} (${rows.length})`);
    const groups = summarizeByMerchant(rows);
    for (const g of groups.slice(0, 6)) {
      const qty = g.count > 1 ? ` ×${g.count}` : '';
      lines.push(`• *${g.label}${qty}* — ${suffix(g)}`);
    }
    if (groups.length > 6) {
      lines.push(`• _+${groups.length - 6} more_`);
    }
    lines.push('');
  };

  appendSummaryGroup('⏳ *Order Deadline Approaching*', orderDue, (g) =>
    g.minDays <= 0 ? 'due today' : `soonest ${g.minDays}d`,
  );
  appendSummaryGroup('🎟 *Voucher Expiring Soon*', expiring, (g) =>
    g.minDays <= 0 ? 'today' : `soonest ${g.minDays}d`,
  );
  appendSummaryGroup('⌛ *Ordered but Coupon Not Received*', stale, (g) =>
    `waiting ${g.maxAbsDays}d+`,
  );

  if (options.dashboardUrl) {
    lines.push(`👉 Review: ${options.dashboardUrl}`);
  } else {
    lines.push(`👉 Open */coupons* or */benefits* to take action.`);
  }
  return lines.join('\n');
}

/**
 * Formats a metadata-only Telegram alert when an inbound email auto-updates a
 * benefit order or voucher. Never accepts or renders voucher codes or PINs.
 */
function escapeTelegramMarkdown(value: string): string {
  // Telegram legacy parse_mode="Markdown" rejects unmatched _, *, `, or [.
  return value.replace(/([_*`\[])/g, '\\$1');
}

export function formatVoucherAutoUpdatedMarkdown(options: TelegramVoucherAutoUpdatedOptions): string {
  const isOrderConfirmation = options.orderStatus === 'Ordered but Coupon not received';
  const targetPath = isOrderConfirmation ? '/benefits' : '/coupons';
  const header = isOrderConfirmation
    ? '📦 *Rupay Benefit Successfully Ordered*'
    : '🎟 *Voucher Received*';

  const lines: string[] = [header, '', `• *Merchant:* ${escapeTelegramMarkdown(options.merchant)}`];

  if (options.bookingId) {
    lines.push(`• *Order ID:* ${escapeTelegramMarkdown(options.bookingId)}`);
  }

  if (options.cardLabel && options.cardLast4) {
    lines.push(`• *Card:* ${escapeTelegramMarkdown(options.cardLabel)} (•••• ${escapeTelegramMarkdown(options.cardLast4)})`);
  } else if (options.cardLabel) {
    lines.push(`• *Card:* ${escapeTelegramMarkdown(options.cardLabel)}`);
  } else if (options.cardLast4) {
    lines.push(`• *Card:* •••• ${escapeTelegramMarkdown(options.cardLast4)}`);
  }

  if (options.cashValue !== null && options.cashValue !== undefined && String(options.cashValue).trim() !== '') {
    lines.push(`• *Value:* ₹${escapeTelegramMarkdown(String(options.cashValue))}`);
  }

  if (options.expiryDate) {
    lines.push(`• *Expiry:* ${escapeTelegramMarkdown(options.expiryDate)}`);
  }

  lines.push(`• *Status:* ${escapeTelegramMarkdown(options.orderStatus)}`);
  lines.push('');

  const baseUrl = (options.appUrl || 'https://cardperks.in').replace(/\/+$/, '');
  lines.push(`👉 View: ${baseUrl}${targetPath}`);

  return lines.join('\n');
}

/**
 * Formats a metadata-only Telegram alert when an inbound email is queued for
 * manual review in the workspace inbox. Never includes email addresses,
 * voucher codes, or PINs.
 */
export function formatInboundReviewMarkdown(options: TelegramInboundReviewOptions): string {
  const lines: string[] = ['📥 *Inbound Email Needs Review*', ''];

  if (options.merchant) {
    lines.push(`• *Merchant:* ${escapeTelegramMarkdown(options.merchant)}`);
  }
  if (options.bookingId) {
    lines.push(`• *Order ID:* ${escapeTelegramMarkdown(options.bookingId)}`);
  }
  if (options.senderDomain) {
    lines.push(`• *Sender Domain:* ${escapeTelegramMarkdown(options.senderDomain)}`);
  }
  lines.push(`• *Reason:* ${escapeTelegramMarkdown(options.reasonLabel)}`);
  lines.push('');

  const baseUrl = (options.appUrl || 'https://cardperks.in').replace(/\/+$/, '');
  lines.push(`👉 Review: ${baseUrl}/inbox`);

  return lines.join('\n');
}

export interface TelegramClient {
  sendMessage(chatId: string, text: string): Promise<{ success: boolean; messageId?: string; error?: string }>;
  sendMessageWithInlineKeyboard(
    chatId: string,
    text: string,
    inlineKeyboard: Array<Array<{ text: string; callbackData: string }>>
  ): Promise<{ success: boolean; messageId?: string; error?: string }>;
  editMessageText(
    chatId: string,
    messageId: string,
    text: string,
    inlineKeyboard?: Array<Array<{ text: string; callbackData: string }>>
  ): Promise<{ success: boolean; error?: string }>;
  answerCallbackQuery(
    callbackQueryId: string,
    text?: string
  ): Promise<{ success: boolean; error?: string }>;
  sendOtpPrompt(options: TelegramSendOtpOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
  sendBookingConfirmation(options: TelegramConfirmationOptions): Promise<{ success: boolean; error?: string }>;
  sendOrderAttempt(options: TelegramOrderAttemptOptions): Promise<{ success: boolean; error?: string }>;
  sendOrderFailure(options: TelegramOrderFailureOptions): Promise<{ success: boolean; error?: string }>;
  sendOrderFailureWithScreenshot(options: TelegramOrderFailureWithScreenshotOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
  sendReminderDigest(options: TelegramDigestOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
  sendVoucherAutoUpdated(options: TelegramVoucherAutoUpdatedOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
  sendInboundReviewRequired(options: TelegramInboundReviewOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
}

const TELEGRAM_TIMEOUT_MS = 8_000;

export class RealTelegramClient implements TelegramClient {
  private botToken: string;

  constructor(botToken: string) {
    this.botToken = botToken;
  }

  async sendMessage(chatId: string, text: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'Markdown',
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorText = await res.text();
        console.error('[telegram] API error:', res.status, errorText);
        return { success: false, error: errorText };
      }

      const json = await res.json();
      return { success: true, messageId: String(json.result?.message_id) };
    } catch (err) {
      console.error('[telegram] Error sending message:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendMessageWithInlineKeyboard(
    chatId: string,
    text: string,
    inlineKeyboard: Array<Array<{ text: string; callbackData: string }>>
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: inlineKeyboard.map((row) =>
              row.map((b) => ({ text: b.text, callback_data: b.callbackData }))
            ),
          },
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorText = await res.text();
        console.error('[telegram] API error in sendMessageWithInlineKeyboard:', res.status, errorText);
        return { success: false, error: errorText };
      }

      const json = await res.json();
      return { success: true, messageId: String(json.result?.message_id) };
    } catch (err) {
      console.error('[telegram] Error sending message with inline keyboard:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async editMessageText(
    chatId: string,
    messageId: string,
    text: string,
    inlineKeyboard?: Array<Array<{ text: string; callbackData: string }>>
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const body: Record<string, unknown> = {
        chat_id: chatId,
        message_id: Number(messageId) || messageId,
        text,
        parse_mode: 'Markdown',
      };

      if (inlineKeyboard && inlineKeyboard.length > 0) {
        body.reply_markup = {
          inline_keyboard: inlineKeyboard.map((row) =>
            row.map((b) => ({ text: b.text, callback_data: b.callbackData }))
          ),
        };
      } else {
        body.reply_markup = {
          inline_keyboard: [],
        };
      }

      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorText = await res.text();
        if (errorText.includes('message is not modified')) {
          return { success: true };
        }
        console.error('[telegram] API error in editMessageText:', res.status, errorText);
        return { success: false, error: errorText };
      }

      return { success: true };
    } catch (err) {
      console.error('[telegram] Error editing message text:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          ...(text ? { text } : {}),
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorText = await res.text();
        console.error('[telegram] API error in answerCallbackQuery:', res.status, errorText);
        return { success: false, error: errorText };
      }

      return { success: true };
    } catch (err) {
      console.error('[telegram] Error answering callback query:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendOtpPrompt(options: TelegramSendOtpOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const amount = options.amount ?? 1;
    const timeout = options.timeoutMinutes ?? 3;

    const header = options.isRetry
      ? `❌ *Wrong OTP Entered — Please Re-enter OTP*\n\n` +
        `The bank reported: *${options.errorMessage || 'Invalid OTP'}*.\n\n`
      : `💳 *RuPay Benefit Verification Required*\n\n`;

    const cta = options.isRetry
      ? `👉 *Please check your SMS and reply with the CORRECT 6-digit Bank OTP* to authenticate the payment.`
      : `👉 *Please reply with the 6-digit Bank OTP* received on your phone within ${timeout} minutes to complete your order.`;

    const messageText = header + `• *Verification Charge:* ₹${amount} (nominal)\n\n` + cta;

    return this.sendMessage(options.chatId, messageText);
  }

  async sendBookingConfirmation(options: TelegramConfirmationOptions): Promise<{ success: boolean; error?: string }> {
    const messageText =
      `🎉 *Voucher Order Confirmed!*\n\n` +
      `• *Booking Reference:* \`${options.bookingRef}\`\n\n` +
      `Your voucher code will be available in your RuPay Tracker dashboard shortly.`;

    const res = await this.sendMessage(options.chatId, messageText);
    return { success: res.success, error: res.error };
  }

  async sendOrderAttempt(options: TelegramOrderAttemptOptions): Promise<{ success: boolean; error?: string }> {
    const accountLine = options.portalAccountLabel ? `• *RuPay Account:* \`${options.portalAccountLabel}\`\n` : '';
    const cardLine = options.cardLast4
      ? `• *Card:* ${options.cardName} (•••• ${options.cardLast4})\n`
      : `• *Card:* ${options.cardName}\n`;
    const cardHolderLine = options.cardHolderName ? `• *Card Holder:* ${options.cardHolderName}\n` : '';
    const brandLine = options.provider ? `• *Brand / Merchant:* *${options.provider}*\n` : '';
    const categoryLine = options.category ? `• *Category:* ${options.category}\n` : '';
    const voucherLine = options.voucherValue
      ? `• *Voucher Details:* ${options.benefitName} (₹${options.voucherValue} value)\n`
      : `• *Voucher Details:* ${options.benefitName}\n`;

    const otpCallout = options.cardHolderName
      ? `\n📲 *Note:* The bank OTP will be received on *${options.cardHolderName}*'s phone number. Please be ready to share the OTP.`
      : `\n📲 *Note:* Please be ready to share the bank OTP when prompted.`;

    const messageText =
      `🚀 *RuPay Voucher Order Attempt Starting*\n\n` +
      accountLine +
      cardLine +
      cardHolderLine +
      brandLine +
      categoryLine +
      voucherLine +
      `\nThe automation is now attempting to place this order on the RuPay portal. You will be notified of the result.` +
      otpCallout;

    const res = await this.sendMessage(options.chatId, messageText);
    return { success: res.success, error: res.error };
  }

  private buildOrderFailureMessage(options: TelegramOrderFailureOptions): string {
    const detailLine = options.errorDetail ? `\n*Details:* ${options.errorDetail}\n` : '';

    return (
      `⚠️ *RuPay Order Attempt Failed*\n\n` +
      `• *Reason:* ${options.reason}\n` +
      detailLine +
      `\nThe order was not completed. The automation will continue to the next eligible candidate.`
    );
  }

  async sendOrderFailure(options: TelegramOrderFailureOptions): Promise<{ success: boolean; error?: string }> {
    const messageText = this.buildOrderFailureMessage(options);
    const res = await this.sendMessage(options.chatId, messageText);
    return { success: res.success, error: res.error };
  }

  async sendOrderFailureWithScreenshot(options: TelegramOrderFailureWithScreenshotOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendOrderFailureWithScreenshotImpl(options);
  }

  async sendReminderDigest(options: TelegramDigestOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendMessage(options.chatId, formatReminderDigestMarkdown(options));
  }

  async sendVoucherAutoUpdated(options: TelegramVoucherAutoUpdatedOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendMessage(options.chatId, formatVoucherAutoUpdatedMarkdown(options));
  }

  async sendInboundReviewRequired(options: TelegramInboundReviewOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendMessage(options.chatId, formatInboundReviewMarkdown(options));
  }

  private async sendOrderFailureWithScreenshotImpl(options: TelegramOrderFailureWithScreenshotOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const messageText = this.buildOrderFailureMessage(options);
    try {
      const formData = new FormData();
      formData.append('chat_id', options.chatId);
      formData.append('caption', messageText);
      formData.append('parse_mode', 'Markdown');
      formData.append('photo', new Blob([new Uint8Array(options.screenshotBuffer)], { type: 'image/png' }), 'screenshot.png');

      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendPhoto`, {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorText = await res.text();
        console.error('[telegram] sendPhoto API error:', res.status, errorText);
        return { success: false, error: errorText };
      }

      const json = await res.json();
      return { success: true, messageId: String(json.result?.message_id) };
    } catch (err) {
      console.error('[telegram] Error sending photo:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}

export class MockTelegramClient implements TelegramClient {
  async sendMessage(chatId: string, text: string): Promise<{ success: boolean; messageId: string }> {
    console.log(`\n💬 [Mock Telegram] Outbound to chat ${chatId}:`);
    console.log(`   "${text.slice(0, 100)}..."`);
    return { success: true, messageId: `mock_tg_${Date.now()}` };
  }

  async sendMessageWithInlineKeyboard(
    chatId: string,
    text: string,
    inlineKeyboard: Array<Array<{ text: string; callbackData: string }>>
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    console.log(`\n💬 [Mock Telegram] Outbound with keyboard to chat ${chatId}:`);
    console.log(`   "${text.slice(0, 100)}..."`);
    console.log(`   Buttons: ${JSON.stringify(inlineKeyboard)}`);
    return { success: true, messageId: `mock_tg_kb_${Date.now()}` };
  }

  async editMessageText(
    chatId: string,
    messageId: string,
    text: string,
    inlineKeyboard?: Array<Array<{ text: string; callbackData: string }>>
  ): Promise<{ success: boolean; error?: string }> {
    console.log(`\n💬 [Mock Telegram] Edit message ${messageId} in chat ${chatId}:`);
    console.log(`   "${text.slice(0, 100)}..."`);
    if (inlineKeyboard) {
      console.log(`   Updated buttons: ${JSON.stringify(inlineKeyboard)}`);
    }
    return { success: true };
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string
  ): Promise<{ success: boolean; error?: string }> {
    console.log(`\n💬 [Mock Telegram] Answer callback query ${callbackQueryId}: ${text ?? ''}`);
    return { success: true };
  }

  async sendOtpPrompt(options: TelegramSendOtpOptions): Promise<{ success: boolean; messageId: string }> {
    const prefix = options.isRetry ? '❌ Wrong OTP — Re-entry Required' : '💳 RuPay Verification';
    console.log(`\n💬 [Mock Telegram] Outbound to chat ${options.chatId}:`);
    console.log(`   "${prefix}: OTP required for ${options.benefitName} (₹${options.amount ?? 2}). Reply with OTP within 2 mins."`);
    return { success: true, messageId: `mock_tg_${Date.now()}` };
  }

  async sendBookingConfirmation(options: TelegramConfirmationOptions): Promise<{ success: boolean }> {
    console.log(`\n💬 [Mock Telegram] Outbound to chat ${options.chatId}:`);
    console.log(`   "🎉 Confirmed: ${options.benefitName} booked! Reference: ${options.bookingRef}"`);
    return { success: true };
  }

  async sendOrderAttempt(options: TelegramOrderAttemptOptions): Promise<{ success: boolean; error?: string }> {
    console.log(`\n💬 [Mock Telegram] Outbound to chat ${options.chatId}:`);
    console.log(`   "🚀 Order attempt starting: ${options.benefitName} (${options.cardName})..."`);
    return { success: true };
  }

  async sendOrderFailure(options: TelegramOrderFailureOptions): Promise<{ success: boolean; error?: string }> {
    console.log(`\n💬 [Mock Telegram] Outbound to chat ${options.chatId}:`);
    console.log(`   "⚠️ Order failed: ${options.reason}"`);
    return { success: true };
  }

  async sendOrderFailureWithScreenshot(options: TelegramOrderFailureWithScreenshotOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendOrderFailureWithScreenshotImpl(options);
  }

  async sendReminderDigest(options: TelegramDigestOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendMessage(options.chatId, formatReminderDigestMarkdown(options));
  }

  async sendVoucherAutoUpdated(options: TelegramVoucherAutoUpdatedOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendMessage(options.chatId, formatVoucherAutoUpdatedMarkdown(options));
  }

  async sendInboundReviewRequired(options: TelegramInboundReviewOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    return this.sendMessage(options.chatId, formatInboundReviewMarkdown(options));
  }

  private async sendOrderFailureWithScreenshotImpl(options: TelegramOrderFailureWithScreenshotOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    console.log(`\n💬 [Mock Telegram] Outbound to chat ${options.chatId} (with screenshot):`);
    console.log(`   "⚠️ Order failed: ${options.reason}"`);
    return { success: true, messageId: `mock_tg_screenshot_${Date.now()}` };
  }
}

let searchedEnvFiles = false;

export function getTelegramToken(): string | null {
  if (process.env.TELEGRAM_BOT_TOKEN) return process.env.TELEGRAM_BOT_TOKEN;
  if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') return null;
  if (searchedEnvFiles) return null;
  searchedEnvFiles = true;
  try {
    for (const p of [
      path.resolve(process.cwd(), 'web/.env.prod'),
      path.resolve(process.cwd(), 'web/.env.local'),
      path.resolve(process.cwd(), '.env.prod'),
      path.resolve(process.cwd(), '.env.local'),
      path.resolve(process.cwd(), '../web/.env.prod'),
      path.resolve(process.cwd(), '../web/.env.local'),
      path.resolve(process.cwd(), '../.env.local'),
      path.resolve(process.cwd(), '.env'),
    ]) {
      if (fs.existsSync(p)) {
        const text = fs.readFileSync(p, 'utf-8');
        const match = text.match(/TELEGRAM_BOT_TOKEN="?([^"\n\r]+)"?/);
        if (match && match[1]) {
          process.env.TELEGRAM_BOT_TOKEN = match[1];
          return match[1];
        }
      }
    }
  } catch {}
  return null;
}

export function getTelegramClient(): TelegramClient {
  const token = getTelegramToken();
  if (token) {
    return new RealTelegramClient(token);
  }
  return new MockTelegramClient();
}
