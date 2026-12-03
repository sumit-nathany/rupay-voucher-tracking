'use client';
import * as React from 'react';
import { Loader2, Pencil, Trash2 } from 'lucide-react';
import { deleteCard, updateCard, toggleCardAutomationAction } from '@/actions/cards';
import { setCardPortalAccountsAction } from '@/actions/automation';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetFooter, SheetTrigger } from '@/components/ui/sheet';
import { useRunAction } from '@/components/holders/form-kit';
import { formatCardLabel } from '@/domain/card-label';
import { today as istToday } from '@/lib/periods';
import type { RedundantOverrideMatch } from '@/domain/redundant-overrides';
import type { CardRow, HolderOption, VariantOption } from './card-form';
import type { CardTypeOption } from './card-type-combobox';
import { CardSummaryTrigger } from './card-summary-trigger';
import { CardDetailView } from './card-detail-view';
import { CardEditForm } from './card-edit-form';
import { CardDeletePanel } from './card-delete-panel';

export interface CardPortalAccountOption {
  id: string;
  label: string;
  phoneNumber: string | null;
  active: boolean;
  status: string;
}

export interface CardMappingOption {
  id: string;
  portalAccountId: string;
  cardId: string;
}

export function CardDetailSheet({
  card,
  holder,
  bankCardType,
  variant,
  holders,
  accounts = [],
  mappings = [],
  redundantOverrides = [],
}: {
  card: CardRow;
  holder?: HolderOption;
  bankCardType?: CardTypeOption;
  variant?: VariantOption;
  holders: HolderOption[];
  accounts?: CardPortalAccountOption[];
  mappings?: CardMappingOption[];
  redundantOverrides?: RedundantOverrideMatch[];
}) {
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'view' | 'edit' | 'delete'>('view');

  const sheetContentRef = React.useRef<HTMLDivElement | null>(null);
  const primaryBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const secondaryBtnRef = React.useRef<HTMLButtonElement | null>(null);

  // Edit form state
  const { run, pending, error, setError } = useRunAction();
  const [holderId, setHolderId] = React.useState(card.holderId);
  const [displayName, setDisplayName] = React.useState(() => {
    if (bankCardType && card.displayName === bankCardType.displayName) return '';
    return card.displayName;
  });
  const [lastDigits, setLastDigits] = React.useState(card.lastDigits || '0000');
  const [trackingFrom, setTrackingFrom] = React.useState(card.trackingFrom);
  const [active, setActive] = React.useState(card.active);
  const [automationEnabled, setAutomationEnabled] = React.useState(card.automationEnabled ?? true);
  const [inactiveFrom, setInactiveFrom] = React.useState(
    card.inactiveFrom ?? (card.active === false ? card.trackingFrom : istToday()),
  );

  // Full card checkout details state
  const [cardNumber, setCardNumber] = React.useState('');
  const [expiryMonth, setExpiryMonth] = React.useState('');
  const [expiryYear, setExpiryYear] = React.useState('');
  const [cvv, setCvv] = React.useState('');
  const [nameOnCard, setNameOnCard] = React.useState('');

  // Portal account mapping state
  const [localMappings, setLocalMappings] = React.useState<CardMappingOption[]>(mappings);
  const [selectedAccountIdToLink, setSelectedAccountIdToLink] = React.useState<string>('');
  const [editPortalAccountId, setEditPortalAccountId] = React.useState<string>('');
  const [feedback, setFeedback] = React.useState<string | null>(null);

  const runWithScrollPreserved = React.useCallback((fn: () => void) => {
    const scrollEl =
      (sheetContentRef.current?.closest('.overflow-y-auto') as HTMLElement | null) ??
      sheetContentRef.current;
    const scrollPos = scrollEl ? scrollEl.scrollTop : null;
    fn();
    if (scrollEl && scrollPos != null) {
      requestAnimationFrame(() => {
        scrollEl.scrollTop = scrollPos;
      });
      setTimeout(() => {
        if (scrollEl.scrollTop !== scrollPos) {
          scrollEl.scrollTop = scrollPos;
        }
      }, 0);
    }
  }, []);

  const syncEditFieldsFromProps = React.useCallback(() => {
    setHolderId(card.holderId);
    setDisplayName(bankCardType && card.displayName === bankCardType.displayName ? '' : card.displayName);
    setLastDigits(card.lastDigits || '0000');
    setTrackingFrom(card.trackingFrom);
    setActive(card.active);
    setAutomationEnabled(card.automationEnabled ?? true);
    setInactiveFrom(card.inactiveFrom ?? (card.active === false ? card.trackingFrom : istToday()));
    setCardNumber('');
    setExpiryMonth('');
    setExpiryYear('');
    setCvv('');
    setNameOnCard(card.paymentSummary?.nameOnCard ?? '');
    const currentMappings = mappings.filter((m) => m.cardId === card.id);
    setEditPortalAccountId(currentMappings[0]?.portalAccountId ?? '');
  }, [card, bankCardType, mappings]);

  React.useEffect(() => {
    setLocalMappings(mappings);
  }, [mappings]);

  function handleCardNumberChange(val: string) {
    const raw = val.replace(/\D/g, '').slice(0, 16);
    const formatted = raw.replace(/(\d{4})(?=\d)/g, '$1 ');
    setCardNumber(formatted);
    if (raw.length >= 4) {
      setLastDigits(raw.slice(-4));
    }
  }

  // Sync state whenever open or card changes without wiping active edits
  const prevCardIdRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!open) {
      prevCardIdRef.current = null;
      return;
    }
    const cardChanged = prevCardIdRef.current !== card.id;
    prevCardIdRef.current = card.id;

    if (cardChanged) {
      syncEditFieldsFromProps();
      setSelectedAccountIdToLink('');
      setFeedback(null);
      setError(null);
      setMode('view');
    } else if (mode !== 'edit') {
      syncEditFieldsFromProps();
    }
  }, [open, mode, card.id, syncEditFieldsFromProps, setError]);

  const label = formatCardLabel({
    holderName: holder?.name,
    cardName: card.displayName,
    lastDigits: card.lastDigits,
  });

  const currentCardMappings = localMappings.filter((m) => m.cardId === card.id);
  const linkedAccountIds = React.useMemo(
    () => currentCardMappings.map((m) => m.portalAccountId),
    [currentCardMappings],
  );
  const linkedAccounts = accounts.filter((a) => linkedAccountIds.includes(a.id));
  const activeUnlinkedAccounts = accounts.filter((a) => a.active && !linkedAccountIds.includes(a.id));

  const hasValidPaymentDetails = Boolean(
    card.paymentSummary &&
      !card.paymentDetailsCorrupted &&
      (card.paymentSummary.mode === 'saved_card'
        ? card.paymentSummary.hasCvv
        : card.paymentSummary.maskedCardNumber && card.paymentSummary.hasCvv && card.paymentSummary.expirySummary),
  );

  const enterEdit = React.useCallback(
    (focusPrimary = false) => {
      if (focusPrimary && document.activeElement !== primaryBtnRef.current) {
        primaryBtnRef.current?.focus({ preventScroll: true });
      }
      runWithScrollPreserved(() => {
        setEditPortalAccountId(linkedAccountIds[0] ?? '');
        setMode('edit');
      });
    },
    [linkedAccountIds, runWithScrollPreserved],
  );

  const cancelEdit = React.useCallback(() => {
    runWithScrollPreserved(() => {
      setError(null);
      syncEditFieldsFromProps();
      setMode('view');
    });
  }, [runWithScrollPreserved, setError, syncEditFieldsFromProps]);

  const enterDelete = React.useCallback(() => {
    secondaryBtnRef.current?.focus({ preventScroll: true });
    runWithScrollPreserved(() => {
      setMode('delete');
    });
  }, [runWithScrollPreserved]);

  const cancelDelete = React.useCallback(() => {
    runWithScrollPreserved(() => {
      setError(null);
      setMode('view');
    });
  }, [runWithScrollPreserved, setError]);

  async function handleLinkAccount(accountIdToLink?: string) {
    const targetAccountId = accountIdToLink || selectedAccountIdToLink;
    if (!targetAccountId) return;
    setError(null);
    setFeedback(null);
    const targetAcc = accounts.find((a) => a.id === targetAccountId);
    const nextAccountIds = Array.from(new Set([...linkedAccountIds, targetAccountId]));
    const ok = await run(
      () =>
        setCardPortalAccountsAction({
          cardId: card.id,
          portalAccountIds: nextAccountIds,
        }),
      'Failed to link card to RuPay account',
    );
    if (ok) {
      setLocalMappings((prev) => [
        ...prev.filter((m) => !(m.cardId === card.id && m.portalAccountId === targetAccountId)),
        {
          id: crypto.randomUUID(),
          cardId: card.id,
          portalAccountId: targetAccountId,
        },
      ]);
      setSelectedAccountIdToLink('');
      setFeedback(`Card successfully linked to "${targetAcc?.label ?? 'RuPay account'}".`);
    }
  }

  async function handleUnlinkAccount(portalAccountId: string, accountLabel: string) {
    if (!confirm(`Unlink this card from "${accountLabel}"?`)) return;
    setError(null);
    setFeedback(null);
    const nextAccountIds = linkedAccountIds.filter((id) => id !== portalAccountId);
    const ok = await run(
      () =>
        setCardPortalAccountsAction({
          cardId: card.id,
          portalAccountIds: nextAccountIds,
        }),
      'Failed to unlink card from RuPay account',
    );
    if (ok) {
      setLocalMappings((prev) =>
        prev.filter((m) => !(m.cardId === card.id && m.portalAccountId === portalAccountId)),
      );
      setFeedback(`Card unlinked from "${accountLabel}".`);
    }
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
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
      async () => {
        await updateCard({
          id: card.id,
          holderId,
          displayName: cleanDisplayName,
          lastDigits: cleanDigits,
          trackingFrom: trackingFrom || undefined,
          active,
          automationEnabled,
          inactiveFrom: active ? null : (inactiveFrom || undefined),
          paymentDetails,
        });

        const initialAccountId = linkedAccountIds[0] ?? '';
        if (editPortalAccountId !== initialAccountId) {
          const nextAccountIds = editPortalAccountId ? [editPortalAccountId] : [];
          await setCardPortalAccountsAction({
            cardId: card.id,
            portalAccountIds: nextAccountIds,
          });
          setLocalMappings((prev) => [
            ...prev.filter((m) => m.cardId !== card.id),
            ...(editPortalAccountId
              ? [{ id: crypto.randomUUID(), cardId: card.id, portalAccountId: editPortalAccountId }]
              : []),
          ]);
        }
      },
      'Could not save card. Check the card details and try again.',
    );
    if (ok) {
      runWithScrollPreserved(() => {
        setFeedback('Card details updated successfully.');
        setMode('view');
      });
    }
  }

  async function handleToggleAutomation(enable: boolean) {
    setError(null);
    const ok = await run(
      () => toggleCardAutomationAction({ cardId: card.id, enabled: enable }),
      `Failed to ${enable ? 'resume' : 'pause'} automation for this card`,
    );
    if (ok) {
      setAutomationEnabled(enable);
    }
  }

  async function handleDelete() {
    const ok = await run(
      () => deleteCard({ id: card.id }),
      'Could not delete card. A card that has benefits in statuses other than Not Ordered cannot be deleted; mark it inactive instead.',
    );
    if (ok) {
      setOpen(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <CardSummaryTrigger
          card={card}
          label={label}
          bankCardType={bankCardType}
          linkedAccounts={linkedAccounts}
        />
      </SheetTrigger>

      <SheetContent ref={sheetContentRef}>
        <form
          id="card-detail-form"
          onSubmit={(e) => {
            if (mode !== 'edit') {
              e.preventDefault();
              return;
            }
            void handleUpdate(e);
          }}
          className="flex flex-1 flex-col justify-between"
        >
          <div className="space-y-6">
            {mode === 'view' && (
              <CardDetailView
                card={card}
                label={label}
                holder={holder}
                bankCardType={bankCardType}
                variant={variant}
                accounts={accounts}
                linkedAccounts={linkedAccounts}
                activeUnlinkedAccounts={activeUnlinkedAccounts}
                hasValidPaymentDetails={hasValidPaymentDetails}
                automationEnabled={automationEnabled}
                redundantOverrides={redundantOverrides}
                selectedAccountIdToLink={selectedAccountIdToLink}
                onSelectedAccountIdToLinkChange={(val) => {
                  setError(null);
                  setFeedback(null);
                  setSelectedAccountIdToLink(val);
                }}
                onLinkAccount={(id) => void handleLinkAccount(id)}
                onUnlinkAccount={(id, accLabel) => void handleUnlinkAccount(id, accLabel)}
                onToggleAutomation={(enable) => void handleToggleAutomation(enable)}
                onEnterEdit={() => enterEdit(true)}
                pending={pending}
                feedback={feedback}
                error={error}
              />
            )}

            {mode === 'edit' && (
              <CardEditForm
                card={card}
                bankCardType={bankCardType}
                holders={holders}
                accounts={accounts}
                hasValidPaymentDetails={hasValidPaymentDetails}
                holderId={holderId}
                onHolderIdChange={setHolderId}
                displayName={displayName}
                onDisplayNameChange={setDisplayName}
                lastDigits={lastDigits}
                onLastDigitsChange={setLastDigits}
                trackingFrom={trackingFrom}
                onTrackingFromChange={setTrackingFrom}
                active={active}
                onActiveChange={setActive}
                automationEnabled={automationEnabled}
                onAutomationEnabledChange={setAutomationEnabled}
                inactiveFrom={inactiveFrom}
                onInactiveFromChange={setInactiveFrom}
                cardNumber={cardNumber}
                onCardNumberChange={handleCardNumberChange}
                expiryMonth={expiryMonth}
                onExpiryMonthChange={setExpiryMonth}
                expiryYear={expiryYear}
                onExpiryYearChange={setExpiryYear}
                cvv={cvv}
                onCvvChange={setCvv}
                nameOnCard={nameOnCard}
                onNameOnCardChange={setNameOnCard}
                editPortalAccountId={editPortalAccountId}
                onEditPortalAccountIdChange={setEditPortalAccountId}
                error={error}
              />
            )}

            {mode === 'delete' && <CardDeletePanel label={label} error={error} />}
          </div>

          <SheetFooter className="mt-8 pt-4 border-t border-border/50 flex flex-row items-center justify-between gap-2 sm:justify-between">
            {mode === 'view' ? (
              <Button
                type="button"
                variant="outline"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive border-border/70 gap-1.5"
                onClick={enterDelete}
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <Button
                ref={secondaryBtnRef}
                type="button"
                variant="outline"
                disabled={mode !== 'view' && pending}
                onClick={() => {
                  if (mode === 'view') setOpen(false);
                  else if (mode === 'edit') cancelEdit();
                  else cancelDelete();
                }}
              >
                {mode === 'view' ? 'Close' : 'Cancel'}
              </Button>
              <Button
                ref={primaryBtnRef}
                type="button"
                variant={mode === 'delete' ? 'destructive' : 'default'}
                disabled={mode !== 'view' && pending}
                className="gap-1.5"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (mode === 'view') {
                    enterEdit();
                  } else if (mode === 'edit') {
                    e.currentTarget.form?.requestSubmit();
                  } else {
                    void handleDelete();
                  }
                }}
              >
                {mode === 'view' ? (
                  <>
                    <Pencil className="h-4 w-4" />
                    Edit
                  </>
                ) : mode === 'edit' ? (
                  <>
                    {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                    Save changes
                  </>
                ) : (
                  <>
                    {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                    Delete permanently
                  </>
                )}
              </Button>
            </div>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
