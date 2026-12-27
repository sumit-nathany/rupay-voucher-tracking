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
      setTriggerFeedback('⚡ Order run requested! The worker daemon will execute immediately. Watch your Telegram for any 3DS bank OTP prompt.');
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
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Automation"
        title="Automated Ordering"
        description="Automatically orders eligible RuPay vouchers in your priority queue."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Run Order Now Action */}
            <Button
              variant="outline"
              size="sm"
              disabled={triggeringOrder || busy || !enabled}
              onClick={() => void handleRunOrderNow()}
              className="h-10 px-4 text-sm font-medium gap-2 border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary rounded-xl"
              title="Trigger an automated order run immediately"
            >
              {triggeringOrder ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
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
                className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive h-10 px-4 text-sm font-medium gap-2 rounded-xl"
              >
                <PauseCircle className="h-4 w-4" />
                Pause Automation
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => void handleToggle(true)}
                className="h-10 px-4 text-sm font-medium gap-2 rounded-xl"
              >
                <PlayCircle className="h-4 w-4" />
                Enable Automation
              </Button>
            )}

            {/* Super Admin Cloud Worker Link */}
            {isSuperAdmin && (
              <Button
                variant="outline"
                size="sm"
                asChild
                className="h-10 px-4 text-sm font-medium gap-2 border-border/80 bg-muted/40 hover:bg-muted text-foreground rounded-xl"
                title="Super Admin: Google Cloud Worker & Scheduler Controls"
              >
                <Link href="/admin/worker">
                  <Cpu className="h-4 w-4 text-primary" />
                  <span>Cloud Worker</span>
                </Link>
              </Button>
            )}
          </div>
        }
      />

      {/* Schedule / Cooldown Status Strip */}
      {isCooldownActive && formattedUnlockLabel ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4 sm:p-5 text-sm text-foreground shadow-xs">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold text-foreground text-sm sm:text-base">
                Next eligible run: {formattedUnlockLabel}
              </p>
              <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
                Waiting for {nextRun?.accountLabel} portal cooldown
              </p>
            </div>
          </div>
          <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-xs font-medium px-3 py-1 self-start sm:self-auto">
            Cooldown active
          </Badge>
        </div>
      ) : !enabled ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4 sm:p-5 text-sm text-foreground shadow-xs">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0">
              <PauseCircle className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold text-foreground text-sm sm:text-base">Automation is paused</p>
              <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">Scheduled orders are suspended until resumed.</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleToggle(true)} className="h-9 px-3.5 text-xs font-medium bg-background rounded-xl">
            Resume
          </Button>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-border/80 bg-muted/20 px-5 py-3.5 text-sm text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" />
            <span className="font-medium text-foreground text-sm sm:text-base">
              Automation active
            </span>
            <span className="text-muted-foreground text-xs sm:text-sm">•</span>
            {nextRun?.reason === 'ready_now' ? (
              eligibleCount > 1 ? (
                <span className="text-xs sm:text-sm text-muted-foreground inline-flex items-center gap-1 flex-wrap">
                  <span>Ready to order (</span>
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="inline text-primary font-medium underline underline-offset-2 hover:text-primary/80 transition-colors cursor-pointer p-0 bg-transparent border-0"
                        >
                          {eligibleCount} Accounts
                        </button>
                      </TooltipTrigger>
                      <TooltipContent
                        side="top"
                        className="p-3 max-w-xs shadow-lg bg-popover text-popover-foreground border border-border"
                      >
                        <div className="space-y-1.5 text-xs">
                          <p className="font-semibold text-foreground flex items-center gap-1.5 border-b border-border/50 pb-1">
                            <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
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
                  <span>are eligible)</span>
                </span>
              ) : (
                <span className="text-xs sm:text-sm text-muted-foreground">
                  Ready to order ({eligibleAccounts[0]?.label || nextRun.accountLabel || 'Account'} is eligible)
                </span>
              )
            ) : (
              <span className="text-xs sm:text-sm text-muted-foreground">
                Scheduled daily at 02:00 AM IST
              </span>
            )}
          </div>
          <span className="text-xs sm:text-sm text-muted-foreground">Max 1 order / account / 24h</span>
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
