'use client';

import { useState } from 'react';
import {
  Play,
  Pause,
  RotateCw,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  Terminal,
  Loader2,
  Cpu,
  Power,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { CloudWorkerStatus } from '@/lib/gcp-worker-client';
import {
  toggleAdminWorkerSchedulerAction,
  triggerAdminWorkerRunAction,
  getAdminWorkerStatusAction,
  toggleAdminWorkspaceAutomationAction,
} from '@/actions/admin-worker';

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

const IST_DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Kolkata',
});

function formatIST(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;

    const now = new Date();
    const day = IST_DAY_FORMAT.format(d);
    const isToday = day === IST_DAY_FORMAT.format(now);
    const tomorrow = new Date(now.getTime() + 86_400_000);
    const isTomorrow = day === IST_DAY_FORMAT.format(tomorrow);

    const timeStr = IST_TIME_FORMAT.format(d);
    const dateStr = IST_DATE_FORMAT.format(d);

    const prefix = isToday ? 'Today' : isTomorrow ? 'Tomorrow' : dateStr;
    return `${prefix} at ${timeStr} IST`;
  } catch {
    return isoString;
  }
}

export function CloudWorkerControl({
  initialStatus,
  initialWorkspaceAutomationEnabled = false,
}: {
  initialStatus: CloudWorkerStatus;
  initialWorkspaceAutomationEnabled?: boolean;
}) {
  const [status, setStatus] = useState<CloudWorkerStatus>(initialStatus);
  const [workspaceAutomationEnabled, setWorkspaceAutomationEnabled] = useState(
    initialWorkspaceAutomationEnabled,
  );
  const [togglingScheduler, setTogglingScheduler] = useState(false);
  const [togglingWorkspace, setTogglingWorkspace] = useState(false);
  const [triggeringRun, setTriggeringRun] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const isEnabled = status.schedulerState === 'ENABLED';
  const isPaused = status.schedulerState === 'PAUSED';

  async function handleRefresh() {
    setRefreshing(true);
    setFeedback(null);
    try {
      const updated = await getAdminWorkerStatusAction();
      setStatus(updated);
      setWorkspaceAutomationEnabled(updated.workspaceAutomationEnabled);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to refresh status from Google Cloud',
      });
    } finally {
      setRefreshing(false);
    }
  }

  async function handleToggleWorkspaceAutomation(enable: boolean) {
    setTogglingWorkspace(true);
    setFeedback(null);
    try {
      await toggleAdminWorkspaceAutomationAction({ enable });
      setWorkspaceAutomationEnabled(enable);
      setFeedback({
        type: 'success',
        message: enable
          ? 'Workspace Automation enabled! The Cloud Worker will now process accounts and initiate orders.'
          : 'Workspace Automation paused. The Cloud Worker will skip this workspace.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update Workspace Automation setting',
      });
    } finally {
      setTogglingWorkspace(false);
    }
  }

  async function handleToggleScheduler(enable: boolean) {
    setTogglingScheduler(true);
    setFeedback(null);
    try {
      await toggleAdminWorkerSchedulerAction({ enable });
      setStatus((prev) => ({
        ...prev,
        schedulerState: enable ? 'ENABLED' : 'PAUSED',
      }));
      setFeedback({
        type: 'success',
        message: enable
          ? 'Cloud Scheduler successfully resumed! The worker will wake up hourly.'
          : 'Cloud Scheduler successfully paused. Automated wake-ups are stopped.',
      });
      // Background refresh to pick up nextRunTime
      setTimeout(handleRefresh, 1500);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update Cloud Scheduler state',
      });
    } finally {
      setTogglingScheduler(false);
    }
  }

  async function handleTriggerRun() {
    setTriggeringRun(true);
    setFeedback(null);
    try {
      const res = await triggerAdminWorkerRunAction();
      if (!workspaceAutomationEnabled) {
        setFeedback({
          type: 'error',
          message: `Execution dispatched to Google Cloud Run (${res.executionName}), but Workspace Automation is currently PAUSED. The worker will skip all accounts unless Workspace Automation is enabled.`,
        });
      } else {
        setFeedback({
          type: 'success',
          message: `Execution dispatched to Google Cloud Run (${res.executionName})!`,
        });
      }
      setTimeout(handleRefresh, 3000);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to trigger Cloud Run Job execution',
      });
    } finally {
      setTriggeringRun(false);
    }
  }

  const logsExplorerUrl = `https://console.cloud.google.com/logs/viewer?project=${encodeURIComponent(
    status.projectId,
  )}&advancedFilter=${encodeURIComponent(
    `resource.type="cloud_run_job"\nresource.labels.job_name="${status.runJobName}"`,
  )}`;

  const cloudRunConsoleUrl = `https://console.cloud.google.com/run/jobs/details/${status.region}/${status.runJobName}/executions?project=${encodeURIComponent(
    status.projectId,
  )}`;

  return (
    <div className="space-y-4">
      {/* Feedback banner */}
      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs border ${
            feedback.type === 'success'
              ? 'bg-primary/10 border-primary/30 text-primary'
              : 'bg-destructive/10 border-destructive/30 text-destructive'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 font-medium">{feedback.message}</div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs opacity-70 hover:opacity-100 font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Compact Workspace Automation Status Strip */}
      {!workspaceAutomationEnabled ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-warning font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Workspace automation is paused — worker will skip all accounts.</span>
          </div>
          <Button
            variant="default"
            size="sm"
            disabled={togglingWorkspace}
            onClick={() => handleToggleWorkspaceAutomation(true)}
            className="h-7 px-3 text-xs rounded-lg bg-warning hover:bg-warning/90 text-white"
          >
            {togglingWorkspace ? (
              <Loader2 className="h-3 w-3 animate-spin mr-1" />
            ) : (
              <Power className="h-3 w-3 mr-1" />
            )}
            Enable
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/25 px-4 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-primary shrink-0" />
            <span className="font-medium text-foreground">Workspace automation active</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={togglingWorkspace}
            onClick={() => handleToggleWorkspaceAutomation(false)}
            className="h-7 px-2.5 text-xs text-muted-foreground hover:text-destructive"
          >
            {togglingWorkspace ? (
              <Loader2 className="h-3 w-3 animate-spin mr-1" />
            ) : (
              <Pause className="h-3 w-3 mr-1" />
            )}
            Pause
          </Button>
        </div>
      )}

      {/* Compact Scheduler & Controls Card */}
      <div className="rounded-xl border border-border/80 bg-card px-4 py-3.5 sm:px-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">Cloud Scheduler</span>
              {isEnabled ? (
                <Badge className="bg-primary/10 text-primary border-primary/25 gap-1 font-medium py-0 text-[11px]">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                  Active
                </Badge>
              ) : isPaused ? (
                <Badge variant="outline" className="border-warning/35 text-warning bg-warning/10 gap-1 font-medium py-0 text-[11px]">
                  <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                  Paused
                </Badge>
              ) : (
                <Badge variant="secondary" className="font-medium py-0 text-[11px]">
                  {status.schedulerState}
                </Badge>
              )}
            </div>
            <span className="text-muted-foreground">
              Cadence: <strong className="font-medium text-foreground">{status.scheduleInterval}</strong>
            </span>
            <span className="text-muted-foreground">
              Next: <strong className="font-medium text-foreground">{isEnabled ? formatIST(status.nextRunTime) : 'Paused'}</strong>
            </span>
            <span className="text-muted-foreground">
              Last: <strong className="font-medium text-foreground">{formatIST(status.lastRunTime)}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              disabled={refreshing}
              onClick={handleRefresh}
              className="h-8 px-2.5 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              title="Refresh status from Google Cloud"
            >
              <RotateCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </Button>

            {isEnabled ? (
              <Button
                variant="outline"
                size="sm"
                disabled={togglingScheduler}
                onClick={() => handleToggleScheduler(false)}
                className="h-8 px-3 gap-1.5 text-xs rounded-lg border-warning/40 text-warning hover:bg-warning/10"
              >
                {togglingScheduler ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Pause className="h-3 w-3 fill-current" />
                )}
                Pause Scheduler
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={togglingScheduler}
                onClick={() => handleToggleScheduler(true)}
                className="h-8 px-3 gap-1.5 text-xs rounded-lg"
              >
                {togglingScheduler ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Play className="h-3 w-3 fill-current" />
                )}
                Start Scheduler
              </Button>
            )}

            <Button
              variant="default"
              size="sm"
              disabled={triggeringRun}
              onClick={handleTriggerRun}
              className="h-8 px-3 gap-1.5 text-xs rounded-lg font-medium"
            >
              {triggeringRun ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Cpu className="h-3 w-3" />
              )}
              Trigger Run Now
            </Button>
          </div>
        </div>

        <p className="border-t border-border/50 pt-2 font-mono text-[11px] text-muted-foreground">
          {status.projectId} · {status.runJobName} · {status.region} · {status.timeZone}
        </p>
      </div>

      {/* Recent Cloud Run Executions Table */}
      <div className="rounded-xl border border-border/80 bg-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">Recent Cloud Run Executions</h3>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" asChild className="h-7 text-xs gap-1 px-2 text-primary hover:text-primary">
              <a href={cloudRunConsoleUrl} target="_blank" rel="noopener noreferrer">
                <span>GCP Console</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </Button>
            <Button variant="ghost" size="sm" asChild className="h-7 text-xs gap-1 px-2 text-muted-foreground hover:text-foreground">
              <a href={logsExplorerUrl} target="_blank" rel="noopener noreferrer">
                <span>Logs Explorer</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </Button>
          </div>
        </div>

        {status.recentExecutions.length === 0 ? (
          <div className="text-center py-6 text-xs text-muted-foreground rounded-lg border border-dashed border-border/70">
            No recent executions found.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border/60">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 text-muted-foreground border-b border-border/60">
                <tr>
                  <th className="py-2 px-3.5 font-medium">Execution</th>
                  <th className="py-2 px-3.5 font-medium">Status</th>
                  <th className="py-2 px-3.5 font-medium">Started (IST)</th>
                  <th className="py-2 px-3.5 font-medium">Completed (IST)</th>
                  <th className="py-2 px-3.5 font-medium text-right">Logs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 font-mono text-xs">
                {status.recentExecutions.map((exec) => (
                  <tr key={exec.name} className="hover:bg-muted/20 transition-colors">
                    <td className="py-2.5 px-3.5 font-medium text-foreground">{exec.name}</td>
                    <td className="py-2.5 px-3.5 font-sans">
                      {exec.running ? (
                        <Badge className="bg-secondary text-foreground border-border gap-1 font-medium py-0 text-[11px]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Running
                        </Badge>
                      ) : exec.succeeded ? (
                        <Badge className="bg-primary/10 text-primary border-primary/25 gap-1 font-medium py-0 text-[11px]">
                          <CheckCircle2 className="h-3 w-3" />
                          Succeeded
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="gap-1 font-medium py-0 text-[11px]">
                          <AlertCircle className="h-3 w-3" />
                          Failed
                        </Badge>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-muted-foreground font-sans">
                      {formatIST(exec.startTime)}
                    </td>
                    <td className="py-2.5 px-3.5 text-muted-foreground font-sans">
                      {formatIST(exec.completionTime)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-sans">
                      <a
                        href={exec.logUri || logsExplorerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline font-medium"
                      >
                        <span>Logs</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Compact CLI streaming note */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-4 py-2.5 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Terminal className="h-3.5 w-3.5 text-primary" />
          Live CLI logs:
        </span>
        <code className="rounded bg-zinc-950 px-2.5 py-1 font-mono text-[11px] text-zinc-200">
          ./worker/infra/logs.sh -f
        </code>
      </div>
    </div>
  );
}
