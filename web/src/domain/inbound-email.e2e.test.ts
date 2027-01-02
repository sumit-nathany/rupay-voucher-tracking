import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automationSettings,
  bankCardTypes,
  benefitCatalogVersions,
  benefitInstances,
  benefits,
  cardHolders,
  cards,
  inboundMailboxes,
  inboundMessages,
  portalAccounts,
  workspaces,
} from '@/db/schema';
import type { Ctx } from '@/lib/context';
import {
  formatInboundReviewMarkdown,
  formatVoucherAutoUpdatedMarkdown,
  type TelegramClient,
} from '@/lib/telegram-client';
import { createTestDb } from '@/test/db';
import {
  enableWorkspaceInboundMailbox,
  listInboundReviewItems,
  processInboundEmail,
  type IngestionCtx,
} from './inbound-email';

// No mocks for internal modules (postal-mime, parsers, matching, crypto, or DB).
// Only true external network boundaries (LLM API, Telegram HTTP API) are stubbed.

process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');

const AUTOFORWARD_ORDER_EML = fs.readFileSync(
  path.join(__dirname, '__fixtures__', 'rupay-select-autoforward-order.eml'),
);

let db: Ctx['db'];
let close: () => Promise<void>;
let ctx: Ctx;
let ingestCtx: IngestionCtx;
let bankCardTypeId: string;
let card1Id: string;
let card2Id: string;
let benefitId: string;
let versionId: string;
let portalAccountId: string;

function captureTelegramClient() {
  const sent: string[] = [];
  const client = {
    sendVoucherAutoUpdated: vi.fn(
      async (opts: Parameters<TelegramClient['sendVoucherAutoUpdated']>[0]) => {
        sent.push(formatVoucherAutoUpdatedMarkdown(opts));
        return { success: true, messageId: 'tg-auto' };
      },
    ),
    sendInboundReviewRequired: vi.fn(
      async (opts: Parameters<TelegramClient['sendInboundReviewRequired']>[0]) => {
        sent.push(formatInboundReviewMarkdown(opts));
        return { success: true, messageId: 'tg-review' };
      },
    ),
  } as unknown as TelegramClient;
  return { client, sent };
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [ws] = await db.insert(workspaces).values({ name: 'E2E Workspace' }).returning();
  ctx = { userId: randomUUID(), workspaceId: ws.id, role: 'admin', db, today: '2027-01-02' };
  ingestCtx = { db, today: '2027-01-02' };

  await db.insert(automationSettings).values({
    workspaceId: ws.id,
    enabled: true,
    telegramChatId: '999999999',
  });

  const [bct] = await db
    .insert(bankCardTypes)
    .values({ displayName: 'PNB RuPay Select' })
    .returning();
  bankCardTypeId = bct.id;

  const [b] = await db.insert(benefits).values({ bankCardTypeId }).returning();
  benefitId = b.id;

  const [bv] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId,
      benefitType: 'Shopping',
      benefitProvider: 'Reliance Digital',
      exactBenefit: 'Reliance Digital Offline',
      frequency: 'Quarterly',
      defaultCashValue: '250.00',
      effectiveFrom: '2026-01-01',
    })
    .returning();
  versionId = bv.id;

  const [holder] = await db
    .insert(cardHolders)
    .values({ workspaceId: ws.id, name: 'Test Holder' })
    .returning();

  const [pa] = await db
    .insert(portalAccounts)
    .values({
      workspaceId: ws.id,
      label: 'Primary RuPay',
      credentialsEncrypted: 'dummy-encrypted',
    })
    .returning();
  portalAccountId = pa.id;

  const [c1] = await db
    .insert(cards)
    .values({
      workspaceId: ws.id,
      holderId: holder.id,
      bankCardTypeId,
      displayName: 'PNB Card 1',
      lastDigits: '1111',
      trackingFrom: '2026-01-01',
    })
    .returning();
  const [c2] = await db
    .insert(cards)
    .values({
      workspaceId: ws.id,
      holderId: holder.id,
      bankCardTypeId,
      displayName: 'PNB Card 2',
      lastDigits: '2222',
      trackingFrom: '2026-01-01',
    })
    .returning();
  card1Id = c1.id;
  card2Id = c2.id;
});

beforeEach(async () => {
  await db.delete(inboundMessages);
  await db.delete(benefitInstances);
  await db.delete(inboundMailboxes);
});

afterAll(async () => {
  await close();
});

describe('inbound email real .eml end-to-end', () => {
  it('auto-applies an auto-forwarded RuPay Select order confirmation without invoking AI', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const { client: telegram, sent } = captureTelegramClient();
    const llmExtractor = vi.fn(async () => {
      throw new Error('AI fallback must not run for a valid auto-forwarded RuPay Select email');
    });

    const instId = randomUUID();
    await db.insert(benefitInstances).values({
      id: instId,
      workspaceId: ctx.workspaceId,
      cardId: card1Id,
      bankCardTypeId,
      benefitId,
      generatedFromVersion: versionId,
      portalAccountId,
      rupayBookingId: 'RUPS-TEST0001',
      periodStart: '2027-01-01',
      periodEnd: '2027-03-31',
      periodLabel: '2027-Q1',
      orderDeadline: '2027-03-31',
      orderStatus: 'Not Ordered',
      instanceNumber: 1,
    });

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-autoforward-single-card',
        to: mb.aliasAddress,
        // Simulate Gmail auto-forward rewriting SMTP envelope From to a mail-*.google.com relay
        from: 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com',
        rawBase64: AUTOFORWARD_ORDER_EML.toString('base64'),
      },
      { telegram, llmExtractor },
    );

    expect(llmExtractor).not.toHaveBeenCalled();
    expect(res.parseSource).toBe('deterministic');
    expect(res.status).toBe('auto_applied');
    expect(res.matchedInstanceId).toBe(instId);

    const [msg] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, res.messageId!));
    expect(msg.senderDomain).toBe('truztee.com');
    expect(msg.parserId).toBe('rupay-select-v2');
    expect(msg.subjectRedacted).toContain('RUPS-TEST0001');

    const [updatedInst] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(updatedInst.orderStatus).toBe('Ordered but Coupon not received');
    expect(updatedInst.rupayBookingId).toBe('RUPS-TEST0001');

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Reliance Digital');
    expect(sent[0]).toContain('RUPS-TEST0001');
    expect(sent[0]).toContain('https://cardperks.in/benefits');
  });

  it('routes ambiguous auto-forwarded email to /inbox with order ID and full Telegram link', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const { client: telegram, sent } = captureTelegramClient();
    const llmExtractor = vi.fn(async () => {
      throw new Error('AI fallback must not run for a valid auto-forwarded RuPay Select email');
    });

    await db.insert(benefitInstances).values([
      {
        id: randomUUID(),
        workspaceId: ctx.workspaceId,
        cardId: card1Id,
        bankCardTypeId,
        benefitId,
        generatedFromVersion: versionId,
        portalAccountId,
        periodStart: '2027-01-01',
        periodEnd: '2027-03-31',
        periodLabel: '2027-Q1',
        orderDeadline: '2027-03-31',
        orderStatus: 'Not Ordered',
        instanceNumber: 2,
      },
      {
        id: randomUUID(),
        workspaceId: ctx.workspaceId,
        cardId: card2Id,
        bankCardTypeId,
        benefitId,
        generatedFromVersion: versionId,
        portalAccountId,
        periodStart: '2027-01-01',
        periodEnd: '2027-03-31',
        periodLabel: '2027-Q1',
        orderDeadline: '2027-03-31',
        orderStatus: 'Not Ordered',
        instanceNumber: 3,
      },
    ]);

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-autoforward-ambiguous',
        to: mb.aliasAddress,
        from: 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com',
        rawBase64: AUTOFORWARD_ORDER_EML.toString('base64'),
      },
      { telegram, llmExtractor },
    );

    expect(llmExtractor).not.toHaveBeenCalled();
    expect(res.parseSource).toBe('deterministic');
    expect(res.status).toBe('needs_review');
    expect(res.reviewReason).toBe('ambiguous_candidates');

    const items = await listInboundReviewItems(ctx);
    expect(items).toHaveLength(1);
    expect(items[0].senderDomain).toBe('truztee.com');
    expect(items[0].subjectRedacted).toContain('RUPS-TEST0001');
    expect(items[0].extractedSummary).toEqual({
      bookingId: 'RUPS-TEST0001',
      merchant: 'Reliance Digital',
    });
    expect(items[0].candidates).toHaveLength(2);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Reliance Digital');
    expect(sent[0]).toContain('Order ID:* RUPS-TEST0001');
    expect(sent[0]).toContain('Sender Domain:* truztee.com');
    expect(sent[0]).toContain('https://cardperks.in/inbox');
  });
});
