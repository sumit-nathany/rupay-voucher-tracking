import { and, asc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  automationTables,
  benefitInstances,
  benefitOptions,
  cards,
} from '@/db/tables';
import type { Ctx, Database } from '@/lib/context';
import { today as todayInIST } from '@/lib/periods';
import { tryDecryptValidPaymentDetails } from '@/lib/card-payment-details';
import { syncGlobalOrderingQueue } from './ordering-queue';
import type { CandidateNomination } from './automation-types';

const {
  automationSettings,
  orderingQueueItems,
  orderingRuleBenefits,
  orderingRuleCards,
  orderingRuleOptionDefaults,
  orderingRules,
  portalAccounts,
  portalCardMappings,
  portalOrderAttempts,
} = automationTables;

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

export interface NextEligibleRunInfo {
  eligibleNow: boolean;
  nextRunAt: Date | null;
  accountLabel: string | null;
  eligibleAccounts?: Array<{ id: string; label: string }>;
  reason: 'ready_now' | 'waiting_for_cooldown' | 'no_accounts' | 'automation_paused';
}

async function loadOptionsByVersion(
  db: Database,
  versionIds: Array<string | null | undefined>,
): Promise<Map<string, Array<{ id: string }>>> {
  const uniqueIds = Array.from(new Set(versionIds.filter((v): v is string => Boolean(v))));
  const map = new Map<string, Array<{ id: string }>>();
  if (uniqueIds.length === 0) return map;

  const rows = await db
    .select({ id: benefitOptions.id, versionId: benefitOptions.versionId })
    .from(benefitOptions)
    .where(inArray(benefitOptions.versionId, uniqueIds))
    .orderBy(asc(benefitOptions.sortOrder));

  for (const r of rows) {
    let list = map.get(r.versionId);
    if (!list) {
      list = [];
      map.set(r.versionId, list);
    }
    list.push({ id: r.id });
  }
  return map;
}

/**
 * Global Order Queue nomination across all connected accounts in a workspace.
 * Evaluates items in explicit position ASC order, ensuring each item is mapped
 * to an eligible account respecting (portal_account, card_type, period) limits.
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
  const eligibleAccountsMap = new Map<string, (typeof accounts)[0]>();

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

  // 5. Fetch active card mappings and queue items in parallel
  const eligibleAccountIds = Array.from(eligibleAccountsMap.keys());
  const [mappings, queueItems] = await Promise.all([
    db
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
      ),
    db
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
      .orderBy(asc(orderingQueueItems.position)),
  ]);

  const cardToEligibleMappings = new Map<string, Array<(typeof mappings)[0]>>();
  for (const m of mappings) {
    if (
      tryDecryptValidPaymentDetails(
        m.cardPaymentDetailsEncrypted,
        m.cardId,
        m.mappingPaymentDetailsEncrypted,
        m.id,
      )
    ) {
      let list = cardToEligibleMappings.get(m.cardId);
      if (!list) {
        list = [];
        cardToEligibleMappings.set(m.cardId, list);
      }
      list.push(m);
    }
  }

  if (cardToEligibleMappings.size === 0) return null;

  // 6. Inspect Ordering Queue in position ASC order
  if (queueItems.length > 0) {
    const queueInstanceIds = queueItems.map((q) => q.instanceId);
    const [accountRedemptions, instances] = await Promise.all([
      db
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
            eq(portalOrderAttempts.workspaceId, workspaceId),
            inArray(portalOrderAttempts.portalAccountId, eligibleAccountIds),
            inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
            gte(benefitInstances.periodEnd, today),
          ),
        ),
      db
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
            isNull(benefitInstances.portalRefusal),
            gte(benefitInstances.orderDeadline, today),
            isNull(benefitInstances.soldFor),
            eq(benefitInstances.archived, false),
          ),
        ),
    ]);

    const accountRedemptionSet = new Set(
      accountRedemptions.map(
        (r) => `${r.portalAccountId}:${r.bankCardTypeId}:${r.benefitId || r.overrideId}:${r.periodStart}`,
      ),
    );

    if (instances.length > 0) {
      const [blockingAttempts, optionsByVersion] = await Promise.all([
        db
          .select({ instanceId: portalOrderAttempts.instanceId })
          .from(portalOrderAttempts)
          .where(
            and(
              inArray(portalOrderAttempts.instanceId, instances.map((i) => i.id)),
              inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
            ),
          ),
        loadOptionsByVersion(
          db,
          instances.map((i) => i.generatedFromVersion),
        ),
      ]);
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

        const instKey = (accId: string) =>
          `${accId}:${inst.bankCardTypeId}:${inst.benefitId || inst.overrideId}:${inst.periodStart}`;

        for (const m of eligibleCardMappings) {
          if (!accountRedemptionSet.has(instKey(m.portalAccountId))) {
            const acc = eligibleAccountsMap.get(m.portalAccountId);
            if (acc) {
              eligibleAccountMap.set(acc.id, { id: acc.id, label: acc.label });
            }
          }
        }

        if (!firstNomination) {
          let mapping: (typeof eligibleCardMappings)[0] | undefined;
          if (qItem.portalAccountId) {
            const explicit = eligibleCardMappings.find(
              (m) =>
                m.portalAccountId === qItem.portalAccountId &&
                !accountRedemptionSet.has(instKey(m.portalAccountId)),
            );
            if (explicit) {
              mapping = explicit;
            } else {
              console.warn(
                `[queue] User-selected portal account "${qItem.portalAccountId}" is currently in cooldown or already redeemed for this benefit. Falling back to next eligible.`,
              );
            }
          }

          if (!mapping) {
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
                const opts = optionsByVersion.get(inst.generatedFromVersion) ?? [];
                if (opts.length > 1 && !chosenOpt) {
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
          eligibleAccounts: Array.from(eligibleAccountMap.values()).sort((a, b) =>
            a.label.localeCompare(b.label),
          ),
        };
      }
    }

    return null;
  }

  // 7. Fallback: Check legacy ordering rules for eligible accounts when queue is empty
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
      eligibleAccounts: Array.from(ruleEligibleAccountsMap.values()).sort((a, b) =>
        a.label.localeCompare(b.label),
      ),
    };
  }

  return null;
}

/**
 * Find the top candidate for a single portal account.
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

  if (!options?.ignoreCooldown && account.cooldownUntil && new Date(account.cooldownUntil) > new Date()) {
    return null;
  }

  // 2 & 3 & 4. Check settings, 24h limit, in-flight attempts, mappings, redemptions, and queue in parallel
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [
    [settings],
    recentAttempts,
    activeAttempts,
    mappings,
    accountRedemptions,
    queueItems,
  ] = await Promise.all([
    db
      .select()
      .from(automationSettings)
      .where(eq(automationSettings.workspaceId, account.workspaceId)),
    options?.ignoreCooldown
      ? Promise.resolve([{ count: 0 }])
      : db
          .select({ count: sql<number>`count(*)::int` })
          .from(portalOrderAttempts)
          .where(
            and(
              eq(portalOrderAttempts.portalAccountId, portalAccountId),
              gte(portalOrderAttempts.submissionStartedAt, twentyFourHoursAgo),
              inArray(portalOrderAttempts.state, ['confirmed', 'uncertain', 'resolved_no_order']),
            ),
          ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(portalOrderAttempts)
      .where(
        and(
          eq(portalOrderAttempts.portalAccountId, portalAccountId),
          inArray(portalOrderAttempts.state, ['reserved', 'submitting']),
        ),
      ),
    db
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
      ),
    db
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
          gte(benefitInstances.periodEnd, today),
        ),
      ),
    db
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
      .orderBy(asc(orderingQueueItems.position)),
  ]);

  if (!settings || !settings.enabled) return null;
  if ((recentAttempts[0]?.count ?? 0) > 0) return null;
  if ((activeAttempts[0]?.count ?? 0) > 0) return null;

  let decryptionFailures = 0;
  const eligibleMappings = mappings.filter((m) =>
    Boolean(
      tryDecryptValidPaymentDetails(
        m.cardPaymentDetailsEncrypted,
        m.cardId,
        m.mappingPaymentDetailsEncrypted,
        m.id,
        () => {
          decryptionFailures++;
        },
      ),
    ),
  );

  if (decryptionFailures > 0) {
    console.warn(
      `[automation] ${decryptionFailures} card mapping(s) could not be decrypted for account ${portalAccountId}. ` +
        'Check that PORTAL_CREDENTIAL_ENCRYPTION_KEY matches the environment of this database.',
    );
  }

  if (eligibleMappings.length === 0) return null;

  const cardMap = new Map(eligibleMappings.map((m) => [m.cardId, m]));
  const mappedCardIds = Array.from(cardMap.keys());
  const accountRedemptionSet = new Set(
    accountRedemptions.map((r) => `${r.bankCardTypeId}:${r.benefitId || r.overrideId}:${r.periodStart}`),
  );

  // 5a. Check Modern Ordering Queue first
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
          isNull(benefitInstances.portalRefusal),
          gte(benefitInstances.orderDeadline, today),
          isNull(benefitInstances.soldFor),
          eq(benefitInstances.archived, false),
        ),
      );

    if (instances.length > 0) {
      const [blockingAttempts, optionsByVersion] = await Promise.all([
        db
          .select({ instanceId: portalOrderAttempts.instanceId })
          .from(portalOrderAttempts)
          .where(
            and(
              inArray(portalOrderAttempts.instanceId, instances.map((i) => i.id)),
              inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
            ),
          ),
        loadOptionsByVersion(
          db,
          instances.map((i) => i.generatedFromVersion),
        ),
      ]);
      const blockedSet = new Set(blockingAttempts.map((b) => b.instanceId));
      const instMap = new Map(instances.map((i) => [i.id, i]));

      for (const qItem of queueItems) {
        if (blockedSet.has(qItem.instanceId)) continue;
        const inst = instMap.get(qItem.instanceId);
        if (!inst || !inst.benefitId) continue;

        const instKey = `${inst.bankCardTypeId}:${inst.benefitId || inst.overrideId}:${inst.periodStart}`;
        if (accountRedemptionSet.has(instKey)) continue;

        const mapping = cardMap.get(inst.cardId);
        if (!mapping) continue;

        const chosenOpt = qItem.chosenOptionId ?? inst.chosenOptionId ?? null;
        if (inst.generatedFromVersion) {
          const opts = optionsByVersion.get(inst.generatedFromVersion) ?? [];
          if (opts.length > 1 && !chosenOpt) {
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
  const [ruleCards, ruleBenefits, ruleOptions, instances] = await Promise.all([
    db.select().from(orderingRuleCards).where(inArray(orderingRuleCards.ruleId, ruleIds)),
    db.select().from(orderingRuleBenefits).where(inArray(orderingRuleBenefits.ruleId, ruleIds)),
    db.select().from(orderingRuleOptionDefaults).where(inArray(orderingRuleOptionDefaults.ruleId, ruleIds)),
    db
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
          isNull(benefitInstances.portalRefusal),
          gte(benefitInstances.orderDeadline, today),
          isNull(benefitInstances.soldFor),
          eq(benefitInstances.archived, false),
        ),
      ),
  ]);

  if (instances.length === 0) return null;

  const ruleCardsMap = new Map<string, Set<string>>();
  for (const rc of ruleCards) {
    let s = ruleCardsMap.get(rc.ruleId);
    if (!s) {
      s = new Set<string>();
      ruleCardsMap.set(rc.ruleId, s);
    }
    s.add(rc.cardId);
  }

  const ruleBenefitsMap = new Map<string, Set<string>>();
  for (const rb of ruleBenefits) {
    let s = ruleBenefitsMap.get(rb.ruleId);
    if (!s) {
      s = new Set<string>();
      ruleBenefitsMap.set(rb.ruleId, s);
    }
    s.add(rb.benefitId);
  }

  const ruleOptionsMap = new Map<string, Map<string, string>>();
  for (const ro of ruleOptions) {
    let m = ruleOptionsMap.get(ro.ruleId);
    if (!m) {
      m = new Map<string, string>();
      ruleOptionsMap.set(ro.ruleId, m);
    }
    m.set(ro.benefitId, ro.optionId);
  }

  const instanceIds = instances.map((i) => i.id);
  const [blockingAttempts, optionsByVersion] = await Promise.all([
    db
      .select({ instanceId: portalOrderAttempts.instanceId })
      .from(portalOrderAttempts)
      .where(
        and(
          inArray(portalOrderAttempts.instanceId, instanceIds),
          inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'confirmed', 'uncertain']),
        ),
      ),
    loadOptionsByVersion(
      db,
      instances.map((i) => i.generatedFromVersion),
    ),
  ]);
  const blockedSet = new Set(blockingAttempts.map((b) => b.instanceId));

  const eligibleCandidates: Array<{
    candidate: CandidateNomination['candidate'];
    sortKey: { priority: number; deadline: string; id: string };
  }> = [];

  for (const inst of instances) {
    if (blockedSet.has(inst.id)) continue;
    if (!inst.benefitId) continue;

    const instKey = `${inst.bankCardTypeId}:${inst.benefitId || inst.overrideId}:${inst.periodStart}`;
    if (accountRedemptionSet.has(instKey)) continue;

    const mapping = cardMap.get(inst.cardId);
    if (!mapping) continue;

    const versionOpts = inst.generatedFromVersion ? (optionsByVersion.get(inst.generatedFromVersion) ?? []) : [];

    for (const rule of rules) {
      const allowedCards = ruleCardsMap.get(rule.id);
      if (allowedCards && allowedCards.size > 0 && !allowedCards.has(inst.cardId)) {
        continue;
      }

      const allowedBenefits = ruleBenefitsMap.get(rule.id);
      if (allowedBenefits && allowedBenefits.size > 0 && !allowedBenefits.has(inst.benefitId)) {
        continue;
      }

      let chosenOpt = inst.chosenOptionId;
      if (!chosenOpt && inst.generatedFromVersion) {
        const defaultOpt = ruleOptionsMap.get(rule.id)?.get(inst.benefitId);
        if (defaultOpt && versionOpts.some((o) => o.id === defaultOpt)) {
          chosenOpt = defaultOpt;
        }
      }

      if (inst.generatedFromVersion && versionOpts.length > 1 && !chosenOpt) {
        continue;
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

      break;
    }
  }

  if (eligibleCandidates.length === 0) return null;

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

export async function getNextEligibleRunTime(
  db: Database,
  workspaceId?: string,
): Promise<NextEligibleRunInfo> {
  const now = new Date();

  let isPaused = false;
  if (workspaceId) {
    const today = todayInIST(now);
    const [[settings], globalNomination] = await Promise.all([
      db
        .select()
        .from(automationSettings)
        .where(eq(automationSettings.workspaceId, workspaceId)),
      findCandidateFromGlobalQueue(db, workspaceId, today, { skipSync: true }),
    ]);
    if (!settings || !settings.enabled) {
      isPaused = true;
    }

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

  const accounts = await db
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
  if (accounts.length === 0) {
    return { eligibleNow: false, nextRunAt: null, accountLabel: null, eligibleAccounts: [], reason: 'no_accounts' };
  }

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
