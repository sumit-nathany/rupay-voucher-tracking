import { describe, expect, it, vi } from 'vitest';
import { formatReminderDigestMarkdown } from './telegram-client';
import { BrevoEmailClient, getEmailClient, getEmailProviderStatus } from './email-client';
import { MetaWhatsAppClient, TwilioWhatsAppClient } from './whatsapp-client';

describe('notification channel adapters (A-02, A-03, A-04)', () => {
  it('formats Telegram reminder digest without leaking sensitive identifiers', () => {
    const text = formatReminderDigestMarkdown({
      chatId: '99999',
      workspaceName: 'My Family',
      items: [
        {
          reminderType: 'order_lapse',
          benefitLabel: 'Shopping · Amazon Pay 250',
          cardLabel: 'Papa — BOI Select (•••• 1234)',
          daysRemaining: 3,
          targetDate: '2026-06-30',
        },
        {
          reminderType: 'expiry',
          benefitLabel: 'OTT · SonyLIV',
          cardLabel: 'Papa — BOI Select (•••• 1234)',
          daysRemaining: 1,
          targetDate: '2026-06-25',
        },
        {
          reminderType: 'stale_order',
          benefitLabel: 'Cab · Uber 100',
          cardLabel: 'Mom — HDFC Select (•••• 5678)',
          daysRemaining: -10,
          targetDate: '2026-06-10',
        },
      ],
      dashboardUrl: 'https://example.app/benefits?view=attention',
    });

    expect(text).toContain('RuPay Tracker Reminders');
    expect(text).toContain('Order Deadline Approaching');
    expect(text).toContain('Voucher Expiring Soon');
    expect(text).toContain('Ordered but Coupon Not Received');
    expect(text).toContain('Amazon Pay 250');
    expect(text).toContain('SonyLIV');
    expect(text).toContain('Uber 100');
    expect(text).not.toContain('RUPS-');
  });

  it('sends transactional digests via Brevo v3 API with List-Unsubscribe headers', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ messageId: '<msg-1@brevo>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    try {
      const client = new BrevoEmailClient('test-brevo-key', 'RuPay Tracker <alerts@example.com>');
      const res = await client.sendDigest({
        to: ['owner@example.com'],
        subject: 'Voucher expiring in 3 days',
        text: 'Plain text',
        html: '<p>HTML</p>',
        unsubscribeUrl: 'https://example.app/unsubscribe?t=abc',
      });
      expect(res).toEqual({ success: true, provider: 'brevo', messageId: '<msg-1@brevo>' });
      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      const body = JSON.parse(String(init?.body ?? '{}'));
      expect(body.sender).toEqual({ name: 'RuPay Tracker', email: 'alerts@example.com' });
      expect(body.to).toEqual([{ email: 'owner@example.com' }]);
      expect(body.headers['List-Unsubscribe']).toBe('<https://example.app/unsubscribe?t=abc>');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('defaults email client cleanly to mock when provider env vars are unset', async () => {
    const client = getEmailClient();
    const status = getEmailProviderStatus();
    expect(client.provider).toBe('mock');
    expect(typeof status.configured).toBe('boolean');
    const res = await client.sendDigest({
      to: ['user@example.com'],
      subject: 'Test Digest',
      text: 'Hello',
      html: '<p>Hello</p>',
    });
    expect(res.success).toBe(true);
  });

  it('gates WhatsApp template digest when template approval env var is unset', async () => {
    const meta = new MetaWhatsAppClient('fake-token', 'fake-phone-id');
    const metaRes = await meta.sendTemplateDigest({
      to: '+919999999999',
      workspaceName: 'Test WS',
      summaryText: '1 reminder',
    });
    expect(metaRes.success).toBe(false);
    expect(metaRes.error).toContain('WHATSAPP_REMINDER_TEMPLATE_NAME');

    const twilio = new TwilioWhatsAppClient('sid', 'tok', '+14155238886');
    const twilioRes = await twilio.sendTemplateDigest({
      to: '+919999999999',
      workspaceName: 'Test WS',
      summaryText: '1 reminder',
    });
    expect(twilioRes.success).toBe(false);
    expect(twilioRes.error).toContain('TWILIO_REMINDER_CONTENT_SID');
  });
});
