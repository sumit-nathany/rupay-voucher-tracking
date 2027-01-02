'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface ListFilterOption {
  value: string;
  label: string;
}

/**
 * URL-synced search & optional status/kind filter bar (`D-05`) shared across list pages
 * (`/cards`, `/holders`, `/accounts`, `/overrides`).
 */
export function ListSearchBar({
  placeholder = 'Search…',
  statusLabel = 'Status',
  statusParam = 'status',
  statusOptions,
  secondaryLabel,
  secondaryParam,
  secondaryOptions,
  secondaryDefaultValue = 'none',
  extraParamName,
  extraParamValue,
  className,
}: {
  placeholder?: string;
  statusLabel?: string;
  statusParam?: string;
  statusOptions?: ListFilterOption[];
  secondaryLabel?: string;
  secondaryParam?: string;
  secondaryOptions?: ListFilterOption[];
  secondaryDefaultValue?: string;
  extraParamName?: string;
  extraParamValue?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = React.useTransition();

  const urlQuery = searchParams.get('q') ?? '';
  const urlStatus = searchParams.get(statusParam) ?? 'all';
  const urlSecondary = secondaryParam
    ? (searchParams.get(secondaryParam) ?? secondaryDefaultValue)
    : secondaryDefaultValue;
  const [query, setQuery] = React.useState(urlQuery);

  React.useEffect(() => {
    setQuery(urlQuery);
  }, [urlQuery]);

  const navigateWith = React.useCallback(
    (nextQuery: string, nextStatus: string, nextSecondary = urlSecondary) => {
      const params = new URLSearchParams(searchParams.toString());
      const trimmed = nextQuery.trim();
      if (trimmed) params.set('q', trimmed);
      else params.delete('q');

      if (statusOptions && nextStatus && nextStatus !== 'all') {
        params.set(statusParam, nextStatus);
      } else {
        params.delete(statusParam);
      }
      if (secondaryParam && secondaryOptions) {
        if (nextSecondary && nextSecondary !== secondaryDefaultValue) {
          params.set(secondaryParam, nextSecondary);
        } else {
          params.delete(secondaryParam);
        }
      }
      if (extraParamName && extraParamValue) {
        params.set(extraParamName, extraParamValue);
      }
      const qs = params.toString();
      startTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [
      extraParamName,
      extraParamValue,
      pathname,
      router,
      searchParams,
      secondaryDefaultValue,
      secondaryOptions,
      secondaryParam,
      statusOptions,
      statusParam,
      urlSecondary,
    ],
  );

  React.useEffect(() => {
    if (query === urlQuery) return;
    const handle = setTimeout(() => {
      navigateWith(query, urlStatus, urlSecondary);
    }, 220);
    return () => clearTimeout(handle);
  }, [navigateWith, query, urlQuery, urlSecondary, urlStatus]);

  const hasFilters = Boolean(
    urlQuery ||
      (statusOptions && urlStatus !== 'all') ||
      (secondaryParam && secondaryOptions && urlSecondary !== secondaryDefaultValue),
  );

  const hasTrailingControls = Boolean(
    (secondaryParam && secondaryOptions && secondaryOptions.length > 0) ||
      (statusOptions && statusOptions.length > 0),
  );

  return (
    <div className={className ?? 'mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'}>
      <div className={hasTrailingControls ? 'relative flex-1 max-w-md' : 'relative w-full'}>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9 pr-8"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              navigateWith('', urlStatus);
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </div>

      {hasTrailingControls && (
      <div className="flex flex-wrap items-center gap-2">
        {secondaryParam && secondaryOptions && secondaryOptions.length > 0 && (
          <select
            aria-label={secondaryLabel ?? 'Group by'}
            value={urlSecondary}
            disabled={isPending}
            onChange={(e) => navigateWith(query, urlStatus, e.target.value)}
            className="h-9 rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
          >
            {secondaryOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {statusOptions && statusOptions.length > 0 && (
          <select
            aria-label={statusLabel}
            value={urlStatus}
            disabled={isPending}
            onChange={(e) => navigateWith(query, e.target.value, urlSecondary)}
            className="h-9 rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
          >
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {hasFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isPending}
            onClick={() => {
              setQuery('');
              navigateWith('', 'all', secondaryDefaultValue);
            }}
            className="h-9 text-xs text-muted-foreground"
          >
            Reset
          </Button>
        )}
      </div>
      )}
    </div>
  );
}
