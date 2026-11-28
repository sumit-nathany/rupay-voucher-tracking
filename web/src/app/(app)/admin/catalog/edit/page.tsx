import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CatalogAdmin } from '@/components/admin/catalog-admin';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { loadCatalogForPage } from '../load-catalog';

export const dynamic = 'force-dynamic';

export default async function CatalogEditPage() {
  const { data, denied, error } = await loadCatalogForPage();
  if (denied) notFound();

  return (
    <ContentStage className="max-w-4xl [.nav-unpinned_&]:max-w-5xl">
      <PageHeader
        eyebrow="System admin"
        title="Edit card catalog"
        description="Rename variants and cards, move cards between variants, hide entries, or bulk-add from a list. Changes go live immediately."
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/catalog">Back to catalog</Link>
          </Button>
        }
      />
      {error || !data ? (
        <ErrorPanel message={error ?? 'Could not load the catalog.'} />
      ) : (
        <CatalogAdmin
          mode="edit"
          variants={data.variants}
          types={data.types}
          benefitCountByTypeId={data.benefitCountByTypeId}
        />
      )}
    </ContentStage>
  );
}
