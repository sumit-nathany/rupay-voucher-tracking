import { redactLogText } from './log-redact';

const DEFAULT_ERROR_MESSAGE = 'An unexpected error occurred while loading this page.';

/**
 * Extract a user-safe message from an unknown thrown value:
 * - strips stack trace lines (`at ...`)
 * - strips SQL statement dumps (`Failed query: ...`)
 * - redacts OTPs, phone numbers, and RuPay booking IDs
 */
export function sanitizeErrorMessage(err: unknown, fallback = DEFAULT_ERROR_MESSAGE): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw) return fallback;

  const firstParagraph = raw.split(/\n\s*at\s+/)[0] ?? '';
  const withoutSql = firstParagraph.replace(/\bFailed query:\s*[\s\S]*/i, 'Database query failed.');
  const singleLine = withoutSql.replace(/\s+/g, ' ').trim();
  if (!singleLine) return fallback;

  const scrubbed = redactLogText(singleLine);
  return scrubbed.length > 220 ? `${scrubbed.slice(0, 217)}...` : scrubbed;
}
