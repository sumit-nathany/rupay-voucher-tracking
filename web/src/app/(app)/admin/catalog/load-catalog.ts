import { unstable_rethrow } from 'next/navigation';
import { listCatalogForAdminAction } from '@/actions/catalog-admin';
import { AuthzError } from '@/lib/context';
import { sanitizeErrorMessage } from '@/lib/safe-error';

export async function loadCatalogForPage() {
  try {
    return { data: await listCatalogForAdminAction(), denied: false as const, error: null };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof AuthzError) return { data: null, denied: true as const, error: null };
    console.error('[admin-catalog] load failed:', e);
    return {
      data: null,
      denied: false as const,
      error: sanitizeErrorMessage(e, 'Could not load the catalog.'),
    };
  }
}
