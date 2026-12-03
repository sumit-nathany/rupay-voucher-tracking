'use client';

import * as React from 'react';
import { AlertTriangle, Calendar, ChevronRight, CreditCard, KeyRound, Pause } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { CardRow } from './card-form';
import type { CardTypeOption } from './card-type-combobox';
import { CurationBadge } from './curation-badge';
import type { CardPortalAccountOption } from './card-detail-sheet';

export interface CardSummaryTriggerProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  card: CardRow;
  label: string;
  bankCardType?: CardTypeOption;
  linkedAccounts: CardPortalAccountOption[];
}

export const CardSummaryTrigger = React.forwardRef<HTMLButtonElement, CardSummaryTriggerProps>(
  function CardSummaryTrigger(
    { card, label, bankCardType, linkedAccounts, className, 'aria-label': ariaLabel, ...buttonProps },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type="button"
        className={cn(
          'group w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl',
          className,
        )}
        aria-label={ariaLabel ?? `View details for ${label}`}
        {...buttonProps}
      >
        <Card className="h-full overflow-hidden border border-border/70 transition-all hover:border-foreground/25 hover:shadow-xs group-hover:bg-accent/20">
          <CardContent className="flex items-center justify-between gap-4 p-4 sm:p-5">
            <div className="flex min-w-0 flex-1 items-center gap-3.5 sm:gap-4">
              <div
                aria-hidden
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 border border-primary/20 text-primary shadow-xs transition-transform group-hover:scale-105"
              >
                <CreditCard className="h-5 w-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-base leading-snug text-foreground group-hover:text-primary transition-colors">
                    {label}
                  </span>
                  {card.active === false ? (
                    <Badge variant="secondary" className="leading-none text-xs">
                      Inactive
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-normal text-xs leading-none">
                      Active
                    </Badge>
                  )}
                  {card.automationEnabled === false && (
                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 font-normal text-xs leading-none flex items-center gap-1">
                      <Pause className="h-2.5 w-2.5" />
                      Automation Paused
                    </Badge>
                  )}
                  {card.paymentDetailsCorrupted && (
                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 font-normal text-xs leading-none flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      Payment details need re-entry
                    </Badge>
                  )}
                  {bankCardType && <CurationBadge status={bankCardType.curationStatus} />}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {bankCardType && bankCardType.displayName !== card.displayName && (
                    <span className="truncate max-w-[280px] font-normal">{bankCardType.displayName}</span>
                  )}
                  {!bankCardType && <span className="font-normal">Card type no longer listed</span>}
                  <span className="inline-flex items-center gap-1 font-normal">
                    <Calendar className="h-3 w-3 opacity-70" aria-hidden />
                    since {card.trackingFrom}
                  </span>
                  {linkedAccounts.length > 0 && (
                    <span className="inline-flex items-center gap-1 font-medium text-primary">
                      <KeyRound className="h-3 w-3 text-primary/70" aria-hidden />
                      {linkedAccounts.map((a) => a.label).join(', ')}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center pl-1 text-muted-foreground group-hover:text-foreground">
              <ChevronRight className="h-5 w-5 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </div>
          </CardContent>
        </Card>
      </button>
    );
  },
);
