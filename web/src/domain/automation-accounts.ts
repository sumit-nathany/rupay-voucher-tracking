import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { automationTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { NotFoundError } from '@/lib/context';
import { encryptPortalCredentials, decryptPortalCredentials } from '@/lib/portal-credentials';
import { ValidationError, type PortalAccountView } from './automation-types';

const { orderingRules, portalAccounts, portalCardMappings } = automationTables;

export function listActivePortalAccountOptions(ctx: Ctx) {
  return ctx.db
    .select({ id: portalAccounts.id, label: portalAccounts.label })
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.active, true)))
    .orderBy(asc(portalAccounts.label));
}

export function listCardPortalAccountOptions(ctx: Ctx) {
  return ctx.db
    .select({
      id: portalAccounts.id,
      label: portalAccounts.label,
      phoneNumber: portalAccounts.phoneNumber,
      active: portalAccounts.active,
      status: portalAccounts.status,
    })
    .from(portalAccounts)
    .where(eq(portalAccounts.workspaceId, ctx.workspaceId))
    .orderBy(asc(portalAccounts.label));
}

export async function listPortalAccounts(ctx: Ctx): Promise<PortalAccountView[]> {
  const accounts = await ctx.db
    .select({
      id: portalAccounts.id,
      workspaceId: portalAccounts.workspaceId,
      label: portalAccounts.label,
      phoneNumber: portalAccounts.phoneNumber,
      active: portalAccounts.active,
      automationEnabled: portalAccounts.automationEnabled,
      status: portalAccounts.status,
      hasCredentials: sql<boolean>`${portalAccounts.credentialsEncrypted} IS NOT NULL`,
      lastConfirmedOrderAt: portalAccounts.lastConfirmedOrderAt,
      lastCheckedAt: portalAccounts.lastCheckedAt,
      statusDetailCode: portalAccounts.statusDetailCode,
      cooldownUntil: portalAccounts.cooldownUntil,
      createdAt: portalAccounts.createdAt,
      updatedAt: portalAccounts.updatedAt,
    })
    .from(portalAccounts)
    .where(eq(portalAccounts.workspaceId, ctx.workspaceId))
    .orderBy(asc(portalAccounts.label));

  if (accounts.length === 0) return [];

  const [mappings, rules] = await Promise.all([
    ctx.db
      .select({ portalAccountId: portalCardMappings.portalAccountId, count: sql<number>`count(*)::int` })
      .from(portalCardMappings)
      .where(eq(portalCardMappings.workspaceId, ctx.workspaceId))
      .groupBy(portalCardMappings.portalAccountId),
    ctx.db
      .select({ portalAccountId: orderingRules.portalAccountId, count: sql<number>`count(*)::int` })
      .from(orderingRules)
      .where(eq(orderingRules.workspaceId, ctx.workspaceId))
      .groupBy(orderingRules.portalAccountId),
  ]);

  const mappingsMap = new Map(mappings.map((m) => [m.portalAccountId, m.count]));
  const rulesMap = new Map(rules.map((r) => [r.portalAccountId, r.count]));

  return accounts.map((a) => ({
    id: a.id,
    workspaceId: a.workspaceId,
    label: a.label,
    phoneNumber: a.phoneNumber ?? null,
    active: a.active,
    automationEnabled: a.automationEnabled,
    status: a.status as PortalAccountView['status'],
    hasCredentials: Boolean(a.hasCredentials),
    lastConfirmedOrderAt: a.lastConfirmedOrderAt ? a.lastConfirmedOrderAt.toISOString() : null,
    lastCheckedAt: a.lastCheckedAt ? a.lastCheckedAt.toISOString() : null,
    statusDetailCode: a.statusDetailCode,
    cooldownUntil: a.cooldownUntil ? a.cooldownUntil.toISOString() : null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    mappingsCount: mappingsMap.get(a.id) ?? 0,
    rulesCount: rulesMap.get(a.id) ?? 0,
  }));
}

export async function createPortalAccount(
  ctx: Ctx,
  input: { label: string; phoneNumber?: string | null; credentials: { loginId: string; password: string; extra?: Record<string, string> } },
): Promise<PortalAccountView> {
  const label = input.label.trim();
  if (!label) throw new ValidationError('Label cannot be empty');

  // Verify label is unique in workspace
  const existingAccounts = await ctx.db
    .select()
    .from(portalAccounts)
    .where(eq(portalAccounts.workspaceId, ctx.workspaceId));

  const duplicateLabel = existingAccounts.find(
    (a) => a.label.trim().toLowerCase() === label.toLowerCase(),
  );
  if (duplicateLabel) {
    throw new ValidationError(`A RuPay account with label "${label}" already exists in this workspace`);
  }

  // Verify loginId is unique across existing accounts in workspace
  const targetLoginId = input.credentials.loginId.trim().toLowerCase();
  for (const existing of existingAccounts) {
    try {
      const creds = decryptPortalCredentials(existing.credentialsEncrypted, existing.id);
      if (creds.loginId.trim().toLowerCase() === targetLoginId) {
        throw new ValidationError(`A RuPay account with login ID "${input.credentials.loginId}" already exists in this workspace ("${existing.label}")`);
      }
    } catch (err) {
      if (err instanceof ValidationError) throw err;
    }
  }

  // Verify phone number is unique if provided
  if (input.phoneNumber?.trim()) {
    const targetPhone = input.phoneNumber.trim();
    const duplicatePhone = existingAccounts.find((a) => a.phoneNumber?.trim() === targetPhone);
    if (duplicatePhone) {
      throw new ValidationError(`A RuPay account with phone number "${targetPhone}" already exists in this workspace ("${duplicatePhone.label}")`);
    }
  }

  // Generate UUID in application so we can bind it to ciphertext AAD
  const accountId = crypto.randomUUID();
  const credentialsEncrypted = encryptPortalCredentials(
    { version: 1, loginId: input.credentials.loginId.trim(), password: input.credentials.password, extra: input.credentials.extra },
    accountId,
  );

  const [row] = await ctx.db
    .insert(portalAccounts)
    .values({
      id: accountId,
      workspaceId: ctx.workspaceId,
      label,
      phoneNumber: input.phoneNumber?.trim() || null,
      credentialsEncrypted,
      active: true,
      automationEnabled: true,
      status: 'connected',
    })
    .returning();

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    label: row.label,
    phoneNumber: row.phoneNumber,
    active: row.active,
    automationEnabled: row.automationEnabled,
    status: row.status as PortalAccountView['status'],
    hasCredentials: true,
    lastConfirmedOrderAt: null,
    lastCheckedAt: null,
    statusDetailCode: null,
    cooldownUntil: null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    mappingsCount: 0,
    rulesCount: 0,
  };
}

export async function updatePortalAccount(
  ctx: Ctx,
  input: {
    id: string;
    label?: string;
    phoneNumber?: string | null;
    active?: boolean;
    automationEnabled?: boolean;
    credentials?: { loginId: string; password: string; extra?: Record<string, string> };
  },
): Promise<PortalAccountView> {
  const [existing] = await ctx.db
    .select()
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.id)));

  if (!existing) throw new NotFoundError('Portal account not found');

  const otherAccounts = await ctx.db
    .select()
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), ne(portalAccounts.id, input.id)));

  const patch: Partial<typeof portalAccounts.$inferInsert> = { updatedAt: new Date() };

  if (input.active !== undefined) patch.active = input.active;
  if (input.automationEnabled !== undefined) patch.automationEnabled = input.automationEnabled;

  if (input.label !== undefined) {
    const l = input.label.trim();
    if (!l) throw new ValidationError('Label cannot be empty');
    const duplicateLabel = otherAccounts.find(
      (a) => a.label.trim().toLowerCase() === l.toLowerCase(),
    );
    if (duplicateLabel) {
      throw new ValidationError(`A RuPay account with label "${l}" already exists in this workspace`);
    }
    patch.label = l;
  }

  if (input.phoneNumber !== undefined) {
    const p = input.phoneNumber?.trim() || null;
    if (p) {
      const duplicatePhone = otherAccounts.find((a) => a.phoneNumber?.trim() === p);
      if (duplicatePhone) {
        throw new ValidationError(`A RuPay account with phone number "${p}" already exists in this workspace ("${duplicatePhone.label}")`);
      }
    }
    patch.phoneNumber = p;
  }

  if (input.credentials) {
    const targetLoginId = input.credentials.loginId.trim().toLowerCase();
    for (const other of otherAccounts) {
      try {
        const creds = decryptPortalCredentials(other.credentialsEncrypted, other.id);
        if (creds.loginId.trim().toLowerCase() === targetLoginId) {
          throw new ValidationError(`A RuPay account with login ID "${input.credentials.loginId}" already exists in this workspace ("${other.label}")`);
        }
      } catch (err) {
        if (err instanceof ValidationError) throw err;
      }
    }

    patch.credentialsEncrypted = encryptPortalCredentials(
      { version: 1, loginId: input.credentials.loginId.trim(), password: input.credentials.password, extra: input.credentials.extra },
      existing.id,
    );
    // If status was credentials_expired, challenge_required, needs_attention, or portal_changed, reset to connected
    if (
      existing.status === 'credentials_expired' ||
      existing.status === 'challenge_required' ||
      existing.status === 'needs_attention' ||
      existing.status === 'portal_changed'
    ) {
      patch.status = 'connected';
      patch.statusDetailCode = null;
    }
  }

  const [row] = await ctx.db
    .update(portalAccounts)
    .set(patch)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.id)))
    .returning();

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    label: row.label,
    phoneNumber: row.phoneNumber,
    active: row.active,
    automationEnabled: row.automationEnabled,
    status: row.status as PortalAccountView['status'],
    hasCredentials: true,
    lastConfirmedOrderAt: row.lastConfirmedOrderAt ? row.lastConfirmedOrderAt.toISOString() : null,
    lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    statusDetailCode: row.statusDetailCode,
    cooldownUntil: row.cooldownUntil ? row.cooldownUntil.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    mappingsCount: 0,
    rulesCount: 0,
  };
}

export async function setPortalAccountActive(ctx: Ctx, id: string, active: boolean): Promise<void> {
  await ctx.db
    .update(portalAccounts)
    .set({ active, updatedAt: new Date() })
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, id)));
}

export async function togglePortalAccountAutomation(ctx: Ctx, id: string, enabled: boolean): Promise<void> {
  const patch: Partial<typeof portalAccounts.$inferInsert> = {
    automationEnabled: enabled,
    status: enabled ? 'connected' : 'paused',
    updatedAt: new Date(),
  };
  if (enabled) {
    patch.statusDetailCode = null;
  }
  await ctx.db
    .update(portalAccounts)
    .set(patch)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, id)));
}

export async function pausePortalAccount(ctx: Ctx, id: string): Promise<void> {
  await togglePortalAccountAutomation(ctx, id, false);
}

export async function resumePortalAccount(ctx: Ctx, id: string): Promise<void> {
  await togglePortalAccountAutomation(ctx, id, true);
}

export async function deletePortalAccount(ctx: Ctx, id: string): Promise<void> {
  await ctx.db
    .delete(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, id)));
}
