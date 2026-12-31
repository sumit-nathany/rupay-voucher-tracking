'use client';

import Link from 'next/link';
import * as React from 'react';
import { Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import type { InboundMailboxView } from '@/domain/inbound-email';
import { AccountForwardingCard } from './account-forwarding-card';

export function ForwardingSettingsSheet({
  initialMailbox,
}: {
  initialMailbox: InboundMailboxView | null;
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Settings2 className="h-3.5 w-3.5" aria-hidden />
          Forwarding settings
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader className="mb-4">
          <SheetTitle>Email forwarding</SheetTitle>
          <SheetDescription>
            Manage the workspace-wide forwarding address for RuPay order and voucher emails.
          </SheetDescription>
        </SheetHeader>
        <AccountForwardingCard
          portalAccountId={null}
          accountLabel="All accounts in this workspace"
          initialMailbox={initialMailbox}
          showInboxLink={false}
        />
        <div className="mt-4 border-t border-border/60 pt-3">
          <Link
            href="/accounts"
            className="text-xs font-medium text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            Configure per-account forwarding →
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}
