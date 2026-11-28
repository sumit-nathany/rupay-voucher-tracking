'use client';

import React, { createContext, useCallback, useContext, useEffect, useState, useTransition, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

interface BenefitsLoadingContextType {
  isPending: boolean;
  startTransition?: (callback: () => void) => void;
  setIsLoading?: (loading: boolean) => void;
  sortParam?: string | null;
  groupParam?: string | null;
  setClientViewParams?: (changes: { sort?: string; group?: string }) => void;
}

const BenefitsLoadingContext = createContext<BenefitsLoadingContextType>({
  isPending: false,
});

export function useBenefitsLoading() {
  return useContext(BenefitsLoadingContext);
}

export function BenefitsLoadingProvider({
  children,
  initialSort = null,
  initialGroup = null,
}: {
  children: ReactNode;
  initialSort?: string | null;
  initialGroup?: string | null;
}) {
  const [isPending, start] = useTransition();
  const [manualLoading, setManualLoading] = useState(false);
  const [sortParam, setSortParam] = useState<string | null>(initialSort);
  const [groupParam, setGroupParam] = useState<string | null>(initialGroup);

  useEffect(() => {
    setSortParam(initialSort);
  }, [initialSort]);

  useEffect(() => {
    setGroupParam(initialGroup);
  }, [initialGroup]);

  const setClientViewParams = useCallback((changes: { sort?: string; group?: string }) => {
    if (changes.sort !== undefined) setSortParam(changes.sort || null);
    if (changes.group !== undefined) setGroupParam(changes.group || null);
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      if (changes.sort !== undefined) {
        if (changes.sort) p.set('sort', changes.sort);
        else p.delete('sort');
      }
      if (changes.group !== undefined) {
        if (changes.group) p.set('group', changes.group);
        else p.delete('group');
      }
      const qs = p.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, []);

  const active = isPending || manualLoading;

  return (
    <BenefitsLoadingContext.Provider
      value={{
        isPending: active,
        startTransition: start,
        setIsLoading: setManualLoading,
        sortParam,
        groupParam,
        setClientViewParams,
      }}
    >
      {children}
      {active && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/50 backdrop-blur-[2px] transition-all duration-200 animate-in fade-in"
          aria-live="polite"
          aria-busy="true"
        >
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/80 bg-card/95 px-7 py-6 shadow-2xl">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <div className="text-center">
              <p className="text-sm font-semibold text-foreground">Loading benefits...</p>
              <p className="text-xs text-muted-foreground mt-0.5">Updating view and data</p>
            </div>
          </div>
        </div>
      )}
    </BenefitsLoadingContext.Provider>
  );
}
