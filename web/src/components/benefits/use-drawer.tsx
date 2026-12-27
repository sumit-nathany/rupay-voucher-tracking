'use client';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState, useTransition } from 'react';
import { listItemToView } from '@/components/benefit-detail/helpers';
import type { InstanceListItem } from '@/domain/instance-queries';
import type { InstanceView } from '@/domain/instances';

const BenefitDrawer = dynamic(
  () => import('@/components/benefit-detail/benefit-drawer').then((m) => m.BenefitDrawer),
  { ssr: false },
);

interface DrawerLabel {
  title: string;
  subtitle: string;
}

export interface UseBenefitDrawerOptions {
  portalAccounts?: Array<{ id: string; label: string; phoneNumber?: string | null; status?: string }>;
}

/** Shared drawer wiring: returns an `open(id, label, initial)` handler and the drawer element. */
export function useBenefitDrawer(options?: UseBenefitDrawerOptions) {
  const router = useRouter();
  const [id, setId] = useState<string | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [label, setLabel] = useState<DrawerLabel | undefined>();
  const [initialData, setInitialData] = useState<InstanceView | null>(null);
  const [, startRefresh] = useTransition();
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const onChanged = useCallback(() => {
    // Refresh in background without blocking the open drawer with a full-screen loading overlay.
    startRefresh(() => router.refresh());
  }, [router]);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen && returnFocusRef.current) {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      requestAnimationFrame(() => {
        if (target.isConnected) target.focus();
      });
    }
  }, []);

  const portalAccounts = options?.portalAccounts;
  const open = useCallback(
    (instanceId: string, l?: DrawerLabel, initial?: InstanceListItem | InstanceView) => {
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        returnFocusRef.current = document.activeElement;
      }
      setId(instanceId);
      setLabel(l);
      if (initial) {
        const view = 'status' in initial ? listItemToView(initial as InstanceListItem, portalAccounts) : (initial as InstanceView);
        setInitialData(view);
      } else {
        setInitialData(null);
      }
      setOpen(true);
    },
    [portalAccounts],
  );

  const drawer = id !== null ? (
    <BenefitDrawer
      instanceId={id}
      initialData={initialData}
      title={label?.title}
      subtitle={label?.subtitle}
      open={isOpen}
      onOpenChange={handleOpenChange}
      onChanged={onChanged}
    />
  ) : null;
  return {
    open,
    drawer,
  };
}
