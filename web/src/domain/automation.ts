import { and, eq, inArray, isNull, ne, or, sql, desc, asc, gte } from 'drizzle-orm';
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
  benefitOptions,
  bankCardTypes,
  orderingQueueItems,
} from '@/db/schema';
import type { Ctx, Database } from '@/lib/context';
import { NotFoundError } from '@/lib/context';
import { today as todayInIST } from '@/lib/periods';
import { syncGlobalOrderingQueue } from './ordering-queue';
import { encryptPortalCredentials, decryptPortalCredentials } from '@/lib/portal-credentials';
import {
  decryptPaymentDetails,
  encryptPaymentDetails,
  maskPaymentSummary,
  isValidPaymentDetails,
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

  const mappings = await ctx.db
    .select({ portalAccountId: portalCardMappings.portalAccountId, count: sql<number>`count(*)::int` })
    .from(portalCardMappings)
    .where(eq(portalCardMappings.workspaceId, ctx.workspaceId))
    .groupBy(portalCardMappings.portalAccountId);

  const rules = await ctx.db
    .select({ portalAccountId: orderingRules.portalAccountId, count: sql<number>`count(*)::int` })
    .from(orderingRules)
    .where(eq(orderingRules.workspaceId, ctx.workspaceId))
    .groupBy(orderingRules.portalAccountId);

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
    let paymentDetails = null;
    if (r.cardPaymentDetailsEncrypted) {
      try {
        const decrypted = decryptPaymentDetails(r.cardPaymentDetailsEncrypted, r.cardId);
        paymentDetails = maskPaymentSummary(decrypted);
      } catch {
        paymentDetails = null;
      }
    }
    if (!paymentDetails && r.mappingPaymentDetailsEncrypted) {
      try {
        const decrypted = decryptPaymentDetails(r.mappingPaymentDetailsEncrypted, r.id);
        paymentDetails = maskPaymentSummary(decrypted);
      } catch {
        paymentDetails = null;
      }
    }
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
  // Verify card belongs to workspace
  const [c] = await ctx.db
    .select()
    .from(cards)
    .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, input.cardId)));
  if (!c) throw new NotFoundError('Card not found in workspace');

  // Verify portal account belongs to workspace
  const [acc] = await ctx.db
    .select()
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.portalAccountId)));
  if (!acc) throw new NotFoundError('Portal account not found');
  if (!acc.active) throw new ValidationError('Cannot map cards to an inactive RuPay account');

  if (input.id) {
    const patch: Partial<typeof portalCardMappings.$inferInsert> = {
      portalAccountId: input.portalAccountId,
      cardId: input.cardId,
      portalCardId: input.portalCardId ?? null,
      portalCardbinId: input.portalCardbinId ?? null,
      portalCardLabel: input.portalCardLabel ?? null,
      active: input.active ?? true,
      updatedAt: new Date(),
    };
    // Verify valid payment details exist (either explicitly passed or from card)
    let validDecryptedDetails: PaymentDetails | null = null;
    if (input.paymentDetails && isValidPaymentDetails(input.paymentDetails)) {
      validDecryptedDetails = input.paymentDetails;
    } else if (c.paymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(c.paymentDetailsEncrypted, input.cardId);
        if (isValidPaymentDetails(dec)) validDecryptedDetails = dec;
      } catch {}
    }

    if (!validDecryptedDetails) {
      throw new ValidationError(
        'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on the card before assigning it to a portal account. Please add payment details under Cards.',
      );
    }

    patch.paymentDetailsEncrypted = encryptPaymentDetails(validDecryptedDetails, input.id);

    if (input.paymentDetails) {
      const otherMappings = await ctx.db
        .select({ id: portalCardMappings.id })
        .from(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            eq(portalCardMappings.cardId, input.cardId),
            ne(portalCardMappings.id, input.id),
          ),
        );

      for (const om of otherMappings) {
        const synced = encryptPaymentDetails(input.paymentDetails, om.id);
        await ctx.db
          .update(portalCardMappings)
          .set({ paymentDetailsEncrypted: synced, updatedAt: new Date() })
          .where(eq(portalCardMappings.id, om.id));
      }
    }

    await ctx.db
      .update(portalCardMappings)
      .set(patch)
      .where(and(eq(portalCardMappings.workspaceId, ctx.workspaceId), eq(portalCardMappings.id, input.id)));
  } else {
    const mappingId = crypto.randomUUID();

    let validDecryptedDetails: PaymentDetails | null = null;
    if (input.paymentDetails && isValidPaymentDetails(input.paymentDetails)) {
      validDecryptedDetails = input.paymentDetails;
    } else if (c.paymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(c.paymentDetailsEncrypted, input.cardId);
        if (isValidPaymentDetails(dec)) validDecryptedDetails = dec;
      } catch {}
    }

    if (!validDecryptedDetails) {
      throw new ValidationError(
        'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on the card before assigning it to a portal account. Please add payment details under Cards.',
      );
    }

    const paymentDetailsEncrypted = encryptPaymentDetails(validDecryptedDetails, mappingId);

    await ctx.db
      .insert(portalCardMappings)
      .values({
        id: mappingId,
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

    // If payment details were explicitly provided, also update other existing mappings for this card
    if (input.paymentDetails) {
      const otherMappings = await ctx.db
        .select({ id: portalCardMappings.id })
        .from(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            eq(portalCardMappings.cardId, input.cardId),
            ne(portalCardMappings.id, mappingId),
          ),
        );

      for (const om of otherMappings) {
        const synced = encryptPaymentDetails(input.paymentDetails, om.id);
        await ctx.db
          .update(portalCardMappings)
          .set({ paymentDetailsEncrypted: synced, updatedAt: new Date() })
          .where(eq(portalCardMappings.id, om.id));
      }
    }
  }

  // Always keep cards.paymentDetailsEncrypted synced when payment details are updated
  if (input.paymentDetails !== undefined) {
    const cardEncrypted = input.paymentDetails
      ? encryptPaymentDetails(input.paymentDetails, input.cardId)
      : null;
    await ctx.db
      .update(cards)
      .set({ paymentDetailsEncrypted: cardEncrypted })
      .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, input.cardId)));
  }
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

  // Verify all portal accounts belong to workspace
  if (portalAccountIds.length > 0) {
    const accs = await ctx.db
      .select({ id: portalAccounts.id, active: portalAccounts.active })
      .from(portalAccounts)
      .where(
        and(
          eq(portalAccounts.workspaceId, ctx.workspaceId),
          inArray(portalAccounts.id, portalAccountIds),
        ),
      );
    if (accs.length !== portalAccountIds.length) {
      throw new NotFoundError('One or more portal accounts not found in workspace');
    }

    // Get existing mappings for this card
    const existingMappings = await ctx.db
      .select()
      .from(portalCardMappings)
      .where(
        and(
          eq(portalCardMappings.workspaceId, ctx.workspaceId),
          eq(portalCardMappings.cardId, cardId),
        ),
      );

    const existingAccountIds = new Set(existingMappings.map((m) => m.portalAccountId));
    const toAdd = portalAccountIds.filter((accId) => !existingAccountIds.has(accId));

    // Verify newly added accounts are active
    const accMap = new Map(accs.map((a) => [a.id, a]));
    for (const accId of toAdd) {
      const a = accMap.get(accId);
      if (!a?.active) {
        throw new ValidationError('Cannot assign card to an inactive RuPay account');
      }
    }

    // Strict Guardrail: Validate card has valid payment details configured
    let validDecryptedDetails: PaymentDetails | null = null;
    if (c.paymentDetailsEncrypted) {
      try {
        const decrypted = decryptPaymentDetails(c.paymentDetailsEncrypted, cardId);
        if (isValidPaymentDetails(decrypted)) {
          validDecryptedDetails = decrypted;
        }
      } catch {}
    }

    if (!validDecryptedDetails) {
      // Fallback: check existing mappings for this card
      for (const em of existingMappings) {
        if (em.paymentDetailsEncrypted) {
          try {
            const dec = decryptPaymentDetails(em.paymentDetailsEncrypted, em.id);
            if (isValidPaymentDetails(dec)) {
              validDecryptedDetails = dec;
              // Backfill payment details to cards table so card has them going forward
              const cardEncrypted = encryptPaymentDetails(dec, cardId);
              await ctx.db
                .update(cards)
                .set({ paymentDetailsEncrypted: cardEncrypted })
                .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, cardId)));
              break;
            }
          } catch {}
        }
      }
    }

    if (!validDecryptedDetails) {
      throw new ValidationError(
        'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on the card before assigning it to a portal account. Please add payment details under Cards.',
      );
    }

    const desiredAccountIds = new Set(portalAccountIds);

    // Delete mappings that are no longer selected
    const toDelete = existingMappings.filter((m) => !desiredAccountIds.has(m.portalAccountId));
    if (toDelete.length > 0) {
      await ctx.db
        .delete(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            inArray(portalCardMappings.id, toDelete.map((d) => d.id)),
          ),
        );
    }

    // Insert mappings for newly selected accounts (inheriting payment details)
    for (const accId of toAdd) {
      const mappingId = crypto.randomUUID();
      const mappingEncrypted = validDecryptedDetails
        ? encryptPaymentDetails(validDecryptedDetails, mappingId)
        : null;

      await ctx.db.insert(portalCardMappings).values({
        id: mappingId,
        workspaceId: ctx.workspaceId,
        portalAccountId: accId,
        cardId,
        paymentDetailsEncrypted: mappingEncrypted,
        active: true,
      });
    }
    return;
  }

  // If portalAccountIds is empty: unassign card from all accounts
  await ctx.db
    .delete(portalCardMappings)
    .where(
      and(
        eq(portalCardMappings.workspaceId, ctx.workspaceId),
        eq(portalCardMappings.cardId, cardId),
      ),
    );
}

export async function setPortalAccountCards(
  ctx: Ctx,
  input: {
    portalAccountId: string;
    cardIds: string[];
  },
): Promise<void> {
  const { portalAccountId, cardIds } = input;

  // Verify portal account belongs to workspace
  const [acc] = await ctx.db
    .select({ id: portalAccounts.id, active: portalAccounts.active })
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, portalAccountId)));
  if (!acc) throw new NotFoundError('Portal account not found in workspace');

  // Get existing mappings for this portal account
  const existingMappings = await ctx.db
    .select()
    .from(portalCardMappings)
    .where(
      and(
        eq(portalCardMappings.workspaceId, ctx.workspaceId),
        eq(portalCardMappings.portalAccountId, portalAccountId),
      ),
    );

  const existingCardIds = new Set(existingMappings.map((m) => m.cardId));
  const toAdd = cardIds.filter((cid) => !existingCardIds.has(cid));

  if (toAdd.length > 0 && !acc.active) {
    throw new ValidationError('Cannot map cards to an inactive RuPay account');
  }

  if (cardIds.length > 0) {
    // Verify all cards belong to workspace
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

    // Strict Guardrail: Validate all selected cards have valid payment details configured
    const cardMap = new Map<string, PaymentDetails>();
    for (const c of targetCards) {
      let validDecryptedDetails: PaymentDetails | null = null;
      if (c.paymentDetailsEncrypted) {
        try {
          const decrypted = decryptPaymentDetails(c.paymentDetailsEncrypted, c.id);
          if (isValidPaymentDetails(decrypted)) {
            validDecryptedDetails = decrypted;
          }
        } catch {}
      }

      if (!validDecryptedDetails) {
        // Fallback: check existing mappings for this card
        const cardExistingMappings = await ctx.db
          .select({ id: portalCardMappings.id, paymentDetailsEncrypted: portalCardMappings.paymentDetailsEncrypted })
          .from(portalCardMappings)
          .where(
            and(
              eq(portalCardMappings.workspaceId, ctx.workspaceId),
              eq(portalCardMappings.cardId, c.id),
            ),
          );
        for (const em of cardExistingMappings) {
          if (em.paymentDetailsEncrypted) {
            try {
              const dec = decryptPaymentDetails(em.paymentDetailsEncrypted, em.id);
              if (isValidPaymentDetails(dec)) {
                validDecryptedDetails = dec;
                const cardEncrypted = encryptPaymentDetails(dec, c.id);
                await ctx.db
                  .update(cards)
                  .set({ paymentDetailsEncrypted: cardEncrypted })
                  .where(and(eq(cards.workspaceId, ctx.workspaceId), eq(cards.id, c.id)));
                break;
              }
            } catch {}
          }
        }
      }

      if (!validDecryptedDetails) {
        throw new ValidationError(
          'Cannot assign card: Payment details (card number, expiry date, CVV) must be configured on all cards before assigning them to a portal account. Please add payment details under Cards.',
        );
      }
      cardMap.set(c.id, validDecryptedDetails);
    }

    const desiredCardIds = new Set(cardIds);

    // Delete mappings that are no longer selected
    const toDelete = existingMappings.filter((m) => !desiredCardIds.has(m.cardId));
    if (toDelete.length > 0) {
      await ctx.db
        .delete(portalCardMappings)
        .where(
          and(
            eq(portalCardMappings.workspaceId, ctx.workspaceId),
            inArray(portalCardMappings.id, toDelete.map((d) => d.id)),
          ),
        );
    }

    // Insert mappings for newly selected cards (inheriting payment details)
    for (const cid of toAdd) {
      const validDetails = cardMap.get(cid);
      const mappingId = crypto.randomUUID();
      const mappingEncrypted = validDetails
        ? encryptPaymentDetails(validDetails, mappingId)
        : null;

      await ctx.db.insert(portalCardMappings).values({
        id: mappingId,
        workspaceId: ctx.workspaceId,
        portalAccountId,
        cardId: cid,
        paymentDetailsEncrypted: mappingEncrypted,
        active: true,
      });
    }
    return;
  }

  // If cardIds is empty: unassign all cards from this account
  await ctx.db
    .delete(portalCardMappings)
    .where(
      and(
        eq(portalCardMappings.workspaceId, ctx.workspaceId),
        eq(portalCardMappings.portalAccountId, portalAccountId),
      ),
    );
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

  const ruleCards = await ctx.db
    .select()
    .from(orderingRuleCards)
    .where(inArray(orderingRuleCards.ruleId, ruleIds));

  const ruleBenefits = await ctx.db
    .select()
    .from(orderingRuleBenefits)
    .where(inArray(orderingRuleBenefits.ruleId, ruleIds));

  const ruleOptions = await ctx.db
    .select()
    .from(orderingRuleOptionDefaults)
    .where(inArray(orderingRuleOptionDefaults.ruleId, ruleIds));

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
  if (!name) throw new Error('Rule name cannot be empty');

  // Verify portal account belongs to workspace
  const [acc] = await ctx.db
    .select()
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.id, input.portalAccountId)));
  if (!acc) throw new NotFoundError('Portal account not found');
  if (!acc.active) throw new ValidationError('Cannot map cards to an inactive RuPay account');

  const [rule] = await ctx.db
    .insert(orderingRules)
    .values({
      workspaceId: ctx.workspaceId,
      portalAccountId: input.portalAccountId,
      name,
      enabled: input.enabled ?? true,
      priority: input.priority ?? 10,
    })
    .returning();

  if (input.cardIds && input.cardIds.length > 0) {
    await ctx.db
      .insert(orderingRuleCards)
      .values(input.cardIds.map((cid) => ({ ruleId: rule.id, cardId: cid })));
  }

  if (input.benefitIds && input.benefitIds.length > 0) {
    await ctx.db
      .insert(orderingRuleBenefits)
      .values(input.benefitIds.map((bid) => ({ ruleId: rule.id, benefitId: bid })));
  }

  if (input.optionDefaults && input.optionDefaults.length > 0) {
    await ctx.db
      .insert(orderingRuleOptionDefaults)
      .values(input.optionDefaults.map((od) => ({ ruleId: rule.id, benefitId: od.benefitId, optionId: od.optionId })));
  }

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
    if (!n) throw new Error('Rule name cannot be empty');
    patch.name = n;
  }
  if (input.enabled !== undefined) patch.enabled = input.enabled;
  if (input.priority !== undefined) patch.priority = input.priority;

  await ctx.db
    .update(orderingRules)
    .set(patch)
    .where(and(eq(orderingRules.workspaceId, ctx.workspaceId), eq(orderingRules.id, input.id)));

  if (input.cardIds !== undefined) {
    await ctx.db.delete(orderingRuleCards).where(eq(orderingRuleCards.ruleId, input.id));
    if (input.cardIds.length > 0) {
      await ctx.db
        .insert(orderingRuleCards)
        .values(input.cardIds.map((cid) => ({ ruleId: input.id, cardId: cid })));
    }
  }

  if (input.benefitIds !== undefined) {
    await ctx.db.delete(orderingRuleBenefits).where(eq(orderingRuleBenefits.ruleId, input.id));
    if (input.benefitIds.length > 0) {
      await ctx.db
        .insert(orderingRuleBenefits)
        .values(input.benefitIds.map((bid) => ({ ruleId: input.id, benefitId: bid })));
    }
  }

  if (input.optionDefaults !== undefined) {
    await ctx.db.delete(orderingRuleOptionDefaults).where(eq(orderingRuleOptionDefaults.ruleId, input.id));
    if (input.optionDefaults.length > 0) {
      await ctx.db
        .insert(orderingRuleOptionDefaults)
        .values(input.optionDefaults.map((od) => ({ ruleId: input.id, benefitId: od.benefitId, optionId: od.optionId })));
    }
  }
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

// ── Candidate Nomination Query ──────────────────────────────────────────────

export interface GlobalCandidateNomination {
  candidate: CandidateNomination['candidate'];
  account: {
    id: string;
    workspaceId: string;
    label: string;
    credentialsEncrypted: string;
  };
  eligibleAccounts?: Array<{ id: string; label: string }>;
}

/**
 * Finds the top candidate across the entire Global Ordering Queue.
 *
 * Rules:
 * 1. Synchronizes the global queue automatically so database positions are fresh.
 * 2. Determines currently eligible connected portal accounts (not in 24h cooldown, not in active attempt).
 * 3. Walks the queue in strict position ASC order.
 * 4. The FIRST queue item whose card is mapped to an eligible account with valid payment details wins.
 * 5. Strictly respects manual user re-ordering across accounts!
 * 6. Falls back to legacy rules nomination if queue is empty or produces no match.
 */
export async function findCandidateFromGlobalQueue(
  db: Database,
  workspaceId: string,
  today: string,
  options?: {
    ignoreCooldown?: boolean;
    portalAccountId?: string;
    skipSync?: boolean;
  },
): Promise<GlobalCandidateNomination | null> {
  // 1. Verify workspace has automation enabled (unless options?.ignoreCooldown)
  const [settings] = await db
    .select()
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, workspaceId));

  if (!settings || (!settings.enabled && !options?.ignoreCooldown)) return null;

  // 2. Auto-sync global ordering queue for this workspace (unless caller requested skipSync)
  if (!options?.skipSync) {
    try {
      await syncGlobalOrderingQueue({
        userId: 'system',
        workspaceId,
        role: 'admin',
        db,
        today,
      });
    } catch (err) {
      // If sync encounters any error (e.g. test environment without full schema), proceed with existing DB state
      console.warn('[automation] syncGlobalOrderingQueue warning:', err instanceof Error ? err.message : err);
    }
  }

  // 3. Fetch connected portal accounts that are active in the ecosystem and have automation enabled
  const accounts = await db
    .select()
    .from(portalAccounts)
    .where(
      and(
        eq(portalAccounts.workspaceId, workspaceId),
        eq(portalAccounts.active, true),
        eq(portalAccounts.automationEnabled, true),
        eq(portalAccounts.status, 'connected'),
        options?.portalAccountId ? eq(portalAccounts.id, options.portalAccountId) : undefined,
      ),
    );

  if (accounts.length === 0) return null;

  // 4. Filter for currently eligible accounts in batch (avoids N+1 query loops)
  const accountIds = accounts.map((a) => a.id);
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const eligibleAccountsMap = new Map<string, typeof accounts[0]>();

  const [recentRows, activeRows] = await Promise.all([
    options?.ignoreCooldown
      ? Promise.resolve([])
      : db
          .select({
            portalAccountId: portalOrderAttempts.portalAccountId,
            count: sql<number>`count(*)::int`,
          })
          .from(portalOrderAttempts)
          .where(
            and(
              inArray(portalOrderAttempts.portalAccountId, accountIds),
              gte(portalOrderAttempts.submissionStartedAt, twentyFourHoursAgo),
              inArray(portalOrderAttempts.state, ['confirmed', 'uncertain', 'resolved_no_order']),
            ),
          )
          .groupBy(portalOrderAttempts.portalAccountId),
    db
      .select({
        portalAccountId: portalOrderAttempts.portalAccountId,
        count: sql<number>`count(*)::int`,
      })
      .from(portalOrderAttempts)
      .where(
        and(
          inArray(portalOrderAttempts.portalAccountId, accountIds),
          inArray(portalOrderAttempts.state, ['reserved', 'submitting']),
        ),
      )
      .groupBy(portalOrderAttempts.portalAccountId),
  ]);

  const recentCounts = new Map(recentRows.map((r) => [r.portalAccountId, r.count]));
  const activeCounts = new Map(activeRows.map((r) => [r.portalAccountId, r.count]));

  for (const acc of accounts) {
    if (!options?.ignoreCooldown) {
      if (acc.cooldownUntil && new Date(acc.cooldownUntil) > new Date()) {
        continue;
      }
      if ((recentCounts.get(acc.id) ?? 0) > 0) continue;
    }

    if ((activeCounts.get(acc.id) ?? 0) > 0) continue;

    eligibleAccountsMap.set(acc.id, acc);
  }

  if (eligibleAccountsMap.size === 0) return null;

  // 5. Fetch active card mappings for eligible accounts
  const eligibleAccountIds = Array.from(eligibleAccountsMap.keys());
  const mappings = await db
    .select({
      id: portalCardMappings.id,
      cardId: portalCardMappings.cardId,
      portalAccountId: portalCardMappings.portalAccountId,
      portalCardId: portalCardMappings.portalCardId,
      portalCardbinId: portalCardMappings.portalCardbinId,
      mappingPaymentDetailsEncrypted: portalCardMappings.paymentDetailsEncrypted,
      cardPaymentDetailsEncrypted: cards.paymentDetailsEncrypted,
    })
    .from(portalCardMappings)
    .innerJoin(cards, eq(portalCardMappings.cardId, cards.id))
    .where(
      and(
        eq(portalCardMappings.workspaceId, workspaceId),
        inArray(portalCardMappings.portalAccountId, eligibleAccountIds),
        eq(portalCardMappings.active, true),
        eq(cards.active, true),
        eq(cards.automationEnabled, true),
        or(isNull(cards.inactiveFrom), gte(cards.inactiveFrom, today)),
      ),
    );

  const cardToEligibleMappings = new Map<string, Array<typeof mappings[0]>>();
  for (const m of mappings) {
    let hasValid = false;
    if (m.cardPaymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(m.cardPaymentDetailsEncrypted, m.cardId);
        if (isValidPaymentDetails(dec)) hasValid = true;
      } catch {}
    }
    if (!hasValid && m.mappingPaymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(m.mappingPaymentDetailsEncrypted, m.id);
        if (isValidPaymentDetails(dec)) hasValid = true;
      } catch {}
    }
    if (hasValid) {
      const list = cardToEligibleMappings.get(m.cardId) || [];
      list.push(m);
      cardToEligibleMappings.set(m.cardId, list);
    }
  }

  if (cardToEligibleMappings.size === 0) return null;

  // 6. Inspect Ordering Queue in position ASC order
  const queueItems = await db
    .select({
      id: orderingQueueItems.id,
      instanceId: orderingQueueItems.instanceId,
      position: orderingQueueItems.position,
      enabled: orderingQueueItems.enabled,
      chosenOptionId: orderingQueueItems.chosenOptionId,
      portalAccountId: orderingQueueItems.portalAccountId,
    })
    .from(orderingQueueItems)
    .where(
      and(
        eq(orderingQueueItems.workspaceId, workspaceId),
        eq(orderingQueueItems.enabled, true),
      ),
    )
    .orderBy(asc(orderingQueueItems.position));

  if (queueItems.length > 0) {
    // Query existing redemptions across all eligible accounts to enforce (portal_account, card_type, period) limits
    const accountRedemptions = await db
      .select({
        portalAccountId: portalOrderAttempts.portalAccountId,
        bankCardTypeId: benefitInstances.bankCardTypeId,
        benefitId: benefitInstances.benefitId,
        overrideId: benefitInstances.overrideId,
        periodStart: benefitInstances.periodStart,
      })
      .from(portalOrderAttempts)
      .innerJoin(benefitInstances, eq(portalOrderAttempts.instanceId, benefitInstances.id))
      .where(
        and(
          inArray(portalOrderAttempts.portalAccountId, eligibleAccountIds),
          inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
        ),
      );

    const accountRedemptionSet = new Set(
      accountRedemptions.map(
        (r) => `${r.portalAccountId}:${r.bankCardTypeId}:${r.benefitId || r.overrideId}:${r.periodStart}`
      ),
    );

    const queueInstanceIds = queueItems.map((q) => q.instanceId);
    const instances = await db
      .select({
        id: benefitInstances.id,
        cardId: benefitInstances.cardId,
        bankCardTypeId: benefitInstances.bankCardTypeId,
        benefitId: benefitInstances.benefitId,
        overrideId: benefitInstances.overrideId,
        periodStart: benefitInstances.periodStart,
        orderDeadline: benefitInstances.orderDeadline,
        chosenOptionId: benefitInstances.chosenOptionId,
        generatedFromVersion: benefitInstances.generatedFromVersion,
      })
      .from(benefitInstances)
      .where(
        and(
          eq(benefitInstances.workspaceId, workspaceId),
          inArray(benefitInstances.id, queueInstanceIds),
          eq(benefitInstances.orderStatus, 'Not Ordered'),
          // A portal refusal (benefit unavailable, card limit reached, already
          // ordered) means the portal will not serve this benefit for this
          // card, so it must not be picked up again on the next sweep. See
          // REQUIREMENTS.md §6 and RH#16.
          isNull(benefitInstances.portalRefusal),
          gte(benefitInstances.orderDeadline, today),
          isNull(benefitInstances.soldFor),
          eq(benefitInstances.archived, false),
        ),
      );

    if (instances.length > 0) {
      const blockingAttempts = await db
        .select({ instanceId: portalOrderAttempts.instanceId })
        .from(portalOrderAttempts)
        .where(
          and(
            inArray(portalOrderAttempts.instanceId, instances.map((i) => i.id)),
            inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
          ),
        );
      const blockedSet = new Set(blockingAttempts.map((b) => b.instanceId));
      const instMap = new Map(instances.map((i) => [i.id, i]));
      const eligibleAccountMap = new Map<string, { id: string; label: string }>();
      let firstNomination: GlobalCandidateNomination | null = null;

      for (const qItem of queueItems) {
        if (blockedSet.has(qItem.instanceId)) continue;
        const inst = instMap.get(qItem.instanceId);
        if (!inst || !inst.benefitId) continue;

        const eligibleCardMappings = cardToEligibleMappings.get(inst.cardId);
        if (!eligibleCardMappings || eligibleCardMappings.length === 0) continue;

        // Find an eligible mapping whose portal account has NOT already redeemed this (card_type, benefit, period)
        const instKey = (accId: string) => `${accId}:${inst.bankCardTypeId}:${inst.benefitId || inst.overrideId}:${inst.periodStart}`;

        // Track every account eligible to redeem this queue benefit
        for (const m of eligibleCardMappings) {
          if (!accountRedemptionSet.has(instKey(m.portalAccountId))) {
            const acc = eligibleAccountsMap.get(m.portalAccountId);
            if (acc) {
              eligibleAccountMap.set(acc.id, { id: acc.id, label: acc.label });
            }
          }
        }

        if (!firstNomination) {
          let mapping: typeof eligibleCardMappings[0] | undefined;
          if (qItem.portalAccountId) {
            const explicit = eligibleCardMappings.find(
              (m) => m.portalAccountId === qItem.portalAccountId && !accountRedemptionSet.has(instKey(m.portalAccountId))
            );
            if (explicit) {
              mapping = explicit;
            } else {
              console.warn(
                `[queue] User-selected portal account "${qItem.portalAccountId}" is currently in cooldown or already redeemed for this benefit. Falling back to next eligible.`
              );
            }
          }

          if (!mapping) {
            // Sort eligible mappings by account label ascending (matching UI recommendation order)
            const sortedMappings = [...eligibleCardMappings].sort((a, b) => {
              const labelA = eligibleAccountsMap.get(a.portalAccountId)?.label || '';
              const labelB = eligibleAccountsMap.get(b.portalAccountId)?.label || '';
              return labelA.localeCompare(labelB);
            });
            mapping = sortedMappings.find((m) => !accountRedemptionSet.has(instKey(m.portalAccountId)));
          }
          if (mapping) {
            const account = eligibleAccountsMap.get(mapping.portalAccountId);
            if (account) {
              let chosenOpt = qItem.chosenOptionId ?? inst.chosenOptionId ?? null;

              if (inst.generatedFromVersion) {
                const opts = await db
                  .select({ id: benefitOptions.id })
                  .from(benefitOptions)
                  .where(eq(benefitOptions.versionId, inst.generatedFromVersion))
                  .orderBy(asc(benefitOptions.sortOrder));
                if (opts.length > 1 && !chosenOpt) {
                  // Multi-option "pick-one" benefit requires explicit option selection in queue.
                  // Do not silently default to opts[0] to prevent ordering unintended offers.
                  continue;
                }
                if (opts.length === 1 && !chosenOpt) {
                  chosenOpt = opts[0].id;
                }
              }

              firstNomination = {
                candidate: {
                  instanceId: inst.id,
                  cardId: inst.cardId,
                  benefitId: inst.benefitId,
                  orderDeadline: inst.orderDeadline,
                  chosenOptionId: chosenOpt,
                  portalCardId: mapping.portalCardId,
                  portalCardbinId: mapping.portalCardbinId,
                  ruleId: null,
                  rulePriority: qItem.position,
                  portalAccountId: account.id,
                },
                account: {
                  id: account.id,
                  workspaceId: account.workspaceId,
                  label: account.label,
                  credentialsEncrypted: account.credentialsEncrypted,
                },
              };
            }
          }
        }
      }

      if (firstNomination) {
        return {
          ...firstNomination,
          eligibleAccounts: Array.from(eligibleAccountMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
        };
      }
    }
  }

  // 7. Fallback: Check legacy ordering rules for eligible accounts
  const ruleEligibleAccountsMap = new Map<string, { id: string; label: string }>();
  let firstRuleNomination: GlobalCandidateNomination | null = null;
  for (const acc of eligibleAccountsMap.values()) {
    const cand = await findCandidatesForAccount(db, acc.id, today, options);
    if (cand) {
      ruleEligibleAccountsMap.set(acc.id, { id: acc.id, label: acc.label });
      if (!firstRuleNomination) {
        firstRuleNomination = {
          candidate: cand,
          account: {
            id: acc.id,
            workspaceId: acc.workspaceId,
            label: acc.label,
            credentialsEncrypted: acc.credentialsEncrypted,
          },
        };
      }
    }
  }

  if (firstRuleNomination) {
    return {
      ...firstRuleNomination,
      eligibleAccounts: Array.from(ruleEligibleAccountsMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }

  return null;
}

/**
 * Find the top candidate for each eligible portal account in the given workspace
 * or across all workspaces (for worker execution).
 */
export async function findCandidatesForAccount(
  db: Database,
  portalAccountId: string,
  today: string,
  options?: { ignoreCooldown?: boolean },
): Promise<CandidateNomination['candidate'] | null> {
  // 1. Verify account is connected, active in ecosystem, and has automation enabled
  const [account] = await db
    .select()
    .from(portalAccounts)
    .where(eq(portalAccounts.id, portalAccountId));

  if (!account || !account.active || !account.automationEnabled || account.status !== 'connected') return null;

  // 1b. Check if account is in a portal 24-hour rate limit cooldown
  if (!options?.ignoreCooldown && account.cooldownUntil && new Date(account.cooldownUntil) > new Date()) {
    return null;
  }

  // 2. Verify workspace has automation enabled
  const [settings] = await db
    .select()
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, account.workspaceId));

  if (!settings || !settings.enabled) return null;

  // 3. 24-Hour limit check:
  // Account must NOT have an attempt with submission_started_at within last 24 hours
  // in confirmed, uncertain, or resolved_no_order states
  if (!options?.ignoreCooldown) {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentAttempts = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(portalOrderAttempts)
      .where(
        and(
          eq(portalOrderAttempts.portalAccountId, portalAccountId),
          gte(portalOrderAttempts.submissionStartedAt, twentyFourHoursAgo),
          inArray(portalOrderAttempts.state, ['confirmed', 'uncertain', 'resolved_no_order']),
        ),
      );

    if (recentAttempts[0].count > 0) return null;
  }

  // Also check for any active in-flight attempt
  const activeAttempts = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(portalOrderAttempts)
    .where(
      and(
        eq(portalOrderAttempts.portalAccountId, portalAccountId),
        inArray(portalOrderAttempts.state, ['reserved', 'submitting']),
      ),
    );

  if (activeAttempts[0].count > 0) return null;

  // 4. Fetch active card mappings for this account
  const mappings = await db
    .select({
      id: portalCardMappings.id,
      cardId: portalCardMappings.cardId,
      portalCardId: portalCardMappings.portalCardId,
      portalCardbinId: portalCardMappings.portalCardbinId,
      mappingPaymentDetailsEncrypted: portalCardMappings.paymentDetailsEncrypted,
      cardPaymentDetailsEncrypted: cards.paymentDetailsEncrypted,
    })
    .from(portalCardMappings)
    .innerJoin(cards, eq(portalCardMappings.cardId, cards.id))
    .where(
      and(
        eq(portalCardMappings.portalAccountId, portalAccountId),
        eq(portalCardMappings.active, true),
        eq(cards.active, true),
        eq(cards.automationEnabled, true),
        or(isNull(cards.inactiveFrom), gte(cards.inactiveFrom, today)),
      ),
    );

  // Filter for only cards with valid payment details configured.
  // A decryption failure means the encryption key does not match the data —
  // almost always a wrong PORTAL_CREDENTIAL_ENCRYPTION_KEY for the
  // environment. Swallowing it would make every mapping look ineligible and
  // the worker would report "nothing eligible" and exit successfully, so it
  // is logged. The message never contains card data.
  let decryptionFailures = 0;
  const eligibleMappings = mappings.filter((m) => {
    if (m.cardPaymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(m.cardPaymentDetailsEncrypted, m.cardId);
        if (isValidPaymentDetails(dec)) return true;
      } catch {
        decryptionFailures++;
      }
    }
    if (m.mappingPaymentDetailsEncrypted) {
      try {
        const dec = decryptPaymentDetails(m.mappingPaymentDetailsEncrypted, m.id);
        if (isValidPaymentDetails(dec)) return true;
      } catch {
        decryptionFailures++;
      }
    }
    return false;
  });

  if (decryptionFailures > 0) {
    console.warn(
      `[automation] ${decryptionFailures} card mapping(s) could not be decrypted for account ${portalAccountId}. ` +
        'Check that PORTAL_CREDENTIAL_ENCRYPTION_KEY matches the environment of this database.',
    );
  }

  if (eligibleMappings.length === 0) return null;

  const cardMap = new Map(eligibleMappings.map((m) => [m.cardId, m]));
  const mappedCardIds = Array.from(cardMap.keys());

  // Query existing redemptions on this portal account to enforce (portal_account, card_type, period) limits
  const accountRedemptions = await db
    .select({
      bankCardTypeId: benefitInstances.bankCardTypeId,
      benefitId: benefitInstances.benefitId,
      overrideId: benefitInstances.overrideId,
      periodStart: benefitInstances.periodStart,
    })
    .from(portalOrderAttempts)
    .innerJoin(benefitInstances, eq(portalOrderAttempts.instanceId, benefitInstances.id))
    .where(
      and(
        eq(portalOrderAttempts.portalAccountId, portalAccountId),
        inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
      ),
    );

  const accountRedemptionSet = new Set(
    accountRedemptions.map(
      (r) => `${r.bankCardTypeId}:${r.benefitId || r.overrideId}:${r.periodStart}`
    ),
  );

  // 5a. Check Modern Ordering Queue first:
  // If user has configured an order queue, evaluate candidates directly in queue position order
  const queueItems = await db
    .select({
      id: orderingQueueItems.id,
      instanceId: orderingQueueItems.instanceId,
      position: orderingQueueItems.position,
      enabled: orderingQueueItems.enabled,
      chosenOptionId: orderingQueueItems.chosenOptionId,
      portalAccountId: orderingQueueItems.portalAccountId,
    })
    .from(orderingQueueItems)
    .where(
      and(
        eq(orderingQueueItems.workspaceId, account.workspaceId),
        eq(orderingQueueItems.enabled, true),
      ),
    )
    .orderBy(asc(orderingQueueItems.position));

  if (queueItems.length > 0) {
    const queueInstanceIds = queueItems.map((q) => q.instanceId);
    const instances = await db
      .select({
        id: benefitInstances.id,
        cardId: benefitInstances.cardId,
        bankCardTypeId: benefitInstances.bankCardTypeId,
        benefitId: benefitInstances.benefitId,
        overrideId: benefitInstances.overrideId,
        periodStart: benefitInstances.periodStart,
        orderDeadline: benefitInstances.orderDeadline,
        chosenOptionId: benefitInstances.chosenOptionId,
        generatedFromVersion: benefitInstances.generatedFromVersion,
      })
      .from(benefitInstances)
      .where(
        and(
          eq(benefitInstances.workspaceId, account.workspaceId),
          inArray(benefitInstances.id, queueInstanceIds),
          inArray(benefitInstances.cardId, mappedCardIds),
          eq(benefitInstances.orderStatus, 'Not Ordered'),
          // A portal refusal (benefit unavailable, card limit reached, already
          // ordered) means the portal will not serve this benefit for this
          // card, so it must not be picked up again on the next sweep. See
          // REQUIREMENTS.md §6 and RH#16.
          isNull(benefitInstances.portalRefusal),
          gte(benefitInstances.orderDeadline, today),
          isNull(benefitInstances.soldFor),
          eq(benefitInstances.archived, false),
        ),
      );

    if (instances.length > 0) {
      const blockingAttempts = await db
        .select({ instanceId: portalOrderAttempts.instanceId })
        .from(portalOrderAttempts)
        .where(
          and(
            inArray(portalOrderAttempts.instanceId, instances.map((i) => i.id)),
            inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
          ),
        );
      const blockedSet = new Set(blockingAttempts.map((b) => b.instanceId));
      const instMap = new Map(instances.map((i) => [i.id, i]));

      for (const qItem of queueItems) {
        if (blockedSet.has(qItem.instanceId)) continue;
        const inst = instMap.get(qItem.instanceId);
        if (!inst || !inst.benefitId) continue;

        // Skip if this portal account has already redeemed this (card_type, benefit, period)
        const instKey = `${inst.bankCardTypeId}:${inst.benefitId || inst.overrideId}:${inst.periodStart}`;
        if (accountRedemptionSet.has(instKey)) continue;

        const mapping = cardMap.get(inst.cardId);
        if (!mapping) continue;

        const chosenOpt = qItem.chosenOptionId ?? inst.chosenOptionId ?? null;

        // Check pick-one option requirements:
        if (inst.generatedFromVersion) {
          const opts = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(benefitOptions)
            .where(eq(benefitOptions.versionId, inst.generatedFromVersion));
          if (opts[0].count > 1 && !chosenOpt) {
            // Pick-one requires an option to be chosen. Skip if not selected yet.
            continue;
          }
        }

        return {
          instanceId: inst.id,
          cardId: inst.cardId,
          benefitId: inst.benefitId,
          orderDeadline: inst.orderDeadline,
          chosenOptionId: chosenOpt,
          portalCardId: mapping.portalCardId,
          portalCardbinId: mapping.portalCardbinId,
          ruleId: null,
          rulePriority: qItem.position,
          portalAccountId,
        };
      }
    }

    return null;
  }

  // 5b. Legacy Fallback: Fetch enabled rules for this account
  const rules = await db
    .select()
    .from(orderingRules)
    .where(and(eq(orderingRules.portalAccountId, portalAccountId), eq(orderingRules.enabled, true)))
    .orderBy(asc(orderingRules.priority), asc(orderingRules.createdAt));

  if (rules.length === 0) return null;

  const ruleIds = rules.map((r) => r.id);
  const ruleCards = await db.select().from(orderingRuleCards).where(inArray(orderingRuleCards.ruleId, ruleIds));
  const ruleBenefits = await db.select().from(orderingRuleBenefits).where(inArray(orderingRuleBenefits.ruleId, ruleIds));
  const ruleOptions = await db.select().from(orderingRuleOptionDefaults).where(inArray(orderingRuleOptionDefaults.ruleId, ruleIds));

  const ruleCardsMap = new Map<string, Set<string>>();
  for (const rc of ruleCards) {
    const s = ruleCardsMap.get(rc.ruleId) ?? new Set<string>();
    s.add(rc.cardId);
    ruleCardsMap.set(rc.ruleId, s);
  }

  const ruleBenefitsMap = new Map<string, Set<string>>();
  for (const rb of ruleBenefits) {
    const s = ruleBenefitsMap.get(rb.ruleId) ?? new Set<string>();
    s.add(rb.benefitId);
    ruleBenefitsMap.set(rb.ruleId, s);
  }

  const ruleOptionsMap = new Map<string, Map<string, string>>();
  for (const ro of ruleOptions) {
    const m = ruleOptionsMap.get(ro.ruleId) ?? new Map<string, string>();
    m.set(ro.benefitId, ro.optionId);
    ruleOptionsMap.set(ro.ruleId, m);
  }

  // 6. Find eligible instances for mapped cards
  // Must be:
  // - Not Ordered
  // - orderDeadline >= today
  // - not withdrawn, not skipped, not sold
  // - not already in an active/confirmed/uncertain attempt
  const instances = await db
    .select({
      id: benefitInstances.id,
      cardId: benefitInstances.cardId,
      bankCardTypeId: benefitInstances.bankCardTypeId,
      benefitId: benefitInstances.benefitId,
      overrideId: benefitInstances.overrideId,
      periodStart: benefitInstances.periodStart,
      orderDeadline: benefitInstances.orderDeadline,
      chosenOptionId: benefitInstances.chosenOptionId,
      generatedFromVersion: benefitInstances.generatedFromVersion,
    })
    .from(benefitInstances)
    .where(
      and(
        eq(benefitInstances.workspaceId, account.workspaceId),
        inArray(benefitInstances.cardId, mappedCardIds),
        eq(benefitInstances.orderStatus, 'Not Ordered'),
        // A portal refusal excludes the instance from automatic ordering —
        // see REQUIREMENTS.md §6 and RH#16.
        isNull(benefitInstances.portalRefusal),
        gte(benefitInstances.orderDeadline, today),
        isNull(benefitInstances.soldFor),
        eq(benefitInstances.archived, false),
      ),
    );

  if (instances.length === 0) return null;

  // Exclude instances with blocking attempts
  const instanceIds = instances.map((i) => i.id);
  const blockingAttempts = await db
    .select({ instanceId: portalOrderAttempts.instanceId })
    .from(portalOrderAttempts)
    .where(
      and(
        inArray(portalOrderAttempts.instanceId, instanceIds),
        inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
      ),
    );
  const blockedSet = new Set(blockingAttempts.map((b) => b.instanceId));

  const eligibleCandidates: Array<{
    candidate: CandidateNomination['candidate'];
    sortKey: { priority: number; deadline: string; id: string };
  }> = [];

  for (const inst of instances) {
    if (blockedSet.has(inst.id)) continue;
    if (!inst.benefitId) continue; // Custom benefit overrides without catalog benefit id skipped for automated portal

    // Skip if this portal account has already redeemed this (card_type, benefit, period)
    const instKey = `${inst.bankCardTypeId}:${inst.benefitId || inst.overrideId}:${inst.periodStart}`;
    if (accountRedemptionSet.has(instKey)) continue;

    const mapping = cardMap.get(inst.cardId);
    if (!mapping) continue;

    // Check which enabled rules match this instance
    for (const rule of rules) {
      const allowedCards = ruleCardsMap.get(rule.id);
      if (allowedCards && allowedCards.size > 0 && !allowedCards.has(inst.cardId)) {
        continue;
      }

      const allowedBenefits = ruleBenefitsMap.get(rule.id);
      if (allowedBenefits && allowedBenefits.size > 0 && !allowedBenefits.has(inst.benefitId)) {
        continue;
      }

      // Check pick-one option requirements:
      // If the catalog version has options, the rule must have a valid default option
      let chosenOpt = inst.chosenOptionId;
      if (!chosenOpt && inst.generatedFromVersion) {
        const defaultOpt = ruleOptionsMap.get(rule.id)?.get(inst.benefitId);
        if (defaultOpt) {
          // Verify defaultOpt belongs to generatedFromVersion
          const [validOption] = await db
            .select()
            .from(benefitOptions)
            .where(
              and(
                eq(benefitOptions.versionId, inst.generatedFromVersion),
                eq(benefitOptions.id, defaultOpt),
              ),
            );
          if (validOption) {
            chosenOpt = defaultOpt;
          }
        }
      }

      // Check if this catalog version is a pick-one category
      if (inst.generatedFromVersion) {
        const opts = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(benefitOptions)
          .where(eq(benefitOptions.versionId, inst.generatedFromVersion));
        if (opts[0].count > 1 && !chosenOpt) {
          // Pick-one requires an option default. If none is configured or valid, skip candidate.
          continue;
        }
      }

      eligibleCandidates.push({
        candidate: {
          instanceId: inst.id,
          cardId: inst.cardId,
          benefitId: inst.benefitId,
          orderDeadline: inst.orderDeadline,
          chosenOptionId: chosenOpt,
          portalCardId: mapping.portalCardId,
          portalCardbinId: mapping.portalCardbinId,
          ruleId: rule.id,
          rulePriority: rule.priority,
          portalAccountId,
        },
        sortKey: {
          priority: rule.priority,
          deadline: inst.orderDeadline,
          id: inst.id,
        },
      });

      // Match highest priority rule for this instance and move to next instance
      break;
    }
  }

  if (eligibleCandidates.length === 0) return null;

  // Sort candidates by:
  // 1. rule priority (asc)
  // 2. order deadline (asc)
  // 3. instance id (asc)
  eligibleCandidates.sort((a, b) => {
    if (a.sortKey.priority !== b.sortKey.priority) {
      return a.sortKey.priority - b.sortKey.priority;
    }
    if (a.sortKey.deadline !== b.sortKey.deadline) {
      return a.sortKey.deadline.localeCompare(b.sortKey.deadline);
    }
    return a.sortKey.id.localeCompare(b.sortKey.id);
  });

  return eligibleCandidates[0].candidate;
}

export async function recordPortalAccountCooldown(
  db: Database,
  portalAccountId: string,
  cooldownUntil: Date,
  reason: string = 'daily_limit_reached',
): Promise<void> {
  await db
    .update(portalAccounts)
    .set({
      cooldownUntil,
      statusDetailCode: reason,
      lastCheckedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(portalAccounts.id, portalAccountId));
}

export interface NextEligibleRunInfo {
  eligibleNow: boolean;
  nextRunAt: Date | null;
  accountLabel: string | null;
  eligibleAccounts?: Array<{ id: string; label: string }>;
  reason: 'ready_now' | 'waiting_for_cooldown' | 'no_accounts' | 'automation_paused';
}

export async function getNextEligibleRunTime(
  db: Database,
  workspaceId?: string,
): Promise<NextEligibleRunInfo> {
  const now = new Date();

  let isPaused = false;
  if (workspaceId) {
    const [settings] = await db
      .select()
      .from(automationSettings)
      .where(eq(automationSettings.workspaceId, workspaceId));
    if (!settings || !settings.enabled) {
      isPaused = true;
    }

    // Check if Global Order Queue has an immediate candidate ready
    const today = todayInIST(now);
    const globalNomination = await findCandidateFromGlobalQueue(db, workspaceId, today, { skipSync: true });
    if (globalNomination) {
      const eligibleAccounts =
        globalNomination.eligibleAccounts && globalNomination.eligibleAccounts.length > 0
          ? globalNomination.eligibleAccounts
          : [{ id: globalNomination.account.id, label: globalNomination.account.label }];
      if (isPaused) {
        return {
          eligibleNow: false,
          nextRunAt: null,
          accountLabel: globalNomination.account.label,
          eligibleAccounts,
          reason: 'automation_paused',
        };
      }
      return {
        eligibleNow: true,
        nextRunAt: now,
        accountLabel: globalNomination.account.label,
        eligibleAccounts,
        reason: 'ready_now',
      };
    }
  }

  const query = db
    .select()
    .from(portalAccounts)
    .where(
      and(
        eq(portalAccounts.active, true),
        eq(portalAccounts.automationEnabled, true),
        eq(portalAccounts.status, 'connected'),
        workspaceId ? eq(portalAccounts.workspaceId, workspaceId) : undefined,
      ),
    );

  const accounts = await query;
  if (accounts.length === 0) {
    return { eligibleNow: false, nextRunAt: null, accountLabel: null, eligibleAccounts: [], reason: 'no_accounts' };
  }

  // Filter to actionable accounts with active card mappings
  const accountIds = accounts.map((a) => a.id);
  const activeMappings = await db
    .select({ portalAccountId: portalCardMappings.portalAccountId })
    .from(portalCardMappings)
    .where(
      and(
        inArray(portalCardMappings.portalAccountId, accountIds),
        eq(portalCardMappings.active, true),
      ),
    );

  const mappedAccountIds = new Set(activeMappings.map((m) => m.portalAccountId));
  const actionableAccounts = accounts.filter((a) => mappedAccountIds.has(a.id));
  const candidateAccounts = actionableAccounts.length > 0 ? actionableAccounts : accounts;

  const readyAccounts = candidateAccounts.filter(
    (a) => !a.cooldownUntil || new Date(a.cooldownUntil) <= now,
  );

  if (readyAccounts.length > 0) {
    const eligibleAccounts = readyAccounts
      .map((a) => ({ id: a.id, label: a.label }))
      .sort((a, b) => a.label.localeCompare(b.label));
    if (isPaused) {
      return {
        eligibleNow: false,
        nextRunAt: null,
        accountLabel: readyAccounts[0].label,
        eligibleAccounts,
        reason: 'automation_paused',
      };
    }
    return {
      eligibleNow: true,
      nextRunAt: now,
      accountLabel: readyAccounts[0].label,
      eligibleAccounts,
      reason: 'ready_now',
    };
  }

  // All actionable accounts are in cooldown; find the earliest one to unlock
  const sorted = [...candidateAccounts].sort((a, b) => {
    const tA = a.cooldownUntil ? new Date(a.cooldownUntil).getTime() : 0;
    const tB = b.cooldownUntil ? new Date(b.cooldownUntil).getTime() : 0;
    return tA - tB;
  });

  const earliest = sorted[0];
  return {
    eligibleNow: false,
    nextRunAt: earliest.cooldownUntil ? new Date(earliest.cooldownUntil) : null,
    accountLabel: earliest.label,
    eligibleAccounts: [],
    reason: isPaused ? 'automation_paused' : 'waiting_for_cooldown',
  };
}

export async function requestManualAutomationRun(ctx: Ctx): Promise<void> {
  await ctx.db
    .update(automationSettings)
    .set({
      triggerRequestedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(automationSettings.workspaceId, ctx.workspaceId));
}

