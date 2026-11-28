# WhatsApp Notification Templates (`A-04`)

Proactive reminder digests over the Meta WhatsApp Business Cloud API (or Twilio WhatsApp) **must** use a pre-approved Utility template when reaching users outside an active 24-hour customer service session window.

## Recommended Meta Utility Template

- **Template Name:** `rupay_benefit_reminder_digest` (set via `WHATSAPP_REMINDER_TEMPLATE_NAME`)
- **Category:** `UTILITY`
- **Language:** `en`
- **Header:** None
- **Body:**

```text
RuPay Tracker reminder for {{1}}:
{{2}}
Open your dashboard to review due deadlines or expiring coupons.
```

- **Sample Variables:**
  - `{{1}}`: `Personal Portfolio`
  - `{{2}}`: `3 benefit reminder(s) due in RuPay Tracker. Check /benefits?view=attention.`
- **Footer:** `Manage notifications in Profile -> Reminders`

## Security & Privacy Rules

- Variables **never** include decrypted voucher codes, bank/card numbers, phone numbers, or booking IDs (`RUPS-*`).
- Free-form text messages are restricted to 3D-Secure OTP prompts/confirmations inside an active session.

## Deployment Prerequisite & Activation

1. Configure `WHATSAPP_API_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` (Meta) or `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` + `TWILIO_WHATSAPP_NUMBER` (Twilio).
2. Submit `rupay_benefit_reminder_digest` in Meta Business Manager (or Twilio Content Template Builder) and wait for approval.
3. Set `WHATSAPP_REMINDER_TEMPLATE_NAME=rupay_benefit_reminder_digest` (or `TWILIO_REMINDER_CONTENT_SID`) in Vercel & Cloud Run Job env vars.
4. Until configured and approved, `MetaWhatsAppClient.sendTemplateDigest` and `TwilioWhatsAppClient.sendTemplateDigest` fail safely with an explicit configuration notice without affecting Telegram, email, or in-app notifications.
