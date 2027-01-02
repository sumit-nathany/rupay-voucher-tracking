'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { Lightbulb, Loader2, Pencil, Trash2 } from 'lucide-react';
import {
  deletePortalAccountAction,
  deletePortalCardMappingAction,
  resumePortalAccountAction,
  togglePortalAccountActiveAction,
  togglePortalAccountAutomationAction,
  updatePortalAccountAction,
} from '@/actions/automation';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetFooter, SheetTrigger } from '@/components/ui/sheet';
import { usePreserveScroll } from '@/components/ui/sheet-helpers';
import type { CardOption } from '@/components/automation/mapping-dialogs';
import type { PortalAccountView, PortalCardMappingView } from '@/domain/automation';
import type { InboundMailboxView } from '@/domain/inbound-email';

const MappingDialog = dynamic(
  () => import('@/components/automation/mapping-dialogs').then((m) => m.MappingDialog),
  { ssr: false },
);
import { useRunAction } from '../holders/form-kit';
import { formatCooldown } from './account-detail-helpers';
import { AccountSummaryTrigger } from './account-summary-trigger';
import { AccountDetailView } from './account-detail-view';
import { AccountEditForm } from './account-edit-form';
import { AccountDeletePanel } from './account-delete-panel';

export interface AccountDetailSheetProps {
  account: PortalAccountView;
  allAccounts: PortalAccountView[];
  mappings: PortalCardMappingView[];
  availableCards: CardOption[];
  mailbox?: InboundMailboxView | null;
}

export function AccountDetailSheet({
  account,
  allAccounts,
  mappings,
  availableCards,
  mailbox = null,
}: AccountDetailSheetProps) {
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'view' | 'edit' | 'delete'>('view');

  const sheetContentRef = React.useRef<HTMLDivElement | null>(null);
  const primaryBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const secondaryBtnRef = React.useRef<HTMLButtonElement | null>(null);

  // Mapping dialog state
  const [mapDialogOpen, setMapDialogOpen] = React.useState(false);
  const [editingMapping, setEditingMapping] = React.useState<PortalCardMappingView | null>(null);
  const [localMappings, setLocalMappings] = React.useState<PortalCardMappingView[]>(mappings);

  // Form edit state
  const { run, pending, error, setError } = useRunAction();
  const [label, setLabel] = React.useState(account.label);
  const [phoneNumber, setPhoneNumber] = React.useState(account.phoneNumber ?? '');
  const [loginId, setLoginId] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [pin, setPin] = React.useState('');
  const [feedback, setFeedback] = React.useState<string | null>(null);

  const runWithScrollPreserved = usePreserveScroll(sheetContentRef);

  const syncEditFieldsFromProps = React.useCallback(() => {
    setLabel(account.label);
    setPhoneNumber(account.phoneNumber ?? '');
    setLoginId('');
    setPassword('');
    setPin('');
  }, [account]);

  // Sync state whenever account or open state changes without wiping active edits or open dialogs
  const prevAccountIdRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!open) {
      prevAccountIdRef.current = null;
      return;
    }
    const accountChanged = prevAccountIdRef.current !== account.id;
    prevAccountIdRef.current = account.id;

    if (accountChanged) {
      syncEditFieldsFromProps();
      setMode('view');
      setError(null);
      setFeedback(null);
      setMapDialogOpen(false);
      setEditingMapping(null);
    } else if (mode !== 'edit') {
      syncEditFieldsFromProps();
    }
  }, [open, mode, account.id, syncEditFieldsFromProps, setError]);

  React.useEffect(() => {
    setLocalMappings(mappings);
  }, [mappings]);

  const enterEdit = React.useCallback(() => {
    runWithScrollPreserved(() => {
      setMode('edit');
    });
  }, [runWithScrollPreserved]);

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

  const isCooldown =
    account.status === 'connected' &&
    Boolean(account.cooldownUntil && new Date(account.cooldownUntil) > new Date());

  const isInactive = !account.active;
  const isAutomationPaused = account.active && !account.automationEnabled;

  const formattedCooldownTime = formatCooldown(account.cooldownUntil);
  // Closed sheets do not render account details. Avoid scanning every mapping
  // for every account until its sheet actually needs the result.
  const accountMappings = open ? localMappings.filter((m) => m.portalAccountId === account.id) : [];

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if ((loginId.trim() || password.trim() || pin.trim()) && (!loginId.trim() || !password.trim())) {
      setError('Enter both the login ID and password to update portal credentials.');
      return;
    }
    const ok = await run(
      () =>
        updatePortalAccountAction({
          id: account.id,
          label: label.trim() || undefined,
          phoneNumber: phoneNumber.trim() || null,
          credentials:
            loginId.trim() && password.trim()
              ? {
                  loginId: loginId.trim(),
                  password: password.trim(),
                  extra: pin.trim() ? { pin: pin.trim() } : undefined,
                }
              : undefined,
        }),
      'Could not save account. Check that the label is unique.',
    );
    if (ok) {
      runWithScrollPreserved(() => {
        setFeedback('Account details updated successfully.');
        setMode('view');
      });
    }
  }

  async function handleToggleActive() {
    const nextActive = !account.active;
    setFeedback(null);
    const ok = await run(
      () => togglePortalAccountActiveAction({ id: account.id, active: nextActive }),
      `Failed to ${nextActive ? 'reactivate' : 'deactivate'} account`,
    );
    if (ok) {
      setFeedback(`Account ${nextActive ? 'reactivated' : 'marked as inactive'} across the workspace.`);
    }
  }

  async function handleToggleAutomation() {
    const nextEnabled = !account.automationEnabled;
    setFeedback(null);
    const ok = await run(
      () => togglePortalAccountAutomationAction({ id: account.id, enabled: nextEnabled }),
      `Failed to ${nextEnabled ? 'resume' : 'pause'} automated ordering`,
    );
    if (ok) {
      setFeedback(`Automated ordering ${nextEnabled ? 'resumed' : 'paused'} for this account.`);
    }
  }

  async function handleReconnect() {
    setError(null);
    setFeedback(null);
    const ok = await run(
      () => resumePortalAccountAction({ id: account.id }),
      'Failed to clear issue and reconnect account',
    );
    if (ok) {
      setFeedback('Issue cleared and account reconnected successfully.');
    }
  }

  async function handleUnmapCard(id: string, cardName: string) {
    if (!confirm(`Remove card mapping for "${cardName}"?`)) return;
    setError(null);
    setFeedback(null);
    const ok = await run(
      () => deletePortalCardMappingAction({ id }),
      'Failed to unmap card',
    );
    if (ok) {
      setLocalMappings((prev) => prev.filter((m) => m.id !== id));
      setFeedback(`Card "${cardName}" removed from this account.`);
    }
  }

  async function handleDelete() {
    setError(null);
    const ok = await run(
      () => deletePortalAccountAction({ id: account.id }),
      'Failed to disconnect account',
    );
    if (ok) {
      setOpen(false);
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <AccountSummaryTrigger
            account={account}
            isInactive={isInactive}
            isCooldown={isCooldown}
            isAutomationPaused={isAutomationPaused}
            formattedCooldownTime={formattedCooldownTime}
            onKeyboardOpen={() => setOpen(true)}
          />
        </SheetTrigger>

        <SheetContent
          ref={sheetContentRef}
          className="sm:max-w-lg w-full flex flex-col justify-between overflow-y-auto"
        >
          <form
            id="account-detail-form"
            onSubmit={(e) => {
              if (mode !== 'edit') {
                e.preventDefault();
                return;
              }
              void onSubmit(e);
            }}
            className="flex flex-1 flex-col justify-between"
          >
            <div className="space-y-6">
              {mode === 'view' && (
                <AccountDetailView
                  account={account}
                  accountMappings={accountMappings}
                  mailbox={mailbox}
                  isCooldown={isCooldown}
                  formattedCooldownTime={formattedCooldownTime}
                  pending={pending}
                  feedback={feedback}
                  error={error}
                  onReconnect={() => void handleReconnect()}
                  onToggleActive={() => void handleToggleActive()}
                  onToggleAutomation={() => void handleToggleAutomation()}
                  onOpenMapDialog={(existing) => {
                    setEditingMapping(existing);
                    setMapDialogOpen(true);
                  }}
                  onUnmapCard={(id, cardName) => void handleUnmapCard(id, cardName)}
                />
              )}

              {mode === 'edit' && (
                <AccountEditForm
                  label={label}
                  onLabelChange={setLabel}
                  phoneNumber={phoneNumber}
                  onPhoneNumberChange={setPhoneNumber}
                  loginId={loginId}
                  onLoginIdChange={setLoginId}
                  password={password}
                  onPasswordChange={setPassword}
                  pin={pin}
                  onPinChange={setPin}
                  error={error}
                />
              )}

              {mode === 'delete' && (
                <AccountDeletePanel
                  accountLabel={account.label}
                  mappingsCount={account.mappingsCount}
                  error={error}
                />
              )}
            </div>

            <SheetFooter className="mt-8 pt-4 border-t border-border/50 flex flex-row items-center justify-between gap-2 sm:justify-between">
              {mode === 'view' ? (
                <div className="relative group/disconnect-tip">
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive border-border/70 gap-1.5 cursor-pointer text-xs sm:text-sm"
                    onClick={enterDelete}
                    title="Permanently removes this RuPay account, deletes stored credentials, and unlinks all mapped cards. To temporarily stop ordering without deleting, toggle the account to Inactive above instead."
                  >
                    <Trash2 className="h-4 w-4" />
                    Disconnect Account
                  </Button>
                  <div className="pointer-events-none absolute bottom-full mb-2 left-0 hidden group-hover/disconnect-tip:flex flex-col z-50 w-72 rounded-xl bg-popover p-3 text-xs text-popover-foreground shadow-lg border border-border animate-in fade-in-0 zoom-in-95">
                    <p className="font-semibold text-destructive flex items-center gap-1 mb-1">
                      <Trash2 className="h-3.5 w-3.5" />
                      Permanently Removes Account
                    </p>
                    <p className="text-muted-foreground leading-relaxed text-[11px]">
                      Deletes stored portal credentials and unlinks all {account.mappingsCount} mapped card(s).
                    </p>
                    <p className="flex items-start gap-1.5 text-foreground/90 font-medium leading-relaxed text-[11px] mt-1.5 pt-1.5 border-t border-border/60">
                      <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                      <span>
                        To temporarily pause ordering without deleting credentials or cards, toggle to <strong>Inactive</strong> above instead.
                      </span>
                    </p>
                  </div>
                </div>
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
                      {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Save changes
                    </>
                  ) : (
                    <>
                      {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Confirm Disconnect & Delete
                    </>
                  )}
                </Button>
              </div>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {mapDialogOpen && (
        <MappingDialog
          open={mapDialogOpen}
          onOpenChange={setMapDialogOpen}
          accounts={allAccounts}
          cards={availableCards}
          existing={editingMapping}
          defaultAccountId={account.id}
          mappings={localMappings}
          onSuccess={(accId, newCardIds) => {
            const newCardSet = new Set(newCardIds);
            setLocalMappings((prev) => {
              const otherAccounts = prev.filter((m) => m.portalAccountId !== accId);
              const existingThisAcc = prev.filter((m) => m.portalAccountId === accId && newCardSet.has(m.cardId));
              const existingCardIds = new Set(existingThisAcc.map((m) => m.cardId));
              const newlyAdded = newCardIds
                .filter((cid) => !existingCardIds.has(cid))
                .map((cid) => {
                  const c = availableCards.find((card) => card.id === cid);
                  return {
                    id: crypto.randomUUID(),
                    workspaceId: account.workspaceId,
                    portalAccountId: accId,
                    cardId: cid,
                    cardName: c?.name ?? 'Card',
                    holderName: c?.holderName ?? 'Holder',
                    last4: c?.lastDigits ?? null,
                    portalCardId: null,
                    portalCardbinId: null,
                    portalCardLabel: null,
                    paymentDetails: {
                      mode: 'full' as const,
                      hasCvv: true,
                      maskedCardNumber: `•••• •••• •••• ${c?.lastDigits || '••••'}`,
                      expirySummary: '••/••',
                      nameOnCard: null,
                    },
                    active: true,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                  };
                });
              return [...otherAccounts, ...existingThisAcc, ...newlyAdded];
            });
            setFeedback('Card mappings updated successfully.');
          }}
        />
      )}
    </>
  );
}
