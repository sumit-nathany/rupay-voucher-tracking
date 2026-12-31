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
        <div className="flex items-center justify-between gap-4">
          <TabsList className="bg-muted/60 p-1 rounded-lg gap-1 flex flex-wrap sm:inline-flex w-full sm:w-auto">
            <TabsTrigger
              value="queue"
              className="gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
            >
              <ListOrdered className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Order Queue</span>
              <span className="tabular-nums text-[11px] text-muted-foreground">
                {queueBadgeLabel}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="activity"
              className="gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
            >
              <History className="h-3.5 w-3.5 text-muted-foreground" />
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

            <TabsTrigger
              value="setup"
              className="gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
            >
              <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Setup & Channels</span>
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
