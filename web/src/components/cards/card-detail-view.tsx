'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  Bot,
  Calendar,
  CheckCircle2,
  CreditCard,
  Hash,
  KeyRound,
  Loader2,
  Lock,
  Pause,
  Play,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import type { RedundantOverrideMatch } from '@/domain/redundant-overrides';
import type { CardRow, HolderOption, VariantOption } from './card-form';
import type { CardTypeOption } from './card-type-combobox';
import { CurationBadge, CurationNotice } from './curation-badge';
import type { CardPortalAccountOption } from './card-detail-sheet';

export interface CardDetailViewProps {
  card: CardRow;
  label: string;
  holder?: HolderOption;
  bankCardType?: CardTypeOption;
  variant?: VariantOption;
  accounts: CardPortalAccountOption[];
  linkedAccounts: CardPortalAccountOption[];
  activeUnlinkedAccounts: CardPortalAccountOption[];
  hasValidPaymentDetails: boolean;
  automationEnabled: boolean;
  redundantOverrides: RedundantOverrideMatch[];
  selectedAccountIdToLink: string;
  onSelectedAccountIdToLinkChange: (value: string) => void;
  onLinkAccount: (accountId?: string) => void;
  onUnlinkAccount: (portalAccountId: string, accountLabel: string) => void;
  onToggleAutomation: (enable: boolean) => void;
  onEnterEdit: () => void;
  pending: boolean;
  feedback: string | null;
  error: string | null;
}

export function CardDetailView({
  card,
  label,
  holder,
  bankCardType,
  variant,
  accounts,
  linkedAccounts,
  activeUnlinkedAccounts,
  hasValidPaymentDetails,
  automationEnabled,
  redundantOverrides,
  selectedAccountIdToLink,
  onSelectedAccountIdToLinkChange,
  onLinkAccount,
  onUnlinkAccount,
  onToggleAutomation,
  onEnterEdit,
  pending,
  feedback,
  error,
}: CardDetailViewProps) {
  return (
    <div className="space-y-6">
      <SheetHeader>
        <div className="flex items-center gap-3.5">
          <div
            aria-hidden
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary/20 to-primary/5 border border-primary/25 text-primary shadow-xs"
          >
            <CreditCard className="h-6 w-6" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="text-xl font-bold leading-tight truncate">
                {card.displayName}
              </SheetTitle>
              {card.active === false ? (
                <Badge variant="secondary" className="text-xs">
                  Inactive{card.inactiveFrom ? ` (since ${card.inactiveFrom})` : ''}
                </Badge>
              ) : (
                <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium text-xs">
                  Active
                </Badge>
              )}
            </div>
            <SheetDescription className="truncate">{label}</SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="space-y-4">
        {/* Visual Card Banner */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 to-slate-800 p-5 text-white shadow-md dark:border dark:border-white/10">
          <div className="flex items-center justify-between text-xs text-white/70">
            <span className="font-medium tracking-wide uppercase">{variant?.name ?? 'RuPay'}</span>
            {bankCardType && <CurationBadge status={bankCardType.curationStatus} />}
          </div>
          <div className="my-4">
            <p className="font-mono text-lg tracking-widest text-white/90">
              •••• •••• •••• {card.lastDigits || '••••'}
            </p>
          </div>
          <div className="flex items-end justify-between">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-white/60">Cardholder</p>
              <p className="font-medium text-sm text-white">{holder?.name ?? 'Unassigned'}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] uppercase tracking-wider text-white/60">
                {card.active === false ? 'Inactive Since' : 'Tracking Since'}
              </p>
              <p className="font-medium text-xs text-white/90">
                {card.active === false ? (card.inactiveFrom ?? card.trackingFrom) : card.trackingFrom}
              </p>
            </div>
          </div>
        </div>

        {/* Details Section */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Card Properties</h4>
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <User className="h-3.5 w-3.5" /> Holder
              </span>
              <span className="font-medium text-foreground">{holder?.name ?? 'None'}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5" /> Bank Card Type
              </span>
              <span className="font-medium text-foreground text-right truncate max-w-[220px]">
                {bankCardType?.displayName ?? 'Not listed'}
              </span>
            </div>
            {variant?.name && (
              <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
                <span className="text-muted-foreground">Variant</span>
                <span className="font-medium text-foreground">{variant.name}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <Hash className="h-3.5 w-3.5" /> Last 4 Digits
              </span>
              <span className="font-mono font-medium text-foreground">{card.lastDigits ?? 'None'}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
              <span className="text-muted-foreground">Nickname</span>
              <span className="font-medium text-foreground">
                {bankCardType && card.displayName === bankCardType.displayName ? (
                  <span className="text-muted-foreground font-normal">None (using bank name)</span>
                ) : (
                  card.displayName
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" /> Tracking From
              </span>
              <span className="font-medium text-foreground">{card.trackingFrom}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-muted-foreground">Tracking Status</span>
              <span className="font-medium text-foreground">
                {card.active ? (
                  'Active — vouchers generated'
                ) : (
                  `Inactive${card.inactiveFrom ? ` since ${card.inactiveFrom}` : ''} — non-ordered benefits removed`
                )}
              </span>
            </div>
          </div>
        </div>

        {bankCardType && <CurationNotice status={bankCardType.curationStatus} cardId={card.id} />}

        {redundantOverrides.length > 0 && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-medium">
              The shared catalog now includes {redundantOverrides.length} benefit{redundantOverrides.length === 1 ? '' : 's'} matching your custom override{redundantOverrides.length === 1 ? '' : 's'}.
            </p>
            <p>
              <Link href="/overrides?tab=cards" className="font-semibold underline hover:opacity-80">
                Review on Overrides &rarr; Card Benefits
              </Link>
            </p>
          </div>
        )}

        {/* Payment Checkout Details Section */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Payment Checkout Details
            </h4>
            <Badge variant="outline" className="text-[10px] font-mono border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10">
              AES-256-GCM
            </Badge>
          </div>
          {card.paymentSummary ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
                <span className="text-muted-foreground">Card Number</span>
                <span className="font-mono font-medium text-foreground">
                  {card.paymentSummary.maskedCardNumber || `•••• •••• •••• ${card.lastDigits || '••••'}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
                <span className="text-muted-foreground">Expiry</span>
                <span className="font-mono font-medium text-foreground">
                  {card.paymentSummary.expirySummary || '••/••'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-border/40">
                <span className="text-muted-foreground">CVV</span>
                <span className="font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {card.paymentSummary.hasCvv ? 'Saved & Encrypted ✓' : 'Not set'}
                </span>
              </div>
              {card.paymentSummary.nameOnCard && (
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="text-muted-foreground">Name on Card</span>
                  <span className="font-medium text-foreground">{card.paymentSummary.nameOnCard}</span>
                </div>
              )}
            </div>
          ) : card.paymentDetailsCorrupted ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-1">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Payment details corrupted — re-enter required
              </p>
              <p className="text-xs text-amber-700/80 dark:text-amber-400/80">
                Encrypted credentials exist but cannot be decrypted with the current key (likely saved under a different environment&apos;s key). Edit this card and re-enter card number, expiry and CVV to fix automated ordering.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border/80 p-3 text-center">
              <p className="text-xs text-muted-foreground">
                No checkout credentials saved. Edit this card to configure full card number and CVV for automated ordering.
              </p>
            </div>
          )}
        </div>

        {/* Feedback & Error Alerts */}
        {feedback && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{feedback}</span>
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* RuPay Portal Account Mapping Section */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-primary" /> RuPay Portal Account
            </h4>
            {linkedAccounts.length > 0 && (
              <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 font-medium py-0 px-1.5">
                Linked ({linkedAccounts.length})
              </Badge>
            )}
          </div>

          {accounts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 p-3 text-center space-y-1.5">
              <p className="text-xs text-muted-foreground">
                No RuPay portal accounts configured in this workspace yet.
              </p>
              <Button variant="link" size="sm" asChild className="h-auto p-0 text-xs">
                <Link href="/accounts">Go to RuPay Accounts →</Link>
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {!hasValidPaymentDetails && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 flex items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-amber-800 dark:text-amber-300 font-medium flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Payment details not configured
                    </p>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">
                      Configure payment details (16-digit card number, expiry date, CVV) in Edit mode before linking this card to RuPay accounts for automated ordering sweeps.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onEnterEdit}
                    className="h-6 px-2 text-[11px] font-medium shrink-0 border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20"
                  >
                    Edit
                  </Button>
                </div>
              )}

              {/* List of currently linked accounts */}
              {linkedAccounts.length > 0 ? (
                <div className="space-y-2">
                  {linkedAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between gap-2.5 rounded-lg border border-border/60 bg-muted/20 p-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-foreground truncate flex items-center gap-1.5">
                          <span>{acc.label}</span>
                          {!acc.active && (
                            <Badge variant="outline" className="text-[9px] py-0 px-1 border-muted-foreground/30 text-muted-foreground">
                              Inactive
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {acc.phoneNumber ? `Mobile: ${acc.phoneNumber}` : 'No phone linked'}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => onUnlinkAccount(acc.id, acc.label)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                        title="Unlink card from this account"
                      >
                        <Trash2 className="h-3 w-3 mr-1" />
                        Unlink
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  This card is not yet linked to any RuPay portal account.
                </p>
              )}

              {/* Link account selector when there are active unlinked accounts */}
              {activeUnlinkedAccounts.length > 0 && (
                <div className="pt-2 border-t border-border/40 space-y-2">
                  <Label htmlFor="link-portal-account-select" className="text-[11px] font-medium text-muted-foreground">
                    {linkedAccounts.length > 0 ? 'Link to an additional RuPay account:' : 'Link to RuPay portal account:'}
                  </Label>
                  <div className="flex items-center gap-2">
                    <select
                      id="link-portal-account-select"
                      disabled={pending || !hasValidPaymentDetails}
                      value={selectedAccountIdToLink}
                      onChange={(e) => onSelectedAccountIdToLinkChange(e.target.value)}
                      className="flex h-8 flex-1 rounded-md border border-input bg-background px-2.5 py-1 text-xs shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {hasValidPaymentDetails ? '— Select RuPay Account —' : '— Payment details required to link —'}
                      </option>
                      {activeUnlinkedAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label} {a.phoneNumber ? `(${a.phoneNumber})` : ''}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending || !hasValidPaymentDetails || !selectedAccountIdToLink}
                      onClick={() => onLinkAccount()}
                      className="h-8 text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Link'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Automated Ordering Control */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Bot className="h-3.5 w-3.5 text-primary" /> Automated Ordering
                </h4>
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[10px] py-0 px-1.5 font-medium',
                    automationEnabled
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
                  )}
                >
                  {automationEnabled ? 'Active' : 'Paused'}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {automationEnabled
                  ? 'This card is included in automated voucher sweeps.'
                  : 'Excluded from automated sweeps. Manual tracking continues normally.'}
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => onToggleAutomation(!automationEnabled)}
              className="h-8 px-3 text-xs font-medium rounded-xl shrink-0"
            >
              {automationEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5 mr-1 text-amber-600 dark:text-amber-400" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 mr-1 text-emerald-600 dark:text-emerald-400" />
                  Resume
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
