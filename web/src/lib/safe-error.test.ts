import { describe, it, expect } from 'vitest';
import { sanitizeErrorMessage } from './safe-error';

describe('sanitizeErrorMessage', () => {
  it('strips stack traces and Drizzle SQL dumps', () => {
    const err = new Error(
      'Failed query: select * from app.benefit_instances where code = \'RUPS-123456\'\n    at run (/app/src/index.ts:10:5)',
    );
    const out = sanitizeErrorMessage(err);
    expect(out).not.toContain('select * from');
    expect(out).not.toContain('at run');
    expect(out).not.toContain('RUPS-123456');
    expect(out).toBe('Database query failed.');
  });

  it('redacts OTPs, phone numbers, and booking IDs while keeping safe domain text', () => {
    const msg = sanitizeErrorMessage(new Error('Order RUPS-987654 failed for +919876543210 (OTP 482910)'));
    expect(msg).not.toContain('RUPS-987654');
    expect(msg).not.toContain('9876543210');
    expect(msg).not.toContain('482910');
    expect(msg).toContain('Order [REDACTED_ORDER_ID] failed');
  });

  it('falls back gracefully for empty or non-string errors', () => {
    expect(sanitizeErrorMessage(new Error(''))).toContain('unexpected error');
    expect(sanitizeErrorMessage(null, 'Custom fallback')).toBe('Custom fallback');
  });
});
