'use client';

import { useState, useTransition, useMemo, useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Layers,
  RefreshCw,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/layout/empty-state';
import { messageFor } from '@/components/holders/form-kit';
import type { QueueItemView } from '@/domain/ordering-queue';
import type { PortalAccountView } from '@/domain/automation';
import type { CardOption } from './mapping-dialogs';
import {
  populateAndSortQueueAction,
  updateQueueItemAction,
  reorderQueueAction,
  moveQueueItemToTopAction,
} from '@/actions/automation';
import {
  OrderQueueFilters,
  type QueueCardSummary,
  type QueueCategorySummary,
  type QueueMerchantSummary,
} from './order-queue-filters';
import { OrderQueueItemCard } from './order-queue-item-card';

const DEFAULT_PAGE_SIZE = 12;

function getItemMerchant(item: QueueItemView): string {
  if (item.chosenOptionId) {
    const opt = item.availableOptions.find((o) => o.id === item.chosenOptionId);
    if (opt?.provider) return opt.provider;
  }
  return item.benefitProvider || 'Other';
}

export interface OrderQueueSectionProps {
  initialQueue: QueueItemView[];
  accounts?: PortalAccountView[];
  cards?: CardOption[];
}

export function OrderQueueSection({
  initialQueue,
  accounts = [],
  cards = [],
}: OrderQueueSectionProps) {
  const [items, setItems] = useState<QueueItemView[]>(initialQueue);
  const [actionError, setActionError] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<string | null>(null);
  const [sortStrategy, setSortStrategy] = useState<'nearest_expiring' | 'highest_value'>('nearest_expiring');
  const [pendingSortStrategy, setPendingSortStrategy] = useState<'nearest_expiring' | 'highest_value' | null>(null);

  // Compile unique cards from queue items and available cards
  const cardSummaries = useMemo(() => {
    const cardMap = new Map<string, QueueCardSummary>();

    for (const item of items) {
      const existing = cardMap.get(item.cardId);
      if (existing) {
        existing.count += 1;
        existing.totalCashValue += item.cashValue;
      } else {
        cardMap.set(item.cardId, {
          id: item.cardId,
          name: item.cardName,
          last4: item.cardLast4,
          holderName: item.holderName,
          count: 1,
          totalCashValue: item.cashValue,
        });
      }
    }

    // Also include registered cards with 0 pending vouchers so user can inspect them
    for (const c of cards) {
      if (!cardMap.has(c.id)) {
        cardMap.set(c.id, {
          id: c.id,
          name: c.name,
          last4: c.lastDigits ?? '••••',
          holderName: c.holderName,
          count: 0,
          totalCashValue: 0,
        });
      }
    }

    return Array.from(cardMap.values());
  }, [items, cards]);

  // Compile unique categories from queue items in a single pass (case-insensitive key)
  const categories = useMemo(() => {
    const catMap = new Map<string, { name: string; count: number; cardIds: Set<string> }>();
    for (const item of items) {
      const cat = item.benefitType || 'Other';
      const key = cat.toLowerCase();
      let existing = catMap.get(key);
      if (!existing) {
        existing = { name: cat, count: 0, cardIds: new Set<string>() };
        catMap.set(key, existing);
      }
      existing.count += 1;
      existing.cardIds.add(item.cardId);
    }

    return Array.from(catMap.values())
      .map(({ name, count, cardIds }): QueueCategorySummary => ({
        name,
        count,
        cardCount: cardIds.size,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedMerchant, setSelectedMerchant] = useState<string>('all');

  // Compile unique merchants from queue items
  const merchants = useMemo(() => {
    const merchantMap = new Map<string, { name: string; count: number }>();
    for (const item of items) {
      const m = getItemMerchant(item);
      const key = m.toLowerCase();
      const existing = merchantMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        merchantMap.set(key, { name: m, count: 1 });
      }
    }
    return Array.from(merchantMap.values())
      .map(({ name, count }): QueueMerchantSummary => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  // Cards that have pending benefits in the selected category
  const cardsForCategory = useMemo(() => {
    if (selectedCategory === 'all') return [];

    const map = new Map<string, QueueCardSummary>();

    const matchingItems = items.filter(
      (i) => (i.benefitType || 'Other').toLowerCase() === selectedCategory.toLowerCase(),
    );

    for (const item of matchingItems) {
      const existing = map.get(item.cardId);
      if (existing) {
        existing.count += 1;
        existing.totalCashValue += item.cashValue;
      } else {
        map.set(item.cardId, {
          id: item.cardId,
          name: item.cardName,
          last4: item.cardLast4,
          holderName: item.holderName,
          count: 1,
          totalCashValue: item.cashValue,
        });
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    );
  }, [items, selectedCategory]);

  const handleCategoryChange = (val: string) => {
    setSelectedCategory(val);
    setSelectedCardId('all');
  };

  const [selectedCardId, setSelectedCardId] = useState<string>('all');

  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState<number>(DEFAULT_PAGE_SIZE);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setItems(initialQueue);
  }, [initialQueue]);

  useEffect(() => {
    setVisibleCount(DEFAULT_PAGE_SIZE);
  }, [selectedCategory, selectedMerchant, selectedCardId, selectedAccountId]);

  // If selected card is no longer valid, fallback
  useEffect(() => {
    const activeCardsList = selectedCategory !== 'all' ? cardsForCategory : cardSummaries;
    if (selectedCardId !== 'all' && !activeCardsList.some((c) => c.id === selectedCardId)) {
      setSelectedCardId('all');
    }
  }, [cardSummaries, cardsForCategory, selectedCardId, selectedCategory]);

  // If selected account is no longer valid or active, fallback
  useEffect(() => {
    if (selectedAccountId !== 'all' && !activeAccounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId('all');
    }
  }, [activeAccounts, selectedAccountId]);

  // Filter items based on selected Category, Merchant, Card (primary), and RuPay account (secondary)
  const displayedItems = useMemo(() => {
    let result = items;
    if (selectedCategory !== 'all') {
      result = result.filter(
        (i) => (i.benefitType || 'Other').toLowerCase() === selectedCategory.toLowerCase(),
      );
    }
    if (selectedMerchant !== 'all') {
      result = result.filter(
        (i) => getItemMerchant(i).toLowerCase() === selectedMerchant.toLowerCase(),
      );
    }
    if (selectedCardId !== 'all') {
      result = result.filter((i) => i.cardId === selectedCardId);
    }
    if (selectedAccountId !== 'all') {
      result = result.filter(
        (i) =>
          i.portalAccountId === selectedAccountId ||
          i.portalAccounts.some((a) => a.id === selectedAccountId),
      );
    }
    return result;
  }, [items, selectedCategory, selectedMerchant, selectedCardId, selectedAccountId]);

  const activeCardSummary = useMemo(() => {
    if (selectedCardId === 'all') return null;
    const activeCardsList = selectedCategory !== 'all' ? cardsForCategory : cardSummaries;
    return activeCardsList.find((c) => c.id === selectedCardId) ?? null;
  }, [cardSummaries, cardsForCategory, selectedCardId, selectedCategory]);

  const visibleItems = useMemo(() => {
    return displayedItems.slice(0, visibleCount);
  }, [displayedItems, visibleCount]);

  const handleRequestAutoSort = (strategy: 'nearest_expiring' | 'highest_value') => {
    setPendingSortStrategy(strategy);
  };

  const handleConfirmAutoSort = () => {
    if (!pendingSortStrategy) return;
    const strategy = pendingSortStrategy;
    setPendingSortStrategy(null);
    setActionError(null);
    setOrderNotice(null);
    setSortStrategy(strategy);
    const label =
      strategy === 'nearest_expiring' ? 'Nearest Expiry First' : 'Highest Value First';
    startTransition(async () => {
      try {
        // Auto-sort operates on the global queue and returns the sorted list directly
        const fresh = await populateAndSortQueueAction({ strategy });
        setItems(fresh);
        setOrderNotice(
          `Order priority updated: all ${fresh.length} queued benefits are now saved and will be ordered by ${label}.`,
        );
      } catch (err) {
        console.error('Failed to sort queue:', err);
        setActionError(messageFor(err, 'Failed to reorder the ordering queue. Please try again.'));
      }
    });
  };

  const handleMoveToTop = (instanceId: string) => {
    const target = items.find((i) => i.instanceId === instanceId);
    if (!target || target.position === 1) return;

    const previousItems = items;
    setActionError(null);

    // Optimistically promote target to index 0 of global list
    const others = items.filter((i) => i.instanceId !== instanceId);
    const nextAll = [target, ...others].map((item, i) => ({
      ...item,
      position: i + 1,
    }));

    setItems(nextAll);

    startTransition(async () => {
      try {
        await moveQueueItemToTopAction({ instanceId });
      } catch (err) {
        console.error('Failed to move item to top:', err);
        setItems(previousItems);
        setActionError(messageFor(err, 'Could not move item to top — queue order reverted.'));
      }
    });
  };

  const handleMove = (instanceId: string, direction: 'up' | 'down') => {
    const dispIdx = displayedItems.findIndex((i) => i.instanceId === instanceId);
    if (dispIdx === -1) return;

    const targetDispIdx = direction === 'up' ? dispIdx - 1 : dispIdx + 1;
    if (targetDispIdx < 0 || targetDispIdx >= displayedItems.length) return;

    // Expand visibleCount if moving an item down past current visible threshold so it stays in view
    if (targetDispIdx >= visibleCount) {
      setVisibleCount(targetDispIdx + 1);
    }

    const currentItem = displayedItems[dispIdx];
    const targetItem = displayedItems[targetDispIdx];

    // Reorder within the full global array
    const globalWithoutCurrent = items.filter((i) => i.instanceId !== currentItem.instanceId);
    const targetGlobalIdx = globalWithoutCurrent.findIndex((i) => i.instanceId === targetItem.instanceId);
    if (targetGlobalIdx === -1) return;

    const previousItems = items;
    setActionError(null);

    const insertIdx = direction === 'up' ? targetGlobalIdx : targetGlobalIdx + 1;
    const nextAllRaw = [...globalWithoutCurrent];
    nextAllRaw.splice(insertIdx, 0, currentItem);

    const nextAll = nextAllRaw.map((item, i) => ({
      ...item,
      position: i + 1,
    }));

    setItems(nextAll);

    startTransition(async () => {
      try {
        await reorderQueueAction({
          orderedInstanceIds: nextAll.map((d) => d.instanceId),
        });
      } catch (err) {
        console.error('Failed to reorder queue:', err);
        setItems(previousItems);
        setActionError(messageFor(err, 'Could not save new queue order — changes reverted.'));
      }
    });
  };

  const handleToggleEnabled = (instanceId: string, enabled: boolean) => {
    const previousItems = items;
    setActionError(null);
    setItems((prev) =>
      prev.map((i) => (i.instanceId === instanceId ? { ...i, enabled } : i)),
    );

    startTransition(async () => {
      try {
        await updateQueueItemAction({ instanceId, enabled });
      } catch (err) {
        console.error('Failed to toggle queue item:', err);
        setItems(previousItems);
        setActionError(messageFor(err, 'Could not update queue item status — change reverted.'));
      }
    });
  };

  const handleSelectOption = (instanceId: string, chosenOptionId: string) => {
    const previousItems = items;
    setActionError(null);
    setItems((prev) =>
      prev.map((i) => {
        if (i.instanceId !== instanceId) return i;
        const opt = i.availableOptions.find((o) => o.id === chosenOptionId);
        return {
          ...i,
          chosenOptionId,
          chosenOptionName: opt ? `${opt.provider} - ${opt.offerName}` : i.chosenOptionName,
        };
      }),
    );

    startTransition(async () => {
      try {
        await updateQueueItemAction({ instanceId, chosenOptionId });
      } catch (err) {
        console.error('Failed to update chosen option:', err);
        setItems(previousItems);
        setActionError(messageFor(err, 'Could not save selected benefit option — change reverted.'));
      }
    });
  };

  const handleSelectAccount = (instanceId: string, portalAccountId: string | null) => {
    const previousItems = items;
    setActionError(null);
    setItems((prev) =>
      prev.map((i) => {
        if (i.instanceId !== instanceId) return i;
        const matched = i.portalAccounts.find((a) => a.id === portalAccountId);
        const suggested = i.suggestedAccounts.find((a) => a.accountId === portalAccountId);
        const nextSuggested = i.suggestedAccounts.map((s) => ({
          ...s,
          isChosen: Boolean(portalAccountId && s.accountId === portalAccountId),
        }));
        return {
          ...i,
          portalAccountId,
          portalAccountLabel: matched?.label ?? suggested?.accountLabel ?? null,
          chosenPortalAccountId: portalAccountId,
          suggestedAccounts: nextSuggested,
        };
      }),
    );

    startTransition(async () => {
      try {
        await updateQueueItemAction({ instanceId, portalAccountId });
      } catch (err) {
        console.error('Failed to update queue item account:', err);
        setItems(previousItems);
        setActionError(messageFor(err, 'Could not save RuPay account assignment — change reverted.'));
      }
    });
  };

  const totalValue = displayedItems
    .filter((i) => i.enabled)
    .reduce((sum, i) => sum + i.cashValue, 0);

  return (
    <div className="space-y-3">
      {/* Compact queue summary */}
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <h2 className="font-display text-xl text-foreground">Order queue</h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {displayedItems.length} {displayedItems.length === 1 ? 'voucher' : 'vouchers'}
          {totalValue > 0 ? ` · ₹${Math.round(totalValue)} queued` : ''}
        </span>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            {actionError}
          </span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setActionError(null)}
            className="rounded p-0.5 hover:bg-destructive/15"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      {orderNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground"
        >
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            {orderNotice}
          </span>
          <button
            type="button"
            aria-label="Dismiss confirmation"
            onClick={() => setOrderNotice(null)}
            className="rounded p-0.5 text-muted-foreground hover:bg-primary/10 hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      <OrderQueueFilters
        items={items}
        categories={categories}
        merchants={merchants}
        cardSummaries={cardSummaries}
        cardsForCategory={cardsForCategory}
        activeAccounts={activeAccounts}
        selectedCategory={selectedCategory}
        selectedMerchant={selectedMerchant}
        selectedCardId={selectedCardId}
        selectedAccountId={selectedAccountId}
        activeCardSummary={activeCardSummary}
        sortStrategy={sortStrategy}
        isPending={isPending}
        onCategoryChange={handleCategoryChange}
        onMerchantChange={setSelectedMerchant}
        onCardChange={setSelectedCardId}
        onAccountChange={setSelectedAccountId}
        onClearFilters={() => {
          setSelectedCategory('all');
          setSelectedMerchant('all');
          setSelectedCardId('all');
          setSelectedAccountId('all');
        }}
        onAutoSort={handleRequestAutoSort}
      />

      <Dialog
        open={pendingSortStrategy !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSortStrategy(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change order priority?</DialogTitle>
            <DialogDescription>
              This will permanently reorder all{' '}
              <span className="font-medium text-foreground">{items.length}</span> queued{' '}
              {items.length === 1 ? 'benefit' : 'benefits'} to{' '}
              <span className="font-medium text-foreground">
                {pendingSortStrategy === 'highest_value'
                  ? 'Highest Value First'
                  : 'Nearest Expiry First'}
              </span>
              . Automated runs will follow this new order, replacing any manual positions you
              have set.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingSortStrategy(null)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleConfirmAutoSort}
              disabled={isPending}
            >
              Confirm &amp; reorder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Queue Items List */}
      {displayedItems.length === 0 ? (
        <EmptyState
          title="No Vouchers In This Queue"
          description={
            selectedCategory !== 'all' && selectedCardId !== 'all'
              ? `No pending ${selectedCategory} vouchers found for ${activeCardSummary?.name ?? 'this card'}.`
              : selectedCategory !== 'all'
              ? `No pending ${selectedCategory} vouchers found in this workspace.`
              : selectedCardId !== 'all'
              ? `No pending voucher benefits found for ${activeCardSummary?.name ?? 'this card'}.`
              : selectedAccountId === 'all'
              ? 'No pending voucher benefits found in this workspace.'
              : 'No voucher benefits found for cards linked to this RuPay account.'
          }
          action={
            <div className="flex items-center gap-2 flex-wrap justify-center">
              {selectedCategory !== 'all' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSelectedCardId('all');
                  }}
                  className="gap-2 text-xs sm:text-sm font-medium rounded-xl cursor-pointer"
                >
                  <Layers className="h-4 w-4" />
                  Clear Category Filter
                </Button>
              )}
              {selectedCardId !== 'all' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedCardId('all')}
                  className="gap-2 text-xs sm:text-sm font-medium rounded-xl cursor-pointer"
                >
                  <CreditCard className="h-4 w-4" />
                  View All Cards
                </Button>
              )}
              <Button
                onClick={() => handleRequestAutoSort('nearest_expiring')}
                disabled={isPending}
                className="gap-2 text-xs sm:text-sm font-medium rounded-xl cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" />
                Check & Auto-Sort Queue
              </Button>
            </div>
          }
        />
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item, index) => (
            <OrderQueueItemCard
              key={item.instanceId}
              item={item}
              hideCardMeta={selectedCardId !== 'all'}
              isFirstInDisplay={index === 0}
              isLastInDisplay={index === displayedItems.length - 1}
              isPending={isPending}
              onMoveToTop={handleMoveToTop}
              onMove={handleMove}
              onToggleEnabled={handleToggleEnabled}
              onSelectOption={handleSelectOption}
              onSelectAccount={handleSelectAccount}
            />
          ))}

          {displayedItems.length > DEFAULT_PAGE_SIZE && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 px-1 border-t border-border/40">
              <p className="text-xs text-muted-foreground">
                Showing <span className="font-semibold text-foreground">{Math.min(visibleCount, displayedItems.length)}</span> of{' '}
                <span className="font-semibold text-foreground">{displayedItems.length}</span> vouchers in queue
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                {visibleCount < displayedItems.length && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setVisibleCount((prev) => Math.min(prev + DEFAULT_PAGE_SIZE, displayedItems.length))}
                    className="h-8 px-3 rounded-xl text-xs font-medium gap-1.5 cursor-pointer border-border/80"
                  >
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    Show 5 more
                  </Button>
                )}
                {displayedItems.length - visibleCount > DEFAULT_PAGE_SIZE && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setVisibleCount(displayedItems.length)}
                    className="h-8 px-3 rounded-xl text-xs text-muted-foreground hover:text-foreground font-medium cursor-pointer"
                  >
                    Show all ({displayedItems.length})
                  </Button>
                )}
                {visibleCount > DEFAULT_PAGE_SIZE && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setVisibleCount(DEFAULT_PAGE_SIZE)}
                    className="h-8 px-3 rounded-xl text-xs text-muted-foreground hover:text-foreground font-medium gap-1 cursor-pointer"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    Show less
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
