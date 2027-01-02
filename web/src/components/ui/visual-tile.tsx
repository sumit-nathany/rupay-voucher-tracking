'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export function VisualTile({
  image,
  emoji,
  badgeClass,
  size = 'md',
  adaptive = false,
  className,
}: {
  image?: string;
  emoji: string;
  badgeClass: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Let the logo keep its natural aspect ratio within min/max bounds instead of forcing a square. */
  adaptive?: boolean;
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
    if (adaptive) {
      return (
        <span
          aria-hidden
          className={cn(
            'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 ring-1 ring-black/10 shadow-2xs dark:ring-white/15 sm:p-2.5',
            'min-h-14 min-w-14 max-w-[44%] sm:min-h-16 sm:min-w-16 sm:max-w-[11rem]',
            className,
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image}
            alt=""
            loading="lazy"
            onError={() => setFailed(true)}
            className="block h-auto max-h-14 w-auto max-w-full object-contain sm:max-h-[4.5rem]"
          />
        </span>
      );
    }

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
        adaptive ? 'h-14 w-14 rounded-2xl text-3xl sm:h-16 sm:w-16 sm:text-4xl' : sizeClass,
        badgeClass,
        className,
      )}
    >
      {emoji}
    </span>
  );
}
