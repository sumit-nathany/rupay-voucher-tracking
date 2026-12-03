'use client';

import { AlertTriangle } from 'lucide-react';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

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
    <div className="space-y-4">
      <SheetHeader>
        <SheetTitle className="text-destructive">Disconnect & Remove RuPay Account?</SheetTitle>
        <SheetDescription>
          Are you sure you want to permanently remove &quot;{accountLabel}&quot;?
        </SheetDescription>
      </SheetHeader>
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive space-y-2.5">
        <p className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="h-4 w-4" />
          Permanent Action — Cannot Be Undone
        </p>
        <p className="leading-relaxed">
          Disconnecting will permanently remove stored portal credentials and unlink all{' '}
          <strong>{mappingsCount} mapped card(s)</strong>.
        </p>
        <div className="pt-2 border-t border-destructive/20 text-foreground/90 text-xs rounded-lg bg-background/50 p-2.5">
          <p className="font-semibold text-foreground mb-0.5 flex items-center gap-1">
            <span>💡</span> Looking to temporarily pause orders?
          </p>
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            You don&apos;t need to disconnect! Cancel this and toggle the account to <strong>Inactive</strong>. All credentials and mapped cards will stay saved.
          </p>
        </div>
      </div>
      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
