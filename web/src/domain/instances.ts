import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  benefitInstances,
  cardTables,
  catalogTables,
  portalAccounts,
  systemAdmins,
} from '@/db/tables';
import { NotFoundError, type Ctx } from '@/lib/context';
import { getOrSetCatalogCache } from '@/lib/catalog-cache';
import { decryptCode, encryptCode } from '@/lib/crypto';
import { BULK_STATUS_TARGETS, type BulkStatusTarget } from './bulk-status';

const { benefitCatalogVersions, benefitOptions } = catalogTables;
const { benefitValueOverrides, cardBenefitOverrides } = cardTables;

// Instance workflow actions (PLAN.md "Status workflow", "Voucher code display",
// Security model #2/#3). Every query is filtered by ctx.workspaceId; no function
// accepts a caller-supplied workspace id. A row in another workspace is
// indistinguishable from a missing row (same NotFoundError, same message).

export class InstanceStateError extends Error {}

export const ORDER_STATUSES = [
  'Not Ordered',
  'Ordered but Coupon not received',
  'Coupon Received',
  'Coupon Redeemed',
  'Skipped',
  'Withdrawn',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const WORKFLOW: readonly OrderStatus[] = [
  'Not Ordered',
  'Ordered but Coupon not received',
  'Coupon Received',
  'Coupon Redeemed',
];

// ── validation ──────────────────────────────────────────────────────────────

const uuid = z.string().uuid();
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a real calendar date');
const money = z.number().finite().min(0).max(99_999_999.99);
const toMoney = (n: number) => n.toFixed(2);
const num = (s: string | number | null | undefined): number | null => (s == null ? null : Number(s));

const statusInput = z.object({ instanceId: uuid, status: z.enum(ORDER_STATUSES) }).strict();
const bulkStatusInput = z
  .object({
    instanceIds: z.array(uuid).min(1).max(100),
    status: z.enum(BULK_STATUS_TARGETS),
  })
  .strict();
const idInput = z.object({ instanceId: uuid }).strict();
const saleInput = z.object({ instanceId: uuid, soldFor: money.nullable() }).strict();
const detailsInput = z
  .object({
    instanceId: uuid,
    orderDate: isoDate.nullable().optional(),
    expiryDate: isoDate.nullable().optional(),
    cashValue: money.nullable().optional(),
    rupayBookingId: z.string().trim().min(1).max(200).nullable().optional(),
    portalAccountId: uuid.nullable().optional(),
    comments: z.string().max(5000).nullable().optional(),
  })
  .strict();
const chooseInput = z.object({ instanceId: uuid, optionId: uuid.nullable() }).strict();
const codeInput = z
  .object({ instanceId: uuid, code: z.string().trim().min(1).max(500).nullable() })
  .strict();

// ── types ───────────────────────────────────────────────────────────────────

export interface BenefitOptionView {
  id: string;
  provider: string;
  offerName: string;
  cashValue: number | null;
}

type Row = typeof benefitInstances.$inferSelect;
/** Instance as returned to callers: ciphertext is never exposed, only whether a code exists. */
export type InstanceView = Omit<Row, 'codeEncrypted'> & {
  hasCode: boolean;
  defaultCashValue: number | null;
  customDefaultValue: number | null;
  catalogDefaultValue: number | null;
  value: number;
  benefitName: string;
  benefitType: string;
  benefitProvider: string | null;
  portalAccountLabel: string | null;
  isSystemAdmin?: boolean;
  availablePortalAccounts?: Array<{
    id: string;
    label: string;
    phoneNumber: string | null;
    status: string;
  }>;
  options?: BenefitOptionView[];
};

export interface RevealedCode {
  code: string;
  /** Present only when the value is exactly two whitespace-separated tokens. */
  number?: string;
  pin?: string;
}

// ── internals ───────────────────────────────────────────────────────────────

const scope = (ctx: Ctx, instanceId: string) =>
  and(eq(benefitInstances.id, instanceId), eq(benefitInstances.workspaceId, ctx.workspaceId), eq(benefitInstances.archived, false));

async function load(ctx: Ctx, instanceId: string): Promise<Row> {
  const [row] = await ctx.db.select().from(benefitInstances).where(scope(ctx, instanceId));
  if (!row) throw new NotFoundError('Instance not found');
  return row;
}

const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

async function getCachedVersionOptions(ctx: Ctx, versionId: string): Promise<BenefitOptionView[]> {
  return getOrSetCatalogCache(ctx.db, `benefit_options:${versionId}`, async () => {
    const opts = await ctx.db
      .select()
      .from(benefitOptions)
      .where(eq(benefitOptions.versionId, versionId))
      .orderBy(asc(benefitOptions.sortOrder), asc(benefitOptions.provider));
    return opts.map((o) => ({
      id: o.id,
      provider: o.provider,
      offerName: o.offerName,
      cashValue: o.cashValue == null ? null : Number(o.cashValue),
    }));
  });
}

async function loadView(ctx: Ctx, instanceId: string): Promise<InstanceView> {
  const [rowResult, accounts, sysAdminRow] = await Promise.all([
    ctx.db
      .select({
        instance: {
          id: benefitInstances.id,
          workspaceId: benefitInstances.workspaceId,
          cardId: benefitInstances.cardId,
          bankCardTypeId: benefitInstances.bankCardTypeId,
          benefitId: benefitInstances.benefitId,
          overrideId: benefitInstances.overrideId,
          generatedFromVersion: benefitInstances.generatedFromVersion,
          periodStart: benefitInstances.periodStart,
          periodEnd: benefitInstances.periodEnd,
          periodLabel: benefitInstances.periodLabel,
          instanceNumber: benefitInstances.instanceNumber,
          orderStatus: benefitInstances.orderStatus,
          soldFor: benefitInstances.soldFor,
          cashValue: benefitInstances.cashValue,
          orderDate: benefitInstances.orderDate,
          expiryDate: benefitInstances.expiryDate,
          orderDeadline: benefitInstances.orderDeadline,
          rupayBookingId: benefitInstances.rupayBookingId,
          portalAccountId: benefitInstances.portalAccountId,
          comments: benefitInstances.comments,
          portalRefusal: benefitInstances.portalRefusal,
          portalRefusalSource: benefitInstances.portalRefusalSource,
          portalRefusalDetail: benefitInstances.portalRefusalDetail,
          portalRefusalAt: benefitInstances.portalRefusalAt,
          chosenOptionId: benefitInstances.chosenOptionId,
          archived: benefitInstances.archived,
          archivedAt: benefitInstances.archivedAt,
          archivedBy: benefitInstances.archivedBy,
          archiveReason: benefitInstances.archiveReason,
          createdAt: benefitInstances.createdAt,
          updatedAt: benefitInstances.updatedAt,
        },
        hasCode: sql<boolean>`${benefitInstances.codeEncrypted} IS NOT NULL`,
        vValue: benefitCatalogVersions.defaultCashValue,
        vName: benefitCatalogVersions.exactBenefit,
        vType: benefitCatalogVersions.benefitType,
        vProvider: benefitCatalogVersions.benefitProvider,
        oValue: cardBenefitOverrides.defaultCashValue,
        oName: cardBenefitOverrides.exactBenefit,
        oType: cardBenefitOverrides.benefitType,
        oProvider: cardBenefitOverrides.benefitProvider,
        cValue: benefitOptions.cashValue,
        cName: benefitOptions.offerName,
        cProvider: benefitOptions.provider,
        bvoValue: benefitValueOverrides.customValue,
        portalAccountLabel: portalAccounts.label,
      })
      .from(benefitInstances)
      .leftJoin(
        portalAccounts,
        and(
          eq(portalAccounts.id, benefitInstances.portalAccountId),
          eq(portalAccounts.workspaceId, ctx.workspaceId),
        ),
      )
      .leftJoin(
        benefitCatalogVersions,
        or(
          eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
          and(
            isNull(benefitInstances.generatedFromVersion),
            isNull(benefitInstances.overrideId),
            eq(benefitCatalogVersions.benefitId, benefitInstances.benefitId),
          ),
        ),
      )
      .leftJoin(benefitOptions, eq(benefitOptions.id, benefitInstances.chosenOptionId))
      .leftJoin(
        cardBenefitOverrides,
        and(
          eq(cardBenefitOverrides.id, benefitInstances.overrideId),
          eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
        ),
      )
      .leftJoin(
        benefitValueOverrides,
        and(
          eq(benefitValueOverrides.workspaceId, ctx.workspaceId),
          sql`lower(trim(${benefitValueOverrides.benefitName})) = lower(trim(coalesce(${benefitOptions.offerName}, ${cardBenefitOverrides.exactBenefit}, ${benefitCatalogVersions.exactBenefit})))`,
        ),
      )
      .where(scope(ctx, instanceId)),
    ctx.db
      .select({
        id: portalAccounts.id,
        label: portalAccounts.label,
        phoneNumber: portalAccounts.phoneNumber,
        status: portalAccounts.status,
      })
      .from(portalAccounts)
      .where(and(eq(portalAccounts.workspaceId, ctx.workspaceId), eq(portalAccounts.active, true)))
      .orderBy(asc(portalAccounts.label)),
    isUuid(ctx.userId)
      ? ctx.db
          .select({ id: systemAdmins.id })
          .from(systemAdmins)
          .where(eq(systemAdmins.userId, ctx.userId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const [row] = rowResult;
  if (!row) throw new NotFoundError('Instance not found');

  const rest = row.instance;
  const fromOverride = rest.overrideId != null;
  const chosen = !fromOverride && rest.chosenOptionId != null;
  const catalogDefaultValue = chosen
    ? (num(row.cValue) ?? num(row.vValue))
    : num(fromOverride ? row.oValue : row.vValue);
  const customDefaultValue = num(row.bvoValue);
  const defaultCashValue = customDefaultValue ?? catalogDefaultValue;
  const cashValue = num(rest.cashValue);
  const value = cashValue ?? defaultCashValue ?? 0;
  const benefitName = (chosen ? row.cName : fromOverride ? row.oName : row.vName) ?? '';
  const benefitType = (fromOverride ? row.oType : row.vType) ?? '';
  const benefitProvider = (chosen ? row.cProvider : fromOverride ? row.oProvider : row.vProvider) ?? null;

  const options = rest.generatedFromVersion ? await getCachedVersionOptions(ctx, rest.generatedFromVersion) : [];

  return {
    ...rest,
    hasCode: Boolean(row.hasCode),
    defaultCashValue,
    customDefaultValue,
    catalogDefaultValue,
    value,
    benefitName,
    benefitType,
    benefitProvider,
    portalAccountLabel: row.portalAccountLabel ?? null,
    isSystemAdmin: Boolean(sysAdminRow[0]),
    availablePortalAccounts: accounts,
    options,
  };
}

function assertNotWithdrawn(row: Row) {
  if (row.orderStatus === 'Withdrawn') {
    throw new InstanceStateError('A Withdrawn instance cannot be changed');
  }
}

/** Optimistic update: only applies if the status is still what we read. */
async function update(ctx: Ctx, row: Row, patch: Partial<typeof benefitInstances.$inferInsert>): Promise<InstanceView> {
  const updated = await ctx.db
    .update(benefitInstances)
    .set({ ...patch, updatedAt: new Date() }) // no trigger: set explicitly
    .where(and(scope(ctx, row.id), eq(benefitInstances.orderStatus, row.orderStatus)))
    .returning();
  if (updated.length === 0) {
    // Lost a race with a concurrent change (or the row vanished).
    throw new InstanceStateError('Instance changed concurrently; reload and retry');
  }
  return loadView(ctx, row.id);
}

// ── reads ───────────────────────────────────────────────────────────────────

export async function getInstance(ctx: Ctx, instanceId: string): Promise<InstanceView> {
  const { instanceId: id } = idInput.parse({ instanceId });
  return loadView(ctx, id);
}

/**
 * Decrypts on demand. AAD = the instance's own id, so a ciphertext copied from
 * another row fails authentication. Returns null when the instance has no code.
 * Never logs, and never puts plaintext or ciphertext in an error.
 */
export async function revealCode(ctx: Ctx, instanceId: string): Promise<RevealedCode | null> {
  const { instanceId: id } = idInput.parse({ instanceId });
  const [row] = await ctx.db
    .select({ id: benefitInstances.id, codeEncrypted: benefitInstances.codeEncrypted })
    .from(benefitInstances)
    .where(scope(ctx, id));
  if (!row) throw new NotFoundError('Instance not found');
  if (row.codeEncrypted == null) return null;
  const code = decryptCode(row.codeEncrypted, row.id); // throws a generic error on failure
  const tokens = code.split(/\s+/).filter(Boolean);
  if (tokens.length === 2) return { code, number: tokens[0], pin: tokens[1] };
  return { code };
}

// ── status transitions ──────────────────────────────────────────────────────

/**
 * Rules:
 *  - Withdrawn is system-driven: never a source or a target here.
 *  - Among the four workflow statuses any move is allowed (forward, backward;
 *    forward jumps are allowed too, e.g. straight to Coupon Redeemed).
 *  - Skipped is reachable only from Not Ordered and leaves only to Not Ordered.
 *  - Setting the status an instance already has is a no-op.
 */
export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (from === 'Withdrawn') throw new InstanceStateError('A Withdrawn instance cannot be changed');
  if (to === 'Withdrawn') throw new InstanceStateError('Withdrawn is system-driven and cannot be set');
  if (from === to) return;
  if (to === 'Skipped') {
    if (from !== 'Not Ordered') {
      throw new InstanceStateError('Only a Not Ordered instance can be skipped');
    }
    return;
  }
  if (from === 'Skipped') {
    if (to !== 'Not Ordered') {
      throw new InstanceStateError('A Skipped instance can only be unskipped to Not Ordered');
    }
    return;
  }
  if (!WORKFLOW.includes(from) || !WORKFLOW.includes(to)) {
    throw new InstanceStateError('Illegal status transition');
  }
}

export async function setStatus(
  ctx: Ctx,
  input: { instanceId: string; status: OrderStatus },
): Promise<InstanceView> {
  const { instanceId, status } = statusInput.parse(input);
  const row = await load(ctx, instanceId);
  const from = row.orderStatus as OrderStatus;
  assertTransition(from, status);
  if (from === status) return loadView(ctx, instanceId);
  if (status === 'Coupon Received' && !row.codeEncrypted) {
    throw new InstanceStateError(
      'Add a coupon code before marking this benefit as Coupon Received.',
    );
  }
  return update(ctx, row, { orderStatus: status });
}

export const skipInstance = (ctx: Ctx, instanceId: string) =>
  setStatus(ctx, { instanceId, status: 'Skipped' });

export async function unskipInstance(ctx: Ctx, instanceId: string): Promise<InstanceView> {
  const { instanceId: id } = idInput.parse({ instanceId });
  const row = await load(ctx, id);
  if (row.orderStatus !== 'Skipped') throw new InstanceStateError('Instance is not Skipped');
  return update(ctx, row, { orderStatus: 'Not Ordered' });
}

/**
 * Atomically transitions all given workspace instances to `status` inside a
 * single transaction. Validates every instance with `assertTransition`; if any
 * instance is missing (or in another workspace) or cannot legally transition,
 * the transaction aborts and zero rows are modified.
 */
export async function bulkSetInstanceStatus(
  ctx: Ctx,
  input: { instanceIds: string[]; status: BulkStatusTarget },
): Promise<{ updatedCount: number; status: BulkStatusTarget }> {
  const parsed = bulkStatusInput.parse(input);
  const uniqueIds = Array.from(new Set(parsed.instanceIds));

  return ctx.db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: benefitInstances.id,
        orderStatus: benefitInstances.orderStatus,
        hasCode: sql<boolean>`${benefitInstances.codeEncrypted} IS NOT NULL`,
        benefitName: sql<string>`coalesce(${benefitCatalogVersions.exactBenefit}, ${cardBenefitOverrides.exactBenefit}, 'Benefit')`,
      })
      .from(benefitInstances)
      .leftJoin(
        benefitCatalogVersions,
        eq(benefitCatalogVersions.id, benefitInstances.generatedFromVersion),
      )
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
          inArray(benefitInstances.id, uniqueIds),
        ),
      );

    if (rows.length !== uniqueIds.length) {
      throw new NotFoundError('One or more benefit instances were not found');
    }

    const toUpdateIds: string[] = [];
    for (const row of rows) {
      const from = row.orderStatus as OrderStatus;
      try {
        assertTransition(from, parsed.status);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Illegal status transition';
        throw new InstanceStateError(`${row.benefitName}: ${reason}`);
      }
      if (from !== parsed.status) {
        if (parsed.status === 'Coupon Received' && !row.hasCode) {
          throw new InstanceStateError(
            `${row.benefitName}: add a coupon code before marking as Coupon Received.`,
          );
        }
        toUpdateIds.push(row.id);
      }
    }

    if (toUpdateIds.length > 0) {
      await tx
        .update(benefitInstances)
        .set({ orderStatus: parsed.status, updatedAt: new Date() })
        .where(
          and(
            eq(benefitInstances.workspaceId, ctx.workspaceId),
            eq(benefitInstances.archived, false),
            inArray(benefitInstances.id, toUpdateIds),
          ),
        );
    }

    return { updatedCount: toUpdateIds.length, status: parsed.status };
  });
}

// ── data edits ──────────────────────────────────────────────────────────────

/**
 * Records (or clears, with null) the sale amount. Does not change order_status:
 * per REQUIREMENTS.md §6 "sold" is Coupon Redeemed + sold_for, but §6 also
 * expects sold_for on a Coupon Received instance, so status stays the caller's
 * explicit choice. Not allowed on Skipped/Withdrawn (nothing to sell).
 */
export async function recordSale(
  ctx: Ctx,
  input: { instanceId: string; soldFor: number | null },
): Promise<InstanceView> {
  const { instanceId, soldFor } = saleInput.parse(input);
  const row = await load(ctx, instanceId);
  assertNotWithdrawn(row);
  if (soldFor != null && row.orderStatus === 'Skipped') {
    throw new InstanceStateError('A Skipped instance cannot be sold');
  }
  return update(ctx, row, { soldFor: soldFor == null ? null : toMoney(soldFor) });
}

/** Omitted field = unchanged; null = clear. */
export async function updateDetails(
  ctx: Ctx,
  input: {
    instanceId: string;
    orderDate?: string | null;
    expiryDate?: string | null;
    cashValue?: number | null;
    rupayBookingId?: string | null;
    portalAccountId?: string | null;
    comments?: string | null;
  },
): Promise<InstanceView> {
  const p = detailsInput.parse(input);
  const row = await load(ctx, p.instanceId);
  assertNotWithdrawn(row);
  const orderDate = p.orderDate === undefined ? row.orderDate : p.orderDate;
  const expiryDate = p.expiryDate === undefined ? row.expiryDate : p.expiryDate;
  if (orderDate && expiryDate && expiryDate < orderDate) {
    throw new InstanceStateError('expiry_date cannot be before order_date');
  }
  const patch: Partial<typeof benefitInstances.$inferInsert> = {};
  if (p.orderDate !== undefined) patch.orderDate = p.orderDate;
  if (p.expiryDate !== undefined) patch.expiryDate = p.expiryDate;
  if (p.cashValue !== undefined) patch.cashValue = p.cashValue == null ? null : toMoney(p.cashValue);
  if (p.rupayBookingId !== undefined) {
    if (p.rupayBookingId != null && p.rupayBookingId.trim().length > 0) {
      const trimmed = p.rupayBookingId.trim();
      const [dup] = await ctx.db
        .select({ id: benefitInstances.id })
        .from(benefitInstances)
        .where(
          and(
            eq(benefitInstances.workspaceId, ctx.workspaceId),
            eq(benefitInstances.archived, false),
            ne(benefitInstances.id, p.instanceId),
            sql`lower(${benefitInstances.rupayBookingId}) = lower(${trimmed})`,
          ),
        )
        .limit(1);
      if (dup) {
        throw new InstanceStateError(
          `Booking ID "${trimmed}" is already assigned to another benefit instance`,
        );
      }
      patch.rupayBookingId = trimmed;
    } else {
      patch.rupayBookingId = null;
    }
  }
  if (p.portalAccountId !== undefined) {
    if (p.portalAccountId != null) {
      const [acc] = await ctx.db
        .select({ id: portalAccounts.id, active: portalAccounts.active })
        .from(portalAccounts)
        .where(
          and(
            eq(portalAccounts.id, p.portalAccountId),
            eq(portalAccounts.workspaceId, ctx.workspaceId),
          ),
        );
      if (!acc) throw new NotFoundError('Portal account not found');
      if (!acc.active) throw new InstanceStateError('Cannot assign an inactive RuPay account to a voucher');
    }
    patch.portalAccountId = p.portalAccountId;
  }
  if (p.comments !== undefined) patch.comments = p.comments;
  return update(ctx, row, patch);
}

/**
 * Clears a portal refusal so the instance becomes eligible for ordering again.
 *
 * A refusal is the portal's word, not the user's: it is recorded automatically
 * when the portal or the bank will not serve the benefit for this card. This
 * lets the user overrule it — the portal may have been wrong, or the card may
 * have been re-issued. See REQUIREMENTS.md §6 and RH#16.
 */
export async function dismissPortalRefusal(ctx: Ctx, instanceId: string): Promise<InstanceView> {
  const { instanceId: id } = idInput.parse({ instanceId });
  const row = await load(ctx, id);
  if (!row.portalRefusal) return loadView(ctx, id);
  return update(ctx, row, {
    portalRefusal: null,
    portalRefusalSource: null,
    portalRefusalDetail: null,
    portalRefusalAt: null,
  });
}

/** Encrypts with the instance's own id as AAD. Plaintext is never stored or logged. */
export async function setCode(
  ctx: Ctx,
  input: { instanceId: string; code: string | null },
): Promise<InstanceView> {
  const { instanceId, code } = codeInput.parse(input);
  const row = await load(ctx, instanceId);
  assertNotWithdrawn(row);

  const patch: Partial<typeof benefitInstances.$inferInsert> = {
    codeEncrypted: code == null ? null : encryptCode(code, row.id),
  };

  if (code != null && row.orderStatus === 'Ordered but Coupon not received') {
    patch.orderStatus = 'Coupon Received';
  }

  return update(ctx, row, patch);
}

// ── "redeem any one" choice ─────────────────────────────────────────────────

/** The offers to choose from for this instance; empty for an ordinary benefit. */
export async function getInstanceOptions(ctx: Ctx, instanceId: string): Promise<BenefitOptionView[]> {
  const { instanceId: id } = idInput.parse({ instanceId });
  const row = await load(ctx, id);
  if (!row.generatedFromVersion) return [];
  return getCachedVersionOptions(ctx, row.generatedFromVersion);
}

/**
 * Records which offer was taken (null clears it). The option must belong to the
 * catalog version this instance was generated from, so a choice can't point at
 * another benefit's offer. Value shown in totals follows the chosen offer unless
 * the instance has its own cash_value.
 */
export async function chooseOption(
  ctx: Ctx,
  input: { instanceId: string; optionId: string | null },
): Promise<InstanceView> {
  const { instanceId, optionId } = chooseInput.parse(input);
  const row = await load(ctx, instanceId);
  assertNotWithdrawn(row);
  if (optionId != null) {
    const [opt] = await ctx.db.select({ versionId: benefitOptions.versionId }).from(benefitOptions).where(eq(benefitOptions.id, optionId));
    if (!opt || opt.versionId !== row.generatedFromVersion) {
      throw new InstanceStateError('That offer is not one of the choices for this benefit');
    }
  }
  return update(ctx, row, { chosenOptionId: optionId });
}
