'use client';

import * as React from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { AccountDetailSheet } from '@/components/accounts/account-detail-sheet';
import { AccountFormSheet } from '@/components/accounts/account-form-sheet';
import { RupayOrderSyncDialog } from '@/components/accounts/rupay-order-sync-dialog';
import { EmptyState } from '@/components/layout/empty-state';
import { ListSearchBar } from '@/components/layout/list-search-bar';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { PortalAccountView, PortalCardMappingView } from '@/domain/automation';
import type { InboundMailboxView } from '@/domain/inbound-email';
import type { CardOption } from '@/components/automation/mapping-dialogs';

export interface AccountsViewProps {
  accounts: PortalAccountView[];
  allAccounts?: PortalAccountView[];
  mappings: PortalCardMappingView[];
  availableCards: CardOption[];
  mailboxes?: Record<string, InboundMailboxView>;
  pendingProposalCount?: number;
}

export function AccountsView({
  accounts,
  allAccounts,
  mappings,
  availableCards,
  mailboxes,
  pendingProposalCount = 0,
}: AccountsViewProps) {
  const [syncOpen, setSyncOpen] = React.useState(false);
  const [autoLoadPending, setAutoLoadPending] = React.useState(false);

  const syncAccounts = allAccounts ?? accounts;

  const activeAccounts = React.useMemo(
    () => accounts.filter((a) => a.active),
    [accounts],
  );
  const inactiveAccounts = React.useMemo(
    () => accounts.filter((a) => !a.active),
    [accounts],
  );

  const renderList = (items: PortalAccountView[]) => (
    <ul className="max-w-4xl divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80 bg-card">
      {items.map((account) => (
        <li key={account.id}>
          <AccountDetailSheet
            account={account}
            allAccounts={syncAccounts}
            mappings={mappings}
            availableCards={availableCards}
            mailbox={mailboxes?.[account.id] ?? null}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <>
    <PageHeader
      title="Accounts"
      eyebrow="Portal access"
      description="Manage RuPay portal connections and the cards linked for ordering."
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAutoLoadPending(false);
              setSyncOpen(true);
            }}
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
            Sync RuPay Orders
            {pendingProposalCount > 0 && (
              <span className="ml-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground tabular-nums">
                {pendingProposalCount}
              </span>
            )}
          </Button>
          <AccountFormSheet />
        </>
      }
    />

    {pendingProposalCount > 0 && (
      <div className="mb-4 flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              {pendingProposalCount} new RuPay{' '}
              {pendingProposalCount === 1 ? 'order' : 'orders'} ready to review
            </p>
            <p className="text-xs text-muted-foreground">
              Synced automatically from your connected accounts. Preview diffs and resolve any conflicts before merging.
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setAutoLoadPending(true);
            setSyncOpen(true);
          }}
        >
          Review &amp; merge
        </Button>
      </div>
    )}

    <Tabs defaultValue="all" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <TabsList className="w-fit max-w-full">
          <TabsTrigger value="all">
            All
            <span className="tabular-nums text-[11px] text-muted-foreground">{accounts.length}</span>
          </TabsTrigger>
          <TabsTrigger value="active">
            Active
            <span className="tabular-nums text-[11px] text-muted-foreground">{activeAccounts.length}</span>
          </TabsTrigger>
          <TabsTrigger value="inactive">
            Inactive
            <span className="tabular-nums text-[11px] text-muted-foreground">{inactiveAccounts.length}</span>
          </TabsTrigger>
        </TabsList>
        <ListSearchBar
          placeholder="Search accounts or phone…"
          className="w-full sm:w-72"
        />
      </div>

      {accounts.length === 0 ? (
        <EmptyState
          title="No accounts match your filter"
          description="Try clearing the search or status filter."
        />
      ) : (
        <>
          {/* "All" Tab */}
          <TabsContent value="all" className="space-y-5 outline-none mt-0">
            {inactiveAccounts.length > 0 ? (
              <>
                <section className="space-y-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-xl font-medium text-foreground">
                      Active
                    </h2>
                    <span className="text-xs tabular-nums text-muted-foreground/75">{activeAccounts.length}</span>
                  </div>

                  {activeAccounts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border/80 p-5 text-center bg-muted/10">
                      <p className="text-xs text-muted-foreground">No active accounts.</p>
                    </div>
                  ) : (
                    renderList(activeAccounts)
                  )}
                </section>

                <section className="space-y-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-xl font-medium text-foreground">
                      Inactive
                    </h2>
                    <span className="text-xs tabular-nums text-muted-foreground/75">{inactiveAccounts.length}</span>
                  </div>

                  {renderList(inactiveAccounts)}
                </section>
              </>
            ) : (
              renderList(accounts)
            )}
          </TabsContent>

          {/* "Active" Tab */}
          <TabsContent value="active" className="space-y-3 outline-none mt-0">
            {activeAccounts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/80 p-6 text-center bg-muted/10">
                <p className="text-xs text-muted-foreground">No active accounts.</p>
              </div>
            ) : (
              renderList(activeAccounts)
            )}
          </TabsContent>

          {/* "Inactive" Tab */}
          <TabsContent value="inactive" className="space-y-3 outline-none mt-0">
            {inactiveAccounts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/80 p-6 text-center bg-muted/10">
                <p className="text-xs text-muted-foreground">No inactive accounts.</p>
              </div>
            ) : (
              renderList(inactiveAccounts)
            )}
          </TabsContent>
        </>
      )}
    </Tabs>
    <RupayOrderSyncDialog
      open={syncOpen}
      onOpenChange={(next) => {
        setSyncOpen(next);
        if (!next) setAutoLoadPending(false);
      }}
      accounts={syncAccounts}
      pendingProposalCount={pendingProposalCount}
      autoLoadPending={autoLoadPending}
    />
    </>
  );
}
