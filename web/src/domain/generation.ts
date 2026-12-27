import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  benefitInstances,
  cardTables,
  catalogTables,
} from '@/db/tables';
import type { Ctx } from '@/lib/context';
import {
  boundPeriods,
  expandViewedPeriod,
  type Frequency,
  type FrequencyPeriod,
  type ViewedPeriod,
} from '@/lib/periods';

const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;
const { cardBenefitOverrides, cards } = cardTables;

export interface EnsureResult {
  inserted: number;
  withdrawn: number;
  restored: number;
}

interface VersionRow {
  id: string;
  benefitId: string;
  frequency: string;
  instanceCount: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/**
 * Earliest version (by effective_from) of one benefit whose window overlaps the
 * period and whose frequency matches the period's. Returns null when none
 * overlaps or the chosen version has not started yet (effective_from > today).
 * Note the gate applies to the CHOSEN (earliest) version only: we do not fall
 * through to a later version that has started.
 */
export function pickVersion(
  versions: VersionRow[],
  period: FrequencyPeriod,
  todayStr: string,
): VersionRow | null {
  const overlapping = versions
    .filter(
      (v) =>
        v.frequency === period.frequency &&
        v.effectiveFrom <= period.end &&
        (v.effectiveTo === null || v.effectiveTo >= period.start),
    )
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0));
  const chosen = overlapping[0];
  if (!chosen || chosen.effectiveFrom > todayStr) return null;
  return chosen;
}

type NewInstance = typeof benefitInstances.$inferInsert;

/**
 * Ensure instances exist for the periods implied by viewing `view`, then run the
 * stateless eligibility sweep. One transaction; idempotent; workspace comes from ctx.
 */
export async function ensureInstances(ctx: Ctx, view: ViewedPeriod): Promise<EnsureResult> {
  const todayStr = ctx.today;
  const expanded = expandViewedPeriod(view, todayStr);

  return ctx.db.transaction(async (tx) => {
    // (a) active cards of active card types in this workspace
    const cardRows = await tx
      .select({
        id: cards.id,
        bankCardTypeId: cards.bankCardTypeId,
        trackingFrom: cards.trackingFrom,
      })
      .from(cards)
      .innerJoin(bankCardTypes, eq(bankCardTypes.id, cards.bankCardTypeId))
      .where(
        and(
          eq(cards.workspaceId, ctx.workspaceId),
          sql`${cards.active} IS NOT FALSE`,
          sql`${bankCardTypes.active} IS NOT FALSE`,
        ),
      );

    const values: NewInstance[] = [];

    if (cardRows.length > 0) {
      const typeIds = [...new Set(cardRows.map((c) => c.bankCardTypeId))];
      const cardIds = cardRows.map((c) => c.id);
      const periodRanges = expanded.map((p) =>
        and(eq(benefitInstances.periodStart, p.start), eq(benefitInstances.periodEnd, p.end)),
      );

      const [versionRows, overrideRows, existingRows] = await Promise.all([
        tx
          .select({
            id: benefitCatalogVersions.id,
            benefitId: benefitCatalogVersions.benefitId,
            bankCardTypeId: benefits.bankCardTypeId,
            frequency: benefitCatalogVersions.frequency,
            instanceCount: benefitCatalogVersions.instanceCount,
            effectiveFrom: benefitCatalogVersions.effectiveFrom,
            effectiveTo: benefitCatalogVersions.effectiveTo,
          })
          .from(benefitCatalogVersions)
          .innerJoin(benefits, eq(benefits.id, benefitCatalogVersions.benefitId))
          .where(inArray(benefits.bankCardTypeId, typeIds)),
        tx
          .select()
          .from(cardBenefitOverrides)
          .where(
            and(
              eq(cardBenefitOverrides.workspaceId, ctx.workspaceId),
              inArray(cardBenefitOverrides.cardId, cardIds),
              eq(cardBenefitOverrides.active, true),
            ),
          ),
        tx
          .select({
            cardId: benefitInstances.cardId,
            benefitId: benefitInstances.benefitId,
            overrideId: benefitInstances.overrideId,
            periodStart: benefitInstances.periodStart,
            instanceNumber: benefitInstances.instanceNumber,
          })
          .from(benefitInstances)
          .where(
            and(
              eq(benefitInstances.workspaceId, ctx.workspaceId),
              eq(benefitInstances.archived, false),
              inArray(benefitInstances.cardId, cardIds),
              sql`(${sql.join(periodRanges, sql` OR `)})`,
            ),
          ),
      ]);

      const existingKeys = new Set(
        existingRows.map(
          (r) => `${r.cardId}|${r.benefitId ?? ''}|${r.overrideId ?? ''}|${r.periodStart}|${r.instanceNumber}`,
        ),
      );

      const versionsByType = new Map<string, Map<string, VersionRow[]>>();
      for (const v of versionRows) {
        let byBenefit = versionsByType.get(v.bankCardTypeId);
        if (!byBenefit) {
          byBenefit = new Map<string, VersionRow[]>();
          versionsByType.set(v.bankCardTypeId, byBenefit);
        }
        let list = byBenefit.get(v.benefitId);
        if (!list) {
          list = [];
          byBenefit.set(v.benefitId, list);
        }
        list.push(v);
      }

      const overridesByCard = new Map<string, typeof overrideRows>();
      for (const o of overrideRows) {
        let list = overridesByCard.get(o.cardId);
        if (!list) {
          list = [];
          overridesByCard.set(o.cardId, list);
        }
        list.push(o);
      }

      for (const card of cardRows) {
        const periods = boundPeriods(expanded, card.trackingFrom, todayStr);
        if (periods.length === 0) continue;
        const myOverrides = overridesByCard.get(card.id) ?? [];
        const suppressed = new Set(
          myOverrides.filter((o) => o.kind === 'suppress').map((o) => o.benefitId),
        );

        const base = {
          workspaceId: ctx.workspaceId,
          cardId: card.id,
          bankCardTypeId: card.bankCardTypeId,
        };

        // (b) catalog-sourced benefits
        for (const [benefitId, versions] of versionsByType.get(card.bankCardTypeId) ?? []) {
          if (suppressed.has(benefitId)) continue;
          for (const p of periods) {
            const v = pickVersion(versions, p, todayStr);
            if (!v) continue;
            for (let n = 1; n <= v.instanceCount; n++) {
              if (existingKeys.has(`${card.id}|${benefitId}||${p.start}|${n}`)) continue;
              values.push({
                ...base,
                benefitId,
                generatedFromVersion: v.id,
                periodStart: p.start,
                periodEnd: p.end,
                periodLabel: p.label,
                instanceNumber: n,
                orderDeadline: p.end,
              });
            }
          }
        }

        // active 'add' overrides: no version selection
        for (const o of myOverrides) {
          if (o.kind !== 'add' || !o.frequency || !o.instanceCount) continue;
          for (const p of periods) {
            if (p.frequency !== (o.frequency as Frequency)) continue;
            for (let n = 1; n <= o.instanceCount; n++) {
              if (existingKeys.has(`${card.id}||${o.id}|${p.start}|${n}`)) continue;
              values.push({
                ...base,
                overrideId: o.id,
                periodStart: p.start,
                periodEnd: p.end,
                periodLabel: p.label,
                instanceNumber: n,
                orderDeadline: p.end,
              });
            }
          }
        }
      }
    }

    // (c) insert in bounded chunks (stays well under Postgres's 65,535 bind-param limit), racing-safe
    let inserted = 0;
    const INSERT_CHUNK_SIZE = 400;
    for (let i = 0; i < values.length; i += INSERT_CHUNK_SIZE) {
      const chunk = values.slice(i, i + INSERT_CHUNK_SIZE);
      const res = await tx
        .insert(benefitInstances)
        .values(chunk)
        .onConflictDoNothing()
        .returning({ id: benefitInstances.id });
      inserted += res.length;
    }

    // (d) stateless eligibility sweep, same transaction
    const { withdrawn, restored } = await sweep(tx, ctx.workspaceId, todayStr);
    return { inserted, withdrawn, restored };
  });
}

type Tx = Parameters<Parameters<Ctx['db']['transaction']>[0]>[0];

const ELIGIBLE = (workspaceId: string, today: string) => sql`(
  (bi.benefit_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM app.benefit_catalog_versions v
      WHERE v.benefit_id = bi.benefit_id
        AND v.effective_from <= ${today}::date
        AND (v.effective_to IS NULL OR v.effective_to >= ${today}::date))
    AND NOT EXISTS (
      SELECT 1 FROM app.card_benefit_overrides o
      WHERE o.workspace_id = ${workspaceId}::uuid AND o.card_id = bi.card_id
        AND o.kind = 'suppress' AND o.active AND o.benefit_id = bi.benefit_id))
  OR
  (bi.override_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM app.card_benefit_overrides o
      WHERE o.workspace_id = ${workspaceId}::uuid AND o.card_id = bi.card_id
        AND o.id = bi.override_id AND o.kind = 'add' AND o.active))
)`;

// pglite returns { rows }, postgres-js returns the row array itself.
function extractRows<T>(res: unknown): T[] {
  return (Array.isArray(res) ? res : (res as { rows: T[] }).rows) ?? [];
}

// Single-pass merge of (Not Ordered -> Withdrawn) and (Withdrawn -> Not Ordered).
// The two branches are strictly disjoint (order_status cannot equal both values
// and ELIGIBLE is a pure predicate evaluated on the same snapshot), so this is
// mathematically equivalent to two sequential UPDATEs while halving Seq Scans
// and saving one DB round trip.
async function sweep(tx: Tx, workspaceId: string, todayStr: string) {
  const now = new Date().toISOString();
  const res = await tx.execute(sql`
    UPDATE app.benefit_instances bi
       SET order_status = CASE
             WHEN bi.order_status = 'Not Ordered' THEN 'Withdrawn'
             ELSE 'Not Ordered'
           END,
           updated_at = ${now}::timestamptz
     WHERE bi.workspace_id = ${workspaceId}::uuid
       AND bi.archived = false
       AND bi.period_end >= ${todayStr}::date
       AND (
         (bi.order_status = 'Not Ordered' AND NOT ${ELIGIBLE(workspaceId, todayStr)})
         OR
         (bi.order_status = 'Withdrawn' AND ${ELIGIBLE(workspaceId, todayStr)})
       )
    RETURNING bi.order_status`);

  let withdrawn = 0;
  let restored = 0;
  for (const row of extractRows<{ order_status: string }>(res)) {
    if (row.order_status === 'Withdrawn') withdrawn++;
    else if (row.order_status === 'Not Ordered') restored++;
  }
  return { withdrawn, restored };
}
