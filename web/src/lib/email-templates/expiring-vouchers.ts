/**
 * Daily Summary Email Template
 *
 * Single source of truth for the HTML and plain-text email sent once per
 * workspace per day (to the confirmed login email only).
 *
 * Covers all 3 actionable groups:
 *   1. Coupons expiring soon (next 30 days)
 *   2. Order deadlines approaching (next 30 days)
 *   3. Ordered benefits still waiting on a coupon (7+ days)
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

export interface OrderActionTemplateItem {
  merchant: string;
  benefitName: string;
  targetDate: string | null; // orderDeadline or orderDate (YYYY-MM-DD)
  daysCount: number; // daysRemaining for order_lapse, daysOpen for stale_order
  cashValue: number | null;
}

export interface ExpiringVouchersEmailInput {
  workspaceName: string;
  items: ExpiringVoucherTemplateItem[];
  orderDeadlines?: OrderActionTemplateItem[];
  staleOrders?: OrderActionTemplateItem[];
  couponsUrl?: string;
  benefitsUrl?: string;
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

let INR_FORMATTER: Intl.NumberFormat | null = null;
try {
  INR_FORMATTER = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  });
} catch {
  INR_FORMATTER = null;
}

function formatInr(amount: number): string {
  if (INR_FORMATTER) {
    try {
      return INR_FORMATTER.format(amount);
    } catch {
      return `₹${amount}`;
    }
  }
  return `₹${amount}`;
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

function renderGroupedActionRows(items: OrderActionTemplateItem[], kind: 'deadline' | 'stale'): string {
  const byMerchant = new Map<string, { count: number; totalValue: number; keyDays: number }>();
  for (const item of items) {
    const key = item.merchant.trim() || item.benefitName.trim() || 'Benefit';
    const cur = byMerchant.get(key) ?? {
      count: 0,
      totalValue: 0,
      keyDays: kind === 'deadline' ? item.daysCount : item.daysCount,
    };
    cur.count += 1;
    if (item.cashValue && item.cashValue > 0) cur.totalValue += item.cashValue;
    cur.keyDays = kind === 'deadline' ? Math.min(cur.keyDays, item.daysCount) : Math.max(cur.keyDays, item.daysCount);
    byMerchant.set(key, cur);
  }

  const entries = Array.from(byMerchant.entries()).sort((a, b) =>
    kind === 'deadline' ? a[1].keyDays - b[1].keyDays : b[1].keyDays - a[1].keyDays,
  );

  return entries
    .map(([merchant, g], idx) => {
      const isLast = idx === entries.length - 1;
      const borderBottom = isLast ? 'none' : '1px solid #f1f5f9';
      const subLabel =
        kind === 'deadline'
          ? g.keyDays <= 0
            ? 'Due today'
            : `Earliest due in ${g.keyDays} day${g.keyDays === 1 ? '' : 's'}`
          : `Oldest waiting ${g.keyDays} day${g.keyDays === 1 ? '' : 's'}`;
      return `
        <tr>
          <td style="padding:12px 16px;border-bottom:${borderBottom};vertical-align:middle;">
            <div style="font-size:14px;font-weight:600;color:#0f172a;">${escapeHtml(merchant)} &times;${g.count}</div>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(subLabel)}</div>
          </td>
          <td style="padding:12px 16px;border-bottom:${borderBottom};vertical-align:middle;text-align:right;white-space:nowrap;">
            ${g.totalValue > 0 ? `<span style="font-size:14px;font-weight:600;color:#0f172a;">${escapeHtml(formatInr(g.totalValue))}</span>` : ''}
          </td>
        </tr>`;
    })
    .join('');
}

export function renderExpiringVouchersEmail(input: ExpiringVouchersEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const { workspaceName, items, orderDeadlines = [], staleOrders = [], couponsUrl, benefitsUrl, unsubscribeUrl } = input;
  const expiringCount = items.length;
  const deadlineCount = orderDeadlines.length;
  const staleCount = staleOrders.length;
  const totalItems = expiringCount + deadlineCount + staleCount;
  const totalValue = items.reduce(
    (sum, item) => sum + (item.cashValue && item.cashValue > 0 ? item.cashValue : 0),
    0,
  );
  const urgentCount = items.filter((i) => i.daysRemaining <= 7).length;

  const subject =
    expiringCount > 0 && deadlineCount === 0 && staleCount === 0
      ? urgentCount > 0 && urgentCount < expiringCount
        ? `RuPay Tracker: ${expiringCount} vouchers expiring soon (${urgentCount} this week)`
        : `RuPay Tracker: ${expiringCount} voucher${expiringCount === 1 ? '' : 's'} expiring soon`
      : `RuPay Tracker: Daily summary (${totalItems} item${totalItems === 1 ? '' : 's'} need attention)`;

  // Plain-text fallback
  const textLines: string[] = [`RuPay Tracker — Daily summary (${workspaceName})`, ''];
  if (expiringCount > 0) {
    textLines.push(`Coupons expiring soon (${expiringCount}):`);
    for (const item of items) {
      const valuePart = item.cashValue && item.cashValue > 0 ? ` (${formatInr(item.cashValue)})` : '';
      const meta = urgencyMeta(item.daysRemaining);
      textLines.push(`- ${item.merchant} — ${item.voucherName}${valuePart} · Expires ${formatDateReadable(item.expiryDate)} (${meta.label})`);
    }
    textLines.push('');
  }
  if (deadlineCount > 0) {
    textLines.push(`Order deadlines approaching (${deadlineCount}):`);
    for (const item of orderDeadlines) {
      const label = item.daysCount <= 0 ? 'due today' : `due in ${item.daysCount} day(s)`;
      textLines.push(`- ${item.merchant} — ${item.benefitName} (${label})`);
    }
    textLines.push('');
  }
  if (staleCount > 0) {
    textLines.push(`Waiting on coupon (${staleCount}):`);
    for (const item of staleOrders) {
      textLines.push(`- ${item.merchant} — ${item.benefitName} (waiting ${item.daysCount} day(s))`);
    }
    textLines.push('');
  }
  textLines.push('For security, voucher codes are not included in emails.');
  if (couponsUrl) textLines.push(`Open Coupons: ${couponsUrl}`);
  if (benefitsUrl) textLines.push(`Review Benefits: ${benefitsUrl}`);
  if (unsubscribeUrl) textLines.push(`Unsubscribe: ${unsubscribeUrl}`);

  // Expiring HTML rows
  const expiringRowsHtml = items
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

  const summaryParts: string[] = [];
  if (expiringCount > 0) summaryParts.push(`${expiringCount} expiring`);
  if (deadlineCount > 0) summaryParts.push(`${deadlineCount} to order`);
  if (staleCount > 0) summaryParts.push(`${staleCount} awaiting coupon`);
  const summaryPill =
    summaryParts.join(' &middot; ') +
    (totalValue > 0 ? ` &middot; ${escapeHtml(formatInr(totalValue))} expiring` : '');

  const preheader = `${totalItems} item${totalItems === 1 ? '' : 's'} in your daily summary: ${summaryParts.join(', ')}.`;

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
                Daily summary
              </h1>
              <p style="margin:0;font-size:14px;line-height:1.5;color:#cbd5e1;">
                ${summaryPill || 'All caught up'}
              </p>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td style="padding:20px 24px 8px;">
              <p style="margin:0;font-size:14px;line-height:1.55;color:#475569;">
                Here is your once-a-day overview. For your security, voucher codes are never included in emails.
              </p>
            </td>
          </tr>

          ${
            expiringCount > 0
              ? `<tr>
            <td style="padding:12px 24px 6px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:8px;">
                Coupons expiring soon (${expiringCount})
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;">
                ${expiringRowsHtml}
              </table>
            </td>
          </tr>`
              : ''
          }

          ${
            deadlineCount > 0
              ? `<tr>
            <td style="padding:16px 24px 6px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:8px;">
                Order deadlines approaching (${deadlineCount})
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;">
                ${renderGroupedActionRows(orderDeadlines, 'deadline')}
              </table>
            </td>
          </tr>`
              : ''
          }

          ${
            staleCount > 0
              ? `<tr>
            <td style="padding:16px 24px 6px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:8px;">
                Waiting on coupon (${staleCount})
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;">
                ${renderGroupedActionRows(staleOrders, 'stale')}
              </table>
            </td>
          </tr>`
              : ''
          }

          <!-- CTA -->
          <tr>
            <td style="padding:22px 24px 26px;" align="center">
              ${
                couponsUrl
                  ? `<a href="${escapeHtml(couponsUrl)}" style="display:inline-block;padding:11px 22px;background-color:#0f172a;color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;line-height:1;margin:0 4px 8px;">Open Coupons &rarr;</a>`
                  : ''
              }
              ${
                benefitsUrl
                  ? `<a href="${escapeHtml(benefitsUrl)}" style="display:inline-block;padding:11px 22px;background-color:#f1f5f9;color:#0f172a;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;line-height:1;margin:0 4px 8px;">Review Benefits</a>`
                  : ''
              }
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:16px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                Sent once daily &middot; Expiring vouchers (30d), order deadlines, and pending coupons.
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
