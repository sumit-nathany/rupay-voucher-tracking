'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { deleteOverride } from '@/actions/overrides';
import type { RedundantOverrideMatch } from '@/domain/redundant-overrides';
import { Button } from '@/components/ui/button';
import { ErrorText, useRunAction } from '@/components/holders/form-kit';

const DISMISSED_STORAGE_KEY = 'rupay_dismissed_redundant_overrides';

export function RedundantOverridesBanner({ matches }: { matches: RedundantOverrideMatch[] }) {
  const router = useRouter();
  const { run, pending, error } = useRunAction();
  const [dismissedIds, setDismissedIds] = React.useState<string[]>([]);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DISMISSED_STORAGE_KEY);
      if (raw) setDismissedIds(JSON.parse(raw) as string[]);
    } catch {
      // ignore storage errors
    }
  }, []);

  const visible = matches.filter((m) => !dismissedIds.includes(m.overrideId));
  if (visible.length === 0) return null;

  function dismissOne(overrideId: string) {
    const next = Array.from(new Set([...dismissedIds, overrideId]));
    setDismissedIds(next);
    try {
      window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  return (
    <div
      role="region"
      aria-label="Possible duplicate overrides"
      className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300 mt-0.5" aria-hidden />
        <div className="space-y-1 text-xs">
          <p className="font-semibold text-amber-900 dark:text-amber-200">
            Shared catalog may now cover {visible.length} custom override{visible.length === 1 ? '' : 's'}
          </p>
          <p className="text-amber-800/90 dark:text-amber-300/90">
            This is a suggestion based on matching names — review each pair and remove your custom override if you don&apos;t want duplicates.
          </p>
        </div>
      </div>

      <ErrorText>{error}</ErrorText>

      <ul className="space-y-2">
        {visible.map((m) => (
          <li
            key={m.overrideId}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-background/80 p-3 text-xs"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold text-foreground">{m.cardLabel}</p>
              <p className="text-muted-foreground">
                Your override: <span className="font-medium text-foreground">{m.overrideLabel}</span>
              </p>
              <p className="text-muted-foreground">
                Catalog match: <span className="font-medium text-foreground">{m.matchedCatalogLabel}</span>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={async () => {
                  await run(() => deleteOverride({ overrideId: m.overrideId }), 'Could not remove override.');
                  router.refresh();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                Remove override
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => dismissOne(m.overrideId)}
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                Keep both
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
