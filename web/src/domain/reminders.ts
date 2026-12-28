import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  automationTables,
  benefitCatalogVersions,
  benefitInstances,
  cardTables,
  reminderTables,
  workspaces,
} from '@/db/tables';
import { AuthzError, NotFoundError, type Ctx, type Database } from '@/lib/context';
import type { EmailClient } from '@/lib/email-client';
import {
  renderExpiringVouchersEmail,
  type OrderActionTemplateItem,
} from '@/lib/email-templates/expiring-vouchers';
import type { TelegramClient } from '@/lib/telegram-client';
import type { WhatsAppClient } from '@/lib/whatsapp-client';
import { benefitOptionLabel } from './benefit-label';
import { formatCardLabel } from './card-label';
import { ValidationError } from './workspace-data';

const { cardHolders, cards, cardBenefitOverrides } = cardTables;
const {
  notificationPreferences,
  workspaceNotificationSettings,
  notificationUnsubscribeTokens,
  reminderLog,
} = reminderTables;
const { automationSettings, portalOrderAttempts } = automationTables;

export type ReminderType = 'expiry' | 'order_lapse' | 'stale_order';
export type ReminderChannel = 'in_app' | 'telegram' | 'email' | 'whatsapp';

export const DEFAULT_DAYS_BEFORE = [30, 15, 7, 3, 1] as const;
export const DEFAULT_DIGEST_HOUR_IST = 9;
export const DEFAULT_STALE_ORDER_DAYS = 7;

export interface WorkspaceNotificationSettingsView {
  workspaceId: string;
  muted: boolean;
  emailEnabled: boolean;
  telegramEnabled: boolean;
  whatsappEnabled: boolean;
  daysBefore: number[];
  digestHourIst: number;
  staleOrderDays: number;
}

export interface HolderNotificationPreferenceView {
  holderId: string;
  holderName: string;
  email: string | null;
  active: boolean;
  emailEnabled: boolean;
  telegramEnabled: boolean | null;
  whatsappEnabled: boolean | null;
  daysBefore: number[] | null;
}

export interface DueReminderItem {
  instanceId: string;
  workspaceId: string;
  holderId: string;
  holderName: string;
  holderEmail: string | null;
  cardId: string;
  cardLabel: string;
  benefitLabel: string;
  periodLabel: string;
  orderStatus: string;
  orderDeadline: string;
  expiryDate: string | null;
  orderDate: string | null;
  cashValue: number | null;
  reminderType: ReminderType;
  daysBefore: number;
  daysRemaining: number;
  targetDate: string | null;
  offerKind: string;
}

export interface ReminderEnvelope {
  workspaceId: string;
  workspaceName: string;
  channel: ReminderChannel;
  recipientLabel: string;
  items: DueReminderItem[];
  unsubscribeUrl?: string;
}

const uuid = z.string().uuid();

const workspaceSettingsPatch = z
  .object({
    muted: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    telegramEnabled: z.boolean().optional(),
    whatsappEnabled: z.boolean().optional(),
    daysBefore: z
      .array(z.number().int().min(0).max(90))
      .min(1)
      .max(10)
      .optional(),
    digestHourIst: z.number().int().min(0).max(23).optional(),
    staleOrderDays: z.number().int().min(1).max(60).optional(),
  })
  .strict();

const holderPrefPatch = z
  .object({
    holderId: uuid,
    emailEnabled: z.boolean().optional(),
    telegramEnabled: z.boolean().nullable().optional(),
    whatsappEnabled: z.boolean().nullable().optional(),
    daysBefore: z
      .array(z.number().int().min(0).max(90))
      .min(1)
      .max(10)
      .nullable()
      .optional(),
  })
  .strict();

const MS_PER_DAY = 86_400_000;

/** Whole calendar days from `baseYmd` to `targetYmd` (`target - base`). */
export function diffDaysYmd(targetYmd: string, baseYmd: string): number {
  const t = Date.parse(`${targetYmd}T00:00:00Z`);
  const b = Date.parse(`${baseYmd}T00:00:00Z`);
  return Math.round((t - b) / MS_PER_DAY);
}

const DEFAULT_DAYS_BEFORE_SET = new Set<number>(DEFAULT_DAYS_BEFORE);

const IST_HOUR_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  hour12: false,
});

/** Current hour (0..23) in Asia/Kolkata. */
export function currentIstHour(now: Date = new Date()): number {
  const formatted = IST_HOUR_FORMATTER.format(now);
  const parsed = Number.parseInt(formatted, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

export function hashUnsubscribeToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function normalizeDaysBefore(days: number[] | null | undefined): number[] {
  const src = days && days.length > 0 ? days : [...DEFAULT_DAYS_BEFORE];
  return Array.from(new Set(src.filter((d) => Number.isInteger(d) && d >= 0 && d <= 90))).sort((a, b) => b - a);
}

/** Pure rule evaluator for a single benefit instance. */
export function evaluateInstanceReminders(
  row: {
    instanceId: string;
    orderStatus: string;
    soldFor: string | null;
    orderDeadline: string;
    expiryDate: string | null;
    orderDate: string | null;
    portalRefusal: string | null;
    archived: boolean;
    cardActive: boolean;
    hasActiveAttempt: boolean;
  },
  thresholds: { daysBefore: number[]; staleOrderDays: number },
  todayYmd: string,
): Array<{ reminderType: ReminderType; daysBefore: number; daysRemaining: number; targetDate: string | null }> {
  if (row.archived || !row.cardActive) return [];
  if (row.orderStatus === 'Skipped' || row.orderStatus === 'Withdrawn' || row.orderStatus === 'Coupon Redeemed') {
    return [];
  }
  if (row.hasActiveAttempt) return [];

  const matches: Array<{
    reminderType: ReminderType;
    daysBefore: number;
    daysRemaining: number;
    targetDate: string | null;
  }> = [];
  const days = thresholds.daysBefore;
  const daysSet = days.length === 0 ||
    (days.length === DEFAULT_DAYS_BEFORE.length && days.every((day, i) => day === DEFAULT_DAYS_BEFORE[i]))
    ? DEFAULT_DAYS_BEFORE_SET
    : new Set(normalizeDaysBefore(days));

  if (row.orderStatus === 'Not Ordered' && row.portalRefusal === null) {
    const daysLeft = diffDaysYmd(row.orderDeadline, todayYmd);
    if (daysLeft >= 0 && daysSet.has(daysLeft)) {
      matches.push({
        reminderType: 'order_lapse',
        daysBefore: daysLeft,
        daysRemaining: daysLeft,
        targetDate: row.orderDeadline,
      });
    }
  } else if (row.orderStatus === 'Coupon Received' && row.soldFor === null && row.expiryDate !== null) {
    const daysLeft = diffDaysYmd(row.expiryDate, todayYmd);
    if (daysLeft >= 0 && daysSet.has(daysLeft)) {
      matches.push({
        reminderType: 'expiry',
        daysBefore: daysLeft,
        daysRemaining: daysLeft,
        targetDate: row.expiryDate,
      });
    }
  } else if (row.orderStatus === 'Ordered but Coupon not received' && row.orderDate !== null) {
    const daysOpen = diffDaysYmd(todayYmd, row.orderDate);
    if (daysOpen >= thresholds.staleOrderDays) {
      matches.push({
        reminderType: 'stale_order',
        daysBefore: thresholds.staleOrderDays,
        daysRemaining: -daysOpen,
        targetDate: row.orderDate,
      });
    }
  }

  return matches;
}

export async function getWorkspaceNotificationSettings(
  ctx: Ctx,
): Promise<WorkspaceNotificationSettingsView> {
  const [row] = await ctx.db
    .select()
    .from(workspaceNotificationSettings)
    .where(eq(workspaceNotificationSettings.workspaceId, ctx.workspaceId))
    .limit(1);

  if (!row) {
    return {
      workspaceId: ctx.workspaceId,
      muted: false,
      emailEnabled: true,
      telegramEnabled: true,
      whatsappEnabled: false,
      daysBefore: [...DEFAULT_DAYS_BEFORE],
      digestHourIst: DEFAULT_DIGEST_HOUR_IST,
      staleOrderDays: DEFAULT_STALE_ORDER_DAYS,
    };
  }

  return {
    workspaceId: row.workspaceId,
    muted: row.muted,
    emailEnabled: row.emailEnabled,
    telegramEnabled: row.telegramEnabled,
    whatsappEnabled: row.whatsappEnabled,
    daysBefore: [...(row.daysBefore ?? DEFAULT_DAYS_BEFORE)],
    digestHourIst: row.digestHourIst ?? DEFAULT_DIGEST_HOUR_IST,
    staleOrderDays: row.staleOrderDays ?? DEFAULT_STALE_ORDER_DAYS,
  };
}

export async function updateWorkspaceNotificationSettings(
  ctx: Ctx,
  input: z.input<typeof workspaceSettingsPatch>,
): Promise<WorkspaceNotificationSettingsView> {
  if (ctx.role !== 'admin') {
    throw new AuthzError('Only workspace admins can update notification settings');
  }
  const parsed = workspaceSettingsPatch.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const p = parsed.data;
  const current = await getWorkspaceNotificationSettings(ctx);
  const next = {
    muted: p.muted ?? current.muted,
    emailEnabled: p.emailEnabled ?? current.emailEnabled,
    telegramEnabled: p.telegramEnabled ?? current.telegramEnabled,
    whatsappEnabled: p.whatsappEnabled ?? current.whatsappEnabled,
    daysBefore: p.daysBefore ? normalizeDaysBefore(p.daysBefore) : current.daysBefore,
    digestHourIst: p.digestHourIst ?? current.digestHourIst,
    staleOrderDays: p.staleOrderDays ?? current.staleOrderDays,
  };

  await ctx.db
    .insert(workspaceNotificationSettings)
    .values({
      workspaceId: ctx.workspaceId,
      ...next,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: workspaceNotificationSettings.workspaceId,
      set: {
        ...next,
        updatedAt: new Date(),
      },
    });

  return {
    workspaceId: ctx.workspaceId,
    ...next,
  };
}

export async function listHolderNotificationPreferences(
  ctx: Ctx,
): Promise<HolderNotificationPreferenceView[]> {
  const holders = await ctx.db
    .select({
      holderId: cardHolders.id,
      holderName: cardHolders.name,
      email: cardHolders.email,
      active: cardHolders.active,
      prefEmail: notificationPreferences.emailEnabled,
      prefTelegram: notificationPreferences.telegramEnabled,
      prefWhatsapp: notificationPreferences.whatsappEnabled,
      prefDaysBefore: notificationPreferences.daysBefore,
    })
    .from(cardHolders)
    .leftJoin(
      notificationPreferences,
      and(
        eq(notificationPreferences.workspaceId, ctx.workspaceId),
        eq(notificationPreferences.holderId, cardHolders.id),
      ),
    )
    .where(eq(cardHolders.workspaceId, ctx.workspaceId))
    .orderBy(asc(cardHolders.name));

  return holders.map((h) => ({
    holderId: h.holderId,
    holderName: h.holderName,
    email: h.email,
    active: h.active ?? true,
    emailEnabled: h.prefEmail ?? true,
    telegramEnabled: h.prefTelegram ?? null,
    whatsappEnabled: h.prefWhatsapp ?? null,
    daysBefore: h.prefDaysBefore ?? null,
  }));
}

export async function updateHolderNotificationPreference(
  ctx: Ctx,
  input: z.input<typeof holderPrefPatch>,
): Promise<HolderNotificationPreferenceView> {
  const parsed = holderPrefPatch.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const p = parsed.data;

  const [holder] = await ctx.db
    .select()
    .from(cardHolders)
    .where(and(eq(cardHolders.id, p.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!holder) throw new NotFoundError('Card holder not found');

  const [existing] = await ctx.db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.workspaceId, ctx.workspaceId),
        eq(notificationPreferences.holderId, holder.id),
      ),
    )
    .limit(1);

  const next = {
    emailEnabled: p.emailEnabled !== undefined ? p.emailEnabled : (existing?.emailEnabled ?? true),
    telegramEnabled:
      p.telegramEnabled !== undefined ? p.telegramEnabled : (existing?.telegramEnabled ?? null),
    whatsappEnabled:
      p.whatsappEnabled !== undefined ? p.whatsappEnabled : (existing?.whatsappEnabled ?? null),
    daysBefore:
      p.daysBefore !== undefined
        ? p.daysBefore === null
          ? null
          : normalizeDaysBefore(p.daysBefore)
        : (existing?.daysBefore ?? null),
  };

  await ctx.db
    .insert(notificationPreferences)
    .values({
      workspaceId: ctx.workspaceId,
      holderId: holder.id,
      emailEnabled: next.emailEnabled,
      telegramEnabled: next.telegramEnabled,
      whatsappEnabled: next.whatsappEnabled,
      daysBefore: next.daysBefore ?? [...DEFAULT_DAYS_BEFORE],
    })
    .onConflictDoUpdate({
      target: notificationPreferences.holderId,
      set: {
        emailEnabled: next.emailEnabled,
        telegramEnabled: next.telegramEnabled,
        whatsappEnabled: next.whatsappEnabled,
        daysBefore: next.daysBefore ?? [...DEFAULT_DAYS_BEFORE],
      },
    });

  return {
    holderId: holder.id,
    holderName: holder.name,
    email: holder.email,
    active: holder.active ?? true,
    ...next,
  };
}

export async function computeDueReminders(
  ctx: Ctx,
  options?: {
    ignoreMuted?: boolean;
    ignoreAlreadySent?: boolean;
    settings?: WorkspaceNotificationSettingsView;
  },
): Promise<DueReminderItem[]> {
  const settings = options?.settings ?? (await getWorkspaceNotificationSettings(ctx));
  if (settings.muted && !options?.ignoreMuted) {
    return [];
  }

  const rows = await ctx.db
    .select({
      instanceId: benefitInstances.id,
      workspaceId: benefitInstances.workspaceId,
      cardId: cards.id,
      cardName: cards.displayName,
      cardLastDigits: cards.lastDigits,
      cardActive: cards.active,
      holderId: cardHolders.id,
      holderName: cardHolders.name,
      holderEmail: cardHolders.email,
      periodLabel: benefitInstances.periodLabel,
      orderStatus: benefitInstances.orderStatus,
      soldFor: benefitInstances.soldFor,
      cashValue: benefitInstances.cashValue,
      orderDate: benefitInstances.orderDate,
      expiryDate: benefitInstances.expiryDate,
      orderDeadline: benefitInstances.orderDeadline,
      portalRefusal: benefitInstances.portalRefusal,
      archived: benefitInstances.archived,
      catType: benefitCatalogVersions.benefitType,
      catProvider: benefitCatalogVersions.benefitProvider,
      catExact: benefitCatalogVersions.exactBenefit,
      catOfferKind: benefitCatalogVersions.offerKind,
      ovType: cardBenefitOverrides.benefitType,
      ovProvider: cardBenefitOverrides.benefitProvider,
      ovExact: cardBenefitOverrides.exactBenefit,
      ovOfferKind: cardBenefitOverrides.offerKind,
      prefDaysBefore: notificationPreferences.daysBefore,
    })
    .from(benefitInstances)
    .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)))
    .innerJoin(cardHolders, and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)))
    .leftJoin(benefitCatalogVersions, eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .leftJoin(
      notificationPreferences,
      and(
        eq(notificationPreferences.workspaceId, ctx.workspaceId),
        eq(notificationPreferences.holderId, cardHolders.id),
      ),
    )
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        eq(cards.active, true),
        inArray(benefitInstances.orderStatus, [
          'Not Ordered',
          'Ordered but Coupon not received',
          'Coupon Received',
        ]),
      ),
    )
    .orderBy(asc(benefitInstances.orderDeadline), asc(benefitInstances.expiryDate));

  if (rows.length === 0) return [];

  const instanceIds = rows.map((r) => r.instanceId);
  const [activeAttempts, loggedRows] = await Promise.all([
    ctx.db
      .select({ instanceId: portalOrderAttempts.instanceId })
      .from(portalOrderAttempts)
      .where(
        and(
          eq(portalOrderAttempts.workspaceId, ctx.workspaceId),
          inArray(portalOrderAttempts.instanceId, instanceIds),
          inArray(portalOrderAttempts.state, ['reserved', 'submitting', 'uncertain']),
        ),
      ),
    options?.ignoreAlreadySent
      ? Promise.resolve([])
      : ctx.db
          .select({
            instanceId: reminderLog.instanceId,
            reminderType: reminderLog.reminderType,
            daysBefore: reminderLog.daysBefore,
          })
          .from(reminderLog)
          .where(
            and(
              eq(reminderLog.workspaceId, ctx.workspaceId),
              inArray(reminderLog.instanceId, instanceIds),
            ),
          ),
  ]);

  const busyInstanceSet = new Set(activeAttempts.map((a) => a.instanceId));
  const loggedKeySet = new Set(
    loggedRows.map((l) => `${l.instanceId}:${l.reminderType}:${l.daysBefore ?? ''}`),
  );

  const due: DueReminderItem[] = [];
  for (const r of rows) {
    const candidates = evaluateInstanceReminders(
      {
        instanceId: r.instanceId,
        orderStatus: r.orderStatus,
        soldFor: r.soldFor,
        orderDeadline: r.orderDeadline,
        expiryDate: r.expiryDate,
        orderDate: r.orderDate,
        portalRefusal: r.portalRefusal,
        archived: r.archived,
        cardActive: r.cardActive ?? true,
        hasActiveAttempt: busyInstanceSet.has(r.instanceId),
      },
      { daysBefore: [...DEFAULT_DAYS_BEFORE], staleOrderDays: DEFAULT_STALE_ORDER_DAYS },
      ctx.today,
    );

    const benefitType = r.catType ?? r.ovType ?? 'Benefit';
    const benefitProvider = r.catProvider ?? r.ovProvider ?? null;
    const exactBenefit = r.catExact ?? r.ovExact ?? benefitType;
    const offerKind = r.catOfferKind ?? r.ovOfferKind ?? 'voucher';

    for (const c of candidates) {
      const dedupeKey = `${r.instanceId}:${c.reminderType}:${c.daysBefore}`;
      if (loggedKeySet.has(dedupeKey)) continue;

      due.push({
        instanceId: r.instanceId,
        workspaceId: r.workspaceId,
        holderId: r.holderId,
        holderName: r.holderName,
        holderEmail: r.holderEmail,
        cardId: r.cardId,
        cardLabel: formatCardLabel({
          holderName: r.holderName,
          cardName: r.cardName,
          lastDigits: r.cardLastDigits,
        }),
        benefitLabel: benefitOptionLabel(benefitType, benefitProvider, exactBenefit),
        periodLabel: r.periodLabel,
        orderStatus: r.orderStatus,
        orderDeadline: r.orderDeadline,
        expiryDate: r.expiryDate,
        orderDate: r.orderDate,
        cashValue: r.cashValue != null ? Number(r.cashValue) : null,
        reminderType: c.reminderType,
        daysBefore: c.daysBefore,
        daysRemaining: c.daysRemaining,
        targetDate: c.targetDate,
        offerKind,
      });
    }
  }

  return due;
}

export interface ExpiringVoucherSummaryItem {
  instanceId: string;
  merchant: string;
  voucherName: string;
  expiryDate: string;
  daysRemaining: number;
  cashValue: number | null;
}

/**
 * Returns every unused (`Coupon Received`, unsold, unarchived, active card)
 * voucher expiring within `maxDaysAhead` days of `ctx.today`, sorted soonest
 * first. Never selects or decrypts voucher codes.
 */
export async function computeExpiringVouchersSummary(
  ctx: Ctx,
  maxDaysAhead = 30,
): Promise<ExpiringVoucherSummaryItem[]> {
  const rows = await ctx.db
    .select({
      instanceId: benefitInstances.id,
      expiryDate: benefitInstances.expiryDate,
      cashValue: benefitInstances.cashValue,
      catProvider: benefitCatalogVersions.benefitProvider,
      catExact: benefitCatalogVersions.exactBenefit,
      catType: benefitCatalogVersions.benefitType,
      catValue: benefitCatalogVersions.defaultCashValue,
      ovProvider: cardBenefitOverrides.benefitProvider,
      ovExact: cardBenefitOverrides.exactBenefit,
      ovType: cardBenefitOverrides.benefitType,
      ovValue: cardBenefitOverrides.defaultCashValue,
    })
    .from(benefitInstances)
    .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)))
    .leftJoin(benefitCatalogVersions, eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        eq(cards.active, true),
        eq(benefitInstances.orderStatus, 'Coupon Received'),
        isNull(benefitInstances.soldFor),
        sql`${benefitInstances.expiryDate} IS NOT NULL`,
      ),
    )
    .orderBy(asc(benefitInstances.expiryDate), asc(benefitInstances.id));

  const items: ExpiringVoucherSummaryItem[] = [];
  for (const r of rows) {
    if (!r.expiryDate) continue;
    const daysRemaining = diffDaysYmd(r.expiryDate, ctx.today);
    if (daysRemaining < 0 || daysRemaining > maxDaysAhead) continue;

    const provider = (r.catProvider ?? r.ovProvider ?? '').trim();
    const exact = (r.catExact ?? r.ovExact ?? r.catType ?? r.ovType ?? 'Voucher').trim();
    const merchant = provider || exact || 'Voucher';
    const rawValue = r.cashValue ?? r.catValue ?? r.ovValue;

    items.push({
      instanceId: r.instanceId,
      merchant,
      voucherName: exact,
      expiryDate: r.expiryDate,
      daysRemaining,
      cashValue: rawValue != null ? Number(rawValue) : null,
    });
  }

  return items;
}

export interface DailySummary {
  expiring: ExpiringVoucherSummaryItem[];
  orderDeadlines: OrderActionTemplateItem[];
  staleOrders: OrderActionTemplateItem[];
}

/**
 * Computes the complete, secret-free daily summary covering all 3 groups:
 *   1. Unused vouchers expiring within 30 days
 *   2. Not-ordered benefits with deadlines within 30 days (non-refused)
 *   3. Ordered benefits waiting on a coupon for 7+ days
 */
export async function computeDailySummary(
  ctx: Ctx,
  maxDaysAhead = 30,
  staleOrderDays = DEFAULT_STALE_ORDER_DAYS,
): Promise<DailySummary> {
  const rows = await ctx.db
    .select({
      instanceId: benefitInstances.id,
      orderStatus: benefitInstances.orderStatus,
      soldFor: benefitInstances.soldFor,
      orderDeadline: benefitInstances.orderDeadline,
      orderDate: benefitInstances.orderDate,
      expiryDate: benefitInstances.expiryDate,
      portalRefusal: benefitInstances.portalRefusal,
      cashValue: benefitInstances.cashValue,
      catProvider: benefitCatalogVersions.benefitProvider,
      catExact: benefitCatalogVersions.exactBenefit,
      catType: benefitCatalogVersions.benefitType,
      catValue: benefitCatalogVersions.defaultCashValue,
      ovProvider: cardBenefitOverrides.benefitProvider,
      ovExact: cardBenefitOverrides.exactBenefit,
      ovType: cardBenefitOverrides.benefitType,
      ovValue: cardBenefitOverrides.defaultCashValue,
    })
    .from(benefitInstances)
    .innerJoin(cards, and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)))
    .leftJoin(benefitCatalogVersions, eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion))
    .leftJoin(
      cardBenefitOverrides,
      and(
        eq(cardBenefitOverrides.id, benefitInstances.overrideId),
        eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        eq(benefitInstances.workspaceId, ctx.workspaceId),
        eq(benefitInstances.archived, false),
        eq(cards.active, true),
        inArray(benefitInstances.orderStatus, [
          'Not Ordered',
          'Ordered but Coupon not received',
          'Coupon Received',
        ]),
      ),
    )
    .orderBy(asc(benefitInstances.expiryDate), asc(benefitInstances.orderDeadline), asc(benefitInstances.id));

  const expiring: ExpiringVoucherSummaryItem[] = [];
  const orderDeadlines: OrderActionTemplateItem[] = [];
  const staleOrders: OrderActionTemplateItem[] = [];

  for (const r of rows) {
    const provider = (r.catProvider ?? r.ovProvider ?? '').trim();
    const exact = (r.catExact ?? r.ovExact ?? r.catType ?? r.ovType ?? 'Benefit').trim();
    const merchant = provider || exact || 'Benefit';
    const rawValue = r.cashValue ?? r.catValue ?? r.ovValue;
    const cashValue = rawValue != null ? Number(rawValue) : null;

    if (r.orderStatus === 'Coupon Received' && r.soldFor === null && r.expiryDate) {
      const daysRemaining = diffDaysYmd(r.expiryDate, ctx.today);
      if (daysRemaining >= 0 && daysRemaining <= maxDaysAhead) {
        expiring.push({
          instanceId: r.instanceId,
          merchant,
          voucherName: exact,
          expiryDate: r.expiryDate,
          daysRemaining,
          cashValue,
        });
      }
    } else if (r.orderStatus === 'Not Ordered' && r.portalRefusal === null) {
      const daysRemaining = diffDaysYmd(r.orderDeadline, ctx.today);
      if (daysRemaining >= 0 && daysRemaining <= maxDaysAhead) {
        orderDeadlines.push({
          merchant,
          benefitName: exact,
          targetDate: r.orderDeadline,
          daysCount: daysRemaining,
          cashValue,
        });
      }
    } else if (r.orderStatus === 'Ordered but Coupon not received' && r.orderDate) {
      const daysOpen = diffDaysYmd(ctx.today, r.orderDate);
      if (daysOpen >= staleOrderDays) {
        staleOrders.push({
          merchant,
          benefitName: exact,
          targetDate: r.orderDate,
          daysCount: daysOpen,
          cashValue,
        });
      }
    }
  }

  return { expiring, orderDeadlines, staleOrders };
}

/** True if at least one digest on `channel` has already been recorded for this workspace today (IST). */
export async function hasSentDailyChannelToday(
  ctx: Ctx,
  channel: 'email' | 'telegram',
): Promise<boolean> {
  const pattern = `%${channel}%`;
  const [row] = await ctx.db
    .select({ id: reminderLog.id })
    .from(reminderLog)
    .where(
      and(
        eq(reminderLog.workspaceId, ctx.workspaceId),
        sql`${reminderLog.channel} LIKE ${pattern}`,
        sql`(${reminderLog.sentAt} AT TIME ZONE 'Asia/Kolkata')::date = ${ctx.today}::date`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** True if at least one email digest has already been recorded for this workspace today (IST). */
export async function hasSentEmailDigestToday(ctx: Ctx): Promise<boolean> {
  return hasSentDailyChannelToday(ctx, 'email');
}

/**
 * Formats the single daily summary email (all 3 groups).
 * Never includes codes, PINs, card numbers, or booking IDs.
 */
export function buildExpiringSummaryEmail(
  workspaceName: string,
  items: ExpiringVoucherSummaryItem[],
  opts?: {
    orderDeadlines?: OrderActionTemplateItem[];
    staleOrders?: OrderActionTemplateItem[];
    couponsUrl?: string;
    benefitsUrl?: string;
    unsubscribeUrl?: string;
  },
): { subject: string; text: string; html: string } {
  return renderExpiringVouchersEmail({
    workspaceName,
    items,
    orderDeadlines: opts?.orderDeadlines,
    staleOrders: opts?.staleOrders,
    couponsUrl: opts?.couponsUrl,
    benefitsUrl: opts?.benefitsUrl,
    unsubscribeUrl: opts?.unsubscribeUrl,
  });
}

/**
 * Formats a clean, secret-free plain text & HTML email digest body.
 * Never includes voucher codes, booking references, or phone numbers.
 */
export function buildDigestCopy(
  workspaceName: string,
  items: DueReminderItem[],
  unsubscribeUrl?: string,
  dashboardUrl?: string,
): { subject: string; text: string; html: string } {
  const orderDue = items.filter((i) => i.reminderType === 'order_lapse');
  const expiring = items.filter((i) => i.reminderType === 'expiry');
  const stale = items.filter((i) => i.reminderType === 'stale_order');

  const subject = `RuPay Tracker: ${items.length} benefit reminder${items.length === 1 ? '' : 's'} for ${workspaceName}`;
  const textLines: string[] = [
    `RuPay Tracker Reminders — ${workspaceName}`,
    '',
  ];

  const appendTextGroup = (title: string, rows: DueReminderItem[], desc: (r: DueReminderItem) => string) => {
    if (rows.length === 0) return;
    textLines.push(title);
    for (const r of rows) {
      textLines.push(`- ${r.benefitLabel} (${r.cardLabel}): ${desc(r)}`);
    }
    textLines.push('');
  };

  appendTextGroup('Order deadline approaching:', orderDue, (r) =>
    r.daysRemaining === 0 ? 'due today' : `in ${r.daysRemaining} day(s) (${r.targetDate ?? ''})`,
  );
  appendTextGroup('Coupons expiring soon:', expiring, (r) =>
    r.daysRemaining === 0 ? 'expires today' : `in ${r.daysRemaining} day(s) (${r.targetDate ?? ''})`,
  );
  appendTextGroup('Ordered but coupon not received:', stale, (r) =>
    `open for ${Math.abs(r.daysRemaining)} day(s) since ${r.targetDate ?? ''}`,
  );

  if (dashboardUrl) {
    textLines.push(`Open attention queue: ${dashboardUrl}`);
  }
  if (unsubscribeUrl) {
    textLines.push(`Unsubscribe from email reminders: ${unsubscribeUrl}`);
  }

  const esc = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

  const htmlSections: string[] = [];
  const appendHtmlGroup = (title: string, rows: DueReminderItem[], desc: (r: DueReminderItem) => string) => {
    if (rows.length === 0) return;
    const lis = rows
      .map(
        (r) =>
          `<li><strong>${esc(r.benefitLabel)}</strong> (${esc(r.cardLabel)}) — ${esc(desc(r))}</li>`,
      )
      .join('');
    htmlSections.push(`<h3>${esc(title)}</h3><ul>${lis}</ul>`);
  };

  appendHtmlGroup('Order deadline approaching', orderDue, (r) =>
    r.daysRemaining === 0 ? 'due today' : `in ${r.daysRemaining} day(s) (${r.targetDate ?? ''})`,
  );
  appendHtmlGroup('Coupons expiring soon', expiring, (r) =>
    r.daysRemaining === 0 ? 'expires today' : `in ${r.daysRemaining} day(s) (${r.targetDate ?? ''})`,
  );
  appendHtmlGroup('Ordered but coupon not received', stale, (r) =>
    `open for ${Math.abs(r.daysRemaining)} day(s) since ${r.targetDate ?? ''}`,
  );

  const html = [
    `<div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#111">`,
    `<h2>RuPay Tracker Reminders — ${esc(workspaceName)}</h2>`,
    ...htmlSections,
    dashboardUrl ? `<p><a href="${esc(dashboardUrl)}">Review attention queue</a></p>` : '',
    unsubscribeUrl
      ? `<p style="font-size:12px;color:#666">Don't want email reminders? <a href="${esc(unsubscribeUrl)}">Unsubscribe from email digests</a>.</p>`
      : '',
    `</div>`,
  ].join('');

  return { subject, text: textLines.join('\n'), html };
}

export async function createUnsubscribeToken(
  ctx: Ctx,
  expiresInDays = 30,
): Promise<string> {
  const raw = randomBytes(32).toString('hex');
  const tokenHash = hashUnsubscribeToken(raw);
  const expiresAt = new Date(Date.now() + expiresInDays * MS_PER_DAY);
  await ctx.db.insert(notificationUnsubscribeTokens).values({
    workspaceId: ctx.workspaceId,
    tokenHash,
    expiresAt,
  });
  return raw;
}

export async function redeemUnsubscribeToken(
  db: Database,
  rawToken: string,
): Promise<{ workspaceId: string } | null> {
  const clean = rawToken.trim();
  if (!/^[a-f0-9]{32,128}$/i.test(clean)) return null;
  const tokenHash = hashUnsubscribeToken(clean);
  const now = new Date();

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(notificationUnsubscribeTokens)
      .where(
        and(
          eq(notificationUnsubscribeTokens.tokenHash, tokenHash),
          isNull(notificationUnsubscribeTokens.usedAt),
        ),
      )
      .limit(1);

    if (!row) return null;
    if (row.expiresAt && row.expiresAt.getTime() < now.getTime()) return null;

    await tx
      .update(notificationUnsubscribeTokens)
      .set({ usedAt: now })
      .where(eq(notificationUnsubscribeTokens.id, row.id));

    await tx
      .insert(workspaceNotificationSettings)
      .values({
        workspaceId: row.workspaceId,
        emailEnabled: false,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaceNotificationSettings.workspaceId,
        set: { emailEnabled: false, updatedAt: now },
      });

    return { workspaceId: row.workspaceId };
  });
}

export interface ReminderSenders {
  telegram?: TelegramClient;
  email?: EmailClient;
  whatsapp?: WhatsAppClient;
}

export interface DispatchRemindersResult {
  workspaceId: string;
  dueCount: number;
  sentCount: number;
  channels: ReminderChannel[];
  skippedReason?: string;
}

export async function dispatchDueRemindersForWorkspace(
  ctx: Ctx,
  senders: ReminderSenders,
  options?: {
    force?: boolean;
    appBaseUrl?: string;
    now?: Date;
    fallbackEmails?: string[];
  },
): Promise<DispatchRemindersResult> {
  const settings = await getWorkspaceNotificationSettings(ctx);
  if (settings.muted && !options?.force) {
    return { workspaceId: ctx.workspaceId, dueCount: 0, sentCount: 0, channels: [], skippedReason: 'muted' };
  }

  const now = options?.now ?? new Date();
  if (!options?.force && currentIstHour(now) < settings.digestHourIst) {
    return {
      workspaceId: ctx.workspaceId,
      dueCount: 0,
      sentCount: 0,
      channels: [],
      skippedReason: 'before_digest_hour',
    };
  }

  const [ws] = await ctx.db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, ctx.workspaceId))
    .limit(1);
  if (!ws) throw new NotFoundError('Workspace not found');

  const [autoSettings, due] = await Promise.all([
    ctx.db
      .select({
        telegramChatId: automationSettings.telegramChatId,
        whatsappPhoneNumber: automationSettings.whatsappPhoneNumber,
      })
      .from(automationSettings)
      .where(eq(automationSettings.workspaceId, ctx.workspaceId))
      .limit(1)
      .then((r) => r[0] ?? null),
    computeDueReminders(ctx, { settings }),
  ]);

  if (due.length === 0) {
    return { workspaceId: ctx.workspaceId, dueCount: 0, sentCount: 0, channels: [] };
  }

  const holderPrefs = await listHolderNotificationPreferences(ctx);
  const holderPrefById = new Map(holderPrefs.map((h) => [h.holderId, h]));

  const canTelegram =
    Boolean(senders.telegram) && settings.telegramEnabled && Boolean(autoSettings?.telegramChatId);
  const alreadyTelegramToday = canTelegram ? await hasSentDailyChannelToday(ctx, 'telegram') : true;
  const canEmail = Boolean(senders.email) && settings.emailEnabled;
  const alreadyEmailedToday = canEmail ? await hasSentDailyChannelToday(ctx, 'email') : true;
  const canWhatsapp =
    Boolean(senders.whatsapp) && settings.whatsappEnabled && Boolean(autoSettings?.whatsappPhoneNumber);

  const intendedChannels: ReminderChannel[] = ['in_app'];
  if (canTelegram && !alreadyTelegramToday) intendedChannels.push('telegram');
  if (canEmail && !alreadyEmailedToday) intendedChannels.push('email');
  if (canWhatsapp) intendedChannels.push('whatsapp');

  const channelLabel = intendedChannels.join(',');

  // Atomically claim all (instanceId, reminderType, daysBefore) once in PostgreSQL.
  const insertedRows = await ctx.db
    .insert(reminderLog)
    .values(
      due.map((item) => ({
        workspaceId: ctx.workspaceId,
        instanceId: item.instanceId,
        reminderType: item.reminderType,
        daysBefore: item.daysBefore,
        channel: channelLabel,
      })),
    )
    .onConflictDoNothing({
      target: [reminderLog.instanceId, reminderLog.reminderType, reminderLog.daysBefore],
    })
    .returning({
      id: reminderLog.id,
      instanceId: reminderLog.instanceId,
      reminderType: reminderLog.reminderType,
      daysBefore: reminderLog.daysBefore,
    });

  const dueByKey = new Map(
    due.map((item) => [`${item.instanceId}:${item.reminderType}:${item.daysBefore}`, item]),
  );
  const claimedIds: Array<{ id: string; item: DueReminderItem }> = [];
  for (const row of insertedRows) {
    const item = dueByKey.get(`${row.instanceId}:${row.reminderType}:${row.daysBefore}`);
    if (item) {
      claimedIds.push({ id: row.id, item });
    }
  }

  if (claimedIds.length === 0) {
    return { workspaceId: ctx.workspaceId, dueCount: due.length, sentCount: 0, channels: [] };
  }

  const claimedItems = claimedIds.map((c) => c.item);
  const deliveredChannels: ReminderChannel[] = [];
  const dashboardUrl = options?.appBaseUrl
    ? `${options.appBaseUrl.replace(/\/$/, '')}/benefits?view=attention`
    : undefined;

  const needsDailySummary =
    (canTelegram && !alreadyTelegramToday) || (canEmail && !alreadyEmailedToday);
  const dailySummary = needsDailySummary ? await computeDailySummary(ctx, 30) : null;
  const hasSummaryItems =
    dailySummary != null &&
    (dailySummary.expiring.length > 0 ||
      dailySummary.orderDeadlines.length > 0 ||
      dailySummary.staleOrders.length > 0);
  const base = options?.appBaseUrl?.replace(/\/$/, '');
  const couponsUrl = base ? `${base}/coupons` : undefined;
  const benefitsUrl = base ? `${base}/benefits?view=attention` : undefined;

  if (
    canTelegram &&
    !alreadyTelegramToday &&
    senders.telegram &&
    autoSettings?.telegramChatId &&
    dailySummary &&
    hasSummaryItems
  ) {
    const tgItems = [
      ...dailySummary.expiring.map((i) => ({
        reminderType: 'expiry' as const,
        benefitLabel: i.voucherName,
        merchant: i.merchant,
        cardLabel: '',
        daysRemaining: i.daysRemaining,
        targetDate: i.expiryDate,
      })),
      ...dailySummary.orderDeadlines.map((i) => ({
        reminderType: 'order_lapse' as const,
        benefitLabel: i.benefitName,
        merchant: i.merchant,
        cardLabel: '',
        daysRemaining: i.daysCount,
        targetDate: i.targetDate,
      })),
      ...dailySummary.staleOrders.map((i) => ({
        reminderType: 'stale_order' as const,
        benefitLabel: i.benefitName,
        merchant: i.merchant,
        cardLabel: '',
        daysRemaining: -i.daysCount,
        targetDate: i.targetDate,
      })),
    ];
    const res = await senders.telegram.sendReminderDigest({
      chatId: autoSettings.telegramChatId,
      workspaceName: ws.name,
      items: tgItems,
      dashboardUrl: couponsUrl ?? dashboardUrl,
    });
    if (res.success) deliveredChannels.push('telegram');
  }

  if (canEmail && !alreadyEmailedToday && senders.email && dailySummary && hasSummaryItems) {
    const loginEmails = Array.from(
      new Set((options?.fallbackEmails ?? []).map((e) => e.trim()).filter(Boolean)),
    );
    if (loginEmails.length > 0) {
      const rawToken = await createUnsubscribeToken(ctx);
      const unsubscribeUrl = base
        ? `${base}/api/notifications/unsubscribe?token=${rawToken}`
        : undefined;
      const copy = buildExpiringSummaryEmail(ws.name, dailySummary.expiring, {
        orderDeadlines: dailySummary.orderDeadlines,
        staleOrders: dailySummary.staleOrders,
        couponsUrl,
        benefitsUrl,
        unsubscribeUrl,
      });
      const res = await senders.email.sendDigest({
        to: loginEmails,
        subject: copy.subject,
        text: copy.text,
        html: copy.html,
        unsubscribeUrl,
      });
      if (res.success) deliveredChannels.push('email');
    }
  }

  if (canWhatsapp && senders.whatsapp && autoSettings?.whatsappPhoneNumber) {
    const waItems = claimedItems.filter((item) => {
      const hp = holderPrefById.get(item.holderId);
      return hp?.whatsappEnabled !== false;
    });
    if (waItems.length > 0) {
      const summaryText = `${waItems.length} benefit reminder(s) due in RuPay Tracker. Check /benefits?view=attention.`;
      const res = await senders.whatsapp.sendTemplateDigest({
        to: autoSettings.whatsappPhoneNumber,
        workspaceName: ws.name,
        summaryText,
      });
      if (res.success) deliveredChannels.push('whatsapp');
    }
  }

  return {
    workspaceId: ctx.workspaceId,
    dueCount: due.length,
    sentCount: claimedItems.length,
    channels: deliveredChannels.length > 0 ? deliveredChannels : ['in_app'],
  };
}

/**
 * Multi-workspace worker entrypoint (`worker/src/batch.ts`).
 * Sweeps every workspace safely using system worker context and `reminder_log` deduping.
 */
export async function dispatchDueRemindersForAllWorkspaces(
  db: Database,
  senders: ReminderSenders,
  todayYmd: string,
  now: Date = new Date(),
  appBaseUrl?: string,
  workspaceLoginEmails?: Map<string, string[]>,
): Promise<{ workspacesChecked: number; totalRemindersSent: number }> {
  const allWs = await db
    .select({
      id: workspaces.id,
      muted: workspaceNotificationSettings.muted,
      digestHourIst: workspaceNotificationSettings.digestHourIst,
    })
    .from(workspaces)
    .leftJoin(workspaceNotificationSettings, eq(workspaceNotificationSettings.workspaceId, workspaces.id))
    .orderBy(desc(workspaces.createdAt));

  let totalRemindersSent = 0;
  const hour = currentIstHour(now);
  for (const ws of allWs) {
    // Avoid a separate settings query for workspaces that cannot dispatch this
    // sweep. A missing settings row uses the same defaults as the dispatcher.
    // Unmuting or advancing the digest hour after this snapshot takes effect
    // on the next sweep; eligible workspaces re-read settings before dispatch.
    if (ws.muted || hour < (ws.digestHourIst ?? DEFAULT_DIGEST_HOUR_IST)) continue;
    try {
      const fallbackEmails = workspaceLoginEmails?.get(ws.id) ?? [];
      const res = await dispatchDueRemindersForWorkspace(
        {
          userId: '00000000-0000-0000-0000-000000000000',
          workspaceId: ws.id,
          role: 'admin',
          db,
          today: todayYmd,
        },
        senders,
        { now, appBaseUrl, fallbackEmails },
      );
      totalRemindersSent += res.sentCount;
    } catch (err) {
      console.error(
        `[reminders] Workspace ${ws.id} sweep failed:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  return { workspacesChecked: allWs.length, totalRemindersSent };
}

export async function listRecentReminderLogs(
  ctx: Ctx,
  limit = 20,
): Promise<Array<{ id: string; reminderType: string; daysBefore: number | null; channel: string | null; sentAt: Date | null }>> {
  return ctx.db
    .select({
      id: reminderLog.id,
      reminderType: reminderLog.reminderType,
      daysBefore: reminderLog.daysBefore,
      channel: reminderLog.channel,
      sentAt: reminderLog.sentAt,
    })
    .from(reminderLog)
    .where(eq(reminderLog.workspaceId, ctx.workspaceId))
    .orderBy(desc(sql`COALESCE(${reminderLog.sentAt}, NOW())`))
    .limit(limit);
}
