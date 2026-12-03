'use client';

import { Lock } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ErrorText, Field } from '@/components/holders/form-kit';
import { today as istToday } from '@/lib/periods';
import type { CardRow, HolderOption } from './card-form';
import type { CardTypeOption } from './card-type-combobox';
import type { CardPortalAccountOption } from './card-detail-sheet';

export interface CardEditFormProps {
  card: CardRow;
  bankCardType?: CardTypeOption;
  holders: HolderOption[];
  accounts: CardPortalAccountOption[];
  hasValidPaymentDetails: boolean;
  holderId: string;
  onHolderIdChange: (value: string) => void;
  displayName: string;
  onDisplayNameChange: (value: string) => void;
  lastDigits: string;
  onLastDigitsChange: (value: string) => void;
  trackingFrom: string;
  onTrackingFromChange: (value: string) => void;
  active: boolean;
  onActiveChange: (checked: boolean) => void;
  automationEnabled: boolean;
  onAutomationEnabledChange: (checked: boolean) => void;
  inactiveFrom: string;
  onInactiveFromChange: (value: string) => void;
  cardNumber: string;
  onCardNumberChange: (rawOrFormatted: string) => void;
  expiryMonth: string;
  onExpiryMonthChange: (value: string) => void;
  expiryYear: string;
  onExpiryYearChange: (value: string) => void;
  cvv: string;
  onCvvChange: (value: string) => void;
  nameOnCard: string;
  onNameOnCardChange: (value: string) => void;
  editPortalAccountId: string;
  onEditPortalAccountIdChange: (value: string) => void;
  error: string | null;
}

export function CardEditForm({
  card,
  bankCardType,
  holders,
  accounts,
  hasValidPaymentDetails,
  holderId,
  onHolderIdChange,
  displayName,
  onDisplayNameChange,
  lastDigits,
  onLastDigitsChange,
  trackingFrom,
  onTrackingFromChange,
  active,
  onActiveChange,
  automationEnabled,
  onAutomationEnabledChange,
  inactiveFrom,
  onInactiveFromChange,
  cardNumber,
  onCardNumberChange,
  expiryMonth,
  onExpiryMonthChange,
  expiryYear,
  onExpiryYearChange,
  cvv,
  onCvvChange,
  nameOnCard,
  onNameOnCardChange,
  editPortalAccountId,
  onEditPortalAccountIdChange,
  error,
}: CardEditFormProps) {
  const canAssignAccount =
    hasValidPaymentDetails ||
    (cardNumber.replace(/\s+/g, '').length >= 15 &&
      expiryMonth.trim().length > 0 &&
      expiryYear.trim().length > 0 &&
      cvv.trim().length >= 3);

  return (
    <div className="space-y-5">
      <SheetHeader>
        <SheetTitle>Edit Card</SheetTitle>
        <SheetDescription>Update holder, nickname, card digits, or tracking status.</SheetDescription>
      </SheetHeader>

      <div className="space-y-4">
        <Field id="card-holder" label="Holder">
          <select
            id="card-holder"
            aria-label="Holder"
            value={holderId}
            onChange={(e) => onHolderIdChange(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {holders.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
            {holderId && !holders.some((h) => h.id === holderId) && (
              <option value={holderId}>{holderId}</option>
            )}
          </select>
        </Field>

        <Field
          id="card-type"
          label="Card Type"
          hint="The card type cannot be changed once set. To track a different card, add a new card."
        >
          <Input
            id="card-type"
            disabled
            aria-describedby="card-type-hint"
            value={bankCardType ? bankCardType.displayName : 'Unknown card'}
            readOnly
          />
        </Field>

        <Field
          id="card-name"
          label="Nickname (optional)"
          hint="Leave blank to use the bank card name. When set, shown in lists instead."
        >
          <div className="relative">
            <Input
              id="card-name"
              maxLength={100}
              placeholder={bankCardType?.displayName ?? 'Optional nickname'}
              value={displayName}
              aria-describedby="card-name-hint"
              onChange={(e) => onDisplayNameChange(e.target.value)}
              className={displayName ? 'pr-14' : ''}
            />
            {displayName && (
              <button
                type="button"
                onClick={() => onDisplayNameChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </Field>

        <div className="rounded-xl border border-border/70 bg-muted/20 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Full Card Details (Optional, for Automation)
            </div>
            <span className="text-[10px] text-muted-foreground font-mono">AES-256-GCM Encrypted</span>
          </div>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            Stored securely for automated RuPay voucher checkout. Never exposed in plain text.
          </p>

          <div className="space-y-2.5 pt-1">
            <div className="space-y-1">
              <Label htmlFor="edit-full-card-number" className="text-[11px]">16-Digit Card Number</Label>
              <Input
                id="edit-full-card-number"
                placeholder="•••• •••• •••• ••••"
                maxLength={19}
                className="h-8 text-xs font-mono"
                value={cardNumber}
                onChange={(e) => onCardNumberChange(e.target.value)}
              />
              {card.paymentSummary?.maskedCardNumber && !cardNumber && (
                <p className="text-[10px] text-muted-foreground">
                  Current: {card.paymentSummary.maskedCardNumber} (leave blank to keep unchanged)
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label htmlFor="edit-card-exp-month" className="text-[11px]">Exp Month</Label>
                <Input
                  id="edit-card-exp-month"
                  placeholder={card.paymentSummary?.expirySummary ? card.paymentSummary.expirySummary.split('/')[0] : 'MM'}
                  maxLength={2}
                  className="h-8 text-xs font-mono"
                  value={expiryMonth}
                  onChange={(e) => onExpiryMonthChange(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-card-exp-year" className="text-[11px]">Exp Year</Label>
                <Input
                  id="edit-card-exp-year"
                  placeholder={card.paymentSummary?.expirySummary ? `20${card.paymentSummary.expirySummary.split('/')[1]}` : 'YYYY'}
                  maxLength={4}
                  className="h-8 text-xs font-mono"
                  value={expiryYear}
                  onChange={(e) => onExpiryYearChange(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-card-cvv" className="text-[11px]">CVV</Label>
                <Input
                  id="edit-card-cvv"
                  name="edit-card-cvv"
                  placeholder={card.paymentSummary?.hasCvv ? '•••' : 'CVV'}
                  type="password"
                  maxLength={4}
                  className="h-8 text-xs font-mono"
                  value={cvv}
                  onChange={(e) => onCvvChange(e.target.value.replace(/\D/g, ''))}
                  autoComplete="off"
                  data-bwignore="true"
                  data-1p-ignore="true"
                  data-lpignore="true"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="edit-card-name-on-card" className="text-[11px]">Name on Card</Label>
              <Input
                id="edit-card-name-on-card"
                placeholder="As printed on card"
                className="h-8 text-xs"
                value={nameOnCard}
                onChange={(e) => onNameOnCardChange(e.target.value)}
              />
            </div>
          </div>
        </div>

        <Field
          id="edit-card-portal-account"
          label="RuPay Portal Account (Optional, for Automation)"
          hint={
            canAssignAccount
              ? 'Assign this card to a RuPay portal account for automated ordering sweeps.'
              : 'Enter full card details (number, expiry, CVV) above before assigning to a RuPay account.'
          }
        >
          <select
            id="edit-card-portal-account"
            disabled={!canAssignAccount}
            value={editPortalAccountId}
            onChange={(e) => onEditPortalAccountIdChange(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="">— None (Unassigned) —</option>
            {accounts
              .filter((a) => a.active || a.id === editPortalAccountId)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} {a.phoneNumber ? `(${a.phoneNumber})` : ''} {!a.active ? '(Inactive)' : ''}
                </option>
              ))}
          </select>
        </Field>

        <Field id="card-digits" label="Last 4 digits" hint="Enter the last 4 digits of the card number.">
          <Input
            id="card-digits"
            inputMode="numeric"
            pattern="\d{4}"
            maxLength={4}
            placeholder="1234"
            required
            value={lastDigits}
            aria-describedby="card-digits-hint"
            onChange={(e) => onLastDigitsChange(e.target.value.replace(/\D/g, ''))}
          />
        </Field>

        <Field id="card-tracking" label="Tracking from">
          <Input
            id="card-tracking"
            type="date"
            value={trackingFrom}
            required
            onChange={(e) => onTrackingFromChange(e.target.value)}
          />
        </Field>

        <div className="flex flex-col gap-3 rounded-lg border border-border/70 p-3 bg-muted/20">
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                checked={active}
                onChange={(e) => {
                  const next = e.target.checked;
                  onActiveChange(next);
                  if (!next && !inactiveFrom) {
                    onInactiveFromChange(istToday());
                  }
                }}
                aria-describedby="card-active-hint"
              />
              Active
            </label>
            <p id="card-active-hint" className="text-xs text-muted-foreground">
              A card with benefit history cannot be deleted; mark it inactive instead.
            </p>
          </div>

          <div className="flex flex-col gap-1.5 pt-2 border-t border-border/40">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                checked={automationEnabled}
                onChange={(e) => onAutomationEnabledChange(e.target.checked)}
                aria-describedby="card-auto-hint"
              />
              Include in Automated Ordering
            </label>
            <p id="card-auto-hint" className="text-xs text-muted-foreground">
              Uncheck to pause automated ordering for this card without retiring the card.
            </p>
          </div>

          {!active && (
            <Field
              id="edit-card-inactive-from"
              label="Inactive from"
              hint="Date this card became inactive. Non-ordered benefits from this date onwards will be removed. Past ordered vouchers are preserved."
            >
              <Input
                id="edit-card-inactive-from"
                type="date"
                required={!active}
                value={inactiveFrom}
                onChange={(e) => onInactiveFromChange(e.target.value)}
              />
            </Field>
          )}
        </div>

        <ErrorText>{error}</ErrorText>
      </div>
    </div>
  );
}
