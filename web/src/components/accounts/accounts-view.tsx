'use client';

import * as React from 'react';
import { AccountDetailSheet } from '@/components/accounts/account-detail-sheet';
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
    <Tabs defaultValue="all" className="space-y-4">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <TabsList className="bg-muted/60 p-1 rounded-lg">
          <TabsTrigger value="all" className="text-xs font-medium gap-1.5 px-2.5 py-1">
            All
            <span className="tabular-nums text-[11px] text-muted-foreground">{accounts.length}</span>
          </TabsTrigger>
          <TabsTrigger value="active" className="text-xs font-medium gap-1.5 px-2.5 py-1">
            Active
            <span className="tabular-nums text-[11px] text-muted-foreground">{activeAccounts.length}</span>
          </TabsTrigger>
          <TabsTrigger value="inactive" className="text-xs font-medium gap-1.5 px-2.5 py-1">
            Inactive
            <span className="tabular-nums text-[11px] text-muted-foreground">{inactiveAccounts.length}</span>
          </TabsTrigger>
        </TabsList>
      </div>

      {/* "All" Tab */}
      <TabsContent value="all" className="space-y-5 outline-none mt-0">
        {inactiveAccounts.length > 0 ? (
          <>
            <section className="space-y-2">
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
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
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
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
  );
}
