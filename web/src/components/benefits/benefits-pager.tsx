'use client';

import { useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBenefitsLoading } from './benefits-loading-provider';

export function BenefitsPager({
  total,
  page,
  pageSize,
}: {
  total: number;
  page: number;
  pageSize: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const { startTransition: loadingStart, isPending: isGlobalPending } = useBenefitsLoading();
  const [isLocalPending, localStart] = useTransition();
  const start = loadingStart || localStart;
  const isPending = isGlobalPending || isLocalPending;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1 && page <= 1) return null;

  const startRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(total, page * pageSize);

  function goToPage(targetPage: number) {
    const clamped = Math.max(1, Math.min(totalPages, targetPage));
    const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : sp.toString());
    if (clamped <= 1) params.delete('page');
    else params.set('page', String(clamped));
    const qs = params.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  return (
    <nav
      aria-label="Benefits pagination"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/30 px-4 py-2.5 text-sm"
    >
      <p className="text-xs text-muted-foreground tabular-nums">
        Showing {startRow}–{endRow} of {total} {total === 1 ? 'benefit' : 'benefits'} (page {page} of {totalPages})
      </p>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1 || isPending}
          onClick={() => goToPage(page - 1)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Previous
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages || isPending}
          onClick={() => goToPage(page + 1)}
        >
          Next
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </nav>
  );
}
