import { and, eq, inArray, ne, sql, desc, asc } from 'drizzle-orm';
import {
  automationSettings,
  portalAccounts,
  portalCardMappings,
  orderingRules,
  orderingRuleCards,
  orderingRuleBenefits,
  orderingRuleOptionDefaults,
  portalOrderAttempts,
  cards,
  cardHolders,
  benefitInstances,
  benefitCatalogVersions,
  bankCardTypes,
} from '@/db/schema';
import type { Ctx } from '@/lib/context';
import { NotFoundError } from '@/lib/context';
import { encryptPortalCredentials, decryptPortalCredentials } from '@/lib/portal-credentials';
import {
  decryptPaymentDetails,
  encryptPaymentDetails,
  maskPaymentSummary,
  isValidPaymentDetails,
  tryDecryptValidPaymentDetails,
  type PaymentDetails,
} from '@/lib/card-payment-details';

export class ValidationError extends Error {}

// ── Types and Views ──────────────────────────────────────────────────────────

export interface PortalAccountView {
  id: string;
  workspaceId: string;
  label: string;
  phoneNumber: string | null;
  active: boolean;
  automationEnabled: boolean;
  status: 'connected' | 'paused' | 'credentials_expired' | 'challenge_required' | 'portal_changed' | 'needs_attention';
  hasCredentials: boolean;
  lastConfirmedOrderAt: string | null;
  lastCheckedAt: string | null;
  statusDetailCode: string | null;
  cooldownUntil: string | null;
  createdAt: string;
  updatedAt: string;
  mappingsCount: number;
  rulesCount: number;
}

export {
  PORTAL_STATUS_EXPLANATIONS,
  PORTAL_STATUS_RESOLUTIONS,
  getPortalStatusExplanation,
  getPortalStatusResolution,
} from '@/lib/portal-status';


export interface PortalCardMappingView {
  id: string;
  workspaceId: string;
  portalAccountId: string;
  cardId: string;
  cardName: string;
  holderName: string;
  last4: string | null;
  portalCardId: string | null;
  portalCardbinId: string | null;
  portalCardLabel: string | null;
  paymentDetails: {
    mode: 'full' | 'saved_card';
    maskedCardNumber: string | null;
    expirySummary: string | null;
    hasCvv: boolean;
    nameOnCard: string | null;
  } | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderingRuleView {
  id: string;
  workspaceId: string;
  portalAccountId: string;
  name: string;
  enabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
  cardIds: string[];
  benefitIds: string[];
  optionDefaults: Array<{ benefitId: string; optionId: string }>;
}

export interface AttemptView {
  id: string;
  workspaceId: string;
  portalAccountId: string;
  portalAccountLabel: string;
  ruleId: string | null;
  ruleName: string | null;
  instanceId: string;
  benefitType: string;
  benefitProvider: string | null;
  exactBenefit: string;
  cardName: string;
  cardLast4: string;
  holderName: string;
  state: 'reserved' | 'submitting' | 'confirmed' | 'failed_pre_submit' | 'uncertain' | 'resolved_no_order' | 'cancelled';
  reservedAt: string;
  submissionStartedAt: string | null;
  finishedAt: string | null;
  bookingReference: string | null;
  failureCode: string | null;
}

export interface CandidateNomination {
  candidate: {
    instanceId: string;
    cardId: string;
    benefitId: string;
    orderDeadline: string;
    chosenOptionId: string | null;
    portalCardId: string | null;
    portalCardbinId: string | null;
    ruleId: string | null;
    rulePriority: number;
    portalAccountId: string;
  };
}

// ── Settings ────────────────────────────────────────────────────────────────

export interface AutomationSettingsView {
  enabled: boolean;
  whatsappPhoneNumber: string | null;
  telegramChatId: string | null;
  updatedAt: string;
}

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

// ── Portal Accounts ─────────────────────────────────────────────────────────

export async function listPortalAccounts(ctx: Ctx): Promise<PortalAccountView[]> {
  const accounts = await ctx.db
    .select()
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
    hasCredentials: Boolean(a.credentialsEncrypted),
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

// ── Card Mappings ───────────────────────────────────────────────────────────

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


// ── Ordering Rules ──────────────────────────────────────────────────────────

export async function listOrderingRules(ctx: Ctx, portalAccountId?: string): Promise<OrderingRuleView[]> {
  const rules = await ctx.db
    .select()
    .from(orderingRules)
    .where(
      and(
        eq(orderingRules.workspaceId, ctx.workspaceId),
        portalAccountId ? eq(orderingRules.portalAccountId, portalAccountId) : undefined,
      ),
    )
    .orderBy(asc(orderingRules.priority), asc(orderingRules.createdAt));

  if (rules.length === 0) return [];

  const ruleIds = rules.map((r) => r.id);

  const [ruleCards, ruleBenefits, ruleOptions] = await Promise.all([
    ctx.db.select().from(orderingRuleCards).where(inArray(orderingRuleCards.ruleId, ruleIds)),
    ctx.db.select().from(orderingRuleBenefits).where(inArray(orderingRuleBenefits.ruleId, ruleIds)),
    ctx.db.select().from(orderingRuleOptionDefaults).where(inArray(orderingRuleOptionDefaults.ruleId, ruleIds)),
  ]);

  const cardsByRule = new Map<string, string[]>();
  for (const rc of ruleCards) {
    const list = cardsByRule.get(rc.ruleId) ?? [];
    list.push(rc.cardId);
    cardsByRule.set(rc.ruleId, list);
  }

  const benefitsByRule = new Map<string, string[]>();
  for (const rb of ruleBenefits) {
    const list = benefitsByRule.get(rb.ruleId) ?? [];
    list.push(rb.benefitId);
    benefitsByRule.set(rb.ruleId, list);
  }

  const optionsByRule = new Map<string, Array<{ benefitId: string; optionId: string }>>();
  for (const ro of ruleOptions) {
    const list = optionsByRule.get(ro.ruleId) ?? [];
    list.push({ benefitId: ro.benefitId, optionId: ro.optionId });
    optionsByRule.set(ro.ruleId, list);
  }

  return rules.map((r) => ({
    id: r.id,
    workspaceId: r.workspaceId,
    portalAccountId: r.portalAccountId,
    name: r.name,
    enabled: r.enabled,
    priority: r.priority,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    cardIds: cardsByRule.get(r.id) ?? [],
    benefitIds: benefitsByRule.get(r.id) ?? [],
    optionDefaults: optionsByRule.get(r.id) ?? [],
  }));
}

export async function createOrderingRule(
  ctx: Ctx,
  input: {
    portalAccountId: string;
    name: string;
    enabled?: boolean;
    priority?: number;
    cardIds?: string[];
    benefitIds?: string[];
    optionDefaults?: Array<{ benefitId: string; optionId: string }>;
  },
): Promise<OrderingRuleView> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('Rule name cannot be empty');

  // Verify portal account belongs to workspace
  const [acc] = await ctx.db
    .select()
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.portalAccountId)));
  if (!acc) throw new NotFoundError('Portal account not found');
  if (!acc.active) throw new ValidationError('Cannot map cards to an inactive RuPay account');

  const rule = await ctx.db.transaction(async (tx) => {
    const [created] = await tx
      .insert(orderingRules)
      .values({
        workspaceId: ctx.workspaceId,
        portalAccountId: input.portalAccountId,
        name,
        enabled: input.enabled ?? true,
        priority: input.priority ?? 10,
      })
      .returning();

    await Promise.all([
      input.cardIds && input.cardIds.length > 0
        ? tx.insert(orderingRuleCards).values(input.cardIds.map((cid) => ({ ruleId: created.id, cardId: cid })))
        : Promise.resolve(),
      input.benefitIds && input.benefitIds.length > 0
        ? tx.insert(orderingRuleBenefits).values(input.benefitIds.map((bid) => ({ ruleId: created.id, benefitId: bid })))
        : Promise.resolve(),
      input.optionDefaults && input.optionDefaults.length > 0
        ? tx
            .insert(orderingRuleOptionDefaults)
            .values(
              input.optionDefaults.map((od) => ({
                ruleId: created.id,
                benefitId: od.benefitId,
                optionId: od.optionId,
              })),
            )
        : Promise.resolve(),
    ]);

    return created;
  });

  return {
    id: rule.id,
    workspaceId: rule.workspaceId,
    portalAccountId: rule.portalAccountId,
    name: rule.name,
    enabled: rule.enabled,
    priority: rule.priority,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
    cardIds: input.cardIds ?? [],
    benefitIds: input.benefitIds ?? [],
    optionDefaults: input.optionDefaults ?? [],
  };
}

export async function updateOrderingRule(
  ctx: Ctx,
  input: {
    id: string;
    name?: string;
    enabled?: boolean;
    priority?: number;
    cardIds?: string[];
    benefitIds?: string[];
    optionDefaults?: Array<{ benefitId: string; optionId: string }>;
  },
): Promise<void> {
  const [existing] = await ctx.db
    .select()
    .from(orderingRules)
    .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, input.id)));
  if (!existing) throw new NotFoundError('Ordering rule not found');

  const patch: Partial<typeof orderingRules.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const n = input.name.trim();
    if (!n) throw new ValidationError('Rule name cannot be empty');
    patch.name = n;
  }
  if (input.enabled !== undefined) patch.enabled = input.enabled;
  if (input.priority !== undefined) patch.priority = input.priority;

  await ctx.db.transaction(async (tx) => {
    await tx
      .update(orderingRules)
      .set(patch)
      .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, input.id)));

    await Promise.all([
      input.cardIds !== undefined
        ? tx
            .delete(orderingRuleCards)
            .where(eq(orderingRuleCards.ruleId, input.id))
            .then(() =>
              input.cardIds!.length > 0
                ? tx.insert(orderingRuleCards).values(input.cardIds!.map((cid) => ({ ruleId: input.id, cardId: cid })))
                : undefined,
            )
        : Promise.resolve(),
      input.benefitIds !== undefined
        ? tx
            .delete(orderingRuleBenefits)
            .where(eq(orderingRuleBenefits.ruleId, input.id))
            .then(() =>
              input.benefitIds!.length > 0
                ? tx.insert(orderingRuleBenefits).values(input.benefitIds!.map((bid) => ({ ruleId: input.id, benefitId: bid })))
                : undefined,
            )
        : Promise.resolve(),
      input.optionDefaults !== undefined
        ? tx
            .delete(orderingRuleOptionDefaults)
            .where(eq(orderingRuleOptionDefaults.ruleId, input.id))
            .then(() =>
              input.optionDefaults!.length > 0
                ? tx
                    .insert(orderingRuleOptionDefaults)
                    .values(
                      input.optionDefaults!.map((od) => ({
                        ruleId: input.id,
                        benefitId: od.benefitId,
                        optionId: od.optionId,
                      })),
                    )
                : undefined,
            )
        : Promise.resolve(),
    ]);
  });
}

export async function deleteOrderingRule(ctx: Ctx, id: string): Promise<void> {
  await ctx.db
    .delete(orderingRules)
    .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, id)));
}

// ── Attempts & History ──────────────────────────────────────────────────────

export async function listAutomationAttempts(ctx: Ctx, limit = 50): Promise<AttemptView[]> {
  const rows = await ctx.db
    .select({
      id: portalOrderAttempts.id,
      workspaceId: portalOrderAttempts.workspaceId,
      portalAccountId: portalOrderAttempts.portalAccountId,
      portalAccountLabel: portalAccounts.label,
      ruleId: portalOrderAttempts.ruleId,
      ruleName: orderingRules.name,
      instanceId: portalOrderAttempts.instanceId,
      benefitType: benefitCatalogVersions.benefitType,
      benefitProvider: benefitCatalogVersions.benefitProvider,
      exactBenefit: benefitCatalogVersions.exactBenefit,
      cardName: bankCardTypes.displayName,
      cardLast4: cards.lastDigits,
      holderName: cardHolders.name,
      state: portalOrderAttempts.state,
      reservedAt: portalOrderAttempts.reservedAt,
      submissionStartedAt: portalOrderAttempts.submissionStartedAt,
      finishedAt: portalOrderAttempts.finishedAt,
      bookingReference: portalOrderAttempts.bookingReference,
      failureCode: portalOrderAttempts.failureCode,
    })
    .from(portalOrderAttempts)
    .innerJoin(portalAccounts, eq(portalOrderAttempts.portalAccountId, portalAccounts.id))
    .leftJoin(orderingRules, eq(portalOrderAttempts.ruleId, orderingRules.id))
    .innerJoin(benefitInstances, eq(portalOrderAttempts.instanceId, benefitInstances.id))
    .innerJoin(cards, eq(benefitInstances.cardId, cards.id))
    .innerJoin(bankCardTypes, eq(cards.bankCardTypeId, bankCardTypes.id))
    .innerJoin(cardHolders, eq(cards.holderId, cardHolders.id))
    .leftJoin(benefitCatalogVersions, eq(benefitInstances.generatedFromVersion, benefitCatalogVersions.id))
    .where(eq(portalOrderAttempts.workspaceId, ctx.workspaceId))
    .orderBy(desc(portalOrderAttempts.reservedAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    workspaceId: r.workspaceId,
    portalAccountId: r.portalAccountId,
    portalAccountLabel: r.portalAccountLabel,
    ruleId: r.ruleId,
    ruleName: r.ruleName,
     instanceId: r.instanceId,
     benefitType: r.benefitType ?? 'Custom Benefit',
    benefitProvider: r.benefitProvider,
    exactBenefit: r.exactBenefit ?? r.benefitType ?? 'Custom Benefit',
    cardName: r.cardName,
    cardLast4: r.cardLast4,
    holderName: r.holderName,
    state: r.state as AttemptView['state'],
    reservedAt: r.reservedAt.toISOString(),
    submissionStartedAt: r.submissionStartedAt ? r.submissionStartedAt.toISOString() : null,
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    bookingReference: r.bookingReference,
    failureCode: r.failureCode,
  }));
}

export * from './automation-candidates';
