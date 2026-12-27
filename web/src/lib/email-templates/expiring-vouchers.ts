/**
 * Daily Expiring Vouchers Email Template
 *
 * Single source of truth for the HTML and plain-text email sent once per
 * workspace per day (to the confirmed login email only).
 *
 * Design notes:
 * - Table-based, inline-CSS layout so it renders consistently across Gmail,
 *   Apple Mail, and Outlook (desktop and mobile).
 * - Never includes voucher codes, PINs, card numbers, or booking IDs.
 */

export interface ExpiringVoucherTemplateItem {
  merchant: string;
  voucherName: string;
  expiryDate: string; // YYYY-MM-DD
  daysRemaining: number;
  cashValue: number | null;
}

export interface ExpiringVouchersEmailInput {
  workspaceName: string;
  items: ExpiringVoucherTemplateItem[];
  couponsUrl?: string;
  unsubscribeUrl?: string;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDateReadable(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const month = MONTH_SHORT[monthIdx] ?? m[2];
  return `${day} ${month} ${year}`;
}

function formatInr(amount: number): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `₹${amount}`;
  }
}

function urgencyMeta(daysRemaining: number): {
  label: string;
  bg: string;
  fg: string;
  border: string;
} {
  if (daysRemaining <= 0) {
    return { label: 'Today', bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' };
  }
  if (daysRemaining === 1) {
    return { label: '1 day left', bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' };
  }
  if (daysRemaining <= 3) {
    return { label: `${daysRemaining} days left`, bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' };
  }
  if (daysRemaining <= 7) {
    return { label: `${daysRemaining} days left`, bg: '#fffbeb', fg: '#b45309', border: '#fde68a' };
  }
  if (daysRemaining <= 15) {
    return { label: `${daysRemaining} days left`, bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe' };
  }
  return { label: `${daysRemaining} days left`, bg: '#f3f4f6', fg: '#374151', border: '#e5e7eb' };
}

export function renderExpiringVouchersEmail(input: ExpiringVouchersEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const { workspaceName, items, couponsUrl, unsubscribeUrl } = input;
  const count = items.length;
  const totalValue = items.reduce(
    (sum, item) => sum + (item.cashValue && item.cashValue > 0 ? item.cashValue : 0),
    0,
  );
  const urgentCount = items.filter((i) => i.daysRemaining <= 7).length;

  const subject =
    urgentCount > 0 && urgentCount < count
      ? `RuPay Tracker: ${count} vouchers expiring soon (${urgentCount} this week)`
      : `RuPay Tracker: ${count} voucher${count === 1 ? '' : 's'} expiring soon`;

  // Plain-text fallback
  const textLines: string[] = [
    `Expiring vouchers — ${workspaceName}`,
    '',
    `${count} voucher${count === 1 ? '' : 's'} expiring within the next 30 days${totalValue > 0 ? ` · Total value: ${formatInr(totalValue)}` : ''}.`,
    '',
    ...items.map((item) => {
      const valuePart = item.cashValue && item.cashValue > 0 ? ` (${formatInr(item.cashValue)})` : '';
      const meta = urgencyMeta(item.daysRemaining);
      return `- ${item.merchant} — ${item.voucherName}${valuePart} · Expires ${formatDateReadable(item.expiryDate)} (${meta.label})`;
    }),
    '',
    'For security, voucher codes are not included in emails.',
  ];
  if (couponsUrl) {
    textLines.push('', `Open Coupons: ${couponsUrl}`);
  }
  if (unsubscribeUrl) {
    textLines.push(`Unsubscribe: ${unsubscribeUrl}`);
  }

  // HTML rows
  const rowsHtml = items
    .map((item, idx) => {
      const meta = urgencyMeta(item.daysRemaining);
      const isLast = idx === items.length - 1;
      const borderBottom = isLast ? 'none' : '1px solid #f1f5f9';
      const showSubName =
        item.voucherName.trim().toLowerCase() !== item.merchant.trim().toLowerCase();

      return `
        <tr>
          <td style="padding:14px 16px;border-bottom:${borderBottom};vertical-align:top;">
            <div style="font-size:15px;font-weight:600;color:#0f172a;line-height:1.35;">${escapeHtml(item.merchant)}</div>
            ${showSubName ? `<div style="font-size:13px;color:#64748b;margin-top:2px;line-height:1.35;">${escapeHtml(item.voucherName)}</div>` : ''}
            <div style="font-size:12px;color:#64748b;margin-top:6px;">
              Expires <strong style="color:#334155;font-weight:600;">${escapeHtml(formatDateReadable(item.expiryDate))}</strong>
            </div>
          </td>
          <td style="padding:14px 16px;border-bottom:${borderBottom};vertical-align:top;text-align:right;white-space:nowrap;">
            ${item.cashValue && item.cashValue > 0 ? `<div style="font-size:15px;font-weight:700;color:#0f172a;margin-bottom:6px;">${escapeHtml(formatInr(item.cashValue))}</div>` : ''}
            <span style="display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:600;background:${meta.bg};color:${meta.fg};border:1px solid ${meta.border};">
              ${escapeHtml(meta.label)}
            </span>
          </td>
        </tr>`;
    })
    .join('');

  const summaryPill =
    totalValue > 0
      ? `${count} voucher${count === 1 ? '' : 's'} &middot; ${escapeHtml(formatInr(totalValue))} at stake`
      : `${count} voucher${count === 1 ? '' : 's'} expiring in the next 30 days`;

  const preheader = `${count} voucher${count === 1 ? '' : 's'} expiring in the next 30 days${totalValue > 0 ? ` (${formatInr(totalValue)})` : ''}. Open Coupons to redeem before they expire.`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td style="padding:24px 24px 20px;background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <span style="display:inline-block;width:30px;height:30px;line-height:30px;text-align:center;border-radius:8px;background-color:#ffffff;color:#0f172a;font-size:17px;font-weight:700;vertical-align:middle;margin-right:10px;">&#8377;</span>
                    <span style="font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#cbd5e1;vertical-align:middle;">RuPay Tracker</span>
                  </td>
                  <td style="text-align:right;vertical-align:middle;font-size:12px;color:#94a3b8;">
                    ${escapeHtml(workspaceName)}
                  </td>
                </tr>
              </table>
              <h1 style="margin:18px 0 6px;font-size:22px;line-height:1.25;font-weight:700;color:#ffffff;">
                Daily expiry summary
              </h1>
              <p style="margin:0;font-size:14px;line-height:1.5;color:#cbd5e1;">
                ${summaryPill}
              </p>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td style="padding:20px 24px 12px;">
              <p style="margin:0;font-size:14px;line-height:1.55;color:#475569;">
                Here are the unused vouchers expiring in the next <strong>30 days</strong>, soonest first. For your security, voucher codes are never included in emails.
              </p>
            </td>
          </tr>

          <!-- Voucher List -->
          <tr>
            <td style="padding:4px 24px 8px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;">
                ${rowsHtml}
              </table>
            </td>
          </tr>

          <!-- CTA -->
          ${
            couponsUrl
              ? `<tr>
            <td style="padding:20px 24px 26px;" align="center">
              <a href="${escapeHtml(couponsUrl)}" style="display:inline-block;padding:12px 26px;background-color:#0f172a;color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;line-height:1;">
                Open Coupons &rarr;
              </a>
            </td>
          </tr>`
              : `<tr><td style="padding:0 0 24px;"></td></tr>`
          }

          <!-- Footer -->
          <tr>
            <td style="padding:16px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                Sent once daily for vouchers expiring within 30 days &middot; 30, 15, 7, 3 &amp; 1-day alerts.
              </p>
              ${
                unsubscribeUrl
                  ? `<p style="margin:6px 0 0;font-size:12px;line-height:1.5;color:#94a3b8;">
                <a href="${escapeHtml(unsubscribeUrl)}" style="color:#64748b;text-decoration:underline;">Unsubscribe from email reminders</a>
              </p>`
                  : ''
              }
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text: textLines.join('\n'), html };
}
