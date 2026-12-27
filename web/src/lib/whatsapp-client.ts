import { maskIdentifier } from './log-redact';

/**
 * WhatsApp Client Service
 * Supports Meta WhatsApp Business Cloud API with automatic mock fallback for development.
 */

export interface WhatsAppSendOtpOptions {
  to: string; // E.164 phone number, e.g. +919876543210
  cardName: string;
  benefitName: string;
  amount?: number;
  timeoutMinutes?: number;
}

export interface WhatsAppConfirmationOptions {
  to: string;
  benefitName: string;
  cardName: string;
  bookingRef: string;
}

export interface WhatsAppTemplateDigestOptions {
  to: string;
  workspaceName: string;
  summaryText: string;
  templateName?: string;
  languageCode?: string;
}

export interface WhatsAppClient {
  sendOtpPrompt(options: WhatsAppSendOtpOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
  sendBookingConfirmation(options: WhatsAppConfirmationOptions): Promise<{ success: boolean; error?: string }>;
  sendTemplateDigest(options: WhatsAppTemplateDigestOptions): Promise<{ success: boolean; messageId?: string; error?: string }>;
}

const WHATSAPP_TIMEOUT_MS = 8_000;

export class MetaWhatsAppClient implements WhatsAppClient {
  private apiToken: string;
  private phoneNumberId: string;

  constructor(apiToken: string, phoneNumberId: string) {
    this.apiToken = apiToken;
    this.phoneNumberId = phoneNumberId;
  }

  async sendOtpPrompt(options: WhatsAppSendOtpOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const cleanPhone = options.to.replace(/[^\d+]/g, '').replace(/^\+/, '');
    const amount = options.amount ?? 2;
    const timeout = options.timeoutMinutes ?? 2;

    const messageText = 
      `💳 *RuPay Benefit Verification Required*\n\n` +
      `Your automated voucher order is ready to finalize:\n` +
      `• *Benefit:* ${options.benefitName}\n` +
      `• *Card:* ${options.cardName}\n` +
      `• *Verification Charge:* ₹${amount} (nominal)\n\n` +
      `👉 *Please reply with the 6-digit Bank OTP* received on your phone within ${timeout} minutes to complete your order.`;

    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: cleanPhone,
          type: 'text',
          text: { body: messageText },
        }),
        signal: AbortSignal.timeout(WHATSAPP_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorBody = await res.text();
        console.error('[whatsapp] Meta API error:', res.status, errorBody);
        return { success: false, error: errorBody };
      }

      const json = await res.json();
      const messageId = json.messages?.[0]?.id;
      return { success: true, messageId };
    } catch (err) {
      console.error('[whatsapp] Error sending message:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendBookingConfirmation(options: WhatsAppConfirmationOptions): Promise<{ success: boolean; error?: string }> {
    const cleanPhone = options.to.replace(/[^\d+]/g, '').replace(/^\+/, '');

    const messageText =
      `🎉 *Voucher Order Confirmed!*\n\n` +
      `• *Benefit:* ${options.benefitName}\n` +
      `• *Card:* ${options.cardName}\n` +
      `• *Booking Reference:* \`${options.bookingRef}\`\n\n` +
      `Your voucher code will be available in your RuPay Tracker dashboard shortly.`;

    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: cleanPhone,
          type: 'text',
          text: { body: messageText },
        }),
        signal: AbortSignal.timeout(WHATSAPP_TIMEOUT_MS),
      });

      return { success: res.ok };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Sends a business-initiated notification using an approved Meta utility template.
   * Requires `WHATSAPP_REMINDER_TEMPLATE_NAME` (approved in Meta Business Manager).
   */
  async sendTemplateDigest(
    options: WhatsAppTemplateDigestOptions,
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const templateName = options.templateName || process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
    if (!templateName) {
      return {
        success: false,
        error: 'WHATSAPP_REMINDER_TEMPLATE_NAME is not configured / Meta template pending approval.',
      };
    }

    const cleanPhone = options.to.replace(/[^\d+]/g, '').replace(/^\+/, '');
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: cleanPhone,
          type: 'template',
          template: {
            name: templateName,
            language: { code: options.languageCode ?? 'en' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: options.workspaceName },
                  { type: 'text', text: options.summaryText },
                ],
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(WHATSAPP_TIMEOUT_MS),
      });
      if (!res.ok) {
        return { success: false, error: `Meta template API returned HTTP ${res.status}` };
      }
      const json = (await res.json()) as { messages?: Array<{ id?: string }> };
      return { success: true, messageId: json.messages?.[0]?.id };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}

export class TwilioWhatsAppClient implements WhatsAppClient {
  private accountSid: string;
  private authToken: string;
  private fromNumber: string;

  constructor(accountSid: string, authToken: string, fromNumber: string) {
    this.accountSid = accountSid;
    this.authToken = authToken;
    this.fromNumber = fromNumber.startsWith('whatsapp:') ? fromNumber : `whatsapp:${fromNumber}`;
  }

  async sendOtpPrompt(options: WhatsAppSendOtpOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const cleanPhone = options.to.startsWith('+') ? options.to : `+${options.to.replace(/[^\d]/g, '')}`;
    const to = `whatsapp:${cleanPhone}`;
    const amount = options.amount ?? 2;
    const timeout = options.timeoutMinutes ?? 2;

    const messageText =
      `💳 *RuPay Benefit Verification Required*\n\n` +
      `Your automated voucher order is ready to finalize:\n` +
      `• *Benefit:* ${options.benefitName}\n` +
      `• *Card:* ${options.cardName}\n` +
      `• *Verification Charge:* ₹${amount} (nominal)\n\n` +
      `👉 *Please reply with the 6-digit Bank OTP* received on your phone within ${timeout} minutes to complete your order.`;

    try {
      const auth = Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64');
      const params = new URLSearchParams({
        From: this.fromNumber,
        To: to,
        Body: messageText,
      });

      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        signal: AbortSignal.timeout(WHATSAPP_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errorBody = await res.text();
        console.error('[whatsapp] Twilio API error:', res.status, errorBody);
        return { success: false, error: errorBody };
      }

      const json = await res.json();
      return { success: true, messageId: json.sid };
    } catch (err) {
      console.error('[whatsapp] Twilio send error:', err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendBookingConfirmation(options: WhatsAppConfirmationOptions): Promise<{ success: boolean; error?: string }> {
    const cleanPhone = options.to.startsWith('+') ? options.to : `+${options.to.replace(/[^\d]/g, '')}`;
    const to = `whatsapp:${cleanPhone}`;

    const messageText =
      `🎉 *Voucher Order Confirmed!*\n\n` +
      `• *Benefit:* ${options.benefitName}\n` +
      `• *Card:* ${options.cardName}\n` +
      `• *Booking Reference:* \`${options.bookingRef}\`\n\n` +
      `Your voucher code will be available in your RuPay Tracker dashboard shortly.`;

    try {
      const auth = Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64');
      const params = new URLSearchParams({
        From: this.fromNumber,
        To: to,
        Body: messageText,
      });

      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        signal: AbortSignal.timeout(WHATSAPP_TIMEOUT_MS),
      });

      return { success: res.ok };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendTemplateDigest(
    options: WhatsAppTemplateDigestOptions,
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const cleanPhone = options.to.startsWith('+') ? options.to : `+${options.to.replace(/[^\d]/g, '')}`;
    const to = `whatsapp:${cleanPhone}`;
    const contentSid = process.env.TWILIO_REMINDER_CONTENT_SID;
    if (!contentSid) {
      return {
        success: false,
        error: 'TWILIO_REMINDER_CONTENT_SID is not configured / WhatsApp template pending approval.',
      };
    }
    try {
      const auth = Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64');
      const params = new URLSearchParams({
        From: this.fromNumber,
        To: to,
        ContentSid: contentSid,
        ContentVariables: JSON.stringify({ '1': options.workspaceName, '2': options.summaryText }),
      });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        signal: AbortSignal.timeout(WHATSAPP_TIMEOUT_MS),
      });
      if (!res.ok) return { success: false, error: `Twilio template HTTP ${res.status}` };
      const json = (await res.json()) as { sid?: string };
      return { success: true, messageId: json.sid };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}

export class MockWhatsAppClient implements WhatsAppClient {
  async sendOtpPrompt(options: WhatsAppSendOtpOptions): Promise<{ success: boolean; messageId: string }> {
    console.log(`\n💬 [Mock WhatsApp] Outbound to ${maskIdentifier(options.to)}:`);
    console.log(`   "💳 RuPay Verification: OTP required for ${options.benefitName} (₹${options.amount ?? 2}). Reply with OTP within 2 mins."`);
    return { success: true, messageId: `mock_msg_${Date.now()}` };
  }

  async sendBookingConfirmation(options: WhatsAppConfirmationOptions): Promise<{ success: boolean }> {
    console.log(`\n💬 [Mock WhatsApp] Outbound to ${maskIdentifier(options.to)}:`);
    console.log(`   "🎉 Confirmed: ${options.benefitName} booked! Reference recorded."`);
    return { success: true };
  }

  async sendTemplateDigest(
    options: WhatsAppTemplateDigestOptions,
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    console.log(`[Mock WhatsApp] Template digest for "${options.workspaceName}": ${options.summaryText}`);
    return { success: true, messageId: `mock_wa_digest_${Date.now()}` };
  }
}

export function getWhatsAppClient(): WhatsAppClient {
  const metaToken = process.env.WHATSAPP_API_TOKEN;
  const metaPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (metaToken && metaPhoneId) {
    return new MetaWhatsAppClient(metaToken, metaPhoneId);
  }

  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioToken = process.env.TWILIO_AUTH_TOKEN;
  const twilioNumber = process.env.TWILIO_WHATSAPP_NUMBER;

  if (twilioSid && twilioToken && twilioNumber) {
    return new TwilioWhatsAppClient(twilioSid, twilioToken, twilioNumber);
  }

  return new MockWhatsAppClient();
}
