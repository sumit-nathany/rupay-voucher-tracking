import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { bankCardTypes, cardHolders, cardVariants, systemAdmins, workspaces } from '@/db/tables';
import { AuthzError, NotFoundError, type Ctx } from '@/lib/context';
import * as cr from './catalog-requests';
import { listBankCardTypes } from './cards-data';

let db: Ctx['db'];
let close: () => Promise<void>;
let admin: Ctx;
let userA: Ctx;
let userB: Ctx;
let variantId: string;
let holderA: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'WS-A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'WS-B' }).returning();
  admin = { userId: randomUUID(), workspaceId: wa.id, role: 'member', db, today: '2026-07-10' };
  userA = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2026-07-10' };
  userB = { userId: randomUUID(), workspaceId: wb.id, role: 'admin', db, today: '2026-07-10' };
  await db.insert(systemAdmins).values({ userId: admin.userId });
  const [v] = await db.insert(cardVariants).values({ name: 'Select' }).returning();
  variantId = v.id;
  const [h] = await db.insert(cardHolders).values({ workspaceId: wa.id, name: 'Papa' }).returning();
  holderA = h.id;
});

afterAll(() => close());

describe('catalog card type requests', () => {
  it('allows workspace member to submit a draft request, scoped to workspace with holder check', async () => {
    await expect(
      cr.createCatalogCardTypeRequest(userB, {
        bankName: 'HDFC',
        cardName: 'RuPay Millennia',
        holderId: holderA,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const created = await cr.createCatalogCardTypeRequest(userA, {
      bankName: 'Federal Bank',
      cardName: 'Signet Select',
      lastFour: '4321',
      note: 'Saw OTT benefit in brochure',
      holderId: holderA,
    });
    expect(created.status).toBe('pending');
    expect(created.bankName).toBe('Federal Bank');

    const listA = await cr.listWorkspaceCatalogRequests(userA);
    const listB = await cr.listWorkspaceCatalogRequests(userB);
    expect(listA.some((r) => r.id === created.id)).toBe(true);
    expect(listB.some((r) => r.id === created.id)).toBe(false);
  });

  it('prevents non-system-admins from reading all requests or promoting drafts', async () => {
    const req = await cr.createCatalogCardTypeRequest(userA, {
      bankName: 'IndusInd',
      cardName: 'Platinum Select',
    });

    await expect(cr.listPendingCatalogRequestsForAdmin(userA)).rejects.toBeInstanceOf(AuthzError);
    await expect(
      cr.approveCatalogCardTypeRequest(userA, { requestId: req.id, variantId }),
    ).rejects.toBeInstanceOf(AuthzError);
    await expect(cr.rejectCatalogCardTypeRequest(userA, { requestId: req.id })).rejects.toBeInstanceOf(
      AuthzError,
    );

    const pending = await cr.listPendingCatalogRequestsForAdmin(admin);
    expect(pending.some((p) => p.id === req.id)).toBe(true);

    const catalogBeforeApproval = await listBankCardTypes(userB);
    const approved = await cr.approveCatalogCardTypeRequest(admin, { requestId: req.id, variantId });
    expect(approved.displayName).toBe('IndusInd Platinum Select');
    expect(catalogBeforeApproval.some(({ id }) => id === approved.bankCardTypeId)).toBe(false);
    expect((await listBankCardTypes(userB)).some(({ id }) => id === approved.bankCardTypeId)).toBe(true);

    const [createdType] = await db
      .select()
      .from(bankCardTypes)
      .where(eq(bankCardTypes.id, approved.bankCardTypeId));
    expect(createdType.curationStatus).toBe('uncurated');
    expect(createdType.active).toBe(true);
  });
});
