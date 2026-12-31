import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Page layout container sitting directly on the warm canvas with enter animation. */
export function ContentStage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('w-full max-w-[1440px] mx-auto page-enter', className)}>
      {children}
    </div>
  );
}
