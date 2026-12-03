import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortalAccountView } from '@/domain/automation';
import { formatCooldown, formatDate, getStatusTone } from './account-detail-helpers';

describe('account-detail-helpers', () => {
  describe('getStatusTone', () => {
    it('returns emerald classes for connected', () => {
      expect(getStatusTone('connected')).toContain('emerald');
    });

    it('returns muted classes for paused', () => {
      expect(getStatusTone('paused')).toContain('muted');
    });

    it.each([
      'needs_attention',
      'credentials_expired',
      'portal_changed',
      'challenge_required',
    ] as const)('returns destructive classes for %s', (status) => {
      expect(getStatusTone(status)).toContain('destructive');
    });

    it('falls back to destructive classes for unknown status values', () => {
      const unknownStatus = 'unexpected_status' as PortalAccountView['status'];
      expect(getStatusTone(unknownStatus)).toContain('destructive');
    });
  });

  describe('formatDate', () => {
    it('returns "None yet" for null or empty strings', () => {
      expect(formatDate(null)).toBe('None yet');
      expect(formatDate('')).toBe('None yet');
    });

    it('formats dates in Asia/Kolkata across UTC midnight', () => {
      // 18:30 UTC is 00:00 IST next day (2 Apr 2026)
      expect(formatDate('2026-04-01T18:30:00.000Z')).toBe('2 Apr 2026');
    });

    it('formats midday UTC timestamps accurately', () => {
      expect(formatDate('2026-05-15T10:00:00.000Z')).toBe('15 May 2026');
    });
  });

  describe('formatCooldown', () => {
    const base = new Date(2026, 4, 10, 12, 0, 0);

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(base);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('returns null when dateStr is null', () => {
      expect(formatCooldown(null)).toBeNull();
    });

    it('formats same-day cooldown with "Today at ..." in Asia/Kolkata', () => {
      const target = new Date(base.getTime() + 2 * 3600_000);
      const expectedTime = target.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      });
      expect(formatCooldown(target.toISOString())).toBe(`Today at ${expectedTime}`);
    });

    it('formats next-day cooldown with "Tomorrow at ..."', () => {
      const target = new Date(base.getTime() + 24 * 3600_000);
      const expectedTime = target.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      });
      expect(formatCooldown(target.toISOString())).toBe(`Tomorrow at ${expectedTime}`);
    });

    it('formats future dates beyond tomorrow with explicit IST date', () => {
      const target = new Date(base.getTime() + 72 * 3600_000);
      const expectedDate = target.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        timeZone: 'Asia/Kolkata',
      });
      const expectedTime = target.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      });
      const formatted = formatCooldown(target.toISOString());
      expect(formatted).not.toMatch(/^(Today|Tomorrow) at /);
      expect(formatted).toBe(`${expectedDate} at ${expectedTime}`);
    });
  });
});
