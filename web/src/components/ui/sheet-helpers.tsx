'use client';

import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

/**
 * Captures the scroll position of the nearest `.overflow-y-auto` ancestor
 * (falling back to `el` itself) and returns a restore callback that reapplies
 * it across animation frame and macrotask ticks (AGENTS.md Rule 3).
 */
export function captureScroll(el: HTMLElement | null): () => void {
  const scrollEl = (el?.closest('.overflow-y-auto') as HTMLElement | null) ?? el;
  const scrollPos = scrollEl ? scrollEl.scrollTop : null;
  return () => {
    if (!scrollEl || scrollPos == null) return;
    requestAnimationFrame(() => {
      scrollEl.scrollTop = scrollPos;
    });
    setTimeout(() => {
      if (scrollEl.scrollTop !== scrollPos) {
        scrollEl.scrollTop = scrollPos;
      }
    }, 0);
  };
}

/**
 * Returns a stable callback that runs `fn` while preserving the scroll position
 * of the nearest `.overflow-y-auto` container around `containerRef`.
 */
export function usePreserveScroll(
  containerRef: React.RefObject<HTMLElement | null>,
): (fn: () => void) => void {
  return React.useCallback(
    (fn: () => void) => {
      const restore = captureScroll(containerRef.current);
      fn();
      restore();
    },
    [containerRef],
  );
}

export interface EntityDeleteConfirmProps {
  title: string;
  description: React.ReactNode;
  warningTitle: string;
  warningBody: React.ReactNode;
  tip?: {
    title: React.ReactNode;
    body: React.ReactNode;
  };
  error: string | null;
}

/** Shared destructive confirmation panel used inside entity detail sheets. */
export function EntityDeleteConfirm({
  title,
  description,
  warningTitle,
  warningBody,
  tip,
  error,
}: EntityDeleteConfirmProps) {
  return (
    <div className="space-y-4">
      <SheetHeader>
        <div className="flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <SheetTitle className="text-destructive">{title}</SheetTitle>
        </div>
        <SheetDescription>{description}</SheetDescription>
      </SheetHeader>

      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive space-y-2.5">
        <p className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {warningTitle}
        </p>
        <p className="leading-relaxed text-foreground/90">{warningBody}</p>
        {tip && (
          <div className="pt-2 border-t border-destructive/20 text-foreground/90 text-xs rounded-lg bg-background/50 p-2.5">
            <p className="font-semibold text-foreground mb-0.5 flex items-center gap-1">
              {tip.title}
            </p>
            <p className="text-muted-foreground text-[11px] leading-relaxed">{tip.body}</p>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
