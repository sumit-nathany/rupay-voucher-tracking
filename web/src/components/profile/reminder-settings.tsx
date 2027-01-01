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
  updateWorkspaceNotificationSettingsAction,
} from '@/actions/reminders';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const IN_DATE_FORMAT = new Intl.DateTimeFormat('en-IN');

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

  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      await updateWorkspaceNotificationSettingsAction({
        muted,
        emailEnabled,
        telegramEnabled,
        whatsappEnabled,
      });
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

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" aria-hidden />
            <CardTitle className="text-xl font-semibold tracking-tight">Reminders</CardTitle>
          </div>
          <Badge variant={muted ? 'secondary' : initial.duePreviewCount > 0 ? 'warning' : 'success'}>
            {muted ? 'Muted' : `${initial.duePreviewCount} due item${initial.duePreviewCount === 1 ? '' : 's'}`}
          </Badge>
        </div>
        <CardDescription className="text-sm leading-relaxed">
          Automatic reminders go out <strong>30, 15, 7, 3, and 1 day</strong> before expiry (daily around 9:00 AM IST), and after 7 days for ordered benefits still waiting on a coupon.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        {feedback && (
          <div
            role="status"
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.ok
                ? 'border-primary/30 bg-primary/10 text-primary dark:text-primary'
                : 'border-destructive/30 bg-destructive/10 text-destructive'
            }`}
          >
            {feedback.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-background/40 p-4 cursor-pointer transition-colors hover:border-primary/40">
              <input
                type="checkbox"
                checked={muted}
                onChange={(e) => setMuted(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="min-w-0 space-y-1 text-sm">
                <span className="block font-semibold text-foreground">Mute all reminders</span>
                <span className="block text-muted-foreground">
                  Pauses automated email, Telegram, and WhatsApp alerts while keeping the in-app bell active.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-background/40 p-4 cursor-pointer transition-colors hover:border-primary/40">
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="min-w-0 space-y-1 text-sm">
                <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                  <Mail className="h-3.5 w-3.5" aria-hidden /> Email Digest
                  <Badge variant={initial.channels.emailStatus.configured ? 'success' : 'secondary'} className="text-[10px]">
                    {initial.channels.emailStatus.configured ? initial.channels.emailStatus.provider : 'Not connected'}
                  </Badge>
                </span>
                <span className="block text-muted-foreground">
                  {initial.channels.emailStatus.note}
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-background/40 p-4 cursor-pointer transition-colors hover:border-primary/40">
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="min-w-0 space-y-1 text-sm">
                <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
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

            <label className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-background/40 p-4 cursor-pointer transition-colors hover:border-primary/40">
              <input
                type="checkbox"
                checked={whatsappEnabled}
                onChange={(e) => setWhatsappEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span className="min-w-0 space-y-1 text-sm">
                <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                  WhatsApp Template Digest
                  <Badge variant={initial.channels.whatsappTemplateConfigured ? 'success' : 'secondary'} className="text-[10px]">
                    {initial.channels.whatsappTemplateConfigured ? 'Ready' : 'Coming next'}
                  </Badge>
                </span>
                <span className="block text-muted-foreground">
                  Requires an approved Meta Business utility template before proactive alerts can be sent.
                </span>
              </span>
            </label>
          </div>

          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            <Button type="submit" size="sm" disabled={saving || testing}>
              {saving ? 'Saving…' : 'Save reminder settings'}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={saving || testing} onClick={handleTestSend} className="gap-1.5">
              <Send className="h-3.5 w-3.5" aria-hidden />
              {testing ? 'Sending…' : 'Send test reminder'}
            </Button>
          </div>
        </form>

        {initial.recentLogs.length > 0 && (
          <div className="space-y-2 border-t border-border/60 pt-4">
            <h3 className="text-sm font-semibold text-foreground">
              Recent Dispatches
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {initial.recentLogs.slice(0, 6).map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2">
                  <span>
                    {l.reminderType} ({l.daysBefore ?? 0}d) · {l.channel ?? 'in_app'}
                  </span>
                  <span className="font-mono text-[11px]">
                    {l.sentAt ? IN_DATE_FORMAT.format(new Date(l.sentAt)) : ''}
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
