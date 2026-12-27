'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface MultiSelectOption {
  id: string;
  label: string;
}

interface MultiSelectFilterProps {
  id: string;
  ariaLabel: string;
  allLabel: string;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  className?: string;
  activeClassName?: string;
}

/**
 * Multi-select popover filter styled to match SelectTrigger.
 * Shows the search box automatically when there are more than 7 options.
 */
export function MultiSelectFilter({
  id,
  ariaLabel,
  allLabel,
  options,
  selected,
  onChange,
  disabled = false,
  className,
  activeClassName,
}: MultiSelectFilterProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const labelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of options) map.set(o.id, o.label);
    return map;
  }, [options]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  const displayText =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? (labelById.get(selected[0]) ?? selected[0])
        : `${selected.length} selected`;

  const tooltip =
    selected.length > 1
      ? selected.map((v) => labelById.get(v) ?? v).join(', ')
      : undefined;

  function toggle(optionId: string) {
    if (selectedSet.has(optionId)) {
      onChange(selected.filter((v) => v !== optionId));
    } else {
      onChange([...selected, optionId]);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-disabled={disabled || undefined}
          disabled={disabled}
          title={tooltip}
          className={cn(
            'flex h-10 w-auto min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 py-2 text-sm shadow-[inset_0_1px_2px_rgba(12,18,34,0.04)] transition-[border-color,box-shadow] duration-200 focus-visible:border-ring/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50',
            className,
            selected.length > 0 && activeClassName,
          )}
        >
          <span className="truncate text-left">{displayText}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={4} className="w-64 p-0 shadow-lg">
        {options.length > 7 && (
          <div className="border-b border-border p-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter ${ariaLabel.toLowerCase()}\u2026`}
                aria-label={`Filter ${ariaLabel} options`}
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>
        )}

        <div className="max-h-60 overflow-y-auto p-1.5" role="group" aria-label={ariaLabel}>
          {filteredOptions.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">No matches</p>
          ) : (
            filteredOptions.map((option) => {
              const checked = selectedSet.has(option.id);
              const optId = `${id}-opt-${option.id}`;
              return (
                <label
                  key={option.id}
                  htmlFor={optId}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/70',
                    checked && 'bg-primary/5 text-foreground',
                  )}
                >
                  <Checkbox
                    id={optId}
                    checked={checked}
                    onCheckedChange={() => toggle(option.id)}
                  />
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                </label>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5 text-xs">
          <span className="text-muted-foreground">
            {selected.length === 0 ? 'All selected' : `${selected.length} selected`}
          </span>
          <div className="flex items-center gap-2">
            {selected.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
              >
                <X className="h-3 w-3" aria-hidden /> Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-muted"
            >
              Done
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
