/**
 * Workspace-scoped domain functions for card holders.
 *
 * Every function is `(ctx, input)`. workspace_id ALWAYS comes from ctx; no
 * input schema has a workspaceId field (zod strips unknown keys, and the
 * schemas are .strict() so a stray one is rejected loudly). Every query,
 * reads included, filters on ctx.workspaceId.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cardHolders, cards } from '@/db/schema';
import { NotFoundError, type Ctx } from '@/lib/context';
import { ConflictError, idOnly, mapConflicts, parse, trimmed, uuid } from './workspace-errors';

// ── holders ─────────────────────────────────────────────────────────────────

const holderCreate = z.strictObject({
  name: trimmed(100),
  email: z.union([z.email(), z.literal('')]).transform((s) => s || null).nullable().optional(),
});
const holderUpdate = z.strictObject({
  id: uuid,
  name: trimmed(100).optional(),
  email: z.union([z.email(), z.literal('')]).transform((s) => s || null).nullable().optional(),
  active: z.boolean().optional(),
});

export async function listHolders(ctx: Ctx) {
  return ctx.db
    .select()
    .from(cardHolders)
    .where(eq(cardHolders.workspaceId, ctx.workspaceId))
    .orderBy(asc(cardHolders.name));
}

export async function getHolder(ctx: Ctx, input: unknown) {
  const { id } = parse(idOnly, input);
  const [row] = await ctx.db
    .select()
    .from(cardHolders)
    .where(and(eq(cardHolders.workspaceId, ctx.workspaceId), eq(cardHolders.id, id)));
  if (!row) throw new NotFoundError('Holder not found');
  return row;
}

export async function createHolder(ctx: Ctx, input: unknown) {
  const v = parse(holderCreate, input);
  return mapConflicts('A holder with this name', async () => {
    const [row] = await ctx.db
      .insert(cardHolders)
      .values({ workspaceId: ctx.workspaceId, name: v.name, email: v.email ?? null })
      .returning();
    return row;
  });
}

export async function updateHolder(ctx: Ctx, input: unknown) {
  const { id, ...patch } = parse(holderUpdate, input);
  const set: Partial<typeof cardHolders.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.email !== undefined) set.email = patch.email;
  if (patch.active !== undefined) set.active = patch.active;
  if (Object.keys(set).length === 0) return getHolder(ctx, { id });
  return mapConflicts('A holder with this name', async () => {
    const [row] = await ctx.db
      .update(cardHolders)
      .set(set)
      .where(and(eq(cardHolders.workspaceId, ctx.workspaceId), eq(cardHolders.id, id)))
      .returning();
    if (!row) throw new NotFoundError('Holder not found');
    return row;
  });
}

/** Deletes only a holder with no cards; otherwise the user should deactivate. */
export async function deleteHolder(ctx: Ctx, input: unknown) {
  const { id } = parse(idOnly, input);
  const [, [{ n }]] = await Promise.all([
    getHolder(ctx, { id }),
    ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(cards)
      .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.holderId, id))),
  ]);
  if (n > 0) throw new ConflictError('Holder still has cards; deactivate the holder instead of deleting');
  await ctx.db
    .delete(cardHolders)
    .where(and(eq(cardHolders.workspaceId, ctx.workspaceId), eq(cardHolders.id, id)));
  return { id };
}
