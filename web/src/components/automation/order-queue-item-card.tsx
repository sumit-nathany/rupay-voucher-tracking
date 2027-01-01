'use client';

import { useState, type ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Calendar,
  CheckCircle2,
  ChevronDown,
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
  hideCardMeta?: boolean;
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
        className="border-warning/40 bg-warning/10 text-warning dark:text-warning"
      >
        <Pause className="h-3 w-3" /> Card Paused
      </Badge>
    );
  }
  if (!activeAccount) {
    return (
      <Badge
        variant="outline"
        className="border-warning/30 bg-warning/10 text-warning dark:text-warning"
      >
        <AlertTriangle className="h-3 w-3" /> No account mapped
      </Badge>
    );
  }
  if (activeAccount.status === 'paused') {
    return (
      <Badge
        variant="outline"
        className="border-warning/40 bg-warning/10 text-warning dark:text-warning"
      >
        <Pause className="h-3 w-3" /> Account Paused
      </Badge>
    );
  }
  if (activeAccount.status === 'ready') {
    return (
      <Badge
        variant="outline"
        className="border-primary/30 bg-primary/10 text-primary dark:text-primary"
      >
        <CheckCircle2 className="h-3 w-3" /> Ready
      </Badge>
    );
  }
  if (activeAccount.status === 'cooldown') {
    return (
      <Badge
        variant="outline"
        className="border-border bg-secondary text-foreground"
      >
        <Clock className="h-3 w-3" /> Cooldown
      </Badge>
    );
  }
  if (activeAccount.status === 'conflict') {
    return (
      <Badge
        variant="outline"
        className="border-warning/30 bg-warning/10 text-warning dark:text-warning"
      >
        <AlertTriangle className="h-3 w-3" /> Used this period
      </Badge>
    );
  }
  if (activeAccount.status === 'missing_details') {
    return (
      <Badge
        variant="outline"
        className="border-destructive/30 bg-destructive/10 text-destructive dark:text-destructive"
      >
        <AlertCircle className="h-3 w-3" /> Missing CVV
      </Badge>
    );
  }
  if (activeAccount.status === 'needs_attention') {
    return (
      <Badge
        variant="outline"
        className="border-destructive/30 bg-destructive/10 text-destructive dark:text-destructive"
      >
        <AlertTriangle className="h-3 w-3" /> Needs Attention
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {activeAccount.status}
    </Badge>
  );
}

export function OrderQueueItemCard({
  item,
  hideCardMeta = false,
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
  const needsCategory = /^any one of\b/i.test(item.exactBenefit.trim()) && Boolean(item.benefitType?.trim());
  const [expanded, setExpanded] = useState(false);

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

  // If no account is eligible, show the mapped account's reason rather than
  // suggesting that no mapping exists.
  const activeStatusBadge = renderActiveStatusBadge(item, activeAccount ?? mappedAccounts[0] ?? null);

  return (
    <div
      className={cn(
        'relative flex flex-col gap-3 p-4 rounded-2xl border transition-all',
        item.enabled
          ? isGlobalFirst
            ? 'bg-primary/[0.025] border-primary/35'
            : 'bg-card border-border/80 hover:border-border'
          : 'bg-muted/20 border-dashed border-border/60 opacity-65',
      )}
    >
      {/* Row 1: Position, Benefit Details, Expand & Skip Switch */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {/* Position Badge & Controls */}
          <div className="flex items-center gap-1 shrink-0">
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
                'flex items-center justify-center h-7 min-w-7 px-1.5 rounded-lg font-semibold text-xs tabular-nums',
                isGlobalFirst && item.enabled
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground',
              )}
              title={`Queue position #${item.position}`}
            >
              #{item.position}
            </div>
          </div>

          {/* Benefit Details & Title */}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display text-lg text-foreground break-words">
                {needsCategory && <>{item.benefitType} · </>}
                {item.benefitProvider
                  ? `${item.benefitProvider} - ${item.exactBenefit}`
                  : item.exactBenefit}
              </span>
              {item.cashValue > 0 && (
                <span className="text-xs font-medium tabular-nums text-muted-foreground shrink-0">
                  ₹{Math.round(item.cashValue)}
                </span>
              )}
              {optionNeeded && item.enabled && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warning">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Choice required
                </span>
              )}
            </div>

            <div className="flex items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground flex-wrap">
              {!hideCardMeta && (
                <span className="flex items-center gap-1">
                  <CreditCard className="h-3 w-3" />
                  <span>{item.cardName} ••{item.cardLast4} · {item.holderName}</span>
                </span>
              )}
              <span className={cn('flex items-center gap-1 tabular-nums', isUrgent && 'text-warning font-medium')}>
                <Calendar className="h-3 w-3" />
                <span>{item.orderDeadline} ({item.daysRemaining}d)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span>Account:</span> {activeStatusBadge}
              </span>
            </div>
          </div>
        </div>

        {/* Right Controls: Expand options + Skip switch */}
        <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <span>{expanded ? 'Hide' : optionNeeded ? 'Choose offer' : 'Options'}</span>
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-180')} />
          </Button>
          <button
            type="button"
            role="switch"
            aria-checked={item.enabled}
            disabled={isPending}
            onClick={() => onToggleEnabled(item.instanceId, !item.enabled)}
            className={cn(
              'relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
              item.enabled ? 'bg-primary' : 'bg-muted-foreground/30',
            )}
            title={item.enabled ? 'Click to skip this voucher' : 'Click to enable this voucher in queue'}
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-2xs ring-0 transition duration-200 ease-in-out',
                item.enabled ? 'translate-x-4' : 'translate-x-0',
              )}
            />
          </button>
        </div>
      </div>

      {/* Expandable Row 2: Offer & Account controls */}
      {expanded && (
        <div className="pt-2.5 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-wrap">
          {hasOptions ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-muted-foreground font-medium shrink-0">Offer:</span>
              <div className="min-w-[200px] max-w-sm">
                <Select
                  value={item.chosenOptionId ?? ''}
                  onValueChange={(val) => onSelectOption(item.instanceId, val)}
                  disabled={!item.enabled || isPending}
                >
                  <SelectTrigger
                    className="h-8 text-xs rounded-lg border-border/80 bg-background font-medium"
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
            </div>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2 flex-wrap ml-auto sm:ml-0">
            <span className="text-xs text-muted-foreground font-medium flex items-center gap-1 shrink-0">
              <KeyRound className="h-3.5 w-3.5 text-primary" />
              Account:
            </span>
            <select
              value={item.chosenPortalAccountId || ''}
              onChange={(e) => onSelectAccount(item.instanceId, e.target.value || null)}
              className="h-8 text-xs rounded-lg border border-input bg-background px-2.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-medium"
            >
              <option value="">
                Auto ({activeAccount?.accountLabel || 'First eligible'})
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
            {mappedAccounts.length > 1 && (
              <span className="text-[11px] text-muted-foreground/75">
                {mappedAccounts.length} mapped
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
