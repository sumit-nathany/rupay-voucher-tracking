'use client';

import * as React from 'react';
import { AlertTriangle, ChevronRight, KeyRound, Pause } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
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

function bankStyle(name: string): { short: string; gradient: string; logo?: string } {
  const upper = name.toUpperCase();
  if (upper.includes('HDFC')) return { short: 'HDFC', logo: '/logos/hdfc.svg', gradient: 'from-[#102A43] via-[#1D4E89] to-[#0B1D30]' };
  if (upper.includes('AXIS')) return { short: 'AXIS', logo: '/logos/axis.svg', gradient: 'from-[#4A1128] via-[#831843] to-[#2D0A18]' };
  if (upper.includes('SBI')) return { short: 'SBI', logo: '/logos/sbi.svg', gradient: 'from-[#0E374D] via-[#0E7490] to-[#082433]' };
  if (upper.includes('ICICI')) return { short: 'ICICI', logo: '/logos/icici.svg', gradient: 'from-[#4A2311] via-[#9A3412] to-[#2B140A]' };
  if (upper.includes('KOTAK')) return { short: 'KOTAK', logo: '/logos/kotak.svg', gradient: 'from-[#1F2937] via-[#374151] to-[#111827]' };
  if (upper.includes('BOB') || upper.includes('BARODA')) return { short: 'BOB', logo: '/logos/bob.svg', gradient: 'from-[#134E4A] via-[#0F766E] to-[#0A2E2B]' };
  if (upper.includes('BOI') || upper.includes('BANK OF INDIA')) return { short: 'BOI', logo: '/logos/boi.png', gradient: 'from-[#1E293B] via-[#334155] to-[#0F172A]' };
  if (upper.includes('INDUS')) return { short: 'INDUS', logo: '/logos/indusind.svg', gradient: 'from-[#3B1D38] via-[#6B2158] to-[#231021]' };
  if (upper.includes('AU ')) return { short: 'AU', logo: '/logos/au.svg', gradient: 'from-[#3F204F] via-[#6D28D9] to-[#261133]' };
  if (upper.includes('YES')) return { short: 'YES', logo: '/logos/yes.svg', gradient: 'from-[#172554] via-[#1E40AF] to-[#0F172A]' };
  if (upper.includes('FEDERAL')) return { short: 'FED', logo: '/logos/federal.svg', gradient: 'from-[#0C2D48] via-[#145DA0] to-[#061A2B]' };
  if (upper.includes('IDFC')) return { short: 'IDFC', logo: '/logos/idfc.svg', gradient: 'from-[#450A0A] via-[#7F1D1D] to-[#280707]' };
  if (upper.includes('PNB') || upper.includes('PUNJAB')) return { short: 'PNB', logo: '/logos/pnb.svg', gradient: 'from-[#4C1D24] via-[#881337] to-[#2D0E14]' };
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
          <CardContent className="flex h-full flex-col gap-3 p-3 sm:p-3 sm:pt-3">
            {/* Tactile mini card face */}
            <div
              aria-hidden
              className={cn(
                'relative flex h-28 flex-col justify-between overflow-hidden rounded-xl bg-gradient-to-br p-3.5 text-white shadow-sm transition-transform duration-200 group-hover:-translate-y-0.5',
                bank.gradient,
                card.active === false && 'opacity-65 grayscale-[35%]',
              )}
            >
              <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(255,255,255,0.18)_0%,transparent_45%,rgba(0,0,0,0.2)_100%)]" />
              <div className="relative z-10 flex items-center justify-between">
                {bank.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={bank.logo} alt="" className="h-5 w-auto object-contain" />
                ) : (
                  <span className="text-[11px] font-bold tracking-[0.18em] text-white/90">{bank.short}</span>
                )}
                <div className="flex items-center gap-1.5">
                  {card.active === false && (
                    <span className="rounded bg-black/40 px-1.5 py-0.5 text-[10px] font-medium text-white/90">
                      Inactive
                    </span>
                  )}
                  <span className="text-[11px] font-semibold tracking-wide text-white/80">RuPay</span>
                </div>
              </div>
              <div className="relative z-10 space-y-0.5">
                <div className="truncate text-xs text-white/85">{card.displayName}</div>
                <div className="font-mono text-sm font-semibold tracking-widest tabular-nums text-white">
                  {last4 ? `•••• ${last4}` : '•••• ••••'}
                </div>
              </div>
            </div>

            {/* Minimal L1 footer: holder, account count, exception badges only */}
            <div className="flex flex-1 flex-col justify-between gap-2 px-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-semibold leading-snug text-foreground group-hover:text-primary transition-colors">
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
                    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning font-normal text-[11px] leading-none flex items-center gap-1">
                      <Pause className="h-2.5 w-2.5" />
                      Paused
                    </Badge>
                  )}
                  {card.paymentDetailsCorrupted && (
                    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning font-normal text-[11px] leading-none flex items-center gap-1">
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
