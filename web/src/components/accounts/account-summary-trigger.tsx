'use client';

import * as React from 'react';
import { ChevronRight, Clock, KeyRound, Pause } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { PortalAccountView } from '@/domain/automation';
import { getPortalStatusExplanation } from '@/lib/portal-status';
import { cn } from '@/lib/utils';
import { getStatusTone } from './account-detail-helpers';

export interface AccountSummaryTriggerProps
  extends React.HTMLAttributes<HTMLDivElement> {
  account: PortalAccountView;
  isInactive: boolean;
  isCooldown: boolean;
  isAutomationPaused: boolean;
  formattedCooldownTime: string | null;
  onKeyboardOpen: () => void;
}

export const AccountSummaryTrigger = React.forwardRef<HTMLDivElement, AccountSummaryTriggerProps>(
  function AccountSummaryTrigger(
    {
      account,
      isInactive,
      isCooldown,
      isAutomationPaused,
      formattedCooldownTime,
      onKeyboardOpen,
      className,
      onKeyDown,
      'aria-label': ariaLabel,
      ...rest
    },
    ref,
  ) {
    return (
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (!e.defaultPrevented && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onKeyboardOpen();
          }
        }}
        className={cn(
          'group flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          isInactive
            ? 'opacity-70 hover:opacity-100 hover:bg-muted/30'
            : 'hover:bg-accent/40',
          className,
        )}
        aria-label={ariaLabel ?? `View details for ${account.label}`}
        {...rest}
      >
        {/* Left: Icon + label */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div
            aria-hidden
            className={cn(
              'grid h-7 w-7 shrink-0 place-items-center rounded-lg',
              isInactive
                ? 'bg-muted/60 text-muted-foreground'
                : 'bg-primary/10 text-primary',
            )}
          >
            <KeyRound className="h-3.5 w-3.5" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
            <p
              className={cn(
                'truncate text-sm font-medium transition-colors',
                isInactive
                  ? 'text-muted-foreground group-hover:text-foreground'
                  : 'text-foreground group-hover:text-primary',
              )}
              title={account.label}
            >
              {account.label}
            </p>
            <span className="truncate text-xs tabular-nums text-muted-foreground">
              {account.phoneNumber ? account.phoneNumber : 'No phone'}
            </span>
          </div>
        </div>

        {/* Right: Status + cards mapped + chevron */}
        <div className="flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground">
          {account.status === 'needs_attention' && (
            <span className="hidden lg:inline text-destructive font-medium truncate max-w-[200px]">
              {getPortalStatusExplanation(account.status, account.statusDetailCode)}
            </span>
          )}
          {isInactive ? (
            <span className="text-[11px] font-medium text-muted-foreground">Inactive</span>
          ) : isCooldown ? (
            <Badge
              variant="outline"
              className="border-warning/40 bg-warning/10 text-warning text-[11px] font-medium gap-1 shrink-0 py-0"
            >
              <Clock className="h-2.5 w-2.5" />
              Cooldown
              {formattedCooldownTime ? ` · ${formattedCooldownTime}` : ''}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className={`text-[11px] font-medium capitalize shrink-0 py-0 ${getStatusTone(account.status)}`}
            >
              {account.status.replace(/_/g, ' ')}
            </Badge>
          )}
          {isAutomationPaused && !isInactive && (
            <Badge
              variant="outline"
              className="border-warning/40 bg-warning/10 text-warning text-[11px] font-medium gap-1 shrink-0 py-0"
            >
              <Pause className="h-2 w-2" />
              Paused
            </Badge>
          )}
          <span className="hidden sm:inline tabular-nums w-16 text-right">
            {account.mappingsCount} {account.mappingsCount === 1 ? 'card' : 'cards'}
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden />
        </div>
      </div>
    );
  },
);
