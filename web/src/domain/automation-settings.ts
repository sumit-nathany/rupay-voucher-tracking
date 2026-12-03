import { eq } from 'drizzle-orm';
import { automationSettings } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import type { AutomationSettingsView } from './automation-types';

export async function getAutomationSettings(ctx: Ctx): Promise<AutomationSettingsView> {
  const [row] = await ctx.db
    .select()
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, ctx.workspaceId));

  if (!row) {
    const [created] = await ctx.db
      .insert(automationSettings)
      .values({ workspaceId: ctx.workspaceId, enabled: false })
      .returning();
    return {
      enabled: created.enabled,
      whatsappPhoneNumber: created.whatsappPhoneNumber ?? null,
      telegramChatId: created.telegramChatId ?? null,
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  return {
    enabled: row.enabled,
    whatsappPhoneNumber: row.whatsappPhoneNumber ?? null,
    telegramChatId: row.telegramChatId ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function saveAutomationSettings(
  ctx: Ctx,
  input: { enabled?: boolean; whatsappPhoneNumber?: string | null; telegramChatId?: string | null },
): Promise<AutomationSettingsView> {
  const [existing] = await ctx.db
    .select()
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, ctx.workspaceId));

  const enabled = input.enabled !== undefined ? input.enabled : (existing?.enabled ?? false);
  const whatsappPhoneNumber =
    input.whatsappPhoneNumber !== undefined
      ? input.whatsappPhoneNumber?.trim() || null
      : (existing?.whatsappPhoneNumber ?? null);
  const telegramChatId =
    input.telegramChatId !== undefined
      ? input.telegramChatId?.trim() || null
      : (existing?.telegramChatId ?? null);

  const [row] = await ctx.db
    .insert(automationSettings)
    .values({
      workspaceId: ctx.workspaceId,
      enabled,
      whatsappPhoneNumber,
      telegramChatId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: automationSettings.workspaceId,
      set: { enabled, whatsappPhoneNumber, telegramChatId, updatedAt: new Date() },
    })
    .returning();

  return {
    enabled: row.enabled,
    whatsappPhoneNumber: row.whatsappPhoneNumber ?? null,
    telegramChatId: row.telegramChatId ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
