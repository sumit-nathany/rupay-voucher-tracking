'use client';

import * as React from 'react';
import { ListSearchBar, type ListFilterOption } from '@/components/layout/list-search-bar';
import { PageHeader } from '@/components/layout/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export interface OverridesShellProps {
  initialTab: 'values' | 'cards';
  valuesCount: number;
  cardsCount: number;
  showSearchBar: boolean;
  statusOptions: ListFilterOption[];
  valuesAction: React.ReactNode;
  cardsAction: React.ReactNode;
  valuesContent: React.ReactNode;
  cardsContent: React.ReactNode;
}

export function OverridesShell({
  initialTab,
  valuesCount,
  cardsCount,
  showSearchBar,
  statusOptions,
  valuesAction,
  cardsAction,
  valuesContent,
  cardsContent,
}: OverridesShellProps) {
  const [tab, setTab] = React.useState<'values' | 'cards'>(initialTab);

  return (
    <>
      <PageHeader
        eyebrow="Personal ledger"
        title="Overrides & Valuations"
        description="Manage your workspace’s benefit values and card-specific changes to the shared catalog."
        actions={tab === 'values' ? valuesAction : cardsAction}
      />

      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next === 'cards' ? 'cards' : 'values')}
        className="space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="w-fit max-w-full">
            <TabsTrigger value="values">
              Benefit Values
              <span className="tabular-nums text-[11px] text-muted-foreground">{valuesCount}</span>
            </TabsTrigger>
            <TabsTrigger value="cards">
              Card Benefits
              <span className="tabular-nums text-[11px] text-muted-foreground">{cardsCount}</span>
            </TabsTrigger>
          </TabsList>

          {showSearchBar && (
            <ListSearchBar
              placeholder={
                tab === 'values'
                  ? 'Search benefit valuations…'
                  : 'Search overrides or card names…'
              }
              statusLabel="Override filter"
              statusOptions={tab === 'cards' ? statusOptions : undefined}
              className={
                tab === 'cards'
                  ? 'flex flex-col gap-2 sm:flex-row sm:items-center'
                  : 'w-full sm:w-72'
              }
            />
          )}
        </div>

        <TabsContent value="values" className="mt-0 space-y-4 outline-none">
          {valuesContent}
        </TabsContent>

        <TabsContent value="cards" className="mt-0 space-y-4 outline-none">
          {cardsContent}
        </TabsContent>
      </Tabs>
    </>
  );
}
