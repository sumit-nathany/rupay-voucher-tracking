/**
 * Drizzle schema for the RuPay Voucher Tracker (PLAN.md v8.0, "Database").
 *
 * All 12 tables live in the non-public `app` Postgres schema, which PostgREST
 * must NOT expose (PLAN.md Security model #1, preferred lockdown). The
 * REVOKE / default-privilege half of the lockdown is in a hand-written
 * migration (drizzle/*_lockdown.sql).
 *
 * No table has a foreign key to auth.users (PLAN.md Database notes).
 * Every UNIQUE ... NULLS NOT DISTINCT is expressed natively via
 * `.nullsNotDistinct()`; composite FKs via foreignKey().
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const app = pgSchema("app");

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).defaultNow();


// ── Layer 0: tenant ─────────────────────────────────────────────────────────

export const workspaces = app.table("workspaces", {
  id: id(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const workspaceMembers = app.table(
  "workspace_members",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    // Supabase auth.users.id. Deliberately NO FK to auth.users.
    userId: uuid("user_id").notNull().unique("workspace_members_user_id_key"),
    role: text("role").notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [check("workspace_members_role_check", sql`${t.role} IN ('admin','member')`)],
);

// ── Layer 1: holders ────────────────────────────────────────────────────────

export const cardHolders = app.table(
  "card_holders",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    email: text("email"),
    active: boolean("active").default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique("card_holders_workspace_id_name_key").on(t.workspaceId, t.name),
    unique("card_holders_workspace_id_id_key").on(t.workspaceId, t.id),
  ],
);

// ── Global reference data (no workspace_id) ─────────────────────────────────

// Card variants as shown on the RuPay portal (Select Debit, Select Credit, ...).
// Data, not code: system admins add or rename them from the admin page.
export const cardVariants = app.table(
  "card_variants",
  {
    id: id(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    // The RuPay portal's `cardtype` number for this variant (41 = Select Debit). See docs/rupay-portal-api.md.
    portalCardType: integer("portal_card_type"),
    active: boolean("active").default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique("card_variants_name_key").on(t.name),
    unique("card_variants_portal_card_type_key").on(t.portalCardType),
  ],
);

export const bankCardTypes = app.table(
  "bank_card_types",
  {
    id: id(),
    // Full card name exactly as listed by the portal, e.g. "PNB Salary Excel RuPay Select Card".
    // Bank and card are not split: the listed names cannot be split reliably.
    displayName: text("display_name").notNull(),
    // NULL only for rows created before variants existed; admins assign one.
    variantId: uuid("variant_id").references(() => cardVariants.id),
    // Legacy columns from the spreadsheet seed. New rows leave them NULL.
    bankName: text("bank_name"),
    cardType: text("card_type"),
    // The RuPay portal's card `id` (e.g. 151 = PNB Salary Imperial). See docs/rupay-portal-api.md.
    portalCardId: integer("portal_card_id"),
    network: text("network").notNull().default("RuPay"),
    curationStatus: text("curation_status").notNull().default("uncurated"),
    active: boolean("active").default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "bank_card_types_curation_status_check",
      sql`${t.curationStatus} IN ('uncurated','curated','no_benefits')`,
    ),
    unique("bank_card_types_bank_name_card_type_network_key").on(
      t.bankName,
      t.cardType,
      t.network,
    ),
    unique("bank_card_types_portal_card_id_key").on(t.portalCardId),
    unique("bank_card_types_variant_display_name_key")
      .on(t.variantId, t.displayName)
      .nullsNotDistinct(),
  ],
);

export const benefits = app.table(
  "benefits",
  {
    id: id(),
    bankCardTypeId: uuid("bank_card_type_id")
      .notNull()
      .references(() => bankCardTypes.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("benefits_id_bank_card_type_id_key").on(t.id, t.bankCardTypeId),
    index("idx_benefits_bank_card_type").on(t.bankCardTypeId),
  ],
);

export const benefitCatalogVersions = app.table(
  "benefit_catalog_versions",
  {
    id: id(),
    benefitId: uuid("benefit_id")
      .notNull()
      .references(() => benefits.id),
    benefitType: text("benefit_type").notNull(),
    benefitProvider: text("benefit_provider"),
    exactBenefit: text("exact_benefit").notNull(),
    frequency: text("frequency").notNull(),
    instanceCount: integer("instance_count").notNull().default(1),
    defaultCashValue: numeric("default_cash_value", { precision: 10, scale: 2 }),
    /** `voucher` = gift card / redeemable benefit; `discount` = coupon-style offer. */
    offerKind: text("offer_kind").notNull().default("voucher"),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "benefit_catalog_versions_offer_kind_check",
      sql`${t.offerKind} IN ('voucher','discount')`,
    ),
    check(
      "benefit_catalog_versions_frequency_check",
      sql`${t.frequency} IN ('Annual','6 months','Quarterly','Monthly')`,
    ),
    check("benefit_catalog_versions_instance_count_check", sql`${t.instanceCount} >= 1`),
    check(
      "benefit_catalog_versions_effective_range_check",
      sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`,
    ),
    unique("benefit_catalog_versions_id_benefit_id_key").on(t.id, t.benefitId),
    index("idx_benefit_catalog_versions_lookup").on(
      t.benefitId,
      t.effectiveFrom,
      t.effectiveTo,
    ),
  ],
);

// Choices inside a "redeem any one" benefit: the card gets ONE redemption per
// period and the holder picks which of these offers to take. A version with no
// options is an ordinary single-offer benefit.
export const benefitOptions = app.table(
  "benefit_options",
  {
    id: id(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => benefitCatalogVersions.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    offerName: text("offer_name").notNull(),
    cashValue: numeric("cash_value", { precision: 10, scale: 2 }),
    // Portal `productid`, so a re-import can match offers. See docs/rupay-portal-api.md.
    portalOfferId: integer("portal_offer_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique("benefit_options_version_provider_offer_key").on(t.versionId, t.provider, t.offerName),
    index("idx_benefit_options_version").on(t.versionId),
  ],
);

export const systemAdmins = app.table("system_admins", {
  id: id(),
  // Supabase auth.users.id. Deliberately NO FK to auth.users.
  userId: uuid("user_id").notNull().unique("system_admins_user_id_key"),
  createdAt: createdAt(),
});

// ── Per-workspace data ──────────────────────────────────────────────────────

export const cards = app.table(
  "cards",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    holderId: uuid("holder_id").notNull(),
    bankCardTypeId: uuid("bank_card_type_id")
      .notNull()
      .references(() => bankCardTypes.id),
    displayName: text("display_name").notNull(),
    lastDigits: text("last_digits").notNull().default("0000"),
    // Convenience default only; the app overwrites with the Asia/Kolkata today.
    trackingFrom: date("tracking_from", { mode: "string" })
      .notNull()
      .default(sql`CURRENT_DATE`),
    active: boolean("active").default(true),
    automationEnabled: boolean("automation_enabled").notNull().default(true),
    inactiveFrom: date("inactive_from", { mode: "string" }),
    paymentDetailsEncrypted: text("payment_details_encrypted"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("cards_workspace_id_id_key").on(t.workspaceId, t.id),
    unique("cards_workspace_id_id_bank_card_type_id_key").on(
      t.workspaceId,
      t.id,
      t.bankCardTypeId,
    ),
    foreignKey({
      name: "cards_workspace_id_holder_id_fkey",
      columns: [t.workspaceId, t.holderId],
      foreignColumns: [cardHolders.workspaceId, cardHolders.id],
    }),
    index("idx_cards_workspace_holder").on(t.workspaceId, t.holderId),
    index("idx_cards_bank_card_type").on(t.bankCardTypeId),
  ],
);

export const cardBenefitOverrides = app.table(
  "card_benefit_overrides",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull(),
    cardId: uuid("card_id").notNull(),
    bankCardTypeId: uuid("bank_card_type_id").notNull(),
    kind: text("kind").notNull(),
    benefitId: uuid("benefit_id"),
    benefitType: text("benefit_type"),
    benefitProvider: text("benefit_provider"),
    exactBenefit: text("exact_benefit"),
    frequency: text("frequency"),
    instanceCount: integer("instance_count"),
    defaultCashValue: numeric("default_cash_value", { precision: 10, scale: 2 }),
    offerKind: text("offer_kind").notNull().default("voucher"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check("card_benefit_overrides_offer_kind_check", sql`${t.offerKind} IN ('voucher','discount')`),
    check("card_benefit_overrides_kind_check", sql`${t.kind} IN ('add','suppress')`),
    check(
      "card_benefit_overrides_frequency_check",
      sql`${t.frequency} IS NULL OR ${t.frequency} IN ('Annual','6 months','Quarterly','Monthly')`,
    ),
    check(
      "card_benefit_overrides_instance_count_check",
      sql`${t.instanceCount} IS NULL OR ${t.instanceCount} >= 1`,
    ),
    check(
      "card_benefit_overrides_kind_shape_check",
      sql`(${t.kind} = 'suppress' AND ${t.benefitId} IS NOT NULL AND ${t.benefitType} IS NULL)
        OR
        (${t.kind} = 'add' AND ${t.benefitId} IS NULL AND ${t.benefitType} IS NOT NULL AND ${t.exactBenefit} IS NOT NULL AND ${t.frequency} IS NOT NULL AND ${t.instanceCount} IS NOT NULL)`,
    ),
    unique("card_benefit_overrides_workspace_id_id_key").on(t.workspaceId, t.id),
    unique("card_benefit_overrides_workspace_id_card_id_id_key").on(
      t.workspaceId,
      t.cardId,
      t.id,
    ),
    // UNIQUE NULLS NOT DISTINCT — required; default NULLS DISTINCT would never fire.
    unique("card_benefit_overrides_identity_key")
      .on(t.cardId, t.kind, t.benefitId, t.benefitType, t.benefitProvider, t.exactBenefit)
      .nullsNotDistinct(),
    foreignKey({
      name: "card_benefit_overrides_workspace_id_card_id_fkey",
      columns: [t.workspaceId, t.cardId],
      foreignColumns: [cards.workspaceId, cards.id],
    }),
    foreignKey({
      name: "card_benefit_overrides_card_type_fkey",
      columns: [t.workspaceId, t.cardId, t.bankCardTypeId],
      foreignColumns: [cards.workspaceId, cards.id, cards.bankCardTypeId],
    }),
    foreignKey({
      name: "card_benefit_overrides_benefit_type_fkey",
      columns: [t.benefitId, t.bankCardTypeId],
      foreignColumns: [benefits.id, benefits.bankCardTypeId],
    }),
  ],
);

// Workspace-wide valuation overrides for benefits.
// Replaces the shared catalog's nominal default value for a given benefit
// across all cards in the workspace.
export const benefitValueOverrides = app.table(
  "benefit_value_overrides",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    benefitName: text("benefit_name").notNull(),
    benefitType: text("benefit_type"),
    benefitProvider: text("benefit_provider"),
    benefitId: uuid("benefit_id"),
    customValue: numeric("custom_value", { precision: 10, scale: 2 }).notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [
    check("benefit_value_overrides_custom_value_check", sql`${t.customValue} >= 0`),
    unique("benefit_value_overrides_workspace_id_id_key").on(t.workspaceId, t.id),
    unique("benefit_value_overrides_workspace_benefit_name_key").on(
      t.workspaceId,
      t.benefitName,
    ),
    foreignKey({
      name: "benefit_value_overrides_workspace_id_fkey",
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }),
  ],
);

export const portalAccounts = app.table(
  "portal_accounts",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    credentialsEncrypted: text("credentials_encrypted").notNull(),
    phoneNumber: text("phone_number"),
    active: boolean("active").notNull().default(true),
    automationEnabled: boolean("automation_enabled").notNull().default(true),
    status: text("status").notNull().default("connected"),
    lastConfirmedOrderAt: timestamp("last_confirmed_order_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    statusDetailCode: text("status_detail_code"),
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check(
      "portal_accounts_status_check",
      sql`${t.status} IN ('connected', 'paused', 'credentials_expired', 'challenge_required', 'portal_changed', 'needs_attention')`,
    ),
    unique("portal_accounts_workspace_id_id_key").on(t.workspaceId, t.id),
    unique("portal_accounts_workspace_id_label_key").on(t.workspaceId, t.label),
  ],
);

export const benefitInstances = app.table(
  "benefit_instances",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull(),
    cardId: uuid("card_id").notNull(),
    bankCardTypeId: uuid("bank_card_type_id").notNull(),
    benefitId: uuid("benefit_id"),
    overrideId: uuid("override_id"),
    generatedFromVersion: uuid("generated_from_version"),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    periodLabel: text("period_label").notNull(),
    instanceNumber: integer("instance_number").notNull().default(1),
    orderStatus: text("order_status").notNull().default("Not Ordered"),
    soldFor: numeric("sold_for", { precision: 10, scale: 2 }),
    cashValue: numeric("cash_value", { precision: 10, scale: 2 }),
    orderDate: date("order_date", { mode: "string" }),
    expiryDate: date("expiry_date", { mode: "string" }),
    orderDeadline: date("order_deadline", { mode: "string" }).notNull(),
    rupayBookingId: text("rupay_booking_id"),
    portalAccountId: uuid("portal_account_id"),
    codeEncrypted: text("code_encrypted"),
    comments: text("comments"),
    // ── Portal refusal ──────────────────────────────────────────────────
    // The RuPay portal or the bank refused the order outright: the benefit is
    // no longer available for this card, the card's limit for this benefit is
    // used up, or the portal says it is already ordered. This is a fact about
    // the portal's view of the entitlement, not a stage of the order, so it is
    // tracked in its own columns rather than as an order_status value — see
    // REQUIREMENTS.md §6 and RH#16. A refused instance is excluded from
    // automatic ordering for its period; the user can dismiss it to retry.
    portalRefusal: text("portal_refusal"),
    portalRefusalSource: text("portal_refusal_source"),
    portalRefusalDetail: text("portal_refusal_detail"),
    portalRefusalAt: timestamp("portal_refusal_at", { withTimezone: true }),
    // Which offer was taken, for a "redeem any one" benefit. Must belong to generated_from_version (checked in app).
    chosenOptionId: uuid("chosen_option_id").references(() => benefitOptions.id, { onDelete: "set null" }),
    // Archive flag for frequency migrations / data corrections
    archived: boolean("archived").default(false).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by"),
    archiveReason: text("archive_reason"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [
    check("benefit_instances_instance_number_check", sql`${t.instanceNumber} >= 1`),
    check(
      "benefit_instances_order_status_check",
      sql`${t.orderStatus} IN ('Not Ordered','Ordered but Coupon not received','Coupon Received','Coupon Redeemed','Skipped','Withdrawn')`,
    ),
    check(
      "benefit_instances_portal_refusal_check",
      sql`${t.portalRefusal} IS NULL OR ${t.portalRefusal} IN ('benefit_unavailable','card_limit_reached','already_ordered')`,
    ),
    check(
      "benefit_instances_portal_refusal_source_check",
      sql`${t.portalRefusalSource} IS NULL OR ${t.portalRefusalSource} IN ('rupay_portal','bank')`,
    ),
    check(
      "benefit_instances_one_source_check",
      sql`num_nonnulls(${t.benefitId}, ${t.overrideId}) = 1`,
    ),
    unique("benefit_instances_workspace_id_id_key").on(t.workspaceId, t.id),
    unique("benefit_instances_identity_key")
      .on(t.cardId, t.benefitId, t.overrideId, t.periodStart, t.instanceNumber, t.archived)
      .nullsNotDistinct(),
    uniqueIndex("benefit_instances_workspace_booking_unique")
      .on(t.workspaceId, t.rupayBookingId)
      .where(sql`${t.rupayBookingId} IS NOT NULL`),
    foreignKey({
      name: "benefit_instances_workspace_id_card_id_fkey",
      columns: [t.workspaceId, t.cardId],
      foreignColumns: [cards.workspaceId, cards.id],
    }),
    foreignKey({
      name: "benefit_instances_override_fkey",
      columns: [t.workspaceId, t.cardId, t.overrideId],
      foreignColumns: [
        cardBenefitOverrides.workspaceId,
        cardBenefitOverrides.cardId,
        cardBenefitOverrides.id,
      ],
    }),
    foreignKey({
      name: "benefit_instances_benefit_card_type_fkey",
      columns: [t.benefitId, t.bankCardTypeId],
      foreignColumns: [benefits.id, benefits.bankCardTypeId],
    }),
    foreignKey({
      name: "benefit_instances_card_type_fkey",
      columns: [t.workspaceId, t.cardId, t.bankCardTypeId],
      foreignColumns: [cards.workspaceId, cards.id, cards.bankCardTypeId],
    }),
    foreignKey({
      name: "benefit_instances_version_fkey",
      columns: [t.generatedFromVersion, t.benefitId],
      foreignColumns: [benefitCatalogVersions.id, benefitCatalogVersions.benefitId],
    }),
    foreignKey({
      name: "benefit_instances_portal_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("set null"),
    index("idx_benefit_instances_portal_account").on(t.workspaceId, t.portalAccountId),
    index("idx_benefit_instances_archived").on(t.archived),
    index("idx_benefit_instances_workspace_archived_period").on(
      t.workspaceId,
      t.archived,
      t.periodStart,
      t.periodEnd,
    ),
    index("idx_benefit_instances_workspace_archived_status_end").on(
      t.workspaceId,
      t.archived,
      t.orderStatus,
      t.periodEnd,
    ),
    index("idx_benefit_instances_expiring")
      .on(t.workspaceId, t.expiryDate)
      .where(sql`${t.archived} = false AND ${t.orderStatus} = 'Coupon Received' AND ${t.soldFor} IS NULL`),
    index("idx_benefit_instances_workspace_card").on(t.workspaceId, t.cardId),
    index("idx_benefit_instances_workspace_override").on(t.workspaceId, t.overrideId),
    index("idx_benefit_instances_benefit").on(t.benefitId),
  ],
);

// ── Reminders (schema only; wired up in a later phase) ──────────────────────

export const notificationPreferences = app.table(
  "notification_preferences",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    holderId: uuid("holder_id").notNull().unique("notification_preferences_holder_id_key"),
    emailEnabled: boolean("email_enabled").default(true),
    telegramEnabled: boolean("telegram_enabled"),
    whatsappEnabled: boolean("whatsapp_enabled"),
    digestHourIst: integer("digest_hour_ist"),
    daysBefore: integer("days_before").array().default(sql`'{7, 3, 1}'`),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "notification_preferences_workspace_id_holder_id_fkey",
      columns: [t.workspaceId, t.holderId],
      foreignColumns: [cardHolders.workspaceId, cardHolders.id],
    }),
  ],
);

export const workspaceNotificationSettings = app.table(
  "workspace_notification_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    muted: boolean("muted").notNull().default(false),
    emailEnabled: boolean("email_enabled").notNull().default(true),
    telegramEnabled: boolean("telegram_enabled").notNull().default(true),
    whatsappEnabled: boolean("whatsapp_enabled").notNull().default(false),
    daysBefore: integer("days_before").array().notNull().default(sql`'{7,3,1}'`),
    digestHourIst: integer("digest_hour_ist").notNull().default(9),
    staleOrderDays: integer("stale_order_days").notNull().default(7),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check(
      "workspace_notification_settings_digest_hour_check",
      sql`${t.digestHourIst} >= 0 AND ${t.digestHourIst} <= 23`,
    ),
  ],
);

export const notificationUnsubscribeTokens = app.table(
  "notification_unsubscribe_tokens",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash")
      .notNull()
      .unique("notification_unsubscribe_tokens_hash_key"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt().notNull(),
  },
  (t) => [
    index("idx_notification_unsubscribe_workspace").on(t.workspaceId),
  ],
);

export const catalogCardTypeRequests = app.table(
  "catalog_card_type_requests",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    holderId: uuid("holder_id"),
    bankName: text("bank_name").notNull(),
    cardName: text("card_name").notNull(),
    lastFour: text("last_four"),
    note: text("note"),
    status: text("status").notNull().default("pending"),
    createdCatalogTypeId: uuid("created_catalog_type_id").references(() => bankCardTypes.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedByUserId: uuid("resolved_by_user_id"),
  },
  (t) => [
    check(
      "catalog_card_type_requests_status_check",
      sql`${t.status} IN ('pending', 'approved', 'rejected')`,
    ),
    foreignKey({
      name: "catalog_card_type_requests_holder_fkey",
      columns: [t.workspaceId, t.holderId],
      foreignColumns: [cardHolders.workspaceId, cardHolders.id],
    }).onDelete("set null"),
    index("idx_catalog_card_type_requests_workspace_status").on(t.workspaceId, t.status),
  ],
);

export const reminderLog = app.table(
  "reminder_log",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => benefitInstances.id),
    reminderType: text("reminder_type").notNull(),
    daysBefore: integer("days_before"),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow(),
    channel: text("channel").default("email"),
  },
  (t) => [
    check(
      "reminder_log_reminder_type_check",
      sql`${t.reminderType} IN ('expiry','order_lapse','stale_order')`,
    ),
    unique("reminder_log_instance_id_reminder_type_days_before_key").on(
      t.instanceId,
      t.reminderType,
      t.daysBefore,
    ),
  ],
);

// ── Automated RuPay Ordering ────────────────────────────────────────────────

export const automationSettings = app.table("automation_settings", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  whatsappPhoneNumber: text("whatsapp_phone_number"),
  telegramChatId: text("telegram_chat_id"),
  triggerRequestedAt: timestamp("trigger_requested_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const portalCardMappings = app.table(
  "portal_card_mappings",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    portalAccountId: uuid("portal_account_id").notNull(),
    cardId: uuid("card_id").notNull(),
    paymentDetailsEncrypted: text("payment_details_encrypted"),
    portalCardId: text("portal_card_id"),
    portalCardbinId: text("portal_cardbin_id"),
    portalCardLabel: text("portal_card_label"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("portal_card_mappings_account_card_key").on(t.portalAccountId, t.cardId),
    foreignKey({
      name: "portal_card_mappings_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "portal_card_mappings_card_fkey",
      columns: [t.workspaceId, t.cardId],
      foreignColumns: [cards.workspaceId, cards.id],
    }).onDelete("cascade"),
  ],
);

export const orderingRules = app.table(
  "ordering_rules",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    portalAccountId: uuid("portal_account_id").notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    priority: integer("priority").notNull().default(10),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("ordering_rules_account_name_key").on(t.portalAccountId, t.name),
    foreignKey({
      name: "ordering_rules_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("cascade"),
  ],
);

export const orderingRuleCards = app.table(
  "ordering_rule_cards",
  {
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => orderingRules.id, { onDelete: "cascade" }),
    cardId: uuid("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.cardId] })],
);

export const orderingRuleBenefits = app.table(
  "ordering_rule_benefits",
  {
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => orderingRules.id, { onDelete: "cascade" }),
    benefitId: uuid("benefit_id")
      .notNull()
      .references(() => benefits.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.benefitId] })],
);

export const orderingRuleOptionDefaults = app.table(
  "ordering_rule_option_defaults",
  {
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => orderingRules.id, { onDelete: "cascade" }),
    benefitId: uuid("benefit_id")
      .notNull()
      .references(() => benefits.id, { onDelete: "cascade" }),
    optionId: uuid("option_id")
      .notNull()
      .references(() => benefitOptions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.benefitId] })],
);

export const orderingQueueItems = app.table(
  "ordering_queue_items",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => benefitInstances.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    enabled: boolean("enabled").notNull().default(true),
    chosenOptionId: uuid("chosen_option_id").references(() => benefitOptions.id, { onDelete: "set null" }),
    portalAccountId: uuid("portal_account_id").references(() => portalAccounts.id, { onDelete: "set null" }),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("ordering_queue_workspace_instance_key").on(t.workspaceId, t.instanceId),
    index("idx_ordering_queue_position").on(t.workspaceId, t.position),
  ],
);

export const orderingJobRuns = app.table(
  "ordering_job_runs",
  {
    id: id(),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    accountsProcessed: integer("accounts_processed").notNull().default(0),
    ordersConfirmed: integer("orders_confirmed").notNull().default(0),
    ordersFailed: integer("orders_failed").notNull().default(0),
    failureCode: text("failure_code"),
  },
  (t) => [
    check(
      "ordering_job_runs_status_check",
      sql`${t.status} IN ('running', 'completed', 'failed')`,
    ),
  ],
);

export const portalOrderAttempts = app.table(
  "portal_order_attempts",
  {
    id: id(),
    jobRunId: uuid("job_run_id").references(() => orderingJobRuns.id, { onDelete: "set null" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    portalAccountId: uuid("portal_account_id").notNull(),
    ruleId: uuid("rule_id").references(() => orderingRules.id, { onDelete: "set null" }),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => benefitInstances.id, { onDelete: "cascade" }),
    state: text("state").notNull(),
    reservedAt: timestamp("reserved_at", { withTimezone: true }).notNull().defaultNow(),
    submissionStartedAt: timestamp("submission_started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    bookingReference: text("booking_reference"),
    failureCode: text("failure_code"),
  },
  (t) => [
    check(
      "portal_order_attempts_state_check",
      sql`${t.state} IN ('reserved', 'submitting', 'confirmed', 'failed_pre_submit', 'uncertain', 'resolved_no_order', 'cancelled')`,
    ),
    foreignKey({
      name: "portal_order_attempts_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("cascade"),
    index("portal_order_attempts_account_submission_idx").on(t.portalAccountId, t.submissionStartedAt.desc()),
    index("portal_order_attempts_workspace_instance_idx").on(t.workspaceId, t.instanceId),
    index("idx_portal_order_attempts_state_lease").on(t.state, t.leaseExpiresAt),
  ],
);

export const portalOrderOtpChallenges = app.table(
  "portal_order_otp_challenges",
  {
    id: id(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => portalOrderAttempts.id, { onDelete: "cascade" }),
    portalAccountId: uuid("portal_account_id")
      .notNull()
      .references(() => portalAccounts.id, { onDelete: "cascade" }),
    phoneNumber: text("phone_number"),
    telegramChatId: text("telegram_chat_id"),
    channel: text("channel").notNull().default("whatsapp"),
    status: text("status").notNull().default("pending"),
    otpCode: text("otp_code"),
    messageId: text("message_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check(
      "portal_order_otp_challenges_status_check",
      sql`${t.status} IN ('pending', 'received', 'expired', 'failed')`,
    ),
    index("portal_order_otp_challenges_phone_pending_idx").on(t.phoneNumber, t.status),
    index("portal_order_otp_challenges_telegram_pending_idx").on(t.telegramChatId, t.status),
  ],
);

export const portalOrderPreorderSessions = app.table(
  "portal_order_preorder_sessions",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => benefitInstances.id, { onDelete: "cascade" }),
    selectedInstanceId: uuid("selected_instance_id")
      .references(() => benefitInstances.id, { onDelete: "set null" }),
    telegramChatId: text("telegram_chat_id").notNull(),
    messageId: text("message_id"),
    status: text("status").notNull().default("pending"), // 'pending' | 'browsing' | 'proceed' | 'benefit_selected' | 'option_selected' | 'skipped' | 'expired'
    selectedOptionId: uuid("selected_option_id"),
    selectedOptionName: text("selected_option_name"),
    metadata: jsonb("metadata").$type<{
      availableBenefits?: Array<{
        instanceId: string;
        benefitType: string;
        benefitProvider: string;
        exactBenefit: string;
        cashValue: string;
        optionCount: number;
      }>;
      availableBenefitIds?: string[];
      pendingInstanceId?: string;
      availableOptionIds?: string[];
      cardId?: string;
      portalAccountId?: string;
    }>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("portal_order_preorder_sessions_status_idx").on(t.status, t.expiresAt),
  ],
);

// ── Inbound Voucher Email Ingestion ─────────────────────────────────────────

export const inboundMailboxes = app.table(
  "inbound_mailboxes",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Null = workspace-wide mailbox matching across all portal accounts in the workspace.
    portalAccountId: uuid("portal_account_id"),
    // Opaque high-entropy token used in vouchers+<token>@in.cardperks.in.
    aliasToken: text("alias_token").notNull().unique("inbound_mailboxes_alias_token_key"),
    status: text("status").notNull().default("active"),
    createdAt: createdAt().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
  },
  (t) => [
    check("inbound_mailboxes_status_check", sql`${t.status} IN ('active', 'revoked', 'rotated')`),
    unique("inbound_mailboxes_workspace_id_id_key").on(t.workspaceId, t.id),
    uniqueIndex("inbound_mailboxes_active_account_unique")
      .on(t.workspaceId, t.portalAccountId)
      .where(sql`${t.status} = 'active' AND ${t.portalAccountId} IS NOT NULL`),
    uniqueIndex("inbound_mailboxes_active_workspace_unique")
      .on(t.workspaceId)
      .where(sql`${t.status} = 'active' AND ${t.portalAccountId} IS NULL`),
    foreignKey({
      name: "inbound_mailboxes_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("cascade"),
    index("idx_inbound_mailboxes_workspace_account").on(t.workspaceId, t.portalAccountId),
  ],
);

export const inboundMessages = app.table(
  "inbound_messages",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    mailboxId: uuid("mailbox_id").notNull(),
    // Null when ingested via a workspace-wide mailbox.
    portalAccountId: uuid("portal_account_id"),
    providerEventId: text("provider_event_id").notNull().unique("inbound_messages_provider_event_key"),
    sourceMessageKey: text("source_message_key").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    senderDomain: text("sender_domain"),
    subjectRedacted: text("subject_redacted"),
    parseState: text("parse_state").notNull().default("pending"),
    parserId: text("parser_id"),
    parserVersion: text("parser_version"),
    extractedType: text("extracted_type"),
    // AES-256-GCM envelope bound to inbound_messages.id; cleared after accept/reject/retention TTL.
    extractedEncrypted: text("extracted_encrypted"),
    reviewState: text("review_state").notNull().default("none"),
    reviewReason: text("review_reason"),
    matchedInstanceId: uuid("matched_instance_id"),
    retentionExpiresAt: timestamp("retention_expires_at", { withTimezone: true }),
    createdAt: createdAt().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check(
      "inbound_messages_parse_state_check",
      sql`${t.parseState} IN ('pending', 'parsed', 'unrecognized', 'failed')`,
    ),
    check(
      "inbound_messages_extracted_type_check",
      sql`${t.extractedType} IS NULL OR ${t.extractedType} IN ('order_confirmation', 'voucher_delivery')`,
    ),
    check(
      "inbound_messages_review_state_check",
      sql`${t.reviewState} IN ('none', 'auto_applied', 'needs_review', 'accepted', 'rejected')`,
    ),
    unique("inbound_messages_workspace_id_id_key").on(t.workspaceId, t.id),
    unique("inbound_messages_workspace_source_key").on(t.workspaceId, t.sourceMessageKey),
    foreignKey({
      name: "inbound_messages_mailbox_fkey",
      columns: [t.workspaceId, t.mailboxId],
      foreignColumns: [inboundMailboxes.workspaceId, inboundMailboxes.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbound_messages_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbound_messages_matched_instance_fkey",
      columns: [t.workspaceId, t.matchedInstanceId],
      foreignColumns: [benefitInstances.workspaceId, benefitInstances.id],
    }).onDelete("set null"),
    index("idx_inbound_messages_workspace_review").on(t.workspaceId, t.reviewState, t.receivedAt.desc()),
    index("idx_inbound_messages_retention").on(t.retentionExpiresAt).where(sql`${t.extractedEncrypted} IS NOT NULL`),
  ],
);

export const inboundMessageMatches = app.table(
  "inbound_message_matches",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").notNull(),
    instanceId: uuid("instance_id").notNull(),
    confidence: text("confidence").notNull(),
    matchReason: text("match_reason").notNull(),
    decision: text("decision").notNull(),
    fieldsChanged: text("fields_changed").array(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: createdAt().notNull(),
  },
  (t) => [
    check("inbound_message_matches_confidence_check", sql`${t.confidence} IN ('high', 'medium', 'low')`),
    check(
      "inbound_message_matches_decision_check",
      sql`${t.decision} IN ('candidate', 'auto_applied', 'accepted', 'rejected')`,
    ),
    unique("inbound_message_matches_message_instance_key").on(t.messageId, t.instanceId),
    foreignKey({
      name: "inbound_message_matches_message_fkey",
      columns: [t.workspaceId, t.messageId],
      foreignColumns: [inboundMessages.workspaceId, inboundMessages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbound_message_matches_instance_fkey",
      columns: [t.workspaceId, t.instanceId],
      foreignColumns: [benefitInstances.workspaceId, benefitInstances.id],
    }).onDelete("cascade"),
    index("idx_inbound_message_matches_workspace_message").on(t.workspaceId, t.messageId),
  ],
);

// ── Automated RuPay Order Sync Proposals ────────────────────────────────────

export const rupaySyncProposals = app.table(
  "rupay_sync_proposals",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    portalAccountId: uuid("portal_account_id").notNull(),
    bookingId: text("booking_id").notNull(),
    transactionId: text("transaction_id"),
    serviceName: text("service_name").notNull().default(""),
    providerName: text("provider_name").notNull().default(""),
    productName: text("product_name").notNull().default(""),
    orderDate: date("order_date", { mode: "string" }),
    rawStatus: text("raw_status").notNull(),
    // AES-256-GCM envelope bound to rupay_sync_proposals.id; NEVER plaintext.
    codeEncrypted: text("code_encrypted"),
    proposalStatus: text("proposal_status").notNull().default("pending"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "rupay_sync_proposals_status_check",
      sql`${t.proposalStatus} IN ('pending', 'merged', 'dismissed')`,
    ),
    unique("rupay_sync_proposals_workspace_account_booking_key").on(
      t.workspaceId,
      t.portalAccountId,
      t.bookingId,
    ),
    foreignKey({
      name: "rupay_sync_proposals_account_fkey",
      columns: [t.workspaceId, t.portalAccountId],
      foreignColumns: [portalAccounts.workspaceId, portalAccounts.id],
    }).onDelete("cascade"),
    index("idx_rupay_sync_proposals_workspace_status").on(
      t.workspaceId,
      t.proposalStatus,
      t.fetchedAt.desc(),
    ),
  ],
);


