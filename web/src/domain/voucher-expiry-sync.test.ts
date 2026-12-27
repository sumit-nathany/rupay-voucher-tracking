import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { benefitInstances, cardTables, catalogTables, workspaces } from '@/db/tables';
import type { Ctx } from '@/lib/context';
import { encryptCode } from '@/lib/crypto';
import { syncMissingExpiriesFromWoohoo, tryFillExpiryForInstance } from './voucher-expiry-sync';

const { cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefits } = catalogTables;

let db: Ctx['db'];
let close: () => Promise<void>;
let A: Ctx;
let B: Ctx;
let cardA: string;
let cardB: string;
let bctId: string;
let ver: { benefitId: string; versionId: string };
let seq = 0;

const prevKey = process.env.VOUCHER_ENCRYPTION_KEY;
const SESSION = {
  authorization: 'Bearer test-jwt',
  xAuthToken: 'test-x-auth',
  xUserEmail: '+919999999999',
};

async function mkInstance(opts: {
  ws: Ctx;
  cardId: string;
  expiryDate: string | null;
  plainCode: string | null;
  status?: string;
}) {
  seq += 1;
  const id = randomUUID();
  await db.insert(benefitInstances).values({
    id,
    workspaceId: opts.ws.workspaceId,
    cardId: opts.cardId,
    bankCardTypeId: bctId,
    benefitId: ver.benefitId,
    generatedFromVersion: ver.versionId,
    periodLabel: '2026-Q4',
    periodStart: '2026-10-01',
    periodEnd: '2026-12-31',
    orderDeadline: '2026-12-31',
    orderStatus: opts.status ?? 'Coupon Received',
    expiryDate: opts.expiryDate,
    codeEncrypted: opts.plainCode ? encryptCode(opts.plainCode, id) : null,
    instanceNumber: seq,
  });
  return id;
}

function mockWoohooFetch(cardsList: Array<Record<string, unknown>>, opts?: { status?: number; addCard?: Record<string, unknown> }) {
  const dynamicCards = [...cardsList];
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (opts?.status && opts.status !== 200) {
      return new Response('Unauthorized', { status: opts.status });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
    if (body.query?.includes('addCardToWallet')) {
      if (opts?.addCard) dynamicCards.push(opts.addCard);
      return new Response(
        JSON.stringify({
          data: {
            addCardToWallet: {
              message: 'Card added',
              card: { cardId: 'added-card' },
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        data: {
          getWalletPaymentCards: {
            status: true,
            data: {
              cards: dynamicCards,
              totalNoOfCards: dynamicCards.length,
            },
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
}

async function getExpiry(id: string): Promise<string | null> {
  const [row] = await db
    .select({ expiryDate: benefitInstances.expiryDate })
    .from(benefitInstances)
    .where(eq(benefitInstances.id, id));
  return row?.expiryDate ?? null;
}

beforeAll(async () => {
  process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  ({ db, close } = await createTestDb());
  const [wsA] = await db.insert(workspaces).values({ name: 'WS A' }).returning();
  const [wsB] = await db.insert(workspaces).values({ name: 'WS B' }).returning();
  A = { userId: randomUUID(), workspaceId: wsA.id, role: 'admin', db, today: '2026-12-27' };
  B = { userId: randomUUID(), workspaceId: wsB.id, role: 'admin', db, today: '2026-12-27' };

  const [bct] = await db
    .insert(bankCardTypes)
    .values({ displayName: 'Test Bank Select', active: true })
    .returning();
  bctId = bct.id;
  const [b] = await db.insert(benefits).values({ bankCardTypeId: bct.id }).returning();
  const [v] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId: b.id,
      benefitType: 'Shopping',
      benefitProvider: 'Decathlon',
      exactBenefit: 'Decathlon Voucher',
      frequency: 'Quarterly',
      defaultCashValue: '500',
      effectiveFrom: '2026-01-01',
    })
    .returning();
  ver = { benefitId: b.id, versionId: v.id };

  const [hA] = await db.insert(cardHolders).values({ workspaceId: A.workspaceId, name: 'Holder A' }).returning();
  const [hB] = await db.insert(cardHolders).values({ workspaceId: B.workspaceId, name: 'Holder B' }).returning();
  const [cA] = await db
    .insert(cards)
    .values({ workspaceId: A.workspaceId, holderId: hA.id, bankCardTypeId: bct.id, displayName: 'Card A', trackingFrom: '2026-01-01' })
    .returning();
  const [cB] = await db
    .insert(cards)
    .values({ workspaceId: B.workspaceId, holderId: hB.id, bankCardTypeId: bct.id, displayName: 'Card B', trackingFrom: '2026-01-01' })
    .returning();
  cardA = cA.id;
  cardB = cB.id;
});

afterAll(async () => {
  await close();
  if (prevKey === undefined) delete process.env.VOUCHER_ENCRYPTION_KEY;
  else process.env.VOUCHER_ENCRYPTION_KEY = prevKey;
});

describe('syncMissingExpiriesFromWoohoo', () => {
  it('is strictly fill-only, skips non-PIN cards, and respects workspace isolation', async () => {
    const idNeedsFill = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: null,
      plainCode: '1111222233334444 1234',
    });
    const idAlreadyFilled = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: '2027-01-15',
      plainCode: '5555666677778888 567890',
    });
    const idNoPin = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: null,
      plainCode: 'HEALTHCHECK-NO-PIN',
    });
    const idNotInWallet = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: null,
      plainCode: '0000111122223333 432100',
    });
    const idOtherWs = await mkInstance({
      ws: B,
      cardId: cardB,
      expiryDate: null,
      plainCode: '1111222233334444 1234',
    });

    const fetchFn = mockWoohooFetch([
      {
        cardId: 'w1',
        cardNumber: '1111222233334444',
        amount: '500',
        cardActivatedAmount: '500',
        expiry: '2027-12-06T20:00:00+00:00', // -> 2027-12-07 IST
      },
      {
        cardId: 'w2',
        cardNumber: '5555666677778888',
        amount: '500',
        cardActivatedAmount: '500',
        expiry: '2028-05-10T10:00:00+00:00', // must NOT overwrite existing 2027-01-15
      },
    ]);

    const res = await syncMissingExpiriesFromWoohoo(A, SESSION, { fetchFn, delayMs: 0 });

    expect(res.authRequired).toBe(false);
    expect(res.error).toBeNull();
    expect(res.checked).toBe(3); // excludes already-filled row and workspace B
    expect(res.updated).toBe(1);
    expect(res.skippedNoPin).toBe(1);
    expect(res.notInWallet).toBe(1);
    expect(res.updatedItems).toEqual([
      { id: idNeedsFill, expiryDate: '2027-12-07', daysUntilExpiry: 345 },
    ]);

    expect(await getExpiry(idNeedsFill)).toBe('2027-12-07');
    expect(await getExpiry(idAlreadyFilled)).toBe('2027-01-15');
    expect(await getExpiry(idNoPin)).toBeNull();
    expect(await getExpiry(idNotInWallet)).toBeNull();
    expect(await getExpiry(idOtherWs)).toBeNull();
  });

  it('registers missing PIN card when addMissing is true and fills expiry', async () => {
    const [wsAdd] = await db.insert(workspaces).values({ name: 'WS Add' }).returning();
    const C: Ctx = { userId: randomUUID(), workspaceId: wsAdd.id, role: 'admin', db, today: '2026-12-27' };
    const [hC] = await db.insert(cardHolders).values({ workspaceId: C.workspaceId, name: 'Holder C' }).returning();
    const [cC] = await db
      .insert(cards)
      .values({ workspaceId: C.workspaceId, holderId: hC.id, bankCardTypeId: bctId, displayName: 'Card C', trackingFrom: '2026-01-01' })
      .returning();

    const idMissing = await mkInstance({
      ws: C,
      cardId: cC.id,
      expiryDate: null,
      plainCode: '4444333322221111 987654',
    });

    const fetchFn = mockWoohooFetch([], {
      addCard: {
        cardId: 'w-added',
        cardNumber: '4444333322221111',
        amount: '250',
        cardActivatedAmount: '250',
        expiry: '2027-06-30T10:00:00+00:00',
      },
    });

    const res = await syncMissingExpiriesFromWoohoo(C, SESSION, {
      fetchFn,
      addMissing: true,
      delayMs: 0,
    });

    expect(res.added).toBe(1);
    expect(res.updated).toBe(1);
    expect(await getExpiry(idMissing)).toBe('2027-06-30');
  });

  it('reports authRequired on HTTP 401 without modifying any row', async () => {
    const id = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: null,
      plainCode: '7777888899990000 112233',
    });
    const fetchFn = mockWoohooFetch([], { status: 401 });
    const res = await syncMissingExpiriesFromWoohoo(A, SESSION, { fetchFn, delayMs: 0 });

    expect(res.authRequired).toBe(true);
    expect(res.updated).toBe(0);
    expect(await getExpiry(id)).toBeNull();
  });
});

describe('tryFillExpiryForInstance', () => {
  it('fills expiry when blank and never overwrites an existing date', async () => {
    const idBlank = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: null,
      plainCode: '2222333344445555 1234',
    });
    const idExisting = await mkInstance({
      ws: A,
      cardId: cardA,
      expiryDate: '2027-02-01',
      plainCode: '2222333344445555 1234',
    });

    const fetchFn = mockWoohooFetch([
      {
        cardId: 'w-auto',
        cardNumber: '2222333344445555',
        amount: '500',
        cardActivatedAmount: '500',
        expiry: '2028-01-15T10:00:00+00:00',
      },
    ]);

    const filled = await tryFillExpiryForInstance(
      A,
      { instanceId: idBlank, code: '2222333344445555 1234', merchant: 'Decathlon' },
      { woohooSession: SESSION, fetchFn },
    );
    expect(filled).toBe('2028-01-15');
    expect(await getExpiry(idBlank)).toBe('2028-01-15');

    const skipped = await tryFillExpiryForInstance(
      A,
      { instanceId: idExisting, code: '2222333344445555 1234', merchant: 'Decathlon' },
      { woohooSession: SESSION, fetchFn },
    );
    expect(skipped).toBeNull();
    expect(await getExpiry(idExisting)).toBe('2027-02-01');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('enforces tenant isolation and fails safely without throwing', async () => {
    const idOtherWs = await mkInstance({
      ws: B,
      cardId: cardB,
      expiryDate: null,
      plainCode: '6666777788889999 4321',
    });
    const fetchFn = mockWoohooFetch([], { status: 401 });

    const crossTenant = await tryFillExpiryForInstance(
      A,
      { instanceId: idOtherWs, code: '6666777788889999 4321', merchant: 'Decathlon' },
      { woohooSession: SESSION, fetchFn },
    );
    expect(crossTenant).toBeNull();
    expect(await getExpiry(idOtherWs)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();

    const authFail = await tryFillExpiryForInstance(
      B,
      { instanceId: idOtherWs, code: '6666777788889999 4321', merchant: 'Decathlon' },
      { woohooSession: SESSION, fetchFn },
    );
    expect(authFail).toBeNull();
    expect(await getExpiry(idOtherWs)).toBeNull();
  });
});
