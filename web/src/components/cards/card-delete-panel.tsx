'use client';

import { AlertTriangle } from 'lucide-react';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ErrorText } from '@/components/holders/form-kit';

export interface CardDeletePanelProps {
  label: string;
  error: string | null;
}

export function CardDeletePanel({ label, error }: CardDeletePanelProps) {
  return (
    <div className="space-y-5">
      <SheetHeader>
        <div className="flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-5 w-5" />
          <SheetTitle className="text-destructive">Delete Card?</SheetTitle>
        </div>
        <SheetDescription>{label}</SheetDescription>
      </SheetHeader>

      <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-foreground space-y-2">
        <p className="font-semibold text-destructive">Warning</p>
        <p className="text-muted-foreground text-xs leading-relaxed">
          This permanently removes the card and any un-ordered benefits. A card that has benefits in any status other than Not Ordered cannot be deleted; mark it inactive instead.
        </p>
      </div>

      <ErrorText>{error}</ErrorText>
    </div>
  );
}
