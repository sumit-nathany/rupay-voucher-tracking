'use client';

import * as React from 'react';
import { ChevronRight, Clock, KeyRound, Pause } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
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
          'group w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-2xl cursor-pointer',
          className,
        )}
        aria-label={ariaLabel ?? `View details for ${account.label}`}
        {...rest}
      >
        <Card
          className={cn(
            'h-full overflow-hidden rounded-2xl transition-all cursor-pointer',
            isInactive
              ? 'opacity-80 bg-muted/20 border border-dashed border-border/80 hover:opacity-100 hover:border-border hover:shadow-xs'
              : 'border border-border/70 hover:border-foreground/25 hover:shadow-xs group-hover:bg-accent/15',
          )}
        >
          <CardContent className="flex flex-col justify-between gap-3 p-4 sm:p-5 h-full">
            {/* Top Row: Icon + Account Label & Phone */}
            <div className="flex items-center gap-3 min-w-0">
              <div
                aria-hidden
                className={cn(
                  'grid h-9 w-9 shrink-0 place-items-center rounded-xl shadow-xs transition-transform group-hover:scale-105',
                  isInactive
                    ? 'bg-muted/60 border border-border/60 text-muted-foreground'
                    : 'bg-gradient-to-br from-primary/15 to-primary/5 border border-primary/20 text-primary',
                )}
              >
                <KeyRound className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    'font-semibold text-sm sm:text-base leading-tight truncate transition-colors',
                    isInactive
                      ? 'text-muted-foreground group-hover:text-foreground'
                      : 'text-foreground group-hover:text-primary',
                  )}
                  title={account.label}
                >
                  {account.label}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 truncate">
                  {account.phoneNumber ? `Mobile: ${account.phoneNumber}` : 'No phone linked'}
                </p>
              </div>
            </div>

            {/* Status Explanation (if needs attention) */}
            {account.status === 'needs_attention' && (
              <p className="text-xs text-destructive font-medium break-words bg-destructive/10 border border-destructive/20 rounded-lg p-2">
                {getPortalStatusExplanation(account.status, account.statusDetailCode)}
              </p>
            )}

            {/* Bottom Row: Status Badge & Metadata + Details Link */}
            <div className="pt-2.5 border-t border-border/40 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                {isInactive ? (
                  <Badge
                    variant="outline"
                    className="border-muted-foreground/40 bg-muted/30 text-muted-foreground text-[11px] font-medium gap-1 shrink-0 py-0"
                  >
                    Inactive
                  </Badge>
                ) : (
                  <>
                    {isCooldown ? (
                      <Badge
                        variant="outline"
                        className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold gap-1 shrink-0 py-0"
                      >
                        <Clock className="h-2.5 w-2.5" />
                        Cooldown
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-medium tracking-wide capitalize shrink-0 py-0 ${getStatusTone(account.status)}`}
                      >
                        {account.status.replace(/_/g, ' ')}
                      </Badge>
                    )}
                    {isAutomationPaused && (
                      <Badge
                        variant="outline"
                        className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[11px] font-medium gap-1 shrink-0 py-0"
                      >
                        <Pause className="h-2 w-2" />
                        Automation Paused
                      </Badge>
                    )}
                  </>
                )}

                <span className="truncate">
                  {account.mappingsCount} {account.mappingsCount === 1 ? 'card' : 'cards'} mapped
                </span>

                {isCooldown && formattedCooldownTime && (
                  <span className="text-amber-600 dark:text-amber-400 font-medium truncate">
                    • Unlocks {formattedCooldownTime}
                  </span>
                )}
              </div>

              <span className="flex items-center gap-0.5 text-xs font-medium text-muted-foreground group-hover:text-foreground shrink-0 transition-colors">
                <span>Details</span>
                <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  },
);
