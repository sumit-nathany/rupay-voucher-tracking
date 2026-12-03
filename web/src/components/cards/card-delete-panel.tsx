'use client';

import { EntityDeleteConfirm } from '@/components/ui/sheet-helpers';

export interface CardDeletePanelProps {
  label: string;
  error: string | null;
}

export function CardDeletePanel({ label, error }: CardDeletePanelProps) {
  return (
    <EntityDeleteConfirm
      title="Delete Card?"
      description={label}
      warningTitle="Warning"
      warningBody="This permanently removes the card and any un-ordered benefits. A card that has benefits in any status other than Not Ordered cannot be deleted; mark it inactive instead."
      error={error}
    />
  );
}
