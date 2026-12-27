'use client';

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Bell, CheckCircle2, Mail, MessageSquare, Send } from 'lucide-react';
import type {
  HolderNotificationPreferenceView,
  WorkspaceNotificationSettingsView,
} from '@/domain/reminders';
import {
  sendTestReminderAction,
  updateHolderNotificationPreferenceAction,
  updateWorkspaceNotificationSettingsAction,
} from '@/actions/reminders';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface ReminderOverviewData {
  settings: WorkspaceNotificationSettingsView;
  holders: HolderNotificationPreferenceView[];
  duePreviewCount: number;
  recentLogs: Array<{
    id: string;
    reminderType: string;
    daysBefore: number | null;
    channel: string | null;
    sentAt: string | null;
  }>;
  channels: {
    telegramConnected: boolean;
    whatsappPhoneSet: boolean;
    whatsappTemplateConfigured: boolean;
    emailStatus: { configured: boolean; provider: string; note: string };
  };
}

export function ReminderSettingsSection({ initial }: { initial: ReminderOverviewData }) {
  const [muted, setMuted] = React.useState(initial.settings.muted);
  const [emailEnabled, setEmailEnabled] = React.useState(initial.settings.emailEnabled);
  const [telegramEnabled, setTelegramEnabled] = React.useState(initial.settings.telegramEnabled);
  const [whatsappEnabled, setWhatsappEnabled] = React.useState(initial.settings.whatsappEnabled);
  const [daysInput, setDaysInput] = React.useState(initial.settings.daysBefore.join(', '));
  const [digestHourIst, setDigestHourIst] = React.useState(initial.settings.digestHourIst);
  const [staleOrderDays, setStaleOrderDays] = React.useState(initial.settings.staleOrderDays);
  const [holders, setHolders] = React.useState(initial.holders);

  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const parsedDays = Array.from(
      new Set(
        daysInput
          .split(',')
          .map((s) => Number.parseInt(s.trim(), 10))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 90),
      ),
    );
    if (parsedDays.length === 0) {
      setFeedback({ ok: false, text: 'Enter at least one valid day offset (0–90).' });
      return;
    }

    setSaving(true);
    try {
      const updated = await updateWorkspaceNotificationSettingsAction({
        muted,
        emailEnabled,
        telegramEnabled,
        whatsappEnabled,
        daysBefore: parsedDays,
        digestHourIst,
        staleOrderDays,
      });
      setDaysInput(updated.daysBefore.join(', '));
      setFeedback({ ok: true, text: 'Reminder settings saved.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save reminder settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestSend() {
    setFeedback(null);
    setTesting(true);
    try {
      const res = await sendTestReminderAction();
      if (res.sentChannels.length === 0 && res.errors.length === 0) {
        setFeedback({
          ok: false,
          text: 'No enabled delivery channel was ready. Link Telegram or enable Email digests first.',
        });
      } else if (res.errors.length > 0) {
        setFeedback({
          ok: false,
          text: `Sent via [${res.sentChannels.join(', ') || 'none'}]; issues: ${res.errors.join(' | ')}`,
        });
      } else {
        setFeedback({
          ok: true,
          text: `Test digest dispatched via: ${res.sentChannels.join(', ')}.`,
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to send test reminder.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function toggleHolderEmail(holderId: string, nextVal: boolean) {
    setFeedback(null);
    setHolders((prev) =>
      prev.map((h) => (h.holderId === holderId ? { ...h, emailEnabled: nextVal } : h)),
    );
    try {
      await updateHolderNotificationPreferenceAction({ holderId, emailEnabled: nextVal });
    } catch (err) {
      setHolders((prev) =>
        prev.map((h) => (h.holderId === holderId ? { ...h, emailEnabled: !nextVal } : h)),
      );
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not update holder preference.',
      });
    }
  }

  return (
    <Card className="border-border/70">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" aria-hidden />
            <CardTitle className="text-base">Proactive Benefit Reminders</CardTitle>
          </div>
          <Badge variant={muted ? 'secondary' : initial.duePreviewCount > 0 ? 'warning' : 'success'}>
            {muted ? 'Muted' : `${initial.duePreviewCount} due item${initial.duePreviewCount === 1 ? '' : 's'}`}
          </Badge>
        </div>
        <CardDescription className="text-xs">
          Receive alerts before order deadlines lapse, before coupons expire, or when ordered coupons stay unreceived.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        {feedback && (
          <div
            role="status"
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                : 'border-destructive/30 bg-destructive/10 text-destructive'
            }`}
          >
            {feedback.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2.5 rounded-lg border border-border/70 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={muted}
                onChange={(e) => setMuted(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="space-y-0.5 text-xs">
                <span className="block font-semibold text-foreground">Mute all workspace reminders</span>
                <span className="block text-muted-foreground">
                  Suppresses automated Telegram, email, and WhatsApp digests while keeping the in-app bell active.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-lg border border-border/70 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="space-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden /> Telegram Digest
                  <Badge variant={initial.channels.telegramConnected ? 'success' : 'secondary'} className="text-[10px]">
                    {initial.channels.telegramConnected ? 'Linked' : 'Not linked'}
                  </Badge>
                </span>
                <span className="block text-muted-foreground">
                  Uses your connected bot chat from <Link href="/automation" className="underline">Automation</Link>. Send <code>/remind</code> anytime.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-lg border border-border/70 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="space-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Mail className="h-3.5 w-3.5" aria-hidden /> Email Digest
                  <Badge variant={initial.channels.emailStatus.configured ? 'success' : 'secondary'} className="text-[10px]">
                    {initial.channels.emailStatus.configured ? initial.channels.emailStatus.provider : 'Dry-run log'}
                  </Badge>
                </span>
                <span className="block text-muted-foreground">
                  {initial.channels.emailStatus.note}
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-lg border border-border/70 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappEnabled}
                onChange={(e) => setWhatsappEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="space-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  WhatsApp Template Digest
                  <Badge variant={initial.channels.whatsappTemplateConfigured ? 'success' : 'secondary'} className="text-[10px]">
                    {initial.channels.whatsappTemplateConfigured ? 'Ready' : 'Template pending'}
                  </Badge>
                </span>
                <span className="block text-muted-foreground">
                  Requires an approved Meta Business utility template before proactive out-of-window sends succeed.
                </span>
              </span>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="rem-days" className="text-xs font-semibold">Remind days before</Label>
              <Input
                id="rem-days"
                value={daysInput}
                onChange={(e) => setDaysInput(e.target.value)}
                placeholder="30, 15, 7, 3, 1"
                className="text-sm"
              />
              <p className="text-[11px] text-muted-foreground">Comma-separated day offsets.</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rem-hour" className="text-xs font-semibold">Daily digest hour (IST)</Label>
              <select
                id="rem-hour"
                value={digestHourIst}
                onChange={(e) => setDigestHourIst(Number(e.target.value))}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00 IST
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rem-stale" className="text-xs font-semibold">Stale order alert (days)</Label>
              <Input
                id="rem-stale"
                type="number"
                min={1}
                max={60}
                value={staleOrderDays}
                onChange={(e) => setStaleOrderDays(Math.max(1, Number(e.target.value) || 7))}
                className="text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={saving || testing}>
              {saving ? 'Saving…' : 'Save reminder settings'}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={saving || testing} onClick={handleTestSend} className="gap-1.5">
              <Send className="h-3.5 w-3.5" aria-hidden />
              {testing ? 'Sending…' : 'Send test reminder'}
            </Button>
          </div>
        </form>

        {holders.length > 0 && (
          <div className="space-y-2 border-t border-border/60 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Per-Holder Email Preferences
            </h3>
            <ul className="divide-y divide-border/50 rounded-lg border border-border/70">
              {holders.map((h) => (
                <li key={h.holderId} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">{h.holderName}</p>
                    <p className="text-muted-foreground truncate">{h.email ?? 'No email on holder record'}</p>
                  </div>
                  <label className="flex items-center gap-2 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={h.emailEnabled}
                      onChange={(e) => toggleHolderEmail(h.holderId, e.target.checked)}
                      className="h-4 w-4"
                    />
                    <span>Email alerts</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}

        {initial.recentLogs.length > 0 && (
          <div className="space-y-2 border-t border-border/60 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Recent Dispatches
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {initial.recentLogs.slice(0, 6).map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2">
                  <span>
                    {l.reminderType} ({l.daysBefore ?? 0}d) · {l.channel ?? 'in_app'}
                  </span>
                  <span className="font-mono text-[11px]">
                    {l.sentAt ? new Date(l.sentAt).toLocaleDateString('en-IN') : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
