import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  cardHolders,
  catalogTables,
  workspaces,
} from '@/db/tables';
import { NotFoundError, type Ctx } from '@/lib/context';
import { assertSystemAdmin, CatalogRuleError } from './catalog-admin';
import { ValidationError } from './workspace-data';
import { invalidateCatalogCache } from '@/lib/catalog-cache';

const { bankCardTypes, cardVariants, catalogCardTypeRequests } = catalogTables;

const uuid = z.string().uuid();

const createRequestInput = z
  .object({
    bankName: z.string().trim().min(1).max(120),
    cardName: z.string().trim().min(1).max(150),
    lastFour: z
      .string()
      .trim()
      .regex(/^\d{4}$/, 'Last 4 digits must be 4 digits')
      .optional()
      .or(z.literal('')),
    note: z.string().trim().max(500).optional(),
    holderId: uuid.optional(),
  })
  .strict();

const approveRequestInput = z
  .object({
    requestId: uuid,
    variantId: uuid,
    displayName: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

const rejectRequestInput = z
  .object({
    requestId: uuid,
  })
  .strict();

export interface CatalogCardTypeRequestView {
  id: string;
  bankName: string;
  cardName: string;
  lastFour: string | null;
  note: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdCatalogTypeId: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  workspaceName?: string;
}

export async function createCatalogCardTypeRequest(
  ctx: Ctx,
  input: z.input<typeof createRequestInput>,
): Promise<CatalogCardTypeRequestView> {
  const parsed = createRequestInput.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const p = parsed.data;

  if (p.holderId) {
    const [holder] = await ctx.db
      .select({ id: cardHolders.id })
      .from(cardHolders)
      .where(and(eq(cardHolders.id, p.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!holder) throw new NotFoundError('Card holder not found');
  }

  const [row] = await ctx.db
    .insert(catalogCardTypeRequests)
    .values({
      workspaceId: ctx.workspaceId,
      holderId: p.holderId ?? null,
      bankName: p.bankName,
      cardName: p.cardName,
      lastFour: p.lastFour ? p.lastFour : null,
      note: p.note || null,
      status: 'pending',
    })
    .returning();

  return {
    id: row.id,
    bankName: row.bankName,
    cardName: row.cardName,
    lastFour: row.lastFour,
    note: row.note,
    status: row.status as CatalogCardTypeRequestView['status'],
    createdCatalogTypeId: row.createdCatalogTypeId,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  };
}

export async function listWorkspaceCatalogRequests(
  ctx: Ctx,
): Promise<CatalogCardTypeRequestView[]> {
  const rows = await ctx.db
    .select()
    .from(catalogCardTypeRequests)
    .where(eq(catalogCardTypeRequests.workspaceId, ctx.workspaceId))
    .orderBy(desc(catalogCardTypeRequests.createdAt));

  return rows.map((row) => ({
    id: row.id,
    bankName: row.bankName,
    cardName: row.cardName,
    lastFour: row.lastFour,
    note: row.note,
    status: row.status as CatalogCardTypeRequestView['status'],
    createdCatalogTypeId: row.createdCatalogTypeId,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  }));
}

export async function listPendingCatalogRequestsForAdmin(
  ctx: Ctx,
): Promise<CatalogCardTypeRequestView[]> {
  await assertSystemAdmin(ctx);
  const rows = await ctx.db
    .select({
      req: catalogCardTypeRequests,
      workspaceName: workspaces.name,
    })
    .from(catalogCardTypeRequests)
    .innerJoin(workspaces, eq(workspaces.id, catalogCardTypeRequests.workspaceId))
    .where(eq(catalogCardTypeRequests.status, 'pending'))
    .orderBy(desc(catalogCardTypeRequests.createdAt));

  return rows.map(({ req, workspaceName }) => ({
    id: req.id,
    bankName: req.bankName,
    cardName: req.cardName,
    lastFour: req.lastFour,
    note: req.note,
    status: req.status as CatalogCardTypeRequestView['status'],
    createdCatalogTypeId: req.createdCatalogTypeId,
    createdAt: req.createdAt,
    resolvedAt: req.resolvedAt,
    workspaceName,
  }));
}

export async function approveCatalogCardTypeRequest(
  ctx: Ctx,
  input: z.input<typeof approveRequestInput>,
): Promise<{ requestId: string; bankCardTypeId: string; displayName: string }> {
  await assertSystemAdmin(ctx);
  const parsed = approveRequestInput.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const p = parsed.data;

  const approved = await ctx.db.transaction(async (tx) => {
    const [req] = await tx
      .select()
      .from(catalogCardTypeRequests)
      .where(eq(catalogCardTypeRequests.id, p.requestId))
      .limit(1);
    if (!req) throw new NotFoundError('Catalog request not found');
    if (req.status !== 'pending') {
      throw new CatalogRuleError('Request has already been resolved');
    }

    const [variant] = await tx
      .select({ id: cardVariants.id })
      .from(cardVariants)
      .where(eq(cardVariants.id, p.variantId))
      .limit(1);
    if (!variant) throw new NotFoundError('Card variant not found');

    const combinedDefault = req.cardName.toLowerCase().startsWith(req.bankName.toLowerCase())
      ? req.cardName
      : `${req.bankName} ${req.cardName}`;
    const displayName = (p.displayName || combinedDefault).slice(0, 200);

    const [existingType] = await tx
      .select({ id: bankCardTypes.id })
      .from(bankCardTypes)
      .where(and(eq(bankCardTypes.variantId, variant.id), eq(bankCardTypes.displayName, displayName)))
      .limit(1);
    if (existingType) {
      throw new CatalogRuleError(`Card type "${displayName}" already exists in this variant`);
    }

    const [createdType] = await tx
      .insert(bankCardTypes)
      .values({
        variantId: variant.id,
        displayName,
        active: true,
        curationStatus: 'uncurated',
      })
      .returning({ id: bankCardTypes.id, displayName: bankCardTypes.displayName });

    await tx
      .update(catalogCardTypeRequests)
      .set({
        status: 'approved',
        createdCatalogTypeId: createdType.id,
        resolvedAt: new Date(),
        resolvedByUserId: ctx.userId,
      })
      .where(eq(catalogCardTypeRequests.id, req.id));

    return {
      requestId: req.id,
      bankCardTypeId: createdType.id,
      displayName: createdType.displayName,
    };
  });

  invalidateCatalogCache(ctx.db);
  return approved;
}

export async function rejectCatalogCardTypeRequest(
  ctx: Ctx,
  input: z.input<typeof rejectRequestInput>,
): Promise<void> {
  await assertSystemAdmin(ctx);
  const p = rejectRequestInput.parse(input);
  const updated = await ctx.db
    .update(catalogCardTypeRequests)
    .set({
      status: 'rejected',
      resolvedAt: new Date(),
      resolvedByUserId: ctx.userId,
    })
    .where(
      and(
        eq(catalogCardTypeRequests.id, p.requestId),
        eq(catalogCardTypeRequests.status, 'pending'),
      ),
    )
    .returning({ id: catalogCardTypeRequests.id });
  if (updated.length === 0) throw new NotFoundError('Pending catalog request not found');
}
