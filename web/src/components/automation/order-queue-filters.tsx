'use client';

import { ArrowUpDown, ChevronDown, CreditCard, KeyRound, Layers, SlidersHorizontal, Store, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { QueueItemView } from '@/domain/ordering-queue';
import type { PortalAccountView } from '@/domain/automation';

export interface QueueCardSummary {
  id: string;
  name: string;
  last4: string;
  holderName: string;
  count: number;
  totalCashValue: number;
}

export interface QueueCategorySummary {
  name: string;
  count: number;
  cardCount: number;
}

export interface QueueMerchantSummary {
  name: string;
  count: number;
}

export interface OrderQueueFiltersProps {
  items: QueueItemView[];
  categories: QueueCategorySummary[];
  merchants: QueueMerchantSummary[];
  cardSummaries: QueueCardSummary[];
  cardsForCategory: QueueCardSummary[];
  activeAccounts: PortalAccountView[];
  selectedCategory: string;
  selectedMerchant: string;
  selectedCardId: string;
  selectedAccountId: string;
  activeCardSummary: QueueCardSummary | null;
  sortStrategy: 'nearest_expiring' | 'highest_value';
  isPending: boolean;
  onCategoryChange: (value: string) => void;
  onMerchantChange: (value: string) => void;
  onCardChange: (value: string) => void;
  onAccountChange: (value: string) => void;
  onClearFilters: () => void;
  onAutoSort: (strategy: 'nearest_expiring' | 'highest_value') => void;
}

export function OrderQueueFilters({
  items,
  categories,
  merchants,
  cardSummaries,
  cardsForCategory,
  activeAccounts,
  selectedCategory,
  selectedMerchant,
  selectedCardId,
  selectedAccountId,
  activeCardSummary,
  sortStrategy,
  isPending,
  onCategoryChange,
  onMerchantChange,
  onCardChange,
  onAccountChange,
  onClearFilters,
  onAutoSort,
}: OrderQueueFiltersProps) {
  const activeFilterCount =
    Number(selectedCategory !== 'all') +
    Number(selectedMerchant !== 'all') +
    Number(selectedCardId !== 'all') +
    Number(selectedAccountId !== 'all');
  return (
    <>
      {/* 2. Dedicated Filter & Sort Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 sm:flex-row sm:items-start sm:justify-between">
        {/* Left: Filters */}
        <details className="group min-w-0 flex-1">
          <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal className="h-4 w-4 text-muted-foreground" aria-hidden />
            Filters
            {activeFilterCount > 0 && <span className="rounded-full bg-primary/10 px-2 text-xs text-primary">{activeFilterCount}</span>}
            <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
          </summary>
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-2">
          {/* Category Filter */}
          <Select
            value={selectedCategory}
            onValueChange={onCategoryChange}
            disabled={isPending}
          >
            <SelectTrigger
              aria-label="Filter by category"
              className={cn(
                'h-8 text-xs font-medium rounded-lg gap-2 border-border/80 bg-card shadow-2xs hover:bg-accent/50 cursor-pointer',
                selectedCategory !== 'all'
                  ? 'border-primary/50 bg-primary/5 text-primary font-semibold'
                  : 'text-foreground',
              )}
            >
              <Layers className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="All Categories" />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="all" className="text-xs">
                All Categories ({items.length})
              </SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat.name} value={cat.name} className="text-xs">
                  {cat.name} ({cat.count} {cat.count === 1 ? 'voucher' : 'vouchers'} · {cat.cardCount}{' '}
                  {cat.cardCount === 1 ? 'card' : 'cards'})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Merchant Filter */}
          <Select
            value={selectedMerchant}
            onValueChange={onMerchantChange}
            disabled={isPending}
          >
            <SelectTrigger
              aria-label="Filter by merchant"
              className={cn(
                'h-8 text-xs font-medium rounded-lg gap-2 border-border/80 bg-card shadow-2xs hover:bg-accent/50 cursor-pointer',
                selectedMerchant !== 'all'
                  ? 'border-primary/50 bg-primary/5 text-primary font-semibold'
                  : 'text-foreground',
              )}
            >
              <Store className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="All Merchants" />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="all" className="text-xs">
                All Merchants ({items.length})
              </SelectItem>
              {merchants.map((m) => (
                <SelectItem key={m.name} value={m.name} className="text-xs">
                  {m.name} ({m.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Card Filter */}
          <Select
            value={selectedCardId}
            onValueChange={onCardChange}
            disabled={isPending}
          >
            <SelectTrigger
              aria-label="Filter by card"
              className={cn(
                'h-8 text-xs font-medium rounded-lg gap-2 border-border/80 bg-card shadow-2xs hover:bg-accent/50 cursor-pointer',
                selectedCardId !== 'all'
                  ? 'border-primary/50 bg-primary/5 text-primary font-semibold'
                  : 'text-foreground',
              )}
            >
              <CreditCard className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="All Cards" />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="all" className="text-xs">
                {selectedCategory !== 'all'
                  ? `All ${selectedCategory} Cards (${cardsForCategory.length})`
                  : 'All Cards'}
              </SelectItem>
              {(selectedCategory !== 'all' ? cardsForCategory : cardSummaries).map((c) => (
                <SelectItem key={c.id} value={c.id} className="text-xs">
                  {c.name} ••{c.last4} · {c.holderName} ({c.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Account Filter */}
          <Select
            value={selectedAccountId}
            onValueChange={onAccountChange}
            disabled={isPending}
          >
            <SelectTrigger
              aria-label="Filter by account"
              className={cn(
                'h-8 text-xs font-medium rounded-lg gap-2 border-border/80 bg-card shadow-2xs hover:bg-accent/50 cursor-pointer',
                selectedAccountId !== 'all'
                  ? 'border-primary/50 bg-primary/5 text-primary font-semibold'
                  : 'text-foreground',
              )}
            >
              <KeyRound className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="All Accounts" />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="all" className="text-xs">
                All Accounts
              </SelectItem>
              {activeAccounts.map((acc) => {
                const count = (selectedCategory !== 'all'
                  ? items.filter((i) => (i.benefitType || 'Other').toLowerCase() === selectedCategory.toLowerCase())
                  : items
                ).filter(
                  (i) =>
                    i.portalAccountId === acc.id ||
                    i.portalAccounts.some((a) => a.id === acc.id),
                ).length;
                return (
                  <SelectItem key={acc.id} value={acc.id} className="text-xs">
                    {acc.label} ({count})
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>

          {/* Reset Filters (when any filter is active) */}
          {(selectedCategory !== 'all' || selectedMerchant !== 'all' || selectedCardId !== 'all' || selectedAccountId !== 'all') && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onClearFilters}
              className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 rounded-lg cursor-pointer"
              title="Clear all active filters"
            >
              <X className="h-3 w-3" />
              <span>Clear filters</span>
            </Button>
          )}
        </div>
        </details>

        {/* Right: Order Priority */}
        <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
          <span className="text-xs font-medium text-muted-foreground hidden sm:inline">
            Order priority:
          </span>
          <Select
            value={sortStrategy}
            onValueChange={(v) => onAutoSort(v as 'nearest_expiring' | 'highest_value')}
            disabled={isPending}
          >
            <SelectTrigger aria-label="Order priority" className="h-10 min-w-[185px] text-xs font-medium rounded-lg gap-2 border-border/80 bg-card shadow-2xs hover:bg-accent/50 cursor-pointer">
              <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="Order priority..." />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="nearest_expiring" className="text-xs">
                Nearest Expiry First
              </SelectItem>
              <SelectItem value="highest_value" className="text-xs">
                Highest Value First
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 2b. Cards with pending benefits in this category */}
      {selectedCategory !== 'all' && (
        <div className="p-3.5 sm:p-4 rounded-xl border border-primary/20 bg-primary/[0.03] space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary shrink-0" />
              <h3 className="text-xs sm:text-sm font-semibold text-foreground">
                Cards with pending {selectedCategory} vouchers ({cardsForCategory.length}{' '}
                {cardsForCategory.length === 1 ? 'card' : 'cards'}):
              </h3>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {selectedCardId === 'all'
                ? `Showing vouchers across all ${cardsForCategory.length} cards. Click a card to filter.`
                : `Filtered to ${activeCardSummary?.name ?? 'single card'}. Click 'All Cards' to see all.`}
            </p>
          </div>

          {cardsForCategory.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">
              No cards currently have pending vouchers in the {selectedCategory} category.
            </p>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                variant={selectedCardId === 'all' ? 'default' : 'outline'}
                size="sm"
                onClick={() => onCardChange('all')}
                className={cn(
                  'h-7 sm:h-8 text-xs font-medium rounded-lg px-2.5 sm:px-3 cursor-pointer',
                  selectedCardId === 'all' ? 'shadow-2xs' : 'bg-card hover:bg-accent',
                )}
              >
                <span>All {selectedCategory} Cards</span>
                <Badge
                  variant={selectedCardId === 'all' ? 'secondary' : 'outline'}
                  className="ml-1.5 px-1.5 py-0 text-[10px] font-semibold h-4"
                >
                  {cardsForCategory.reduce((acc, c) => acc + c.count, 0)}
                </Badge>
              </Button>

              {cardsForCategory.map((c) => {
                const isSelected = selectedCardId === c.id;
                return (
                  <Button
                    key={c.id}
                    variant={isSelected ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => onCardChange(isSelected ? 'all' : c.id)}
                    className={cn(
                      'h-7 sm:h-8 text-xs font-medium rounded-lg px-2.5 sm:px-3 gap-1.5 cursor-pointer',
                      isSelected ? 'shadow-2xs' : 'bg-card hover:bg-accent',
                    )}
                    title={`Filter queue to ${c.name} (••${c.last4})`}
                  >
                    <CreditCard className="h-3 w-3 shrink-0 opacity-70" />
                    <span className="font-semibold">{c.name} ••{c.last4}</span>
                    <span className="opacity-75 text-[11px]">· {c.holderName}</span>
                    <Badge
                      variant={isSelected ? 'secondary' : 'outline'}
                      className="ml-0.5 px-1.5 py-0 text-[10px] font-bold h-4"
                    >
                      {c.count} {c.count === 1 ? 'voucher' : 'vouchers'}
                      {c.totalCashValue > 0 ? ` · ₹${Math.round(c.totalCashValue)}` : ''}
                    </Badge>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}
