'use client';

import { Lightbulb } from 'lucide-react';
import { EntityDeleteConfirm } from '@/components/ui/sheet-helpers';

export interface AccountDeletePanelProps {
  accountLabel: string;
  mappingsCount: number;
  error: string | null;
}

export function AccountDeletePanel({
  accountLabel,
  mappingsCount,
  error,
}: AccountDeletePanelProps) {
  return (
    <EntityDeleteConfirm
      title="Disconnect & Remove RuPay Account?"
      description={<>Are you sure you want to permanently remove &quot;{accountLabel}&quot;?</>}
      warningTitle="Permanent Action — Cannot Be Undone"
      warningBody={
        <>
          Disconnecting will permanently remove stored portal credentials and unlink all{' '}
          <strong>{mappingsCount} mapped card(s)</strong>.
        </>
      }
      tip={{
        title: (
          <span className="inline-flex items-center gap-1.5">
            <Lightbulb className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
            Looking to temporarily pause orders?
          </span>
        ),
        body: (
          <>
            You don&apos;t need to disconnect! Cancel this and toggle the account to{' '}
            <strong>Inactive</strong>. All credentials and mapped cards will stay saved.
          </>
        ),
      }}
      error={error}
    />
  );
}
