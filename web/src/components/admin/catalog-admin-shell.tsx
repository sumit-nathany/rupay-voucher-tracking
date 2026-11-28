'use client';

import * as React from 'react';
import { Search, X } from 'lucide-react';
import type { listCatalogForAdmin } from '@/domain/catalog-admin';
import type { CatalogCardTypeRequestView } from '@/domain/catalog-requests';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/layout/empty-state';
import { Input } from '@/components/ui/input';
import { CatalogAdmin } from './catalog-admin';
import { CatalogRequestsPanel } from './catalog-requests-panel';

type CatalogAdminData = Awaited<ReturnType<typeof listCatalogForAdmin>>;
type CurationFilter = 'all' | 'curated' | 'uncurated' | 'no_benefits';

export function CatalogAdminShell({
  mode,
  data,
  requests,
}: {
  mode: 'view' | 'edit';
  data: CatalogAdminData;
  requests: CatalogCardTypeRequestView[];
}) {
  const [globalQuery, setGlobalQuery] = React.useState('');
  const [curationFilter, setCurationFilter] = React.useState<CurationFilter>('all');

  const trimmed = globalQuery.trim().toLowerCase();
  const isFiltered = Boolean(trimmed) || curationFilter !== 'all';

  const enrichedTypes = React.useMemo(
    () =>
      data.types.map((t) => ({
        ...t,
        workspaceCount: data.workspaceUsageByTypeId?.[t.id] ?? 0,
      })),
    [data.types, data.workspaceUsageByTypeId],
  );

  const filteredTypes = React.useMemo(() => {
    return enrichedTypes.filter((t) => {
      if (curationFilter !== 'all' && t.curationStatus !== curationFilter) return false;
      if (trimmed && !t.displayName.toLowerCase().includes(trimmed)) return false;
      return true;
    });
  }, [curationFilter, enrichedTypes, trimmed]);

  const filteredVariants = React.useMemo(() => {
    if (!isFiltered) return data.variants;
    const activeVariantIds = new Set(filteredTypes.map((t) => t.variantId).filter(Boolean));
    return data.variants.filter((v) => activeVariantIds.has(v.id));
  }, [data.variants, filteredTypes, isFiltered]);

  const filterChips: Array<{ value: CurationFilter; label: string }> = [
    { value: 'all', label: `All (${data.types.length})` },
    { value: 'curated', label: `Curated (${data.types.filter((t) => t.curationStatus === 'curated').length})` },
    { value: 'uncurated', label: `Unverified (${data.types.filter((t) => t.curationStatus === 'uncurated').length})` },
    { value: 'no_benefits', label: `No benefits (${data.types.filter((t) => t.curationStatus === 'no_benefits').length})` },
  ];

  return (
    <div className="space-y-6">
      <CatalogRequestsPanel requests={requests} variants={data.variants} />

      <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              aria-label="Search across all catalog card types"
              placeholder="Search card names across all variants…"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              className="pl-9 pr-8"
            />
            {globalQuery && (
              <button
                type="button"
                aria-label="Clear global catalog search"
                onClick={() => setGlobalQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Curation status filter">
            {filterChips.map((chip) => {
              const active = curationFilter === chip.value;
              return (
                <Button
                  key={chip.value}
                  type="button"
                  size="sm"
                  variant={active ? 'default' : 'outline'}
                  onClick={() => setCurationFilter(chip.value)}
                  className="h-8 text-xs"
                >
                  {chip.label}
                </Button>
              );
            })}
          </div>
        </div>
      </div>

      {isFiltered && filteredTypes.length === 0 ? (
        <EmptyState
          title="No card types match your catalog filter"
          description="Try clearing your search or choosing another curation status."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setGlobalQuery('');
                setCurationFilter('all');
              }}
            >
              Reset catalog filters
            </Button>
          }
        />
      ) : (
        <CatalogAdmin
          mode={mode}
          variants={filteredVariants}
          types={filteredTypes}
          benefitCountByTypeId={data.benefitCountByTypeId}
        />
      )}
    </div>
  );
}
