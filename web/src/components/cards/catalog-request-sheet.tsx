'use client';

import * as React from 'react';
import { HelpCircle, PlusCircle } from 'lucide-react';
import { createCatalogCardTypeRequestAction } from '@/actions/catalog-requests';
import { type ButtonProps } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SheetFooter } from '@/components/ui/sheet';
import { ErrorText, Field, FormSheet, SubmitButton, useRunAction } from '@/components/holders/form-kit';

export function CatalogRequestForm({
  onDone,
  defaultHolderId,
}: {
  onDone?: () => void;
  defaultHolderId?: string;
}) {
  const { run, pending, error } = useRunAction();
  const [bankName, setBankName] = React.useState('');
  const [cardName, setCardName] = React.useState('');
  const [lastFour, setLastFour] = React.useState('');
  const [note, setNote] = React.useState('');
  const [submitted, setSubmitted] = React.useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(
      () =>
        createCatalogCardTypeRequestAction({
          bankName,
          cardName,
          lastFour: lastFour || undefined,
          note: note || undefined,
          holderId: defaultHolderId || undefined,
        }),
      'Could not submit card type request.',
    );
    if (ok) {
      setSubmitted(true);
      setBankName('');
      setCardName('');
      setLastFour('');
      setNote('');
      onDone?.();
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-1 flex-col gap-4">
      <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5 text-xs text-muted-foreground space-y-1">
        <p className="font-medium text-foreground">Request a missing RuPay card</p>
        <p>
          An admin will review your request and add the card to the shared catalog as unverified. Meanwhile, you can use manual overrides if you already track its perks.
        </p>
      </div>

      {submitted && (
        <p role="status" className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          Request saved! It&apos;s now queued for admin review.
        </p>
      )}

      <Field id="req-bank" label="Bank name">
        <Input
          id="req-bank"
          required
          maxLength={120}
          placeholder="e.g. Federal Bank"
          value={bankName}
          onChange={(e) => setBankName(e.target.value)}
        />
      </Field>

      <Field id="req-card" label="Card name">
        <Input
          id="req-card"
          required
          maxLength={150}
          placeholder="e.g. Signet RuPay Select"
          value={cardName}
          onChange={(e) => setCardName(e.target.value)}
        />
      </Field>

      <Field id="req-last4" label="Last 4 digits (optional)">
        <Input
          id="req-last4"
          maxLength={4}
          inputMode="numeric"
          placeholder="1234"
          value={lastFour}
          onChange={(e) => setLastFour(e.target.value.replace(/\D/g, '').slice(0, 4))}
        />
      </Field>

      <Field id="req-note" label="Notes or benefit hint (optional)">
        <Textarea
          id="req-note"
          rows={3}
          maxLength={500}
          placeholder="Any known vouchers or lounge perks..."
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>

      <ErrorText>{error}</ErrorText>

      <SheetFooter>
        <SubmitButton pending={pending}>Submit request</SubmitButton>
      </SheetFooter>
    </form>
  );
}

export function CatalogRequestSheet({
  triggerLabel = "Card not listed?",
  triggerProps,
}: {
  triggerLabel?: string;
  triggerProps?: ButtonProps;
}) {
  return (
    <FormSheet
      trigger={
        <span className="inline-flex items-center gap-1.5">
          <PlusCircle className="h-4 w-4" aria-hidden />
          {triggerLabel}
        </span>
      }
      triggerProps={{ variant: 'outline', size: 'sm', ...triggerProps }}
      title="Request a missing card type"
      description="Ask the catalog admin to add a card that isn't in the list yet."
    >
      {(close) => <CatalogRequestForm onDone={() => setTimeout(close, 900)} />}
    </FormSheet>
  );
}

export function MissingCardInlinePrompt({ onOpenRequest }: { onOpenRequest: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpenRequest}
      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
    >
      <HelpCircle className="h-3.5 w-3.5" aria-hidden />
      My card isn&apos;t listed — request addition
    </button>
  );
}
