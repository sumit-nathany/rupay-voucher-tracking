import { maskIdentifier } from './log-redact';

export interface EmailDigestPayload {
  to: string[];
  subject: string;
  text: string;
  html: string;
  unsubscribeUrl?: string;
}

export interface EmailSendResult {
  success: boolean;
  provider: 'brevo' | 'resend' | 'webhook' | 'mock';
  messageId?: string;
  error?: string;
}

export interface EmailClient {
  readonly provider: 'brevo' | 'resend' | 'webhook' | 'mock';
  sendDigest(payload: EmailDigestPayload): Promise<EmailSendResult>;
}

const EMAIL_TIMEOUT_MS = 8_000;

/**
 * Brevo (formerly Sendinblue) transactional email transport.
 * Highest perpetual free tier among major providers: 300 emails/day (~9,000/mo).
 */
export class BrevoEmailClient implements EmailClient {
  readonly provider = 'brevo' as const;
  private apiKey: string;
  private fromEmail: string;

  constructor(apiKey: string, fromEmail: string) {
    this.apiKey = apiKey;
    this.fromEmail = fromEmail;
  }

  async sendDigest(payload: EmailDigestPayload): Promise<EmailSendResult> {
    try {
      const headers: Record<string, string> = {};
      if (payload.unsubscribeUrl) {
        headers['List-Unsubscribe'] = `<${payload.unsubscribeUrl}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
      }

      // Support either `email@domain` or `Display Name <email@domain>`.
      const match = /^([^<]+)<([^>]+)>$/.exec(this.fromEmail.trim());
      const sender = match
        ? { name: match[1].trim(), email: match[2].trim() }
        : { email: this.fromEmail.trim() };

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: payload.to.map((email) => ({ email })),
          subject: payload.subject,
          textContent: payload.text,
          htmlContent: payload.html,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        }),
        signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errBody = await res.text();
        console.error('[email] Brevo API error:', res.status, errBody.slice(0, 200));
        return { success: false, provider: 'brevo', error: `HTTP ${res.status}` };
      }

      const json = (await res.json()) as { messageId?: string };
      return { success: true, provider: 'brevo', messageId: json.messageId };
    } catch (err) {
      return {
        success: false,
        provider: 'brevo',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export class ResendEmailClient implements EmailClient {
  readonly provider = 'resend' as const;
  private apiKey: string;
  private fromEmail: string;

  constructor(apiKey: string, fromEmail: string) {
    this.apiKey = apiKey;
    this.fromEmail = fromEmail;
  }

  async sendDigest(payload: EmailDigestPayload): Promise<EmailSendResult> {
    try {
      const headers: Record<string, string> = {};
      if (payload.unsubscribeUrl) {
        headers['List-Unsubscribe'] = `<${payload.unsubscribeUrl}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.fromEmail,
          to: payload.to,
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
          headers,
        }),
        signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errBody = await res.text();
        console.error('[email] Resend API error:', res.status, errBody.slice(0, 200));
        return { success: false, provider: 'resend', error: `HTTP ${res.status}` };
      }

      const json = (await res.json()) as { id?: string };
      return { success: true, provider: 'resend', messageId: json.id };
    } catch (err) {
      return {
        success: false,
        provider: 'resend',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export class WebhookEmailClient implements EmailClient {
  readonly provider = 'webhook' as const;
  private webhookUrl: string;
  private secret?: string;

  constructor(webhookUrl: string, secret?: string) {
    this.webhookUrl = webhookUrl;
    this.secret = secret;
  }

  async sendDigest(payload: EmailDigestPayload): Promise<EmailSendResult> {
    try {
      const res = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.secret ? { Authorization: `Bearer ${this.secret}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      });
      if (!res.ok) {
        return { success: false, provider: 'webhook', error: `HTTP ${res.status}` };
      }
      return { success: true, provider: 'webhook' };
    } catch (err) {
      return {
        success: false,
        provider: 'webhook',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export class MockEmailClient implements EmailClient {
  readonly provider = 'mock' as const;

  async sendDigest(payload: EmailDigestPayload): Promise<EmailSendResult> {
    const maskedRecipients = payload.to.map((e) => maskIdentifier(e)).join(', ');
    console.log(
      `[Mock Email] Outbound digest to [${maskedRecipients}] subject="${payload.subject}"`,
    );
    return {
      success: true,
      provider: 'mock',
      messageId: `mock_email_${Date.now()}`,
    };
  }
}

export function getEmailProviderStatus(): {
  configured: boolean;
  provider: 'brevo' | 'resend' | 'webhook' | 'mock';
  note: string;
} {
  if (process.env.BREVO_API_KEY && process.env.EMAIL_FROM) {
    return { configured: true, provider: 'brevo', note: 'Brevo email delivery active (300/day free tier).' };
  }
  if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
    return { configured: true, provider: 'resend', note: 'Resend email delivery active.' };
  }
  if (process.env.EMAIL_WEBHOOK_URL) {
    return { configured: true, provider: 'webhook', note: 'Custom webhook email delivery active.' };
  }
  return {
    configured: false,
    provider: 'mock',
    note: 'Email sender not connected yet — dry-run logging only. Add Brevo (recommended) or Resend credentials to start sending real emails.',
  };
}

export function getEmailClient(): EmailClient {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') {
    return new MockEmailClient();
  }
  const emailFrom = process.env.EMAIL_FROM;
  const brevoKey = process.env.BREVO_API_KEY;
  if (brevoKey && emailFrom) {
    return new BrevoEmailClient(brevoKey, emailFrom);
  }
  const resendKey = process.env.RESEND_API_KEY;
  if (resendKey && emailFrom) {
    return new ResendEmailClient(resendKey, emailFrom);
  }
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL;
  if (webhookUrl) {
    return new WebhookEmailClient(webhookUrl, process.env.EMAIL_WEBHOOK_SECRET);
  }
  return new MockEmailClient();
}
