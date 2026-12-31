import { describe, it, expect } from 'vitest';
import { maskIdentifier, maskPhoneNumber, redactLogText } from './log-redact';

const FOUR_PLUS_DIGITS = /\d{4,}/;

describe('log-redact', () => {
  it('masks Telegram chat IDs without leaving 4+ consecutive digits', () => {
    expect(maskIdentifier(null)).toBe('[none]');
    expect(maskIdentifier('')).toBe('[none]');
    expect(maskIdentifier('123')).toBe('***');

    const masked = maskIdentifier('987654821');
    expect(masked).toBe('***821');
    expect(masked).not.toMatch(FOUR_PLUS_DIGITS);
  });

  it('masks phone numbers without leaving 4+ consecutive digits', () => {
    expect(maskPhoneNumber(undefined)).toBe('[none]');
    expect(maskPhoneNumber('9876543210')).toBe('*******210');
    expect(maskPhoneNumber('9876543210')).not.toMatch(FOUR_PLUS_DIGITS);

    const intl = maskPhoneNumber('+919876547890');
    expect(intl).toBe('+91*******890');
    expect(intl).not.toMatch(FOUR_PLUS_DIGITS);
  });

  it('redacts OTP codes, phone numbers, and booking IDs from log text while preserving UUIDs', () => {
    const uuid = '5c0f1e32-9179-47c7-8623-145ebd4fa6f8';
    const raw = `Challenge ${uuid} OTP 482910 for +919876543210 ref RUPS-12345678`;
    const redacted = redactLogText(raw);

    expect(redacted).toContain(uuid);
    expect(redacted).not.toContain('482910');
    expect(redacted).not.toContain('9876543210');
    expect(redacted).not.toContain('RUPS-12345678');
  });

  it('redacts normal and plus-addressed email addresses while preserving UUIDs', () => {
    const uuid = 'c55818d7-7fcd-49a6-a270-cb908a9a0840';
    const raw =
      `Inbound from alice.smith1234@example.co.in to vouchers+abc123@in.cardperks.in ` +
      `for workspace ${uuid} OTP 774411 ref RUPS-99887766`;
    const redacted = redactLogText(raw);

    expect(redacted).toContain(uuid);
    expect(redacted).toContain('[REDACTED_EMAIL]');
    expect(redacted).not.toContain('alice.smith1234@example.co.in');
    expect(redacted).not.toContain('vouchers+abc123@in.cardperks.in');
    expect(redacted).not.toContain('example.co.in');
    expect(redacted).not.toContain('cardperks.in');
    expect(redacted).not.toContain('774411');
    expect(redacted).not.toContain('RUPS-99887766');
  });
});
