/**
 * Domain-grouped Drizzle table barrel over `./schema`.
 *
 * `schema.ts` remains the single source of truth for Drizzle table definitions,
 * `app = pgSchema("app")`, `drizzle(client, { schema })`, and `drizzle.config.ts`.
 * Multi-table consumers import bundles (`cardTables`, `catalogTables`, ...)
 * and/or individual flat table symbols from `@/db/tables`.
 */
import {
  automationSettings,
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefitOptions,
  benefits,
  benefitValueOverrides,
  cardBenefitOverrides,
  cardHolders,
  cards,
  cardVariants,
  catalogCardTypeRequests,
  inboundMessageMatches,
  inboundMailboxes,
  inboundMessages,
  notificationPreferences,
  notificationUnsubscribeTokens,
  orderingJobRuns,
  orderingQueueItems,
  orderingRuleBenefits,
  orderingRuleCards,
  orderingRuleOptionDefaults,
  orderingRules,
  portalAccounts,
  portalCardMappings,
  portalOrderAttempts,
  portalOrderOtpChallenges,
  portalOrderPreorderSessions,
  reminderLog,
  systemAdmins,
  workspaceMembers,
  workspaceNotificationSettings,
  workspaces,
} from './schema';

export const tenantTables = {
  workspaces,
  workspaceMembers,
  systemAdmins,
} as const;

export const cardTables = {
  cardHolders,
  cards,
  cardBenefitOverrides,
  benefitValueOverrides,
} as const;

export const catalogTables = {
  cardVariants,
  bankCardTypes,
  benefits,
  benefitCatalogVersions,
  benefitOptions,
  catalogCardTypeRequests,
} as const;

export const instanceTables = {
  benefitInstances,
} as const;

export const reminderTables = {
  notificationPreferences,
  workspaceNotificationSettings,
  notificationUnsubscribeTokens,
  reminderLog,
} as const;

export const automationTables = {
  automationSettings,
  portalAccounts,
  portalCardMappings,
  orderingRules,
  orderingRuleCards,
  orderingRuleBenefits,
  orderingRuleOptionDefaults,
  orderingQueueItems,
  orderingJobRuns,
  portalOrderAttempts,
  portalOrderOtpChallenges,
  portalOrderPreorderSessions,
} as const;

export const inboundEmailTables = {
  inboundMailboxes,
  inboundMessages,
  inboundMessageMatches,
} as const;

export {
  automationSettings,
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefitOptions,
  benefits,
  benefitValueOverrides,
  cardBenefitOverrides,
  cardHolders,
  cards,
  cardVariants,
  catalogCardTypeRequests,
  inboundMailboxes,
  inboundMessageMatches,
  inboundMessages,
  notificationPreferences,
  notificationUnsubscribeTokens,
  orderingJobRuns,
  orderingQueueItems,
  orderingRuleBenefits,
  orderingRuleCards,
  orderingRuleOptionDefaults,
  orderingRules,
  portalAccounts,
  portalCardMappings,
  portalOrderAttempts,
  portalOrderOtpChallenges,
  portalOrderPreorderSessions,
  reminderLog,
  systemAdmins,
  workspaceMembers,
  workspaceNotificationSettings,
  workspaces,
};
