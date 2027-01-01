'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  PauseCircle,
  PlayCircle,
  Clock,
  Loader2,
  CheckCircle2,
  Play,
  Cpu,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/layout/page-header';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  saveAutomationSettingsAction,
  triggerManualOrderAction,
} from '@/actions/automation';

const IST_TIME_FORMAT = new Intl.DateTimeFormat('en-IN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

const IST_DATE_FORMAT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Kolkata',
});

export interface NextRunView {
  eligibleNow: boolean;
  nextRunAt: string | null;
  accountLabel: string | null;
  eligibleAccounts?: Array<{ id: string; label: string }>;
  reason: 'ready_now' | 'waiting_for_cooldown' | 'no_accounts' | 'automation_paused';
}

export function AutomationHeader({
  enabled,
  nextRun,
  isSuperAdmin,
}: {
  enabled: boolean;
  hasAttentionAccounts?: boolean;
  nextRun?: NextRunView;
  isSuperAdmin?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual Trigger State
  const [triggeringOrder, setTriggeringOrder] = useState(false);
  const [triggerFeedback, setTriggerFeedback] = useState<string | null>(null);

  async function handleToggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await saveAutomationSettingsAction({ enabled: next });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update automation settings');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunOrderNow() {
    setTriggeringOrder(true);
    setTriggerFeedback(null);
    try {
      await triggerManualOrderAction();
      setTriggerFeedback('Order run requested! The worker daemon will execute immediately. Watch your Telegram for any 3DS bank OTP prompt.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to trigger automated order');
    } finally {
      setTriggeringOrder(false);
    }
  }

  const isCooldownActive = Boolean(
    nextRun?.nextRunAt && new Date(nextRun.nextRunAt) > new Date(),
  );

  let formattedUnlockLabel: string | null = null;
  if (nextRun?.nextRunAt) {
    const nextRunDate = new Date(nextRun.nextRunAt);
    const now = new Date();
    const isToday = nextRunDate.toDateString() === now.toDateString();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const isTomorrow = nextRunDate.toDateString() === tomorrow.toDateString();

    const timeStr = IST_TIME_FORMAT.format(nextRunDate);
    const dateStr = IST_DATE_FORMAT.format(nextRunDate);
    const dayPrefix = isToday ? 'Today' : isTomorrow ? 'Tomorrow' : dateStr;
    formattedUnlockLabel = `${dayPrefix} at ${timeStr} IST`;
  }

  const eligibleAccounts =
    nextRun?.eligibleAccounts && nextRun.eligibleAccounts.length > 0
      ? nextRun.eligibleAccounts
      : nextRun?.accountLabel
        ? [{ id: '', label: nextRun.accountLabel }]
        : [];
  const eligibleCount = eligibleAccounts.length;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Personal ledger"
        title="Automation"
        description="Manage your ordering queue, account readiness and recent activity."
        className="mb-1"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Run Order Now Action */}
            <Button
              variant="outline"
              size="sm"
              disabled={triggeringOrder || busy || !enabled}
              onClick={() => void handleRunOrderNow()}
              className="h-9 px-3 text-xs font-medium gap-1.5 border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary rounded-lg"
              title="Trigger an automated order run immediately"
            >
              {triggeringOrder ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              Run Order Now
            </Button>

            {/* Toggle Automation Button */}
            {enabled ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleToggle(false)}
                className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive h-9 px-3 text-xs font-medium gap-1.5 rounded-lg"
              >
                <PauseCircle className="h-3.5 w-3.5" />
                Pause
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => void handleToggle(true)}
                className="h-9 px-3 text-xs font-medium gap-1.5 rounded-lg"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Enable
              </Button>
            )}

            {/* Super Admin Cloud Worker Link */}
            {isSuperAdmin && (
              <Button
                variant="ghost"
                size="sm"
                asChild
                className="h-9 px-2.5 text-xs font-medium gap-1.5 text-muted-foreground hover:text-foreground rounded-lg"
                title="Super Admin: Google Cloud Worker & Scheduler Controls"
              >
                <Link href="/admin/worker">
                  <Cpu className="h-3.5 w-3.5 text-primary" />
                  <span>Cloud Worker</span>
                </Link>
              </Button>
            )}
          </div>
        }
      />

      {/* Schedule / Cooldown Status Strip */}
      {isCooldownActive && formattedUnlockLabel ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/25 bg-warning/5 px-3.5 py-2 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 text-warning shrink-0" />
            <span className="font-medium">Next run: {formattedUnlockLabel}</span>
            <span className="text-muted-foreground">· {nextRun?.accountLabel} cooldown</span>
          </div>
          <Badge variant="outline" className="border-warning/30 bg-warning/10 text-warning text-[11px] font-medium py-0">
            Cooldown
          </Badge>
        </div>
      ) : !enabled ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/25 bg-warning/5 px-3.5 py-2 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <PauseCircle className="h-3.5 w-3.5 text-warning shrink-0" />
            <span className="font-medium">Automation paused</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleToggle(true)} className="h-7 px-2.5 text-xs bg-card rounded-lg">
            Resume
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-primary shrink-0" />
            <span className="font-medium text-foreground">Active</span>
            <span>·</span>
            {nextRun?.reason === 'ready_now' ? (
              eligibleCount > 1 ? (
                <span className="inline-flex items-center gap-1 flex-wrap">
                  <span>Ready (</span>
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="inline text-primary font-medium underline underline-offset-2 hover:text-primary/80 transition-colors cursor-pointer p-0 bg-transparent border-0"
                        >
                          {eligibleCount} accounts
                        </button>
                      </TooltipTrigger>
                      <TooltipContent
                        side="top"
                        className="p-3 max-w-xs shadow-lg bg-popover text-popover-foreground border border-border"
                      >
                        <div className="space-y-1.5 text-xs">
                          <p className="font-semibold text-foreground flex items-center gap-1.5 border-b border-border/50 pb-1">
                            <span className="flex h-2 w-2 rounded-full bg-primary shrink-0" />
                            Eligible Accounts ({eligibleCount})
                          </p>
                          <ul className="space-y-1 text-muted-foreground pt-0.5">
                            {eligibleAccounts.map((acc, idx) => (
                              <li
                                key={acc.id || `${acc.label}-${idx}`}
                                className="font-medium text-foreground flex items-center gap-1.5"
                              >
                                <span className="text-muted-foreground">•</span>
                                <span>{acc.label}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <span>eligible)</span>
                </span>
              ) : (
                <span>
                  Ready ({eligibleAccounts[0]?.label || nextRun.accountLabel || 'Account'})
                </span>
              )
            ) : (
              <span>Daily at 02:00 AM IST</span>
            )}
          </div>
          <span>1 order / account / 24h</span>
        </div>
      )}

      {/* Instant Feedback / Notification Banners */}
      {triggerFeedback && (
        <div className="flex items-start gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 text-sky-900 dark:text-sky-200">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400 mt-0.5" />
          <div className="space-y-1 text-xs">
            <p className="font-semibold text-sm">Order Run Triggered</p>
            <p className="text-muted-foreground/90">{triggerFeedback}</p>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
