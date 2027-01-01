'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useNavigationProgress } from '@/components/layout/navigation-progress';

export function BrandMark({ compact }: { compact?: boolean }) {
  const pathname = usePathname();
  const { navigatingHref, startNavigation } = useNavigationProgress();
  const isNavigatingDashboard = navigatingHref === '/';

  return (
    <Link
      href="/"
      onClick={(e) => {
        if (pathname === '/') return;
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) {
          return;
        }
        e.preventDefault();
        startNavigation('/');
      }}
      className="group flex items-center gap-2.5 outline-none"
    >
      <span
        aria-hidden
        className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-primary text-xs font-bold tracking-tight text-primary-foreground shadow-sm transition-transform duration-200 group-hover:scale-[1.03]"
      >
        {isNavigatingDashboard ? (
          <Loader2 className="h-4 w-4 animate-spin text-primary-foreground" />
        ) : (
          'C'
        )}
      </span>
      {!compact && (
        <span className="leading-tight">
          <span className="block text-sm font-semibold tracking-tight text-foreground">CardPerks</span>
          <span className="block text-[10px] font-medium text-muted-foreground">
            {isNavigatingDashboard ? (
              <span className="text-primary font-semibold animate-pulse">Loading...</span>
            ) : (
              'Your benefits desk'
            )}
          </span>
        </span>
      )}
    </Link>
  );
}
