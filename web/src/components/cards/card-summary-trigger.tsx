'use client';

import * as React from 'react';
import { AlertTriangle, ChevronRight, KeyRound, Pause } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { getBankVisual, getCardArtwork } from '@/lib/visuals';
import type { CardRow } from './card-form';
import type { CardTypeOption } from './card-type-combobox';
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
    const bank = getBankVisual(`${bankCardType?.displayName ?? ''} ${card.displayName}`);
    const artwork = getCardArtwork(bankCardType?.displayName, card.displayName);
    const last4 = card.lastDigits?.trim();
    const holderPrefix = label.includes('•') ? label.split('•')[0].trim() : label;
    const hasExceptionBadge =
      card.automationEnabled === false ||
      card.paymentDetailsCorrupted ||
      bankCardType?.curationStatus === 'uncurated' ||
      !bankCardType;

    return (
      <button
        ref={ref}
        type="button"
        className={cn(
          'group h-full w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl',
          className,
        )}
        aria-label={ariaLabel ?? `View details for ${label}`}
        {...buttonProps}
      >
        <Card className="h-full overflow-hidden border border-border/75 transition-all hover:border-foreground/25 hover:shadow-sm">
          <CardContent className="flex h-full flex-col gap-3.5 p-3.5 sm:p-4 sm:pt-4">
            {/* Tactile large card face (uses real RuPay artwork when available) */}
            {artwork?.orientation === 'landscape' ? (
              <div
                aria-hidden
                className={cn(
                  'relative flex aspect-[1.586/1] flex-col justify-end overflow-hidden rounded-xl bg-slate-900 text-white shadow-sm transition-transform duration-200 group-hover:-translate-y-0.5',
                  card.active === false && 'opacity-65 grayscale-[35%]',
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={artwork.src}
                  alt=""
                  loading="lazy"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/10" />
                {card.active === false && (
                  <span className="absolute right-3 top-3 z-10 rounded bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white/95">
                    Inactive
                  </span>
                )}
                <div className="relative z-10 flex items-end justify-between gap-2 p-4">
                  <div className="min-w-0 space-y-1">
                    <div className="truncate text-sm font-medium text-white/95">{card.displayName}</div>
                    <div className="font-mono text-base font-semibold tracking-[0.16em] tabular-nums text-white sm:text-lg">
                      {last4 ? `•••• ${last4}` : '•••• ••••'}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                aria-hidden
                className={cn(
                  'relative flex aspect-[1.586/1] flex-col justify-between overflow-hidden rounded-xl bg-gradient-to-br p-4 text-white shadow-sm transition-transform duration-200 group-hover:-translate-y-0.5 sm:p-5',
                  bank.gradient,
                  card.active === false && 'opacity-65 grayscale-[35%]',
                )}
              >
                <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(255,255,255,0.18)_0%,transparent_45%,rgba(0,0,0,0.2)_100%)]" />
                {artwork?.orientation === 'portrait' && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={artwork.src}
                    alt=""
                    loading="lazy"
                    className="pointer-events-none absolute bottom-2 right-3 z-0 h-[84%] w-auto rounded-md object-contain shadow-lg ring-1 ring-white/15"
                  />
                )}
                <div className="relative z-10 flex items-center justify-between gap-2">
                  {bank.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={bank.logo} alt="" className="h-9 max-w-[160px] w-auto object-contain object-left" />
                  ) : (
                    <span className="text-xs font-bold tracking-[0.18em] text-white/90">{bank.short}</span>
                  )}
                  {!artwork && (
                    <div className="flex items-center gap-1.5">
                      {card.active === false && (
                        <span className="rounded bg-black/40 px-2 py-0.5 text-[11px] font-medium text-white/90">
                          Inactive
                        </span>
                      )}
                      <span className="text-xs font-semibold tracking-wide text-white/85">RuPay</span>
                    </div>
                  )}
                  {artwork && card.active === false && (
                    <span className="rounded bg-black/50 px-2 py-0.5 text-[11px] font-medium text-white/90">
                      Inactive
                    </span>
                  )}
                </div>
                <div className={cn('relative z-10 space-y-1', artwork && 'max-w-[65%]')}>
                  <div className="truncate text-sm font-medium text-white/90">{card.displayName}</div>
                  <div className="font-mono text-base font-semibold tracking-[0.16em] tabular-nums text-white sm:text-lg">
                    {last4 ? `•••• ${last4}` : '•••• ••••'}
                  </div>
                </div>
              </div>
            )}

            {/* Minimal L1 footer: holder, account count, exception badges only */}
            <div className="flex flex-1 flex-col justify-between gap-2 px-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-display text-lg font-medium leading-snug text-foreground transition-colors group-hover:text-primary sm:text-xl">
                  {holderPrefix}
                </span>
                <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                  {linkedAccounts.length > 0 && (
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <KeyRound className="h-3 w-3 opacity-70" aria-hidden />
                      {linkedAccounts.length}
                    </span>
                  )}
                  <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden />
                </div>
              </div>

              {hasExceptionBadge && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {card.automationEnabled === false && (
                    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning font-normal text-[11px] leading-none">
                      <Pause className="h-2.5 w-2.5" />
                      Paused
                    </Badge>
                  )}
                  {card.paymentDetailsCorrupted && (
                    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning font-normal text-[11px] leading-none">
                      <AlertTriangle className="h-3 w-3" />
                      Re-enter details
                    </Badge>
                  )}
                  {bankCardType?.curationStatus === 'uncurated' && (
                    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning font-normal text-[11px] leading-none">
                      Unverified
                    </Badge>
                  )}
                  {!bankCardType && (
                    <Badge variant="outline" className="text-[11px] font-normal leading-none text-muted-foreground">
                      Unlisted type
                    </Badge>
                  )}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </button>
    );
  },
);
