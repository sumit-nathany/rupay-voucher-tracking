'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export function VisualTile({
  image,
  emoji,
  badgeClass,
  size = 'md',
  className,
}: {
  image?: string;
  emoji: string;
  badgeClass: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);

  const sizeClass =
    size === 'xs'
      ? 'h-5 w-5 rounded-md text-xs'
      : size === 'sm'
        ? 'h-7 w-7 rounded-lg text-sm'
        : size === 'lg'
          ? 'h-11 w-11 rounded-xl text-2xl'
          : 'h-9 w-9 rounded-xl text-base';

  if (image && !failed) {
    return (
      <span
        aria-hidden
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden bg-white p-0.5 ring-1 ring-black/10 shadow-2xs dark:ring-white/15',
          sizeClass,
          className,
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center leading-none shadow-2xs',
        sizeClass,
        badgeClass,
        className,
      )}
    >
      {emoji}
    </span>
  );
}
