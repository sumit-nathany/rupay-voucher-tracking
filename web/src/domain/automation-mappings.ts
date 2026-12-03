import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { automationTables, bankCardTypes, cardTables } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { NotFoundError } from '@/lib/context';
import {
  decryptPaymentDetails,
  encryptPaymentDetails,
  maskPaymentSummary,
  isValidPaymentDetails,
  tryDecryptValidPaymentDetails,
  type PaymentDetails,
} from '@/lib/card-payment-details';
import { ValidationError, type PortalCardMappingView } from './automation-types';

const { portalAccounts, portalCardMappings } = automationTables;
const { cardHolders, cards } = cardTables;

export async function listPortalCardMappings(ctx: Ctx, portalAccountId?: string): Promise<PortalCardMappingView[]> {
  const query = ctx.db
    .select({
      id: portalCardMappings.id,
      workspaceId: portalCardMappings.workspaceId,
      portalAccountId: portalCardMappings.portalAccountId,
      cardId: portalCardMappings.cardId,
      cardName: bankCardTypes.displayName,
      holderName: cardHolders.name,
      last4: cards.lastDigits,
      mappingPaymentDetailsEncrypted: portalCardMappings.paymentDetailsEncrypted,
      cardPaymentDetailsEncrypted: cards.paymentDetailsEncrypted,
      portalCardId: portalCardMappings.portalCardId,
      portalCardbinId: portalCardMappings.portalCardbinId,
      portalCardLabel: portalCardMappings.portalCardLabel,
      active: portalCardMappings.active,
      createdAt: portalCardMappings.createdAt,
      updatedAt: portalCardMappings.updatedAt,
    })
    .from(portalCardMappings)
    .innerJoin(cards, eq(portalCardMappings.cardId, cards.id))
    .innerJoin(bankCardTypes, eq(cards.bankCardTypeId, bankCardTypes.id))
    .innerJoin(cardHolders, eq(cards.holderId, cardHolders.id))
    .where(
      and(
        eq(portalCardMappings.workspaceId, ctx.workspaceId),
        portalAccountId ? eq(portalCardMappings.portalAccountId, portalAccountId) : undefined,
      ),
    )
    .orderBy(asc(bankCardTypes.displayName));

  const rows = await query;
  return rows.map((r) => {
    const resolved = tryDecryptValidPaymentDetails(
      r.cardPaymentDetailsEncrypted,
      r.cardId,
      r.mappingPaymentDetailsEncrypted,
      r.id,
    );
    const paymentDetails = resolved
      ? maskPaymentSummary(resolved.details)
      : (() => {
          // Preserve partial summary if stored details are partially populated
          if (r.cardPaymentDetailsEncrypted) {
            try {
              return maskPaymentSummary(decryptPaymentDetails(r.cardPaymentDetailsEncrypted, r.cardId));
            } catch {}
          }
          if (r.mappingPaymentDetailsEncrypted) {
            try {
              return maskPaymentSummary(decryptPaymentDetails(r.mappingPaymentDetailsEncrypted, r.id));
            } catch {}
          }
          return null;
        })();
    return {
      id: r.id,
      workspaceId: r.workspaceId,
      portalAccountId: r.portalAccountId,
      cardId: r.cardId,
      cardName: r.cardName,
      holderName: r.holderName,
      last4: r.last4,
      portalCardId: r.portalCardId,
      portalCardbinId: r.portalCardbinId,
      portalCardLabel: r.portalCardLabel,
      paymentDetails,
      active: r.active,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

export async function savePortalCardMapping(
  ctx: Ctx,
  input: {
    id?: string;
    portalAccountId: string;
    cardId: string;
    portalCardId?: string | null;
    portalCardbinId?: string | null;
    portalCardLabel?: string | null;
    paymentDetails?: PaymentDetails | null;
    active?: boolean;
  },
): Promise<void> {
  const [[c], [acc]] = await Promise.all([
    ctx.db
      .select()
      .from(cards)
      .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, input.cardId))),
    ctx.db
      .select()
      .from(portalAccounts)
      .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.portalAccountId))),
  ]);
  if (!c) throw new NotFoundError('Card not found in workspace');
  if (!acc) throw new NotFoundError('Portal account not found');
  if (!acc.active) throw new ValidationError('Cannot map cards to an inactive RuPay account');

  let validDecryptedDetails: PaymentDetails | null = null;
  if (input.paymentDetails && isValidPaymentDetails(input.paymentDetails)) {
    validDecryptedDetails = input.paymentDetails;
  } else {
    validDecryptedDetails =
      tryDecryptValidPaymentDetails(c.paymentDetailsEncrypted, input.cardId)?.details ?? null;
  }

  if (!validDecryptedDetails) {
    throw new ValidationError(
      'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on the card before assigning it to a portal account. Please add payment details under Cards.',
    );
  }

  const targetMappingId = input.id ?? crypto.randomUUID();
  const paymentDetailsEncrypted = encryptPaymentDetails(validDecryptedDetails, targetMappingId);

  await ctx.db.transaction(async (tx) => {
    if (input.id) {
      await tx
        .update(portalCardMappings)
        .set({
          portalAccountId: input.portalAccountId,
          cardId: input.cardId,
          portalCardId: input.portalCardId ?? null,
          portalCardbinId: input.portalCardbinId ?? null,
          portalCardLabel: input.portalCardLabel ?? null,
          paymentDetailsEncrypted,
          active: input.active ?? true,
          updatedAt: new Date(),
        })
        .where(and(eq(portalCardMappings.workspaceId, ctx.workspaceId), eq(portalCardMappings.id, input.id)));
    } else {
      await tx
        .insert(portalCardMappings)
        .values({
          id: targetMappingId,
          workspaceId: ctx.workspaceId,
          portalAccountId: input.portalAccountId,
          cardId: input.cardId,
          portalCardId: input.portalCardId ?? null,
          portalCardbinId: input.portalCardbinId ?? null,
          portalCardLabel: input.portalCardLabel ?? null,
          paymentDetailsEncrypted,
          active: input.active ?? true,
        })
        .onConflictDoUpdate({
          target: [portalCardMappings.portalAccountId, portalCardMappings.cardId],
          set: {
            portalCardId: input.portalCardId ?? null,
            portalCardbinId: input.portalCardbinId ?? null,
            portalCardLabel: input.portalCardLabel ?? null,
            paymentDetailsEncrypted,
            active: input.active ?? true,
            updatedAt: new Date(),
          },
        });
    }

    if (input.paymentDetails) {
      const otherMappings = await tx
        .select({ id: portalCardMappings.id })
        .from(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            eq(portalCardMappings.cardId, input.cardId),
            ne(portalCardMappings.id, targetMappingId),
          ),
        );

      await Promise.all(
        otherMappings.map((om) =>
          tx
            .update(portalCardMappings)
            .set({
              paymentDetailsEncrypted: encryptPaymentDetails(input.paymentDetails!, om.id),
              updatedAt: new Date(),
            })
            .where(eq(portalCardMappings.id, om.id)),
        ),
      );
    }

    if (input.paymentDetails !== undefined) {
      const cardEncrypted = input.paymentDetails
        ? encryptPaymentDetails(input.paymentDetails, input.cardId)
        : null;
      await tx
        .update(cards)
        .set({ paymentDetailsEncrypted: cardEncrypted })
        .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, input.cardId)));
    }
  });
}

export async function deletePortalCardMapping(ctx: Ctx, id: string): Promise<void> {
  await ctx.db
    .delete(portalCardMappings)
    .where(and(eq(portalCardMappings.workspaceId, ctx.workspaceId), eq(portalCardMappings.id, id)));
}

export async function setCardPortalAccounts(
  ctx: Ctx,
  input: {
    cardId: string;
    portalAccountIds: string[];
  },
): Promise<void> {
  const { cardId, portalAccountIds } = input;

  // Verify card belongs to workspace
  const [c] = await ctx.db
    .select({
      id: cards.id,
      paymentDetailsEncrypted: cards.paymentDetailsEncrypted,
    })
    .from(cards)
    .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, cardId)));
  if (!c) throw new NotFoundError('Card not found in workspace');

  if (portalAccountIds.length === 0) {
    await ctx.db
      .delete(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          eq(portalCardMappings.cardId, cardId),
        ),
      );
    return;
  }

  const [accs, existingMappings] = await Promise.all([
    ctx.db
      .select({ id: portalAccounts.id, active: portalAccounts.active })
      .from(portalAccounts)
      .where(
        and(
          eq(portalAccounts.workspaceId, ctx.workspaceId),
          inArray(portalAccounts.id, portalAccountIds),
        ),
      ),
    ctx.db
      .select()
      .from(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          eq(portalCardMappings.cardId, cardId),
        ),
      ),
  ]);
  if (accs.length !== portalAccountIds.length) {
    throw new NotFoundError('One or more portal accounts not found in workspace');
  }

  const existingAccountIds = new Set(existingMappings.map((m) => m.portalAccountId));
  const toAdd = portalAccountIds.filter((accId) => !existingAccountIds.has(accId));

  const accMap = new Map(accs.map((a) => [a.id, a]));
  for (const accId of toAdd) {
    if (!accMap.get(accId)?.active) {
      throw new ValidationError('Cannot assign card to an inactive RuPay account');
    }
  }

  let validDecryptedDetails =
    tryDecryptValidPaymentDetails(c.paymentDetailsEncrypted, cardId)?.details ?? null;
  let backfillCard = false;

  if (!validDecryptedDetails) {
    for (const em of existingMappings) {
      const resolved = tryDecryptValidPaymentDetails(null, cardId, em.paymentDetailsEncrypted, em.id);
      if (resolved) {
        validDecryptedDetails = resolved.details;
        backfillCard = true;
        break;
      }
    }
  }

  if (!validDecryptedDetails) {
    throw new ValidationError(
      'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on the card before assigning it to a portal account. Please add payment details under Cards.',
    );
  }

  const desiredAccountIds = new Set(portalAccountIds);
  const toDeleteIds = existingMappings
    .filter((m) => !desiredAccountIds.has(m.portalAccountId))
    .map((m) => m.id);

  await ctx.db.transaction(async (tx) => {
    if (backfillCard) {
      await tx
        .update(cards)
        .set({ paymentDetailsEncrypted: encryptPaymentDetails(validDecryptedDetails!, cardId) })
        .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, cardId)));
    }

    if (toDeleteIds.length > 0) {
      await tx
        .delete(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            inArray(portalCardMappings.id, toDeleteIds),
          ),
        );
    }

    if (toAdd.length > 0) {
      await tx.insert(portalCardMappings).values(
        toAdd.map((accId) => {
          const mappingId = crypto.randomUUID();
          return {
            id: mappingId,
            workspaceId: ctx.workspaceId,
            portalAccountId: accId,
            cardId,
            paymentDetailsEncrypted: encryptPaymentDetails(validDecryptedDetails!, mappingId),
            active: true,
          };
        }),
      );
    }
  });
}

export async function setPortalAccountCards(
  ctx: Ctx,
  input: {
    portalAccountId: string;
    cardIds: string[];
  },
): Promise<void> {
  const { portalAccountId, cardIds } = input;

  const [[acc], existingMappings] = await Promise.all([
    ctx.db
      .select({ id: portalAccounts.id, active: portalAccounts.active })
      .from(portalAccounts)
      .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, portalAccountId))),
    ctx.db
      .select()
      .from(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          eq(portalCardMappings.portalAccountId, portalAccountId),
        ),
      ),
  ]);
  if (!acc) throw new NotFoundError('Portal account not found in workspace');

  if (cardIds.length === 0) {
    await ctx.db
      .delete(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          eq(portalCardMappings.portalAccountId, portalAccountId),
        ),
      );
    return;
  }

  const existingCardIds = new Set(existingMappings.map((m) => m.cardId));
  const toAdd = cardIds.filter((cid) => !existingCardIds.has(cid));

  if (toAdd.length > 0 && !acc.active) {
    throw new ValidationError('Cannot map cards to an inactive RuPay account');
  }

  const targetCards = await ctx.db
    .select({
      id: cards.id,
      paymentDetailsEncrypted: cards.paymentDetailsEncrypted,
    })
    .from(cards)
    .where(
      and(
        eq(cards.workspaceId, ctx.workspaceId),
        inArray(cards.id, cardIds),
      ),
    );
  if (targetCards.length !== cardIds.length) {
    throw new NotFoundError('One or more cards not found in workspace');
  }

  const cardMap = new Map<string, PaymentDetails>();
  const cardsMissingDirect: string[] = [];

  for (const c of targetCards) {
    const resolved = tryDecryptValidPaymentDetails(c.paymentDetailsEncrypted, c.id);
    if (resolved) {
      cardMap.set(c.id, resolved.details);
    } else {
      cardsMissingDirect.push(c.id);
    }
  }

  const cardsToBackfill = new Map<string, PaymentDetails>();
  if (cardsMissingDirect.length > 0) {
    const fallbackMappings = await ctx.db
      .select({
        id: portalCardMappings.id,
        cardId: portalCardMappings.cardId,
        paymentDetailsEncrypted: portalCardMappings.paymentDetailsEncrypted,
      })
      .from(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          inArray(portalCardMappings.cardId, cardsMissingDirect),
        ),
      );

    for (const em of fallbackMappings) {
      if (cardMap.has(em.cardId)) continue;
      const resolved = tryDecryptValidPaymentDetails(null, em.cardId, em.paymentDetailsEncrypted, em.id);
      if (resolved) {
        cardMap.set(em.cardId, resolved.details);
        cardsToBackfill.set(em.cardId, resolved.details);
      }
    }
  }

  for (const cid of cardIds) {
    if (!cardMap.has(cid)) {
      throw new ValidationError(
        'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on all cards before assigning them to a portal account. Please add payment details under Cards.',
      );
    }
  }

  const desiredCardIds = new Set(cardIds);
  const toDeleteIds = existingMappings
    .filter((m) => !desiredCardIds.has(m.cardId))
    .map((m) => m.id);

  await ctx.db.transaction(async (tx) => {
    if (cardsToBackfill.size > 0) {
      await Promise.all(
        Array.from(cardsToBackfill.entries()).map(([cid, details]) =>
          tx
            .update(cards)
            .set({ paymentDetailsEncrypted: encryptPaymentDetails(details, cid) })
            .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, cid))),
        ),
      );
    }

    if (toDeleteIds.length > 0) {
      await tx
        .delete(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            inArray(portalCardMappings.id, toDeleteIds),
          ),
        );
    }

    if (toAdd.length > 0) {
      await tx.insert(portalCardMappings).values(
        toAdd.map((cid) => {
          const validDetails = cardMap.get(cid)!;
          const mappingId = crypto.randomUUID();
          return {
            id: mappingId,
            workspaceId: ctx.workspaceId,
            portalAccountId,
            cardId: cid,
            paymentDetailsEncrypted: encryptPaymentDetails(validDetails, mappingId),
            active: true,
          };
        }),
      );
    }
  });
}
