import { unstable_rethrow } from 'next/navigation';
import { listCatalogForAdminAction } from '@/actions/catalog-admin';
import { listPendingCatalogRequestsForAdminAction } from '@/actions/catalog-requests';
import { AuthzError } from '@/lib/context';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export async function loadCatalogForPage() {
  try {
    const [catalog, requests] = await Promise.all([
      listCatalogForAdminAction(),
      listPendingCatalogRequestsForAdminAction(),
    ]);
    return { data: catalog, requests, denied: false as const, error: null };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof AuthzError) return { data: null, requests: [], denied: true as const, error: null };
    console.error('[admin-catalog] load failed:', e);
    return {
      data: null,
      requests: [],
      denied: false as const,
      error: sanitizeErrorMessage(e, 'Could not load the catalog.'),
    };
  }
}
