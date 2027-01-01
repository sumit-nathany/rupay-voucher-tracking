'use client';

import * as React from 'react';
import { Gift, Loader2 } from 'lucide-react';
import { dismissPortalRefusalAction, getInstanceAction } from '@/actions/instances';
import type { InstanceView } from '@/domain/instances';
import { PORTAL_REFUSAL_LABELS, type PortalRefusalCode } from '@/domain/portal-refusal';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { canEdit, errorMessage, statusKind } from './helpers';
import { HeroCard } from './benefit-hero-card';
import { OptionSection } from './benefit-option-section';
import { CodeSection } from './benefit-code-section';
import { DetailsSection } from './benefit-details-section';
import { SaleSection } from './benefit-sale-section';

const instanceCache = new Map<string, InstanceView>();

const IST_DATETIME_FORMAT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
});

// Props contract is relied on by the Benefits page. Do not change.
export interface BenefitDrawerProps {
  instanceId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after any successful change so the parent list can refresh. */
  onChanged: () => void;
  /** Optional names from the list row; the instance row itself only carries ids. */
  title?: string;
  subtitle?: string;
  /** Optional initial data to render instantly without waiting for network fetch */
  initialData?: InstanceView | null;
}

export function BenefitDrawer({ instanceId, open, onOpenChange, onChanged, title, subtitle, initialData }: BenefitDrawerProps) {
  const [inst, setInst] = React.useState<InstanceView | null>(() => {
    if (initialData && initialData.id === instanceId) return initialData;
    if (instanceId && instanceCache.has(instanceId)) return instanceCache.get(instanceId)!;
    return null;
  });
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const initialDataRef = React.useRef(initialData);
  initialDataRef.current = initialData;
  const requestRef = React.useRef(0);
  const activeIdRef = React.useRef<string | null>(null);
  activeIdRef.current = open ? instanceId : null;

  const load = React.useCallback(async (id: string) => {
    if (activeIdRef.current !== id) return;
    const request = ++requestRef.current;
    const isCurrent = () => activeIdRef.current === id && requestRef.current === request;
    setLoadError(null);
    try {
      const v = await getInstanceAction(id);
      if (isCurrent()) {
        instanceCache.set(id, v);
        setInst((prev) => {
          if (!prev || prev.id !== id) return v;
          return {
            ...prev,
            ...v,
            options: v.options ?? prev.options,
            availablePortalAccounts: v.availablePortalAccounts ?? prev.availablePortalAccounts,
          };
        });
      }
    } catch (e) {
      if (isCurrent()) setLoadError(errorMessage(e, 'Could not load this benefit.'));
    }
  }, []);

  React.useEffect(() => {
    if (!open || !instanceId) return;
    const seed =
      (initialDataRef.current?.id === instanceId ? initialDataRef.current : null) ||
      instanceCache.get(instanceId) ||
      null;
    setInst((curr) => {
      if (seed) return seed;
      return curr?.id === instanceId ? curr : null;
    });
    void load(instanceId);
    return () => {
      // Invalidate outstanding requests, including retries started after this effect.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      requestRef.current++;
    };
  }, [open, instanceId, load]);

  /** After a successful mutation: adopt the returned row and tell the parent. */
  const applied = React.useCallback(
    (v: InstanceView) => {
      instanceCache.set(v.id, v);
      if (activeIdRef.current === v.id) {
        requestRef.current++;
        setInst(v);
      }
      onChanged();
    },
    [onChanged],
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby="benefit-drawer-desc" className="gap-5 overflow-y-auto bg-background sm:max-w-lg">
        <SheetHeader className="pb-3 border-b border-border">
          <div className="flex items-start gap-3">
            <div
              aria-hidden
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"
            >
              <Gift className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <SheetTitle className="pr-5 text-lg leading-snug">
                {title ?? 'Benefit details'}
              </SheetTitle>
              <SheetDescription id="benefit-drawer-desc" className="text-xs leading-snug break-words text-muted-foreground mt-0.5">
                {inst
                  ? `${subtitle ? `${subtitle} · ` : ''}${inst.periodLabel}${
                      inst.instanceNumber > 1 ? ` · #${inst.instanceNumber}` : ''
                    }`
                  : 'Loading…'}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        {loadError ? (
          <div role="alert" className="space-y-3 py-6 text-center">
            <p className="text-sm text-destructive">{loadError}</p>
            {instanceId && (
              <Button variant="outline" size="sm" onClick={() => void load(instanceId)}>
                Retry
              </Button>
            )}
          </div>
        ) : !inst ? (
          <div className="flex flex-col items-center justify-center py-12 gap-3 text-muted-foreground" role="status">
            <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden />
            <p className="text-xs">Loading benefit details…</p>
          </div>
        ) : (
          <DrawerBody
            key={inst.id}
            inst={inst}
            open={open}
            applied={applied}
            reload={() => load(inst.id)}
            title={title}
            subtitle={subtitle}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── body ────────────────────────────────────────────────────────────────────

function DrawerBody({
  inst,
  open,
  applied,
  reload,
  title,
  subtitle,
}: {
  inst: InstanceView;
  open: boolean;
  applied: (v: InstanceView) => void;
  reload: () => Promise<void>;
  title?: string;
  subtitle?: string;
}) {
  const kind = statusKind(inst.orderStatus);
  const editable = canEdit(inst.orderStatus);

  return (
    <div className="flex flex-col gap-4 pb-6">
      {/* 1. Hero Card: Key numbers & Status */}
      <HeroCard
        inst={inst}
        applied={applied}
        reload={reload}
        title={title}
        subtitle={subtitle}
      />

      {/* 2. Choose One Option (if applicable) */}
      <OptionSection inst={inst} editable={editable} applied={applied} />

      {/* 3. Portal refusal notice (if the portal or bank refused this benefit) */}
      <PortalRefusalNotice inst={inst} applied={applied} reload={reload} />

      {/* 4. Withdrawn notice (if withdrawn) */}
      {kind === 'withdrawn' && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-xs" role="note">
          <p className="font-semibold text-destructive">Withdrawn Benefit</p>
          <p className="mt-1 text-muted-foreground leading-relaxed">
            This benefit is no longer active for this card: the bank dropped it, or it was suppressed in catalog
            overrides. It cannot be edited.
          </p>
        </div>
      )}

      {/* 5. Voucher Code Vault */}
      <CodeSection inst={inst} open={open} editable={editable} applied={applied} />

      {/* 6. Booking & Order Details (Clean read-only by default, editable on demand) */}
      <DetailsSection
        inst={inst}
        editable={editable}
        applied={applied}
        reload={reload}
      />

      {/* 7. Sale Tracking (Collapsible) */}
      {kind === 'workflow' && (
        <SaleSection
          inst={inst}
          applied={applied}
          reload={reload}
        />
      )}
    </div>
  );
}

/**
 * Shown when the RuPay portal or the bank refused this benefit for this card.
 *
 * The refusal is the portal's word, not the user's, so it is shown as a notice
 * rather than as a status the user can change — but the user can dismiss it, so
 * a wrong refusal does not block the benefit forever. See REQUIREMENTS.md §6
 * and RH#16.
 */
function PortalRefusalNotice({
  inst,
  applied,
  reload,
}: {
  inst: InstanceView;
  applied: (v: InstanceView) => void;
  reload: () => Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (!inst.portalRefusal) return null;

  const code = inst.portalRefusal as PortalRefusalCode;
  const source = inst.portalRefusalSource === 'bank' ? 'Bank' : 'RuPay portal';
  const label = PORTAL_REFUSAL_LABELS[code] ?? code;

  async function dismiss() {
    setBusy(true);
    setError(null);
    try {
      applied(await dismissPortalRefusalAction(inst.id));
    } catch (e) {
      setError(errorMessage(e));
      void reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-warning/40 bg-warning/5 p-3.5 text-xs" role="note">
      <p className="font-semibold text-foreground">
        {source}: {label}
      </p>
      <p className="mt-1 text-muted-foreground leading-relaxed">
        The {source.toLowerCase()} will not serve this benefit on this card, so it was not ordered and the
        automation will not try again for this period.
        {inst.portalRefusalDetail ? (
          <>
            {' '}
            It said: &ldquo;{inst.portalRefusalDetail}&rdquo;
          </>
        ) : null}
        {inst.portalRefusalAt ? (
          <span className="block text-muted-foreground/80">
            Recorded {IST_DATETIME_FORMAT.format(new Date(inst.portalRefusalAt))} IST
          </span>
        ) : null}
      </p>
      <div className="mt-2.5 flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={dismiss}
          disabled={busy}
        >
          {busy ? 'Clearing…' : 'Try ordering it anyway'}
        </Button>
        {error ? <span className="text-destructive">{error}</span> : null}
      </div>
    </div>
  );
}
