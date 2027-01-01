import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { CatalogAdminShell } from '@/components/admin/catalog-admin-shell';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { loadCatalogForPage } from './load-catalog';

export const dynamic = 'force-dynamic';

export default async function CatalogAdminPage() {
  const { data, requests, denied, error } = await loadCatalogForPage();
  if (denied) notFound();

  return (
    <ContentStage className="max-w-4xl space-y-4">
      <PageHeader
        eyebrow="System admin"
        title="Card catalog"
        description="Browse shared card types, benefits, and curation requests."
        actions={
          data ? (
            <Button asChild size="sm">
              <Link href="/admin/catalog/edit">
                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit catalog
              </Link>
            </Button>
          ) : undefined
        }
      />
      {error || !data ? (
        <ErrorPanel message={error ?? 'Could not load the catalog.'} />
      ) : (
        <CatalogAdminShell mode="view" data={data} requests={requests} />
      )}
    </ContentStage>
  );
}
