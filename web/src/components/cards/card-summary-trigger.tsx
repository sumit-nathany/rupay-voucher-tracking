'use client';

import * as React from 'react';
import { AlertTriangle, Calendar, ChevronRight, KeyRound, Pause } from 'lucide-react';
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

function bankStyle(name: string): { short: string; gradient: string } {
  const upper = name.toUpperCase();
  if (upper.includes('HDFC')) return { short: 'HDFC', gradient: 'from-[#102A43] via-[#1D4E89] to-[#0B1D30]' };
  if (upper.includes('AXIS')) return { short: 'AXIS', gradient: 'from-[#4A1128] via-[#831843] to-[#2D0A18]' };
  if (upper.includes('SBI')) return { short: 'SBI', gradient: 'from-[#0E374D] via-[#0E7490] to-[#082433]' };
  if (upper.includes('ICICI')) return { short: 'ICICI', gradient: 'from-[#4A2311] via-[#9A3412] to-[#2B140A]' };
  if (upper.includes('KOTAK')) return { short: 'KOTAK', gradient: 'from-[#1F2937] via-[#374151] to-[#111827]' };
  if (upper.includes('BOB') || upper.includes('BARODA')) return { short: 'BOB', gradient: 'from-[#134E4A] via-[#0F766E] to-[#0A2E2B]' };
  if (upper.includes('INDUS')) return { short: 'INDUS', gradient: 'from-[#3B1D38] via-[#6B2158] to-[#231021]' };
  if (upper.includes('AU ')) return { short: 'AU', gradient: 'from-[#3F204F] via-[#6D28D9] to-[#261133]' };
  if (upper.includes('YES')) return { short: 'YES', gradient: 'from-[#172554] via-[#1E40AF] to-[#0F172A]' };
  if (upper.includes('FEDERAL')) return { short: 'FED', gradient: 'from-[#0C2D48] via-[#145DA0] to-[#061A2B]' };
  if (upper.includes('IDFC')) return { short: 'IDFC', gradient: 'from-[#450A0A] via-[#7F1D1D] to-[#280707]' };
  if (upper.includes('PNB') || upper.includes('PUNJAB')) return { short: 'PNB', gradient: 'from-[#4C1D24] via-[#881337] to-[#2D0E14]' };
  const word = upper.split(/\s+/)[0]?.replace(/[^A-Z]/g, '').slice(0, 5) || 'CARD';
  return { short: word, gradient: 'from-[#1F2937] via-[#334155] to-[#0F172A]' };
}

export const CardSummaryTrigger = React.forwardRef<HTMLButtonElement, CardSummaryTriggerProps>(
  function CardSummaryTrigger(
    { card, label, bankCardType, linkedAccounts, className, 'aria-label': ariaLabel, ...buttonProps },
    ref,
  ) {
    const bank = bankStyle(`${bankCardType?.displayName ?? ''} ${card.displayName}`);
    const last4 = card.lastDigits?.trim();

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
          <CardContent className="flex h-full flex-col gap-3.5 p-3.5">
            {/* Tactile mini card face */}
            <div
              aria-hidden
              className={cn(
                'relative flex h-28 flex-col justify-between overflow-hidden rounded-xl bg-gradient-to-br p-4 text-white shadow-sm transition-transform duration-200 group-hover:-translate-y-0.5',
                bank.gradient,
                card.active === false && 'opacity-65 grayscale-[35%]',
              )}
            >
              <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(255,255,255,0.18)_0%,transparent_45%,rgba(0,0,0,0.2)_100%)]" />
              <div className="relative z-10 flex items-start justify-between">
                <span className="text-[11px] font-bold tracking-[0.18em] text-white/90">{bank.short}</span>
                <span className="text-[11px] font-semibold tracking-wide text-white/80">RuPay</span>
              </div>
              <div className="relative z-10 space-y-0.5">
                <div className="truncate text-xs text-white/80">{card.displayName}</div>
                <div className="font-mono text-sm font-semibold tracking-widest tabular-nums text-white">
                  {last4 ? `•••• ${last4}` : '•••• ••••'}
                </div>
              </div>
            </div>

            {/* Metadata & badges */}
            <div className="flex flex-1 flex-col justify-between gap-2.5 px-0.5">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-semibold leading-snug text-foreground group-hover:text-primary transition-colors">
                    {label}
                  </span>
                  <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden />
                </div>
                {bankCardType && bankCardType.displayName !== card.displayName && (
                  <p className="truncate text-xs text-muted-foreground">{bankCardType.displayName}</p>
                )}
                {!bankCardType && <p className="text-xs text-muted-foreground">Card type no longer listed</p>}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {card.active === false ? (
                    <Badge variant="secondary" className="leading-none text-[11px]">
                      Inactive
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-normal text-[11px] leading-none">
                      Active
                    </Badge>
                  )}
                  {card.automationEnabled === false && (
                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 font-normal text-[11px] leading-none flex items-center gap-1">
                      <Pause className="h-2.5 w-2.5" />
                      Paused
                    </Badge>
                  )}
                  {card.paymentDetailsCorrupted && (
                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 font-normal text-[11px] leading-none flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      Re-enter details
                    </Badge>
                  )}
                  {bankCardType && <CurationBadge status={bankCardType.curationStatus} />}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Calendar className="h-3 w-3 opacity-70" aria-hidden />
                  since {card.trackingFrom}
                </span>
                {linkedAccounts.length > 0 && (
                  <span className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-primary">
                    <KeyRound className="h-3 w-3 shrink-0 text-primary/70" aria-hidden />
                    <span className="truncate">{linkedAccounts.map((a) => a.label).join(', ')}</span>
                  </span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </button>
    );
  },
);
