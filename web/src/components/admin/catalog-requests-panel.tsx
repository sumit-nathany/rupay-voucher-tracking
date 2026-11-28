'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, Inbox, X } from 'lucide-react';
import {
  approveCatalogCardTypeRequestAction,
  rejectCatalogCardTypeRequestAction,
} from '@/actions/catalog-requests';
import type { CatalogCardTypeRequestView } from '@/domain/catalog-requests';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorText, useRunAction } from '@/components/holders/form-kit';

interface VariantChoice {
  id: string;
  name: string;
}

export function CatalogRequestsPanel({
  requests,
  variants,
}: {
  requests: CatalogCardTypeRequestView[];
  variants: VariantChoice[];
}) {
  const router = useRouter();
  if (requests.length === 0) return null;

  const defaultVariantId =
    variants.find((v) => v.name.toLowerCase().includes('select'))?.id ?? variants[0]?.id ?? '';

  return (
    <section
      aria-label="Pending missing card requests"
      className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Inbox className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden />
          <h2 className="text-sm font-semibold text-foreground">
            Pending card requests
          </h2>
          <Badge variant="warning">{requests.length}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Approving adds the card to the shared catalog as unverified so anyone can attach it.
        </p>
      </div>

      <ul className="space-y-2.5">
        {requests.map((req) => (
          <PendingRequestRow
            key={req.id}
            request={req}
            variants={variants}
            defaultVariantId={defaultVariantId}
            onResolved={() => router.refresh()}
          />
        ))}
      </ul>
    </section>
  );
}

function PendingRequestRow({
  request,
  variants,
  defaultVariantId,
  onResolved,
}: {
  request: CatalogCardTypeRequestView;
  variants: VariantChoice[];
  defaultVariantId: string;
  onResolved: () => void;
}) {
  const { run, pending, error } = useRunAction();
  const [variantId, setVariantId] = React.useState(defaultVariantId);
  const [displayName, setDisplayName] = React.useState(`${request.bankName} ${request.cardName}`.trim());

  return (
    <li className="rounded-lg border border-border/70 bg-background p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <p className="font-semibold text-foreground text-sm">
            {request.bankName} — {request.cardName}
            {request.lastFour && <span className="ml-1.5 font-mono text-xs text-muted-foreground">•••• {request.lastFour}</span>}
          </p>
          <p className="text-muted-foreground">
            Workspace: {request.workspaceName ?? 'Workspace'}
            {request.note ? ` · "${request.note}"` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label={`Variant for ${request.cardName}`}
            value={variantId}
            disabled={pending}
            onChange={(e) => setVariantId(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
          >
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <Input
            aria-label={`Catalog name for ${request.cardName}`}
            value={displayName}
            disabled={pending}
            onChange={(e) => setDisplayName(e.target.value)}
            className="h-8 w-52 text-xs"
          />
          <Button
            type="button"
            size="sm"
            disabled={pending || !variantId || !displayName.trim()}
            onClick={async () => {
              const ok = await run(
                () =>
                  approveCatalogCardTypeRequestAction({
                    requestId: request.id,
                    variantId,
                    displayName: displayName.trim(),
                  }),
                'Could not approve request.',
              );
              if (ok) onResolved();
            }}
            className="h-8 gap-1"
          >
            <Check className="h-3.5 w-3.5" aria-hidden />
            Approve
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={async () => {
              const ok = await run(
                () => rejectCatalogCardTypeRequestAction({ requestId: request.id }),
                'Could not reject request.',
              );
              if (ok) onResolved();
            }}
            className="h-8 gap-1 text-muted-foreground hover:text-destructive"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            Reject
          </Button>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
    </li>
  );
}
