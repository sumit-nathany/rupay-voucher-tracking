'use client';

import { useState, useMemo } from 'react';
import { ListOrdered, KeyRound, History } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import type { PortalAccountView, AttemptView } from '@/domain/automation';
import type { QueueItemView } from '@/domain/ordering-queue';
import type { CardOption } from './mapping-dialogs';
import { PortalAccountsSection } from './portal-accounts-section';
import { OrderQueueSection } from './order-queue-section';
import { AttemptsHistorySection } from './attempts-history-section';
import { OtpChannelsSection } from './otp-channels-section';
import {
  AttentionSection,
  buildAttentionItems,
  type AttentionItem,
} from './whats-next-section';

export interface AutomationDashboardProps {
  accounts: PortalAccountView[];
  availableCards: CardOption[];
  queue: QueueItemView[];
  attempts: AttemptView[];
  whatsappPhoneNumber?: string | null;
  telegramChatId?: string | null;
}

type TabValue = 'queue' | 'activity' | 'setup';

export function AutomationDashboard({
  accounts,
  availableCards,
  queue,
  attempts: initialAttempts,
  whatsappPhoneNumber,
  telegramChatId,
}: AutomationDashboardProps) {
  const [tab, setTab] = useState<TabValue>('queue');
  const hasAnyOtpChannel = Boolean(telegramChatId);

  const attention: AttentionItem[] = useMemo(
    () => buildAttentionItems(accounts, initialAttempts, hasAnyOtpChannel),
    [accounts, initialAttempts, hasAnyOtpChannel],
  );

  // Uncertain outcomes demand action — always sort them to the top.
  const attempts = useMemo(
    () =>
      [...initialAttempts].sort((a, b) => {
        const aUncertain = a.state === 'uncertain' ? 0 : 1;
        const bUncertain = b.state === 'uncertain' ? 0 : 1;
        return aUncertain - bUncertain;
      }),
    [initialAttempts],
  );

  const uncertainCount = attempts.filter((a) => a.state === 'uncertain').length;

  function handleNavigate(target: 'setup' | 'activity') {
    setTab(target);
  }

  const enabledCount = queue.filter((i) => i.enabled).length;
  const queueBadgeLabel =
    enabledCount === queue.length ? String(queue.length) : `${enabledCount}/${queue.length}`;

  return (
    <div className="space-y-4">
      {/* Actionable alerts (only visible when action is required) */}
      <AttentionSection attention={attention} onNavigate={handleNavigate} />

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabValue)} className="space-y-4">
        <div className="min-w-0 py-1">
          <TabsList className="flex h-11 w-full gap-0 sm:inline-flex sm:h-10 sm:w-auto sm:gap-1">
            <TabsTrigger value="queue" aria-label="Order queue" className="flex-1 px-1.5 sm:flex-none sm:px-3">
              <ListOrdered className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
              <span className="sm:hidden">Queue</span><span className="hidden sm:inline">Order Queue</span>
              <span className="tabular-nums text-[11px] text-muted-foreground">
                {queueBadgeLabel}
              </span>
            </TabsTrigger>

            <TabsTrigger value="activity" className="flex-1 px-1.5 sm:flex-none sm:px-3">
              <History className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
              <span>Activity</span>
              {uncertainCount > 0 ? (
                <Badge variant="destructive" className="ml-0.5 px-1.5 py-0 text-[10px] font-medium">
                  {uncertainCount}
                </Badge>
              ) : (
                <span className="tabular-nums text-[11px] text-muted-foreground">
                  {attempts.length}
                </span>
              )}
            </TabsTrigger>

            <TabsTrigger value="setup" aria-label="Setup and channels" className="flex-1 px-1.5 sm:flex-none sm:px-3">
              <KeyRound className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
              <span className="sm:hidden">Setup</span><span className="hidden sm:inline">Setup &amp; Channels</span>
              <span className="tabular-nums text-[11px] text-muted-foreground">
                {accounts.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="queue" className="focus-visible:outline-none">
          <OrderQueueSection
            initialQueue={queue}
            accounts={accounts}
            cards={availableCards}
          />
        </TabsContent>

        <TabsContent value="activity" className="focus-visible:outline-none">
          <AttemptsHistorySection attempts={attempts} />
        </TabsContent>

        <TabsContent value="setup" className="focus-visible:outline-none">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch max-w-5xl">
            <div className="md:col-span-5 lg:col-span-4 flex flex-col">
              <PortalAccountsSection accounts={accounts} />
            </div>

            <div className="md:col-span-7 lg:col-span-8 flex flex-col">
              <OtpChannelsSection
                whatsappPhoneNumber={whatsappPhoneNumber}
                telegramChatId={telegramChatId}
              />
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
