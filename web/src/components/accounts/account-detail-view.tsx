'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  KeyRound,
  Loader2,
  PackageCheck,
  Pause,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { AccountForwardingCard } from '@/components/inbound/account-forwarding-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { PortalAccountView, PortalCardMappingView } from '@/domain/automation';
import type { InboundMailboxView } from '@/domain/inbound-email';
import {
  getPortalStatusExplanation,
  getPortalStatusResolution,
} from '@/lib/portal-status';
import { cn } from '@/lib/utils';
import { formatDate, getStatusTone } from './account-detail-helpers';

export interface AccountDetailViewProps {
  account: PortalAccountView;
  accountMappings: PortalCardMappingView[];
  mailbox?: InboundMailboxView | null;
  isCooldown: boolean;
  formattedCooldownTime: string | null;
  pending: boolean;
  feedback: string | null;
  error: string | null;
  onReconnect: () => void;
  onToggleActive: () => void;
  onToggleAutomation: () => void;
  onOpenMapDialog: (existing: PortalCardMappingView | null) => void;
  onUnmapCard: (id: string, cardName: string) => void;
}

export function AccountDetailView({
  account,
  accountMappings,
  mailbox = null,
  isCooldown,
  formattedCooldownTime,
  pending,
  feedback,
  error,
  onReconnect,
  onToggleActive,
  onToggleAutomation,
  onOpenMapDialog,
  onUnmapCard,
}: AccountDetailViewProps) {
  return (
    <div className="space-y-6">
      <SheetHeader>
        <div className="flex items-center gap-3.5">
          <div
            aria-hidden
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary/20 to-primary/5 border border-primary/25 text-primary shadow-xs"
          >
            <KeyRound className="h-6 w-6" />
          </div>
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="text-xl font-bold leading-tight break-words">
                {account.label}
              </SheetTitle>
              {isCooldown ? (
                <Badge
                  variant="outline"
                  className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold gap-1 shrink-0"
                >
                  <Clock className="h-3 w-3" />
                  Cooldown
                </Badge>
              ) : account.status === 'paused' ? (
                <Badge
                  variant="outline"
                  className="border-muted-foreground/30 bg-muted/50 text-muted-foreground text-xs font-medium gap-1 shrink-0"
                >
                  <Pause className="h-2.5 w-2.5" />
                  Inactive (Paused)
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className={`text-xs font-medium tracking-wider capitalize shrink-0 ${getStatusTone(account.status)}`}
                >
                  {account.status.replace(/_/g, ' ')}
                </Badge>
              )}
            </div>
            <SheetDescription className="break-words">
              RuPay Benefits portal credentials & automated checkout configuration
            </SheetDescription>
          </div>
        </div>
        <div className="pt-2 flex items-center gap-2">
          <Button variant="outline" size="sm" asChild className="gap-1.5">
            <Link href={`/benefits?account=${encodeURIComponent(account.id)}&lifetime=1`}>
              <PackageCheck className="h-4 w-4" /> View Orders Placed
            </Link>
          </Button>
        </div>
      </SheetHeader>

      {/* Feedback Alerts */}
      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span>{error}</span>
        </div>
      )}

      {/* Needs Attention Alert Banner */}
      {account.status === 'needs_attention' && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive space-y-3 shadow-xs">
          <div className="flex items-center gap-2 font-semibold text-sm text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Account Needs Attention</span>
          </div>
          <p className="text-foreground/90 text-xs leading-relaxed break-words">
            {getPortalStatusResolution(account.status, account.statusDetailCode)}
          </p>
          <div className="pt-1">
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={onReconnect}
              className="h-8 text-xs font-semibold gap-1.5 bg-destructive text-destructive-foreground hover:bg-destructive/90 cursor-pointer"
            >
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Clear Issue / Reconnect
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Cooldown Alert Banner */}
      {isCooldown && account.cooldownUntil && (() => {
        const cd = new Date(account.cooldownUntil);
        const diffMinutes = Math.max(1, Math.round((cd.getTime() - Date.now()) / (60 * 1000)));
        const isShortCooldown = diffMinutes <= 120;
        return (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <div className="flex items-center justify-between font-semibold">
              <span className="flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                {isShortCooldown ? `${diffMinutes}m Temporary Cooldown` : '24-Hour Portal Limit Active'}
              </span>
              <span className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-400">Cooldown</span>
            </div>
            <p className="text-muted-foreground/90 text-xs leading-relaxed">
              {isShortCooldown
                ? 'A transaction was recently initiated. The RuPay portal locks this account for 20 minutes before permitting another order. This account unlocks '
                : 'RuPay limits each portal login to 1 booking per 24 hours. This account unlocks '}
              <strong>{formattedCooldownTime ?? 'soon'} (IST)</strong>. Automated runs will safely wait until then.
            </p>
          </div>
        );
      })()}

      {/* Account Properties List */}
      <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Account Properties
        </h4>
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Account Label</span>
            <span className="font-medium text-foreground truncate max-w-[220px]">{account.label}</span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Registered Mobile</span>
            <span className="font-medium text-foreground">
              {account.phoneNumber || 'Auto-detected on checkout'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Status</span>
            <span className={`font-medium text-foreground capitalize ${getStatusTone(account.status)}`}>
              {account.status === 'paused' ? 'Inactive (Paused)' : account.status.replace(/_/g, ' ')}
            </span>
          </div>
          {account.status === 'needs_attention' && account.statusDetailCode && (
            <div className="flex items-start justify-between gap-2 py-1.5 border-b border-border/40">
              <span className="text-muted-foreground shrink-0">Issue Detail</span>
              <span className="font-medium text-destructive text-xs text-right break-words max-w-[240px]">
                {getPortalStatusExplanation(account.status, account.statusDetailCode)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Mapped Cards</span>
            <span className="font-medium text-foreground">
              {account.mappingsCount} {account.mappingsCount === 1 ? 'card' : 'cards'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Ordering Rules</span>
            <span className="font-medium text-foreground">
              {account.rulesCount} {account.rulesCount === 1 ? 'rule' : 'rules'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Last Confirmed Order</span>
            <span className="font-medium text-foreground">
              {formatDate(account.lastConfirmedOrderAt)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border/40">
            <span className="text-muted-foreground">Orders Placed</span>
            <Link
              href={`/benefits?account=${encodeURIComponent(account.id)}&lifetime=1`}
              className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
            >
              View all orders <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5">
            <span className="text-muted-foreground flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Stored Credentials
            </span>
            <span className="text-xs font-mono text-muted-foreground">
              ●●●●●●●● (AES-256-GCM encrypted)
            </span>
          </div>
        </div>
      </div>

      {/* Mapped Cards for this Account */}
      <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <CreditCard className="h-3.5 w-3.5" />
            Mapped Cards ({accountMappings.length})
          </h4>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenMapDialog(null)}
            className="h-7 text-xs font-semibold gap-1"
          >
            <Plus className="h-3 w-3" />
            Map Card
          </Button>
        </div>

        {accountMappings.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/80 p-4 text-center bg-muted/10">
            <p className="text-xs text-muted-foreground">
              No cards mapped to this RuPay account yet.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {accountMappings.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2.5 rounded-lg border border-border/60 bg-muted/20 p-2.5 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-foreground truncate">{m.cardName}</div>
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                    <span>
                      {m.holderName} {m.last4 ? `(••${m.last4})` : ''}
                    </span>
                    {m.paymentDetails ? (
                      <Badge
                        variant="outline"
                        className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 font-medium py-0 px-1 gap-0.5"
                      >
                        <ShieldCheck className="h-2.5 w-2.5" />
                        {m.paymentDetails.mode === 'full' ? 'Full card' : 'Saved card CVV'}
                      </Badge>
                    ) : (
                      <span className="text-[10px] text-amber-600 dark:text-amber-400">
                        No checkout details
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => onOpenMapDialog(m)}
                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                    title="Edit card mapping"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={pending}
                    onClick={() => onUnmapCard(m.id, m.cardName)}
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                    title="Remove mapping"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inbound Email Forwarding */}
      <AccountForwardingCard
        portalAccountId={account.id}
        accountLabel={account.label}
        initialMailbox={mailbox}
      />

      {/* Status & Automation Control (Active / Inactive Toggle) */}
      {account.status === 'needs_attention' ? (
        <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 p-4 gap-3">
          <div className="space-y-0.5 min-w-0 flex-1">
            <p className="text-xs font-bold text-destructive">
              Account Needs Attention
            </p>
            <p className="text-[11px] text-muted-foreground break-words leading-relaxed">
              {getPortalStatusExplanation(account.status, account.statusDetailCode)}
            </p>
          </div>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={pending}
            onClick={onReconnect}
            className="h-8 text-xs font-semibold gap-1.5 shrink-0 bg-destructive text-destructive-foreground hover:bg-destructive/90 cursor-pointer"
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> Reconnect
              </>
            )}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* 1. Ecosystem Lifecycle Status (Active vs Inactive) */}
          <div className="flex items-center justify-between rounded-xl border border-border/70 bg-card/60 p-4 gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-xs font-bold text-foreground">
                  Workspace Status
                </p>
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[10px] py-0 px-1.5 font-semibold',
                    account.active
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-muted-foreground/40 bg-muted/30 text-muted-foreground',
                  )}
                >
                  {account.active ? 'Active' : 'Inactive'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {account.active
                  ? 'Active across the ecosystem. Appears in voucher selection dropdowns, card mappings, and filters.'
                  : 'Inactive across the entire ecosystem. Hidden from voucher dropdowns, card mappings, and automated sweeps.'}
              </p>
            </div>

            <Button
              type="button"
              variant={account.active ? 'outline' : 'default'}
              size="sm"
              disabled={pending}
              onClick={onToggleActive}
              className={cn(
                'h-8 text-xs font-semibold gap-1.5 shrink-0 cursor-pointer',
                account.active
                  ? 'text-muted-foreground hover:text-foreground'
                  : 'bg-primary text-primary-foreground',
              )}
            >
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : account.active ? (
                'Deactivate'
              ) : (
                'Reactivate'
              )}
            </Button>
          </div>

          {/* 2. Automated Ordering Pause / Resume (Available when account is Active) */}
          {account.active && (
            <div className="flex items-center justify-between rounded-xl border border-border/70 bg-card/60 p-4 gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-bold text-foreground">
                    Automated Ordering
                  </p>
                  <Badge
                    variant="outline"
                    className={cn(
                      'text-[10px] py-0 px-1.5 font-semibold',
                      account.automationEnabled
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
                    )}
                  >
                    {account.automationEnabled ? 'Active' : 'Paused'}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {account.automationEnabled
                    ? 'Included in automated ordering sweeps. Toggle off to skip bot sweeps while keeping the account active.'
                    : 'Automated sweeps skip this account. Stored credentials and card mappings remain intact.'}
                </p>
              </div>

              {/* Automation Pause / Resume Toggle Switch */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={account.automationEnabled}
                  aria-label={
                    account.automationEnabled
                      ? `Pause automated ordering for ${account.label}`
                      : `Resume automated ordering for ${account.label}`
                  }
                  title={
                    account.automationEnabled
                      ? 'Click to pause automated sweeps for this account'
                      : 'Click to resume automated sweeps for this account'
                  }
                  disabled={pending}
                  onClick={onToggleAutomation}
                  className={cn(
                    'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                    account.automationEnabled
                      ? 'bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-600'
                      : 'bg-muted-foreground/30 hover:bg-muted-foreground/45',
                  )}
                >
                  <span
                    className={cn(
                      'pointer-events-none flex h-5 w-5 items-center justify-center rounded-full bg-background shadow-xs transition-transform duration-200 ease-in-out',
                      account.automationEnabled ? 'translate-x-5' : 'translate-x-0',
                    )}
                  >
                    {pending ? (
                      <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                    ) : account.automationEnabled ? (
                      <span className="h-2 w-2 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                    ) : (
                      <Pause className="h-2.5 w-2.5 text-muted-foreground" />
                    )}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
