# Email Templates

All outgoing email templates live in this folder so they are easy to review and update in one place — no Brevo template setup required.

| Template | File | Purpose |
| --- | --- | --- |
| Daily expiring vouchers summary | [expiring-vouchers.ts](expiring-vouchers.ts) | Sent at most once per workspace per day (to the confirmed login email only) with merchants, voucher names, values, and expiry dates for the next 30 days. |

## Rules
- Keep emails mobile-friendly using table layout and inline CSS (so Gmail, Apple Mail, and Outlook render them reliably).
- Never include voucher codes, PINs, card numbers, OTPs, or booking IDs.
- Always provide both HTML and plain-text versions.
