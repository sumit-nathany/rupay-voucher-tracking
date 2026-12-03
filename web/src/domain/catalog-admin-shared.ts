import { and, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { catalogTables } from '@/db/tables';
import { AuthzError, NotFoundError, type Ctx } from '@/lib/context';
import { isSystemAdmin } from '@/lib/session';
import { OFFER_KINDS } from '@/domain/benefit-offer-kind';

const { benefitCatalogVersions, benefits } = catalogTables;

// Admin-only curation of the shared catalog (PLAN.md Phase 3 / Database notes).
// Global tables: no workspace scoping applies; access is gated by system_admins
// membership, checked HERE from ctx.userId (never from workspace_members.role,
// never from caller input).

export class CatalogRuleError extends Error {}

export type { OfferKind } from '@/domain/benefit-offer-kind';

export async function assertSystemAdmin(ctx: Ctx): Promise<void> {
  if (!(await isSystemAdmin(ctx.db, ctx.userId))) {
    throw new AuthzError('System admin access required');
  }
}

// ── shared validation primitives ────────────────────────────────────────────

export const uuid = z.string().uuid();
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a real calendar date');
export const frequency = z.enum(['Annual', '6 months', 'Quarterly', 'Monthly']);
export const offerKind = z.enum(OFFER_KINDS);
const money = z.number().finite().min(0).max(99_999_999.99);
export const text = (max = 500) => z.string().trim().min(1).max(max);

export const details = {
  benefitType: text(100),
  benefitProvider: text(200).nullable().optional(),
  exactBenefit: text(1000),
  instanceCount: z.number().int().min(1).max(1000),
  defaultCashValue: money.nullable().optional(),
};

// ── shared helpers ──────────────────────────────────────────────────────────

export type Version = typeof benefitCatalogVersions.$inferSelect;
export type Tx = Parameters<Parameters<Ctx['db']['transaction']>[0]>[0];

export const toMoney = (n: number | null | undefined) => (n == null ? null : n.toFixed(2));

export function dayBefore(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

/**
 * The version a real change supersedes: the benefit's open version
 * (effective_to NULL). The new window must start strictly after that version's
 * own start and after every other version's start, so windows never overlap.
 */
export async function openVersionForSuccession(tx: Tx, benefitId: string, effectiveFrom: string) {
  const [[benefit], open, [later]] = await Promise.all([
    tx.select().from(benefits).where(eq(benefits.id, benefitId)),
    tx
      .select()
      .from(benefitCatalogVersions)
      .where(and(eq(benefitCatalogVersions.benefitId, benefitId), isNull(benefitCatalogVersions.effectiveTo))),
    tx
      .select({ id: benefitCatalogVersions.id })
      .from(benefitCatalogVersions)
      .where(
        and(
          eq(benefitCatalogVersions.benefitId, benefitId),
          gte(benefitCatalogVersions.effectiveFrom, effectiveFrom),
        ),
      )
      .limit(1),
  ]);
  if (!benefit) throw new NotFoundError('Benefit not found');
  if (open.length !== 1) {
    throw new CatalogRuleError('Benefit must have exactly one open (effective_to NULL) version');
  }
  if (later || effectiveFrom <= open[0].effectiveFrom) {
    throw new CatalogRuleError('effective_from must be after the start of every existing version');
  }
  return { benefit, current: open[0] };
}
