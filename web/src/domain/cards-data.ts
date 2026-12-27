/**
 * Workspace-scoped domain functions for cards plus the read-only card-picker
 * over the shared catalog.
 *
 * Every function is `(ctx, input)`. workspace_id ALWAYS comes from ctx; no
 * input schema has a workspaceId field (zod strips unknown keys, and the
 * schemas are .strict() so a stray one is rejected loudly). Every query,
 * reads included, filters on ctx.workspaceId.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getOrSetCatalogCache } from '@/lib/catalog-cache';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
  reminderLog,
} from '@/db/tables';
import { NotFoundError, type Ctx } from '@/lib/context';
import {
  decryptPaymentDetails,
  encryptPaymentDetails,
  maskPaymentSummary,
} from '@/lib/card-payment-details';
import {
  ConflictError,
  ImmutableFieldError,
  ValidationError,
  idOnly,
  optText,
  parse,
  uuid,
} from './workspace-errors';
import { getHolder } from './holders';

const { cards, cardBenefitOverrides } = cardTables;
const { bankCardTypes, cardVariants } = catalogTables;
const {
  orderingQueueItems,
  orderingRuleCards,
  portalCardMappings,
  portalOrderAttempts,
} = automationTables;

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD').refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'invalid calendar date');

// ── shared catalog read (card picker) ───────────────────────────────────────

/** Active card variants, in portal order, for the first step of the card picker. */
export async function listCardVariants(ctx: Ctx) {
  return getOrSetCatalogCache(ctx.db, 'card_variants', async () =>
    ctx.db
      .select({ id: cardVariants.id, name: cardVariants.name })
      .from(cardVariants)
      .where(eq(cardVariants.active, true))
      .orderBy(asc(cardVariants.sortOrder), asc(cardVariants.name)),
  );
}

/**
 * All bank card types (hidden ones included, so existing cards still show their name;
 * callers filter on `active` for the picker). Global data.
 */
export async function listBankCardTypes(ctx: Ctx) {
  return getOrSetCatalogCache(ctx.db, 'bank_card_types', async () =>
    ctx.db
      .select({
        id: bankCardTypes.id,
        displayName: bankCardTypes.displayName,
        variantId: bankCardTypes.variantId,
        active: bankCardTypes.active,
        network: bankCardTypes.network,
        curationStatus: bankCardTypes.curationStatus,
      })
      .from(bankCardTypes)
      .orderBy(asc(bankCardTypes.displayName)),
  );
}

// ── cards ───────────────────────────────────────────────────────────────────

/** Optional nickname; empty/missing falls back to the bank card type name at write time. */
const cardNickname = optText(100);

async function resolveCardDisplayName(
  ctx: Ctx,
  bankCardTypeId: string,
  nickname: string | null | undefined,
): Promise<string> {
  const clean = nickname?.trim();
  if (clean) return clean;
  const types = await listBankCardTypes(ctx);
  const type = types.find((t) => t.id === bankCardTypeId);
  if (!type) throw new ValidationError('Unknown card type');
  return type.displayName;
}

const cardDigits = z.string().trim().regex(/^\d{4}$/, 'expected exactly 4 digits');

const paymentDetailsInput = z
  .object({
    version: z.literal(1).default(1),
    mode: z.enum(['full', 'saved_card']).default('full'),
    cardNumber: z.string().optional(),
    expiryMonth: z.string().optional(),
    expiryYear: z.string().optional(),
    cvv: z.string().optional(),
    nameOnCard: z.string().optional(),
  })
  .nullable()
  .optional();

const cardCreate = z.strictObject({
  holderId: uuid,
  bankCardTypeId: uuid,
  displayName: cardNickname,
  lastDigits: cardDigits.optional(),
  trackingFrom: dateStr.optional(),
  automationEnabled: z.boolean().optional(),
  paymentDetails: paymentDetailsInput,
});
const cardUpdate = z.strictObject({
  id: uuid,
  // Accepted only so we can reject a change with a clean error.
  bankCardTypeId: uuid.optional(),
  holderId: uuid.optional(),
  displayName: cardNickname,
  lastDigits: cardDigits.optional(),
  trackingFrom: dateStr.optional(),
  active: z.boolean().optional(),
  automationEnabled: z.boolean().optional(),
  inactiveFrom: dateStr.nullable().optional(),
  paymentDetails: paymentDetailsInput,
});
const cardList = z.strictObject({ holderId: uuid.optional() }).optional();

/** Lightweight card list for dropdowns/labels without decrypting payment details. */
export async function listCardLabels(ctx: Ctx, input?: unknown) {
  const f = parse(cardList, input);
  return ctx.db
    .select({
      id: cards.id,
      holderId: cards.holderId,
      bankCardTypeId: cards.bankCardTypeId,
      displayName: cards.displayName,
      lastDigits: cards.lastDigits,
      trackingFrom: cards.trackingFrom,
      active: cards.active,
    })
    .from(cards)
    .where(
      and(eq(cards.workspaceId, ctx.workspaceId), f?.holderId ? eq(cards.holderId, f.holderId) : undefined),
    )
    .orderBy(asc(cards.displayName));
}

export async function listCards(ctx: Ctx, input?: unknown) {
  const f = parse(cardList, input);
  const rows = await ctx.db
    .select()
    .from(cards)
    .where(
      and(eq(cards.workspaceId, ctx.workspaceId), f?.holderId ? eq(cards.holderId, f.holderId) : undefined),
    )
    .orderBy(asc(cards.displayName));

  return rows.map((r) => {
    const { paymentDetailsEncrypted, ...rest } = r;
    let paymentSummary = null;
    let paymentDetailsCorrupted = false;
    if (paymentDetailsEncrypted) {
      try {
        const decrypted = decryptPaymentDetails(paymentDetailsEncrypted, r.id);
        paymentSummary = maskPaymentSummary(decrypted);
      } catch (err) {
        console.error(`[listCards] Failed to decrypt payment details for card ${r.id} (••${r.lastDigits}):`, err instanceof Error ? err.message : String(err));
        paymentDetailsCorrupted = true;
      }
    }
    return {
      ...rest,
      paymentSummary,
      paymentDetailsCorrupted,
    };
  });
}

export async function getCard(ctx: Ctx, input: unknown) {
  const { id } = parse(idOnly, input);
  const [row] = await ctx.db
    .select()
    .from(cards)
    .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, id)));
  if (!row) throw new NotFoundError('Card not found');
  const { paymentDetailsEncrypted, ...rest } = row;
  let paymentSummary = null;
  let paymentDetailsCorrupted = false;
  if (paymentDetailsEncrypted) {
    try {
      const decrypted = decryptPaymentDetails(paymentDetailsEncrypted, row.id);
      paymentSummary = maskPaymentSummary(decrypted);
    } catch (err) {
      console.error(`[getCard] Failed to decrypt payment details for card ${row.id} (••${row.lastDigits}):`, err instanceof Error ? err.message : String(err));
      paymentDetailsCorrupted = true;
    }
  }
  return {
    ...rest,
    paymentSummary,
    paymentDetailsCorrupted,
  };
}

export async function createCard(ctx: Ctx, input: unknown) {
  const v = parse(cardCreate, input);
  const [, types] = await Promise.all([
    getHolder(ctx, { id: v.holderId }), // same-workspace check (DB composite FK is the backstop)
    listBankCardTypes(ctx),
  ]);
  const type = types.find((t) => t.id === v.bankCardTypeId);
  if (!type) throw new ValidationError('Unknown card type');
  if (type.active === false) throw new ValidationError('This card type is no longer available');
  const displayName = v.displayName?.trim() || type.displayName;

  let lastDigits = v.lastDigits;
  if (!lastDigits && v.paymentDetails?.cardNumber) {
    const cleanNum = v.paymentDetails.cardNumber.replace(/\D/g, '');
    if (cleanNum.length >= 4) {
      lastDigits = cleanNum.slice(-4);
    }
  }
  if (!lastDigits) {
    throw new ValidationError('Card digits required (last 4 digits)');
  }

  const cardId = crypto.randomUUID();
  let paymentDetailsEncrypted = null;
  if (v.paymentDetails) {
    paymentDetailsEncrypted = encryptPaymentDetails(
      {
        version: 1,
        mode: v.paymentDetails.mode ?? 'full',
        cardNumber: v.paymentDetails.cardNumber?.replace(/\s+/g, '') || undefined,
        expiryMonth: v.paymentDetails.expiryMonth?.trim() || undefined,
        expiryYear: v.paymentDetails.expiryYear?.trim() || undefined,
        cvv: v.paymentDetails.cvv?.trim() || undefined,
        nameOnCard: v.paymentDetails.nameOnCard?.trim() || undefined,
      },
      cardId,
    );
  }

  const [row] = await ctx.db
    .insert(cards)
    .values({
      id: cardId,
      workspaceId: ctx.workspaceId,
      holderId: v.holderId,
      bankCardTypeId: v.bankCardTypeId,
      displayName,
      lastDigits,
      trackingFrom: v.trackingFrom ?? ctx.today, // Asia/Kolkata today; backdating allowed
      automationEnabled: v.automationEnabled ?? true,
      paymentDetailsEncrypted,
    })
    .returning();
  return row;
}

export async function updateCard(ctx: Ctx, input: unknown) {
  const { id, bankCardTypeId, holderId, ...patch } = parse(cardUpdate, input);
  const existing = await getCard(ctx, { id });
  if (bankCardTypeId !== undefined && bankCardTypeId !== existing.bankCardTypeId) {
    throw new ImmutableFieldError('A card\'s card type cannot be changed once set; create a new card instead');
  }
  if (holderId !== undefined) await getHolder(ctx, { id: holderId });
  const set: Partial<typeof cards.$inferInsert> = {};
  if (holderId !== undefined) set.holderId = holderId;
  if (patch.displayName !== undefined) {
    set.displayName = await resolveCardDisplayName(ctx, existing.bankCardTypeId, patch.displayName);
  }
  if (patch.lastDigits !== undefined) set.lastDigits = patch.lastDigits;
  if (patch.trackingFrom !== undefined) set.trackingFrom = patch.trackingFrom;
  if (patch.automationEnabled !== undefined) set.automationEnabled = patch.automationEnabled;

  if (patch.paymentDetails !== undefined) {
    if (patch.paymentDetails) {
      set.paymentDetailsEncrypted = encryptPaymentDetails(
        {
          version: 1,
          mode: patch.paymentDetails.mode ?? 'full',
          cardNumber: patch.paymentDetails.cardNumber?.replace(/\s+/g, '') || undefined,
          expiryMonth: patch.paymentDetails.expiryMonth?.trim() || undefined,
          expiryYear: patch.paymentDetails.expiryYear?.trim() || undefined,
          cvv: patch.paymentDetails.cvv?.trim() || undefined,
          nameOnCard: patch.paymentDetails.nameOnCard?.trim() || undefined,
        },
        existing.id,
      );
      if (!patch.lastDigits && patch.paymentDetails.cardNumber) {
        const clean = patch.paymentDetails.cardNumber.replace(/\D/g, '');
        if (clean.length >= 4) {
          set.lastDigits = clean.slice(-4);
        }
      }
    } else {
      set.paymentDetailsEncrypted = null;
    }
  }

  let inactiveDateForPruning: string | null = null;
  if (patch.active !== undefined) {
    set.active = patch.active;
    if (patch.active === false) {
      const inactiveDate = patch.inactiveFrom ?? existing.inactiveFrom ?? ctx.today;
      set.inactiveFrom = inactiveDate;
      inactiveDateForPruning = inactiveDate;
    } else {
      set.inactiveFrom = null;
    }
  } else if (patch.inactiveFrom !== undefined && existing.active === false) {
    set.inactiveFrom = patch.inactiveFrom;
    if (patch.inactiveFrom) {
      inactiveDateForPruning = patch.inactiveFrom;
    }
  }

  if (Object.keys(set).length === 0) return existing;
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .update(cards)
      .set(set)
      .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, id)))
      .returning();
    if (!row) throw new NotFoundError('Card not found');

    if (inactiveDateForPruning) {
      await tx
        .delete(benefitInstances)
        .where(
          and(
            eq(benefitInstances.workspaceId, ctx.workspaceId),
            eq(benefitInstances.cardId, id),
            gte(benefitInstances.periodEnd, inactiveDateForPruning),
            isNull(benefitInstances.rupayBookingId),
            isNull(benefitInstances.codeEncrypted),
            inArray(benefitInstances.orderStatus, ['Not Ordered', 'Withdrawn', 'Skipped']),
          ),
        );
    }

    return row;
  });
}

/**
 * Deletes a card if and only if it has no benefits in any status other than 'Not Ordered'.
 * If the card has benefits in other statuses (or active order attempts), deletion is rejected.
 * When allowed, all un-ordered benefit instances, reminders, queue items, overrides,
 * and mappings for this card are cleaned up atomically.
 */
export async function deleteCard(ctx: Ctx, input: unknown) {
  const { id } = parse(idOnly, input);
  await getCard(ctx, { id });

  // 1. Check if the card has any benefit instances in any status other than 'Not Ordered'
  const [nonNotOrdered] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(benefitInstances)
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.cardId, id),
        or(
          ne(benefitInstances.orderStatus, 'Not Ordered'),
          isNotNull(benefitInstances.rupayBookingId),
        ),
      ),
    );
  if (nonNotOrdered && nonNotOrdered.n > 0) {
    throw new ConflictError('Card has benefits in a status other than Not Ordered; deactivate the card instead of deleting');
  }

  // 2. Check if there are any active automation order attempts in flight
  const [activeAttempt] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(portalOrderAttempts)
    .innerJoin(benefitInstances, eq(portalOrderAttempts.instanceId, benefitInstances.id))
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.cardId, id),
        inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'uncertain']),
      ),
    );
  if (activeAttempt && activeAttempt.n > 0) {
    throw new ConflictError('Card has an automated order in progress; please wait for it to complete before deleting');
  }

  // 3. Atomically delete all instances, overrides, mappings, and the card
  await ctx.db.transaction(async (tx) => {
    const instances = await tx
      .select({ id: benefitInstances.id })
      .from(benefitInstances)
      .where(
        and(
          eq(benefitInstances.workspaceId, ctx.workspaceId),
          eq(benefitInstances.cardId, id),
        ),
      );

    if (instances.length > 0) {
      const instanceIds = instances.map((r) => r.id);

      // Clean up reminder logs referencing these instances
      await tx
        .delete(reminderLog)
        .where(
          and(
            eq(reminderLog.workspaceId, ctx.workspaceId),
            inArray(reminderLog.instanceId, instanceIds),
          ),
        );

      // Clean up queue entries referencing these instances
      await tx
        .delete(orderingQueueItems)
        .where(
          and(
            eq(orderingQueueItems.workspaceId, ctx.workspaceId),
            inArray(orderingQueueItems.instanceId, instanceIds),
          ),
        );

      // Clean up any finished/failed portal order attempts referencing these instances
      await tx
        .delete(portalOrderAttempts)
        .where(
          and(
            eq(portalOrderAttempts.workspaceId, ctx.workspaceId),
            inArray(portalOrderAttempts.instanceId, instanceIds),
          ),
        );

      // Delete the un-ordered benefit instances
      await tx
        .delete(benefitInstances)
        .where(
          and(
            eq(benefitInstances.workspaceId, ctx.workspaceId),
            eq(benefitInstances.cardId, id),
          ),
        );
    }

    // Delete any card benefit overrides
    await tx
      .delete(cardBenefitOverrides)
      .where(
        and(
          eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
          eq(cardBenefitOverrides.cardId, id),
        ),
      );

    // Delete any portal card mappings
    await tx
      .delete(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          eq(portalCardMappings.cardId, id),
        ),
      );

    // Delete any ordering rule cards
    await tx
      .delete(orderingRuleCards)
      .where(eq(orderingRuleCards.cardId, id));

    // Delete the card itself
    await tx
      .delete(cards)
      .where(
        and(
          eq(cards.workspaceId, ctx.workspaceId),
          eq(cards.id, id),
        ),
      );
  });

  return { id };
}
