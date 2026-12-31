import { createClient } from '@supabase/supabase-js';
import { and, eq } from 'drizzle-orm';
import type { Database } from '@/lib/context';
import { workspaceMembers } from '@/db/tables';

/**
 * Resolves the contact email address(es) for a workspace's admin member(s)
 * via Supabase Auth Admin API (requires SUPABASE_SERVICE_ROLE_KEY).
 * Never logs email addresses.
 */
export async function getWorkspaceAdminEmails(
  db: Database,
  workspaceId: string,
): Promise<string[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    return [];
  }

  const members = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.role, 'admin'),
      ),
    );

  if (members.length === 0) {
    return [];
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const emails = new Set<string>();
  for (const member of members) {
    try {
      const { data, error } = await admin.auth.admin.getUserById(member.userId);
      if (!error && data?.user?.email) {
        emails.add(data.user.email.trim().toLowerCase());
      }
    } catch {
      // Skip individual lookup failures; caller handles empty list safely.
    }
  }

  return Array.from(emails);
}
