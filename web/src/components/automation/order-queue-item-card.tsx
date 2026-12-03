'use client';

import type { ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  KeyRound,
  Pause,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { AccountSuggestion, QueueItemView } from '@/domain/ordering-queue';

export interface OrderQueueItemCardProps {
  item: QueueItemView;
  isFirstInDisplay: boolean;
  isLastInDisplay: boolean;
  isPending: boolean;
  onMoveToTop: (instanceId: string) => void;
  onMove: (instanceId: string, direction: 'up' | 'down') => void;
  onToggleEnabled: (instanceId: string, enabled: boolean) => void;
  onSelectOption: (instanceId: string, optionId: string) => void;
  onSelectAccount: (instanceId: string, portalAccountId: string | null) => void;
}

function renderActiveStatusBadge(
  item: QueueItemView,
  activeAccount: AccountSuggestion | null,
): ReactNode {
  if (item.cardAutomationEnabled === false) {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 gap-1 text-xs font-medium"
      >
        <Pause className="h-3 w-3" /> Card Paused
      </Badge>
    );
  }
  if (!activeAccount) {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 gap-1 text-xs font-medium"
      >
        <AlertTriangle className="h-3 w-3" /> No account mapped
      </Badge>
    );
  }
  if (activeAccount.status === 'paused') {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 gap-1 text-xs font-medium"
      >
        <Pause className="h-3 w-3" /> Account Paused
      </Badge>
    );
  }
  if (activeAccount.status === 'ready') {
    return (
      <Badge
        variant="outline"
        className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 gap-1 text-xs font-medium"
      >
        <CheckCircle2 className="h-3 w-3" /> Ready
      </Badge>
    );
  }
  if (activeAccount.status === 'cooldown') {
    return (
      <Badge
        variant="outline"
        className="border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400 gap-1 text-xs font-medium"
      >
        <Clock className="h-3 w-3" /> Cooldown
      </Badge>
    );
  }
  if (activeAccount.status === 'conflict') {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 gap-1 text-xs font-medium"
      >
        <AlertTriangle className="h-3 w-3" /> Used this period
      </Badge>
    );
  }
  if (activeAccount.status === 'missing_details') {
    return (
      <Badge
        variant="outline"
        className="border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400 gap-1 text-xs font-medium"
      >
        <AlertCircle className="h-3 w-3" /> Missing CVV
      </Badge>
    );
  }
  if (activeAccount.status === 'needs_attention') {
    return (
      <Badge
        variant="outline"
        className="border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400 gap-1 text-xs font-medium"
      >
        <AlertTriangle className="h-3 w-3" /> Needs Attention
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-muted-foreground gap-1 text-xs font-medium">
      {activeAccount.status}
    </Badge>
  );
}

export function OrderQueueItemCard({
  item,
  isFirstInDisplay,
  isLastInDisplay,
  isPending,
  onMoveToTop,
  onMove,
  onToggleEnabled,
  onSelectOption,
  onSelectAccount,
}: OrderQueueItemCardProps) {
  const isGlobalFirst = item.position === 1;
  const isUrgent = item.daysRemaining <= 7;
  const hasOptions = item.availableOptions.length > 0;
  const optionNeeded = hasOptions && !item.chosenOptionId;

  // Mapped accounts for this card
  const mappedAccounts = (item.suggestedAccounts || []).filter((a) => a.isMapped);

  // Only show connected accounts in the dropdown (exclude needs_attention, paused, etc.)
  const eligibleMappedAccounts = mappedAccounts.filter((a) => a.isEligible);

  // Active/selected redemption account
  const activeAccount = item.chosenPortalAccountId
    ? (item.suggestedAccounts?.find((a) => a.accountId === item.chosenPortalAccountId && a.isEligible) ?? null)
    : item.suggestedAccounts?.find((a) => a.isRecommended) ||
      mappedAccounts.find((a) => a.isEligible) ||
      null;

  const activeStatusBadge = renderActiveStatusBadge(item, activeAccount);

  return (
    <div
      className={cn(
        'relative flex flex-col gap-3 p-4 sm:p-5 rounded-2xl border transition-all shadow-xs',
        item.enabled
          ? isGlobalFirst
            ? 'bg-primary/[0.03] border-primary/40 ring-1 ring-primary/20'
            : 'bg-card border-border/80 hover:border-border'
          : 'bg-muted/20 border-dashed border-border/60 opacity-60',
      )}
    >
      {/* Row 1: Position, Benefit Details, and Active Switch */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {/* Position Badge & Controls */}
          <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
            <div className="flex flex-col items-center justify-center -space-y-0.5">
              <Button
                variant="ghost"
                size="icon"
                disabled={isGlobalFirst || isPending}
                onClick={() => onMoveToTop(item.instanceId)}
                className="h-5 w-5 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 disabled:opacity-20 cursor-pointer"
                title="Move to top (#1)"
              >
                <ArrowUpToLine className="h-3 w-3" />
              </Button>
              <div className="flex items-center">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={isFirstInDisplay || isPending}
                  onClick={() => onMove(item.instanceId, 'up')}
                  className="h-5 w-5 rounded-md text-muted-foreground hover:text-foreground disabled:opacity-20 cursor-pointer"
                  title="Move up"
                >
                  <ArrowUp className="h-3 w-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={isLastInDisplay || isPending}
                  onClick={() => onMove(item.instanceId, 'down')}
                  className="h-5 w-5 rounded-md text-muted-foreground hover:text-foreground disabled:opacity-20 cursor-pointer"
                  title="Move down"
                >
                  <ArrowDown className="h-3 w-3" />
                </Button>
              </div>
            </div>

            <div
              className={cn(
                'flex items-center justify-center h-8 min-w-8 px-2 rounded-xl font-bold text-xs sm:text-sm tracking-tight',
                isGlobalFirst && item.enabled
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'bg-muted text-muted-foreground',
              )}
              title={`Queue position #${item.position}`}
            >
              #{item.position}
            </div>
          </div>

          {/* Benefit Details & Title */}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              {item.benefitType && (
                <Badge variant="outline" className="text-xs font-semibold shrink-0 bg-muted/40">
                  {item.benefitType}
                </Badge>
              )}

              <span className="font-semibold text-sm sm:text-base text-foreground truncate">
                {item.benefitProvider
                  ? `${item.benefitProvider} - ${item.exactBenefit}`
                  : item.exactBenefit}
              </span>

              {item.cashValue > 0 && (
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md shrink-0">
                  ₹{Math.round(item.cashValue)}
                </span>
              )}
            </div>

            {/* Card & Expiry Meta Line */}
            <div className="flex items-center gap-x-3 gap-y-1 text-xs text-muted-foreground flex-wrap">
              <span className="flex items-center gap-1 font-medium text-foreground/80">
                <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                <span>{item.cardName} ••{item.cardLast4} · {item.holderName}</span>
              </span>

              <span
                className={cn(
                  'flex items-center gap-1',
                  isUrgent ? 'text-amber-600 dark:text-amber-400 font-semibold' : '',
                )}
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>
                  Expires {item.orderDeadline} ({item.daysRemaining}d left)
                </span>
              </span>

              {!item.enabled && (
                <Badge variant="outline" className="text-[10px] text-muted-foreground py-0">
                  Skipped
                </Badge>
              )}
            </div>
          </div>
        </div>

        {/* Toggle Active Switch (Top Right) */}
        <div className="flex items-center gap-2 shrink-0 pt-0.5">
          <span className="text-xs text-muted-foreground hidden sm:inline font-medium">
            {item.enabled ? 'Active' : 'Skipped'}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={item.enabled}
            disabled={isPending}
            onClick={() => onToggleEnabled(item.instanceId, !item.enabled)}
            className={cn(
              'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
              item.enabled ? 'bg-primary' : 'bg-muted-foreground/30',
            )}
            title={item.enabled ? 'Click to skip this voucher' : 'Click to enable this voucher in queue'}
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-2xs ring-0 transition duration-200 ease-in-out',
                item.enabled ? 'translate-x-5' : 'translate-x-0',
              )}
            />
          </button>
        </div>
      </div>

      {/* Row 2: Actions & Redemption Controls (Clean, Compact, No Clutter) */}
      <div className="pt-2.5 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-wrap">
        {/* Pick-One Category Option Selector */}
        {hasOptions ? (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground font-medium shrink-0">Offer:</span>
            <div className="min-w-[210px] max-w-sm">
              <Select
                value={item.chosenOptionId ?? ''}
                onValueChange={(val) => onSelectOption(item.instanceId, val)}
                disabled={!item.enabled || isPending}
              >
                <SelectTrigger
                  className="h-8 text-xs rounded-xl border-border/80 bg-background font-medium"
                  aria-label={`Pick ${item.benefitType || 'benefit'} option`}
                >
                  <SelectValue placeholder={`Pick ${item.benefitType || 'benefit'} option...`} />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {item.availableOptions.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id} className="text-xs">
                      {opt.provider} - {opt.offerName}
                      {opt.cashValue ? ` (₹${Math.round(opt.cashValue)})` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {optionNeeded ? (
              <span className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Choice required
              </span>
            ) : (
              item.chosenOptionName && (
                <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  Selected
                </span>
              )
            )}
          </div>
        ) : (
          <div />
        )}

        {/* RuPay Account Redemption Selector */}
        <div className="flex items-center gap-2 flex-wrap ml-auto sm:ml-0">
          <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5 shrink-0">
            <KeyRound className="h-3.5 w-3.5 text-primary" />
            Redeem with:
          </span>

          <select
            value={item.chosenPortalAccountId || ''}
            onChange={(e) => onSelectAccount(item.instanceId, e.target.value || null)}
            className="h-8 text-xs rounded-xl border border-input bg-background px-2.5 py-1 text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-medium"
          >
            <option value="">
              Auto-select ({activeAccount?.accountLabel || 'First eligible'})
            </option>
            {eligibleMappedAccounts.map((acc) => {
              const statusLabel =
                acc.status === 'ready'
                  ? 'Ready'
                  : acc.status === 'cooldown'
                  ? 'Cooldown'
                  : acc.status === 'conflict'
                  ? 'Used this period'
                  : acc.status === 'missing_details'
                  ? 'Missing CVV'
                  : acc.status;
              return (
                <option key={acc.accountId} value={acc.accountId}>
                  {acc.accountLabel} ({statusLabel})
                </option>
              );
            })}
          </select>

          {item.chosenPortalAccountId && (
            <Badge variant="outline" className="text-[10px] bg-primary/10 text-primary border-primary/20 shrink-0 font-medium">
              Explicit
            </Badge>
          )}

          {activeStatusBadge}

          {mappedAccounts.length > 1 && (
            <span className="text-[11px] text-muted-foreground/70 hidden md:inline">
              ({mappedAccounts.length} mapped)
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
