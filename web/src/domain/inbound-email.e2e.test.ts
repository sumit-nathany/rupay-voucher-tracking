import { createHmac, randomBytes, randomUUID } from 'node:crypto';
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
import { verifyInboundSignature } from '@/lib/inbound-email-signature';
import {
  formatInboundReviewMarkdown,
  formatVoucherAutoUpdatedMarkdown,
  type TelegramClient,
} from '@/lib/telegram-client';
import { createTestDb } from '@/test/db';
import {
  acceptInboundMatch,
  enableWorkspaceInboundMailbox,
  listInboundReviewItems,
  processInboundEmail,
  rejectInboundMessage,
  type IngestionCtx,
} from './inbound-email';
import { revealCode } from './instances';

// No mocks for internal modules (postal-mime, parsers, matching, crypto, or DB).
// Only true external network boundaries (LLM API, Telegram HTTP API) are stubbed.

process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');

const AUTOFORWARD_ORDER_EML = fs.readFileSync(
  path.join(__dirname, '__fixtures__', 'rupay-select-autoforward-order.eml'),
);
const VOUCHER_DIRECT_EML = fs.readFileSync(
  path.join(__dirname, '__fixtures__', 'rupay-select-voucher-direct.eml'),
);
const VOUCHER_MANUAL_FWD_EML = fs.readFileSync(
  path.join(__dirname, '__fixtures__', 'rupay-select-voucher-manual-fwd.eml'),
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

  it('completes review queue accept and reject lifecycles and wipes extracted payloads', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const { client: telegram } = captureTelegramClient();
    const llmExtractor = vi.fn(async () => {
      throw new Error('AI fallback must not run');
    });

    const inst1Id = randomUUID();
    const inst2Id = randomUUID();
    await db.insert(benefitInstances).values([
      {
        id: inst1Id,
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
        instanceNumber: 10,
      },
      {
        id: inst2Id,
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
        instanceNumber: 11,
      },
    ]);

    // Accept path
    const acceptIngest = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-accept-1',
        to: mb.aliasAddress,
        from: 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com',
        rawBase64: AUTOFORWARD_ORDER_EML.toString('base64'),
      },
      { telegram, llmExtractor },
    );
    expect(acceptIngest.status).toBe('needs_review');

    const accepted = await acceptInboundMatch(ctx, {
      messageId: acceptIngest.messageId!,
      instanceId: inst1Id,
    });
    expect(accepted.applied).toBe(true);

    const [acceptedMsg] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, acceptIngest.messageId!));
    expect(acceptedMsg.reviewState).toBe('accepted');
    expect(acceptedMsg.extractedEncrypted).toBeNull();

    const [updatedInst1] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, inst1Id));
    expect(updatedInst1.orderStatus).toBe('Ordered but Coupon not received');
    expect(updatedInst1.rupayBookingId).toBe('RUPS-TEST0001');

    // Reject path (different messageId so not deduplicated)
    const rejectEml = AUTOFORWARD_ORDER_EML.toString('utf8')
      .replace(/Message-ID:\s*<[^>]+>/i, 'Message-ID: <fixture-autoforward-reject-002@truztee.com>')
      .replace(/RUPS-TEST0001/g, 'RUPS-TEST0002');
    const rejectIngest = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-reject-1',
        to: mb.aliasAddress,
        from: 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com',
        rawBase64: Buffer.from(rejectEml, 'utf8').toString('base64'),
      },
      { telegram, llmExtractor },
    );
    expect(rejectIngest.status).toBe('needs_review');

    const rejected = await rejectInboundMessage(ctx, { messageId: rejectIngest.messageId! });
    expect(rejected.rejected).toBe(true);

    const [rejectedMsg] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, rejectIngest.messageId!));
    expect(rejectedMsg.reviewState).toBe('rejected');
    expect(rejectedMsg.extractedEncrypted).toBeNull();

    const [untouchedInst2] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, inst2Id));
    expect(untouchedInst2.orderStatus).toBe('Not Ordered');
    expect(untouchedInst2.rupayBookingId).toBeNull();
  });

  it('verifies HMAC-signed worker envelope end-to-end before ingestion', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const { client: telegram } = captureTelegramClient();
    const secret = 'test-webhook-hmac-secret-32-chars!!';
    const ts = String(Math.floor(Date.now() / 1000));

    const envelope = {
      providerEventId: 'e2e-hmac-1',
      to: mb.aliasAddress,
      from: 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com',
      subject: 'Booking ID: RUPS-TEST0001 - RuPay Select Confirmation for Reliance Digital Benefit',
      messageId: '<fixture-autoforward-hmac@truztee.com>',
      receivedAt: new Date().toISOString(),
      rawBase64: AUTOFORWARD_ORDER_EML.toString('base64'),
      rawSize: AUTOFORWARD_ORDER_EML.byteLength,
    };
    const bodyJson = JSON.stringify(envelope);
    const sig = `sha256=${createHmac('sha256', secret).update(`${ts}.${bodyJson}`).digest('hex')}`;

    const badVerify = verifyInboundSignature({
      rawBody: bodyJson,
      timestampHeader: ts,
      signatureHeader: 'sha256=deadbeef',
      secret,
    });
    expect(badVerify.ok).toBe(false);

    const goodVerify = verifyInboundSignature({
      rawBody: bodyJson,
      timestampHeader: ts,
      signatureHeader: sig,
      secret,
    });
    expect(goodVerify.ok).toBe(true);

    const res = await processInboundEmail(ingestCtx, JSON.parse(bodyJson), {
      telegram,
      llmExtractor: vi.fn(async () => {
        throw new Error('AI fallback must not run');
      }),
    });
    expect(res.parseSource).toBe('deterministic');
  });

  it('parses manual Gmail Fwd order confirmation and voucher delivery without leaking secrets', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const { client: telegram, sent } = captureTelegramClient();
    const llmExtractor = vi.fn(async () => {
      throw new Error('AI fallback must not run for deterministic RuPay Select templates');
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
      periodStart: '2027-01-01',
      periodEnd: '2027-03-31',
      periodLabel: '2027-Q1',
      orderDeadline: '2027-03-31',
      rupayBookingId: 'RUPS-FWD0009',
      orderStatus: 'Not Ordered',
      instanceNumber: 20,
    });

    // 1. Manual Fwd: order confirmation from gmail.com with quoted From: truztee.com
    const fwdOrder = [
      'From: Test User <testuser@gmail.com>',
      `To: ${mb.aliasAddress}`,
      'Subject: Fwd: Booking ID: RUPS-FWD0009 - RuPay Select Confirmation for Reliance Digital Benefit',
      'Message-ID: <manual-fwd-order-1@gmail.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      '---------- Forwarded message ---------',
      'From: RuPay Select <noreply@truztee.com>',
      'Subject: Booking ID: RUPS-FWD0009 - RuPay Select Confirmation for Reliance Digital Benefit',
      '',
      'Benefit',
      'Reliance Digital - Offline Quarterly',
      'Reference ID',
      'RUPS-FWD0009',
      'Coupon Code',
      'Processing',
    ].join('\r\n');

    const resOrder = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-manual-fwd-order',
        to: mb.aliasAddress,
        from: 'testuser@gmail.com',
        rawBase64: Buffer.from(fwdOrder, 'utf8').toString('base64'),
      },
      { telegram, llmExtractor },
    );
    expect(resOrder.parseSource).toBe('deterministic');
    expect(resOrder.status).toBe('auto_applied');

    // 2. Voucher delivery with code + PIN
    const secretCode = 'RDGV-9988-7766-5544';
    const secretPin = '432198';
    const voucherEml = [
      'From: RuPay Select <noreply@truztee.com>',
      `To: ${mb.aliasAddress}`,
      'Subject: Booking ID: RUPS-FWD0009 - RuPay Select Confirmation for Reliance Digital Benefit',
      'Message-ID: <voucher-delivery-1@truztee.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Benefit',
      'Reliance Digital - Offline Quarterly',
      'Reference ID',
      'RUPS-FWD0009',
      'Coupon Code',
      secretCode,
      `PIN: ${secretPin}`,
      'Valid Till: 31 Dec 2027',
    ].join('\r\n');

    const resVoucher = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-voucher-delivery',
        to: mb.aliasAddress,
        from: 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com',
        rawBase64: Buffer.from(voucherEml, 'utf8').toString('base64'),
      },
      { telegram, llmExtractor },
    );

    expect(llmExtractor).not.toHaveBeenCalled();
    expect(resVoucher.parseSource).toBe('deterministic');
    expect(resVoucher.status).toBe('auto_applied');

    // Stored encrypted in DB (no plaintext code or PIN)
    const [instRow] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(instRow.orderStatus).toBe('Coupon Received');
    expect(instRow.codeEncrypted).toBeTruthy();
    expect(instRow.codeEncrypted).not.toContain(secretCode);
    expect(instRow.codeEncrypted).not.toContain(secretPin);
    expect(instRow.expiryDate).toBe('2027-12-31');

    // Reveal decrypts cleanly
    const revealed = await revealCode(ctx, instId);
    expect(revealed?.code).toContain(secretCode);

    // Zero secret leakage in Telegram messages
    for (const text of sent) {
      expect(text).not.toContain(secretCode);
      expect(text).not.toContain(secretPin);
    }
  });

  it('forwards Gmail verification emails to workspace admins without calling AI or polluting /inbox', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const { client: telegram, sent } = captureTelegramClient();
    const sendDigest = vi.fn(async () => ({ success: true, messageId: 'brevo-1' }));
    const llmExtractor = vi.fn(async () => {
      throw new Error('AI fallback must not run for Gmail forwarding verification');
    });

    const verifyEml = [
      'From: Gmail Team <forwarding-noreply@google.com>',
      `To: ${mb.aliasAddress}`,
      'Subject: Gmail Forwarding Confirmation - Receive Mail from user@gmail.com',
      'Message-ID: <gmail-verify-1@google.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Confirmation code: 123456789',
      'https://mail-settings.google.com/mail/vf-%5BANGjdJ-test%5D-abc',
    ].join('\r\n');

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'e2e-gmail-verify',
        to: mb.aliasAddress,
        from: 'forwarding-noreply@google.com',
        rawBase64: Buffer.from(verifyEml, 'utf8').toString('base64'),
      },
      {
        telegram,
        llmExtractor,
        resolveWorkspaceEmails: async () => ['admin@example.com'],
        emailClient: { sendDigest } as never,
      },
    );

    expect(llmExtractor).not.toHaveBeenCalled();
    expect(res.status).toBe('forwarding_verification_forwarded');
    expect(sendDigest).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);
    expect(await listInboundReviewItems(ctx)).toHaveLength(0);
  });

  it('parses real Hotstar voucher delivery (.eml) — both direct auto-forward and quoted manual Fwd — without AI', async () => {
    const mb = await enableWorkspaceInboundMailbox(ctx);
    const llmExtractor = vi.fn(async () => {
      throw new Error('AI fallback must not run for real Hotstar voucher delivery templates');
    });

    for (const [label, eml, envelopeFrom] of [
      ['direct', VOUCHER_DIRECT_EML, 'user+caf_=alias=in.example.com@mail-dl1-x122c.google.com'],
      ['manual-fwd', VOUCHER_MANUAL_FWD_EML, 'testuser@gmail.com'],
    ] as const) {
      await db.delete(inboundMessages);
      await db.delete(benefitInstances);
      const { client: telegram, sent } = captureTelegramClient();

      const instId = randomUUID();
      await db.insert(benefitInstances).values({
        id: instId,
        workspaceId: ctx.workspaceId,
        cardId: card1Id,
        bankCardTypeId,
        benefitId,
        generatedFromVersion: versionId,
        portalAccountId,
        rupayBookingId: 'RUPS-TESTHOT1',
        periodStart: '2027-01-01',
        periodEnd: '2027-03-31',
        periodLabel: '2027-Q1',
        orderDeadline: '2027-03-31',
        orderStatus: 'Ordered but Coupon not received',
        instanceNumber: label === 'direct' ? 30 : 31,
      });

      const res = await processInboundEmail(
        ingestCtx,
        {
          providerEventId: `e2e-hotstar-${label}`,
          to: mb.aliasAddress,
          from: envelopeFrom,
          rawBase64: eml.toString('base64'),
        },
        { telegram, llmExtractor },
      );

      expect(llmExtractor).not.toHaveBeenCalled();
      expect(res.parseSource).toBe('deterministic');
      expect(res.status).toBe('auto_applied');

      const [instRow] = await db
        .select()
        .from(benefitInstances)
        .where(eq(benefitInstances.id, instId));
      expect(instRow.orderStatus).toBe('Coupon Received');
      expect(instRow.expiryDate).toBe('2027-01-31');
      expect(instRow.codeEncrypted).toBeTruthy();
      expect(instRow.codeEncrypted).not.toContain('TEST-HOTSTAR-CODE-0001');

      const revealed = await revealCode(ctx, instId);
      expect(revealed?.code).toBe('TEST-HOTSTAR-CODE-0001');

      expect(sent).toHaveLength(1);
      expect(sent[0]).not.toContain('TEST-HOTSTAR-CODE-0001');
      expect(sent[0]).toContain('RUPS-TESTHOT1');
      expect(sent[0]).toContain('https://cardperks.in/coupons');
    }
  });
});
