import type { PortalAccountView } from '@/domain/automation';

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

const IST_TIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

export function formatDate(dateStr: string | null): string {
  if (!dateStr) return 'None yet';
  return IST_DATE_FORMATTER.format(new Date(dateStr));
}

export function formatCooldown(dateStr: string | null): string | null {
  if (!dateStr) return null;
  const cd = new Date(dateStr);
  const now = new Date();
  const isToday = cd.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow = cd.toDateString() === tomorrow.toDateString();

  const timeStr = IST_TIME_FORMATTER.format(cd);

  const dayPrefix = isToday
    ? 'Today'
    : isTomorrow
    ? 'Tomorrow'
    : cd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

  return `${dayPrefix} at ${timeStr}`;
}

export function getStatusTone(status: PortalAccountView['status']): string {
  switch (status) {
    case 'connected':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'paused':
      return 'border-muted-foreground/30 bg-muted/40 text-muted-foreground';
    case 'needs_attention':
    case 'credentials_expired':
    case 'portal_changed':
    case 'challenge_required':
      return 'border-destructive/30 bg-destructive/10 text-destructive';
    default:
      return 'border-destructive/30 bg-destructive/10 text-destructive';
  }
}
