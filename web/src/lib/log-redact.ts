/**
 * Helpers for masking secrets and PII (OTPs, phone numbers, chat IDs,
 * booking IDs) before writing server logs or error summaries.
 */

/**
 * Mask a numeric/string identifier (Telegram chat ID, phone tail, etc.)
 * keeping at most the last 3 characters so no digit run >= 4 appears in logs.
 */
export function maskIdentifier(value: string | null | undefined): string {
  if (!value) return '[none]';
  const trimmed = value.trim();
  if (!trimmed) return '[none]';
  if (trimmed.length <= 3) return '***';
  return `***${trimmed.slice(-3)}`;
}

/**
 * Mask a phone number for server logs, preserving at most a short country
 * indicator and the last 3 digits (no digit run >= 4 remains).
 */
export function maskPhoneNumber(phone: string | null | undefined): string {
  if (!phone) return '[none]';
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '[none]';
  if (digits.length <= 3) return '***';
  const hasPlus = phone.trim().startsWith('+');
  if (digits.length >= 11) {
    const cc = digits.slice(0, 2);
    return `${hasPlus ? '+' : ''}${cc}${'*'.repeat(digits.length - 5)}${digits.slice(-3)}`;
  }
  return `${'*'.repeat(Math.max(3, digits.length - 3))}${digits.slice(-3)}`;
}

/**
 * Scrub accidental secrets/identifiers (emails, booking IDs, OTPs, phone
 * numbers) from arbitrary log text while leaving standard lowercase
 * hyphenated UUIDs intact.
 */
export function redactLogText(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\bRUP[A-Z0-9]*-\d[A-Z0-9-]*\b/g, '[REDACTED_ORDER_ID]')
    .replace(/(?<![a-f0-9-])(?:\+?\d[\d\s-]{6,}\d|\d{4,8})(?![a-f0-9-])/g, '[REDACTED_NUM]');
}
