import Link from 'next/link';
import { Badge } from '@/components/ui/badge';

/** Curation values per schema: uncurated | curated | no_benefits. */
export function CurationBadge({ status }: { status: string }) {
  if (status === 'curated') return <Badge variant="success" className="leading-none">Curated</Badge>;
  if (status === 'no_benefits') return <Badge variant="secondary" className="leading-none">No benefits</Badge>;
  return <Badge variant="warning" className="leading-none">Unverified</Badge>;
}

/**
 * Single source of truth for end-user messaging on catalog curation status (`C-04`).
 * Never exposes internal `uncurated` token to end users.
 */
export function CurationNotice({
  status,
  cardId,
  className,
}: {
  status: string;
  cardId?: string;
  className?: string;
}) {
  if (status === 'curated') return null;

  if (status === 'no_benefits') {
    return (
      <p className={className ?? 'rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground'}>
        This card type is confirmed to have no benefits.
      </p>
    );
  }

  const overrideHref = cardId ? `/overrides?tab=cards&card=${cardId}` : '/overrides?tab=cards';
  return (
    <div
      className={
        className ??
        'rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 space-y-1'
      }
    >
      <p>
        Benefits for this card type haven&apos;t been entered yet. If you know what your card offers, add them yourself.
      </p>
      <p>
        <Link href={overrideHref} className="font-semibold underline hover:opacity-80">
          Add card benefits via overrides
        </Link>
      </p>
    </div>
  );
}
