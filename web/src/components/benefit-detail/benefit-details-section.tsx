'use client';

import * as React from 'react';
import { FileText, Loader2, Pencil } from 'lucide-react';
import { updateDetailsAction } from '@/actions/instances';
import type { InstanceView } from '@/domain/instances';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  errorMessage,
  formatDate,
  formatMoney,
  validateDetails,
  type DetailsErrors,
  type DetailsForm,
} from './helpers';

function toForm(i: InstanceView): DetailsForm {
  return {
    orderDate: i.orderDate ?? '',
    expiryDate: i.expiryDate ?? '',
    cashValue: i.cashValue ?? '',
    rupayBookingId: i.rupayBookingId ?? '',
    portalAccountId: i.portalAccountId ?? '',
    comments: i.comments ?? '',
  };
}

export interface DetailsSectionProps {
  inst: InstanceView;
  editable: boolean;
  applied: (v: InstanceView) => void;
  reload: () => Promise<void>;
}

export function DetailsSection({ inst, editable, applied, reload }: DetailsSectionProps) {
  const [editing, setEditing] = React.useState(false);
  const [form, setForm] = React.useState<DetailsForm>(() => toForm(inst));
  const [errors, setErrors] = React.useState<DetailsErrors>({});
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const uid = React.useId();
  const sectionRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!editing) {
      setForm(toForm(inst));
    }
  }, [inst, editing]);

  const accounts = inst.availablePortalAccounts ?? [];

  const set = (k: keyof DetailsForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };

  const startEditing = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const scrollParent = sectionRef.current?.closest('.overflow-y-auto') as HTMLElement | null;
    const scrollPos = scrollParent ? scrollParent.scrollTop : null;

    setEditing(true);

    if (scrollParent && scrollPos != null) {
      requestAnimationFrame(() => {
        scrollParent.scrollTop = scrollPos;
      });
      setTimeout(() => {
        if (scrollParent.scrollTop !== scrollPos) {
          scrollParent.scrollTop = scrollPos;
        }
      }, 0);
    }
  };

  const cancel = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const scrollParent = sectionRef.current?.closest('.overflow-y-auto') as HTMLElement | null;
    const scrollPos = scrollParent ? scrollParent.scrollTop : null;

    setForm(toForm(inst));
    setEditing(false);
    setErrors({});
    setServerError(null);

    if (scrollParent && scrollPos != null) {
      requestAnimationFrame(() => {
        scrollParent.scrollTop = scrollPos;
      });
    }
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const r = validateDetails(form);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setServerError(null);
    setBusy(true);

    const scrollParent = sectionRef.current?.closest('.overflow-y-auto') as HTMLElement | null;
    const scrollPos = scrollParent ? scrollParent.scrollTop : null;

    try {
      const v = await updateDetailsAction({ instanceId: inst.id, ...r.value });
      setForm(toForm(v));
      setEditing(false);
      applied(v);
      void reload();
      if (scrollParent && scrollPos != null) {
        requestAnimationFrame(() => {
          scrollParent.scrollTop = scrollPos;
        });
      }
    } catch (err) {
      setServerError(errorMessage(err));
      void reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={sectionRef} className="rounded-2xl border border-border/80 bg-card p-4 space-y-3 shadow-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-muted text-muted-foreground">
            <FileText className="h-3.5 w-3.5" />
          </div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">Booking & Details</h4>
        </div>
        {editable && (
          <div className="flex items-center gap-1.5">
            {editing && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={cancel}
                disabled={busy}
              >
                Cancel
              </Button>
            )}
            <Button
              type="button"
              variant={editing ? 'default' : 'ghost'}
              size="sm"
              className={cn(
                'h-7 text-xs transition-colors',
                editing ? 'px-2.5 font-medium shadow-xs' : 'gap-1 px-2 text-muted-foreground hover:text-foreground',
              )}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!editing) {
                  startEditing(e);
                } else {
                  void submit(e);
                }
              }}
              disabled={busy}
            >
              {editing ? (
                <>
                  {busy && <Loader2 className="h-3 w-3 animate-spin mr-1" />} Save
                </>
              ) : (
                <>
                  <Pencil className="h-3 w-3" /> Edit
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      <form
        id="booking-details-form"
        aria-label="Details"
        className="space-y-0 text-xs"
        noValidate
        onSubmit={(e) => void submit(e)}
      >
        {/* Order Date */}
        <div className="py-2 border-b border-border/40 min-h-[44px] flex flex-col justify-center">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${uid}-orderDate`}
              className="text-xs text-muted-foreground shrink-0 cursor-pointer select-none"
            >
              Order Date
            </label>
            {!editing ? (
              <span className="font-medium text-foreground text-right truncate">
                {inst.orderDate ? formatDate(inst.orderDate) : '—'}
              </span>
            ) : (
              <input
                type="date"
                value={form.orderDate}
                onChange={set('orderDate')}
                id={`${uid}-orderDate`}
                disabled={!editable || busy}
                aria-invalid={errors.orderDate ? true : undefined}
                aria-describedby={errors.orderDate ? `${uid}-orderDate-err` : undefined}
                className={cn(
                  'h-8 w-48 sm:w-52 rounded-lg border border-border/60 bg-muted/30 px-2.5 text-xs font-medium text-foreground outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60 [&::-webkit-calendar-picker-indicator]:hover:opacity-100',
                  errors.orderDate && 'border-destructive focus:border-destructive focus:ring-destructive/20',
                )}
              />
            )}
          </div>
          {editing && errors.orderDate && (
            <p id={`${uid}-orderDate-err`} role="alert" className="text-[11px] text-destructive text-right mt-1">
              {errors.orderDate}
            </p>
          )}
        </div>

        {/* Expiry Date */}
        <div className="py-2 border-b border-border/40 min-h-[44px] flex flex-col justify-center">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${uid}-expiryDate`}
              className="text-xs text-muted-foreground shrink-0 cursor-pointer select-none"
            >
              Expiry Date
            </label>
            {!editing ? (
              <span className="font-medium text-foreground text-right truncate">
                {inst.expiryDate ? formatDate(inst.expiryDate) : '—'}
              </span>
            ) : (
              <input
                type="date"
                value={form.expiryDate}
                onChange={set('expiryDate')}
                id={`${uid}-expiryDate`}
                disabled={!editable || busy}
                aria-invalid={errors.expiryDate ? true : undefined}
                aria-describedby={errors.expiryDate ? `${uid}-expiryDate-err` : undefined}
                className={cn(
                  'h-8 w-48 sm:w-52 rounded-lg border border-border/60 bg-muted/30 px-2.5 text-xs font-medium text-foreground outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60 [&::-webkit-calendar-picker-indicator]:hover:opacity-100',
                  errors.expiryDate && 'border-destructive focus:border-destructive focus:ring-destructive/20',
                )}
              />
            )}
          </div>
          {editing && errors.expiryDate && (
            <p id={`${uid}-expiryDate-err`} role="alert" className="text-[11px] text-destructive text-right mt-1">
              {errors.expiryDate}
            </p>
          )}
        </div>

        {/* RuPay Booking ID */}
        <div className="py-2 border-b border-border/40 min-h-[44px] flex flex-col justify-center">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${uid}-rupayBookingId`}
              className="text-xs text-muted-foreground shrink-0 cursor-pointer select-none"
            >
              RuPay Booking ID
            </label>
            {!editing ? (
              <span className="font-mono text-foreground text-right truncate">
                {inst.rupayBookingId || '—'}
              </span>
            ) : (
              <input
                type="text"
                value={form.rupayBookingId}
                onChange={set('rupayBookingId')}
                maxLength={200}
                placeholder="e.g. RUPS-..."
                id={`${uid}-rupayBookingId`}
                disabled={!editable || busy}
                aria-invalid={errors.rupayBookingId ? true : undefined}
                aria-describedby={errors.rupayBookingId ? `${uid}-rupayBookingId-err` : undefined}
                className={cn(
                  'h-8 w-48 sm:w-52 rounded-lg border border-border/60 bg-muted/30 px-2.5 text-xs font-mono font-medium text-foreground outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 placeholder:text-muted-foreground/50 placeholder:font-sans',
                  errors.rupayBookingId && 'border-destructive focus:border-destructive focus:ring-destructive/20',
                )}
              />
            )}
          </div>
          {editing && errors.rupayBookingId && (
            <p id={`${uid}-rupayBookingId-err`} role="alert" className="text-[11px] text-destructive text-right mt-1">
              {errors.rupayBookingId}
            </p>
          )}
        </div>

        {/* RuPay Account */}
        <div className="py-2 border-b border-border/40 min-h-[44px] flex flex-col justify-center">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${uid}-portalAccountId`}
              className="text-xs text-muted-foreground shrink-0 cursor-pointer select-none"
            >
              RuPay Account
            </label>
            {!editing ? (
              <span className="font-medium text-foreground text-right truncate">
                {inst.portalAccountLabel || '—'}
              </span>
            ) : (
              <select
                id={`${uid}-portalAccountId`}
                value={form.portalAccountId}
                onChange={(e) => setForm((f) => ({ ...f, portalAccountId: e.target.value }))}
                disabled={!editable || busy}
                aria-invalid={errors.portalAccountId ? true : undefined}
                aria-describedby={errors.portalAccountId ? `${uid}-portalAccountId-err` : undefined}
                className={cn(
                  'h-8 w-48 sm:w-52 rounded-lg border border-border/60 bg-muted/30 px-2 text-xs font-medium text-foreground outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
                  errors.portalAccountId && 'border-destructive focus:border-destructive focus:ring-destructive/20',
                )}
              >
                <option value="">None / Unassigned</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
                {form.portalAccountId && !accounts.some((a) => a.id === form.portalAccountId) && (
                  <option value={form.portalAccountId}>
                    {inst.portalAccountLabel || form.portalAccountId}
                  </option>
                )}
              </select>
            )}
          </div>
          {editing && errors.portalAccountId && (
            <p id={`${uid}-portalAccountId-err`} role="alert" className="text-[11px] text-destructive text-right mt-1">
              {errors.portalAccountId}
            </p>
          )}
        </div>

        {/* Cash Value */}
        <div className="py-2 border-b border-border/40 min-h-[44px] flex flex-col justify-center">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${uid}-cashValue`}
              className="text-xs text-muted-foreground shrink-0 cursor-pointer select-none"
            >
              Cash Value
            </label>
            {!editing ? (
              <span className="font-medium text-foreground text-right truncate">
                {formatMoney(inst.value ?? inst.cashValue)}
                {inst.cashValue != null &&
                inst.defaultCashValue != null &&
                Number(inst.cashValue) !== inst.defaultCashValue
                  ? ' (instance override)'
                  : inst.customDefaultValue != null
                  ? ' (custom valuation)'
                  : ''}
              </span>
            ) : (
              <div className="relative flex items-center w-48 sm:w-52">
                <span className="absolute left-2.5 text-xs font-medium text-muted-foreground select-none pointer-events-none">
                  ₹
                </span>
                <input
                  inputMode="decimal"
                  type="text"
                  value={form.cashValue}
                  onChange={set('cashValue')}
                  placeholder={inst.defaultCashValue != null ? String(inst.defaultCashValue) : '500'}
                  id={`${uid}-cashValue`}
                  disabled={!editable || busy}
                  aria-invalid={errors.cashValue ? true : undefined}
                  aria-describedby={errors.cashValue ? `${uid}-cashValue-err` : undefined}
                  className={cn(
                    'h-8 w-full rounded-lg border border-border/60 bg-muted/30 pl-6 pr-2.5 text-xs font-medium text-foreground outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 placeholder:text-muted-foreground/50',
                    errors.cashValue && 'border-destructive focus:border-destructive focus:ring-destructive/20',
                  )}
                />
              </div>
            )}
          </div>
          {editing && errors.cashValue && (
            <p id={`${uid}-cashValue-err`} role="alert" className="text-[11px] text-destructive text-right mt-1">
              {errors.cashValue}
            </p>
          )}
        </div>

        {/* Comments / Notes */}
        <div className="py-2.5">
          <label
            htmlFor={`${uid}-comments`}
            className="text-muted-foreground block mb-1.5 text-xs select-none cursor-pointer"
          >
            Comments / Notes
          </label>
          {!editing ? (
            <p className="text-foreground/90 whitespace-pre-wrap rounded-xl bg-muted/40 p-3 border border-border/40 text-xs leading-relaxed min-h-[60px]">
              {inst.comments || 'No notes added'}
            </p>
          ) : (
            <textarea
              id={`${uid}-comments`}
              value={form.comments}
              onChange={set('comments')}
              placeholder="No notes added"
              maxLength={5000}
              disabled={!editable || busy}
              rows={3}
              aria-invalid={errors.comments ? true : undefined}
              aria-describedby={errors.comments ? `${uid}-comments-err` : undefined}
              className={cn(
                'w-full min-h-[72px] rounded-xl border border-border/60 bg-muted/30 p-3 text-xs leading-relaxed text-foreground outline-none transition-all hover:bg-muted/50 focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 placeholder:text-muted-foreground/50 resize-y',
                errors.comments && 'border-destructive focus:border-destructive focus:ring-destructive/20',
              )}
            />
          )}
          {editing && errors.comments && (
            <p id={`${uid}-comments-err`} role="alert" className="text-[11px] text-destructive mt-1">
              {errors.comments}
            </p>
          )}
        </div>

        {/* Action buttons at bottom */}
        {editing && (
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/50">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-3 text-xs text-muted-foreground hover:text-foreground"
              onClick={cancel}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-8 px-4 text-xs font-medium shadow-xs"
              disabled={busy}
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />} Save details
            </Button>
          </div>
        )}

        {serverError && <p role="alert" className="text-xs text-destructive mt-1">{serverError}</p>}
      </form>
    </div>
  );
}
