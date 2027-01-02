'use client';

import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { AccountDetailSheet } from '@/components/accounts/account-detail-sheet';
import { RupayOrderSyncDialog } from '@/components/accounts/rupay-order-sync-dialog';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { PortalAccountView, PortalCardMappingView } from '@/domain/automation';
import type { InboundMailboxView } from '@/domain/inbound-email';
import type { CardOption } from '@/components/automation/mapping-dialogs';

export interface AccountsViewProps {
  accounts: PortalAccountView[];
  mappings: PortalCardMappingView[];
  availableCards: CardOption[];
  mailboxes?: Record<string, InboundMailboxView>;
}

export function AccountsView({
  accounts,
  mappings,
  availableCards,
  mailboxes,
}: AccountsViewProps) {
  const [syncOpen, setSyncOpen] = React.useState(false);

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
            allAccounts={accounts}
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
    <Tabs defaultValue="all" className="space-y-4">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <TabsList>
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setSyncOpen(true)}
          className="gap-1.5"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          🔄 Sync RuPay Orders
        </Button>
      </div>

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
    </Tabs>
    <RupayOrderSyncDialog open={syncOpen} onOpenChange={setSyncOpen} accounts={accounts} />
    </>
  );
}
