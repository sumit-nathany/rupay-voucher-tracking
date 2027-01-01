'use client';
import * as React from 'react';
import { ChevronDown, Pencil, Plus, Lock } from 'lucide-react';
import { createCard, updateCard } from '@/actions/cards';
import { createHolder } from '@/actions/holders';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SheetFooter } from '@/components/ui/sheet';
import { ErrorText, Field, FormSheet, SubmitButton, useRunAction } from '@/components/holders/form-kit';
import { CardTypeCombobox, type CardTypeOption } from './card-type-combobox';
import { CurationBadge, CurationNotice } from './curation-badge';
import { CatalogRequestForm, MissingCardInlinePrompt } from './catalog-request-sheet';
import { today as istToday } from '@/lib/periods';

export interface CardRow {
  id: string;
  holderId: string;
  bankCardTypeId: string;
  displayName: string;
  lastDigits: string | null;
  trackingFrom: string;
  active: boolean;
  automationEnabled?: boolean;
  inactiveFrom?: string | null;
  paymentSummary?: {
    mode: 'full' | 'saved_card';
    maskedCardNumber: string | null;
    expirySummary: string | null;
    hasCvv: boolean;
    nameOnCard: string | null;
  } | null;
  /** True when payment_details_encrypted exists in the DB but failed to decrypt (key mismatch / corruption). */
  paymentDetailsCorrupted?: boolean;
}
export interface VariantOption {
  id: string;
  name: string;
}
export interface HolderOption {
  id: string;
  name: string;
}

function CardFormBody({
  card,
  holders,
  types,
  variants,
  close,
  onSwitchToRequest,
}: {
  card?: CardRow;
  holders: HolderOption[];
  types: CardTypeOption[];
  variants: VariantOption[];
  close: () => void;
  onSwitchToRequest?: (holderId?: string) => void;
}) {
  const { run, pending, error, setError } = useRunAction();
  const [holderList, setHolderList] = React.useState<HolderOption[]>(holders);
  const [holderId, setHolderId] = React.useState(card?.holderId ?? holders[0]?.id ?? '');
  const [isAddingHolder, setIsAddingHolder] = React.useState(holders.length === 0);
  const [newHolderName, setNewHolderName] = React.useState('');
  const [creatingHolder, setCreatingHolder] = React.useState(false);
  const [holderCreateError, setHolderCreateError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setHolderList((prev) => {
      const map = new Map(prev.map((h) => [h.id, h]));
      holders.forEach((h) => map.set(h.id, h));
      return Array.from(map.values());
    });
  }, [holders]);

  async function handleQuickAddHolder() {
    const trimmed = newHolderName.trim();
    if (!trimmed) {
      setHolderCreateError('Holder name is required');
      return;
    }
    setCreatingHolder(true);
    setHolderCreateError(null);
    try {
      const created = await createHolder({ name: trimmed });
      const newOption = { id: created.id, name: created.name };
      setHolderList((prev) => [...prev, newOption]);
      setHolderId(created.id);
      setNewHolderName('');
      setIsAddingHolder(false);
    } catch (err) {
      setHolderCreateError(err instanceof Error ? err.message : 'Failed to add holder');
    } finally {
      setCreatingHolder(false);
    }
  }

  const [type, setType] = React.useState<CardTypeOption | null>(
    card ? (types.find((t) => t.id === card.bankCardTypeId) ?? null) : null,
  );
  // Step 1: variant (as on the RuPay portal); step 2 lists only that variant's cards.
  const [variantId, setVariantId] = React.useState(variants[0]?.id ?? '');
  const typesInVariant = React.useMemo(
    () => types.filter((t) => t.active && t.variantId === variantId),
    [types, variantId],
  );
  const [displayName, setDisplayName] = React.useState(() => {
    if (!card) return '';
    const t = types.find((x) => x.id === card.bankCardTypeId);
    if (t && card.displayName === t.displayName) return '';
    return card.displayName;
  });
  const [lastDigits, setLastDigits] = React.useState(card?.lastDigits || (card ? '0000' : ''));
  const [trackingFrom, setTrackingFrom] = React.useState(card?.trackingFrom ?? '');
  const [active, setActive] = React.useState(card?.active ?? true);
  const [inactiveFrom, setInactiveFrom] = React.useState(
    card?.inactiveFrom ?? (card?.active === false ? card.trackingFrom : istToday()),
  );

  // Full card checkout details
  const [cardNumber, setCardNumber] = React.useState('');
  const [expiryMonth, setExpiryMonth] = React.useState('');
  const [expiryYear, setExpiryYear] = React.useState('');
  const [cvv, setCvv] = React.useState('');
  const [nameOnCard, setNameOnCard] = React.useState('');

  function handleCardNumberChange(val: string) {
    const raw = val.replace(/\D/g, '').slice(0, 16);
    const formatted = raw.replace(/(\d{4})(?=\d)/g, '$1 ');
    setCardNumber(formatted);
    if (raw.length >= 4) {
      setLastDigits(raw.slice(-4));
    }
  }

  function pickType(t: CardTypeOption) {
    setType(t);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!card && !type) {
      setError('Choose a card variant, then a bank card.');
      return;
    }
    const cleanDigits = lastDigits.trim();
    if (!cleanDigits || cleanDigits.length !== 4 || !/^\d{4}$/.test(cleanDigits)) {
      setError('Enter the last 4 digits of the card (exactly 4 digits).');
      return;
    }
    const cleanDisplayName = displayName.trim() === '' ? null : displayName.trim();

    let paymentDetails = undefined;
    const cleanCardNumber = cardNumber.replace(/\s+/g, '');
    if (cleanCardNumber || cvv || expiryMonth || expiryYear || nameOnCard) {
      paymentDetails = {
        version: 1 as const,
        mode: 'full' as const,
        cardNumber: cleanCardNumber || undefined,
        expiryMonth: expiryMonth.trim() || undefined,
        expiryYear: expiryYear.trim() || undefined,
        cvv: cvv.trim() || undefined,
        nameOnCard: nameOnCard.trim() || undefined,
      };
    }

    const ok = await run(
      () =>
        card
          ? updateCard({
              id: card.id,
              holderId,
              displayName: cleanDisplayName,
              lastDigits: cleanDigits,
              trackingFrom: trackingFrom || undefined,
              active,
              inactiveFrom: active ? null : (inactiveFrom || undefined),
              paymentDetails,
            })
          : createCard({
              holderId,
              bankCardTypeId: type!.id,
              displayName: cleanDisplayName,
              lastDigits: cleanDigits,
              trackingFrom: trackingFrom || undefined,
              paymentDetails,
            }),
      'Could not save card. Check the card details and try again.',
    );
    if (ok) close();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-1 flex-col gap-4">
      <Field
        id="card-holder"
        label="Holder"
        hint={holderList.length === 0 ? 'Cards belong to a holder (yourself or family).' : undefined}
      >
        {isAddingHolder || holderList.length === 0 ? (
          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-foreground">
              <span>{holderList.length === 0 ? 'Add your primary holder first:' : 'New card holder:'}</span>
              {holderList.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingHolder(false);
                    setHolderCreateError(null);
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="e.g. Self, Mom, Spouse"
                value={newHolderName}
                onChange={(e) => setNewHolderName(e.target.value)}
                className="h-8 text-xs"
                autoFocus={holderList.length === 0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleQuickAddHolder();
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                onClick={handleQuickAddHolder}
                disabled={creatingHolder || !newHolderName.trim()}
                className="h-8 text-xs shrink-0"
              >
                {creatingHolder ? 'Adding...' : 'Add Holder'}
              </Button>
            </div>
            {holderCreateError && (
              <p className="text-[11px] text-destructive">{holderCreateError}</p>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="flex-1">
              <Select value={holderId} onValueChange={setHolderId}>
                <SelectTrigger id="card-holder" aria-label="Holder" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {holderList.map((h) => (
                    <SelectItem key={h.id} value={h.id}>
                      {h.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsAddingHolder(true)}
              className="text-xs shrink-0"
            >
              + New
            </Button>
          </div>
        )}
      </Field>

      {card ? (
        <Field
          id="card-type"
          label="Card"
          hint="The card cannot be changed once set. To use a different one, add a new card."
        >
          <Input
            id="card-type"
            disabled
            aria-describedby="card-type-hint"
            value={type ? type.displayName : 'Unknown card'}
            readOnly
          />
        </Field>
      ) : (
        <>
          <Field id="card-variant" label="Card variant" hint="Pick the variant first, as on the RuPay portal.">
            <Select
              value={variantId}
              onValueChange={(v) => {
                setVariantId(v);
                setType(null);
              }}
            >
              <SelectTrigger id="card-variant" aria-label="Card variant" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {variants.map((v) => (
                  <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            id="card-type"
            label="Bank and card"
            hint="Unverified cards may not have benefits entered yet."
          >
            <CardTypeCombobox
              key={variantId}
              id="card-type"
              options={typesInVariant}
              value={type}
              onChange={pickType}
              onRequestMissingCard={onSwitchToRequest ? () => onSwitchToRequest(holderId || undefined) : undefined}
            />
            {onSwitchToRequest && (
              <div className="pt-1">
                <MissingCardInlinePrompt onOpenRequest={() => onSwitchToRequest(holderId || undefined)} />
              </div>
            )}
            {type && (
              <div className="space-y-1.5 pt-1">
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  Selected: {type.displayName} <CurationBadge status={type.curationStatus} />
                </p>
                <CurationNotice status={type.curationStatus} />
              </div>
            )}
          </Field>
        </>
      )}

      <Field
        id="card-name"
        label="Nickname (optional)"
        hint="Leave blank to use the bank card name. When set, shown in lists instead."
      >
        <div className="relative">
          <Input
            id="card-name"
            maxLength={100}
            placeholder={type?.displayName ?? 'Optional nickname'}
            value={displayName}
            aria-describedby="card-name-hint"
            onChange={(e) => setDisplayName(e.target.value)}
            className={displayName ? 'pr-14' : ''}
          />
          {displayName && (
            <button
              type="button"
              onClick={() => setDisplayName('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
          )}
        </div>
      </Field>

      <details className="group rounded-xl border border-border/70 bg-muted/20 p-3.5">
        <summary className="flex cursor-pointer items-center gap-2 rounded-md text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Lock className="h-4 w-4 text-primary" aria-hidden />
          Optional checkout details
          <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <p className="mt-3 text-xs text-muted-foreground leading-relaxed">
          Add encrypted card details for automated RuPay voucher checkout. Details entered here are included when you save, even if this section is closed.
        </p>

        <div className="space-y-2.5 pt-1">
          <div className="space-y-1">
            <Label htmlFor="full-card-number" className="text-[11px]">16-Digit Card Number</Label>
            <Input
              id="full-card-number"
              inputMode="numeric"
              autoComplete="off"
              data-bwignore="true"
              data-1p-ignore="true"
              data-lpignore="true"
              placeholder="•••• •••• •••• ••••"
              maxLength={19}
              className="h-8 text-xs font-mono"
              value={cardNumber}
              onChange={(e) => handleCardNumberChange(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label htmlFor="card-exp-month" className="text-[11px]">Exp Month</Label>
              <Input
                id="card-exp-month"
                placeholder="MM"
                maxLength={2}
                className="h-8 text-xs font-mono"
                value={expiryMonth}
                onChange={(e) => setExpiryMonth(e.target.value.replace(/\D/g, ''))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="card-exp-year" className="text-[11px]">Exp Year</Label>
              <Input
                id="card-exp-year"
                placeholder="YYYY"
                maxLength={4}
                className="h-8 text-xs font-mono"
                value={expiryYear}
                onChange={(e) => setExpiryYear(e.target.value.replace(/\D/g, ''))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="card-cvv" className="text-[11px]">CVV</Label>
              <Input
                id="card-cvv"
                name="card-cvv"
                placeholder="•••"
                type="password"
                maxLength={4}
                className="h-8 text-xs font-mono"
                value={cvv}
                onChange={(e) => setCvv(e.target.value.replace(/\D/g, ''))}
                autoComplete="off"
                data-bwignore="true"
                data-1p-ignore="true"
                data-lpignore="true"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="card-name-on-card" className="text-[11px]">Name on Card</Label>
            <Input
              id="card-name-on-card"
              placeholder="As printed on card"
              className="h-8 text-xs"
              value={nameOnCard}
              onChange={(e) => setNameOnCard(e.target.value)}
            />
          </div>
        </div>
      </details>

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
          onChange={(e) => setLastDigits(e.target.value.replace(/\D/g, ''))}
        />
      </Field>

      <Field
        id="card-tracking"
        label={card ? 'Tracking from' : 'Tracking from (optional)'}
        hint={card ? undefined : 'Leave blank to start today. Set an earlier date to backdate.'}
      >
        <Input
          id="card-tracking"
          type="date"
          value={trackingFrom}
          aria-describedby={card ? undefined : 'card-tracking-hint'}
          required={!!card}
          onChange={(e) => setTrackingFrom(e.target.value)}
        />
      </Field>

      {card && (
        <div className="flex flex-col gap-3 rounded-lg border border-border/70 p-3 bg-muted/20">
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                checked={active}
                onChange={(e) => {
                  const next = e.target.checked;
                  setActive(next);
                  if (!next && !inactiveFrom) {
                    setInactiveFrom(istToday());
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

          {!active && (
            <Field
              id="card-inactive-from"
              label="Inactive from"
              hint="Date this card became inactive. Non-ordered benefits from this date onwards will be removed. Past ordered vouchers are preserved."
            >
              <Input
                id="card-inactive-from"
                type="date"
                required={!active}
                value={inactiveFrom}
                onChange={(e) => setInactiveFrom(e.target.value)}
              />
            </Field>
          )}
        </div>
      )}

      <ErrorText>{error}</ErrorText>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
        <SubmitButton pending={pending}>{card ? 'Save changes' : 'Add card'}</SubmitButton>
      </SheetFooter>
    </form>
  );
}

export function CardFormSheet({
  card,
  holders,
  types,
  variants,
}: {
  card?: CardRow;
  holders: HolderOption[];
  types: CardTypeOption[];
  variants: VariantOption[];
}) {
  if (card) {
    return (
      <FormSheet
        trigger={<Pencil className="h-4 w-4" aria-hidden />}
        triggerProps={{
          variant: 'ghost',
          size: 'icon',
          className: 'h-8 w-8 text-muted-foreground hover:text-foreground',
          'aria-label': `Edit card ${card.displayName}`,
        }}
        title="Edit card"
      >
        {(close) => <CardFormBody card={card} holders={holders} types={types} variants={variants} close={close} />}
      </FormSheet>
    );
  }
  return (
    <FormSheet
      trigger={<><Plus className="h-4 w-4" aria-hidden />Add card</>}
      title="Add card"
      description="Benefits are generated automatically from the card."
    >
      {(close) => (
        <AddCardOrRequestBody
          holders={holders}
          types={types}
          variants={variants}
          close={close}
        />
      )}
    </FormSheet>
  );
}

function AddCardOrRequestBody({
  holders,
  types,
  variants,
  close,
}: {
  holders: HolderOption[];
  types: CardTypeOption[];
  variants: VariantOption[];
  close: () => void;
}) {
  const [sheetView, setSheetView] = React.useState<'card' | 'request'>('card');
  const [requestHolderId, setRequestHolderId] = React.useState<string | undefined>(undefined);

  if (sheetView === 'request') {
    return (
      <div className="flex flex-1 flex-col gap-3">
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSheetView('card')}
            className="h-7 px-2 text-xs"
          >
            ← Back to Add card
          </Button>
        </div>
        <CatalogRequestForm
          defaultHolderId={requestHolderId}
          onDone={() =>
            setTimeout(() => {
              setSheetView('card');
              close();
            }, 900)
          }
        />
      </div>
    );
  }

  return (
    <CardFormBody
      holders={holders}
      types={types}
      variants={variants}
      close={close}
      onSwitchToRequest={(hId) => {
        setRequestHolderId(hId);
        setSheetView('request');
      }}
    />
  );
}
