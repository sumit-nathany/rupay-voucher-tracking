import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
  inboundEmailTables,
  workspaces,
} from '@/db/tables';
import { NotFoundError, type Ctx } from '@/lib/context';
import { decryptCode, encryptCode } from '@/lib/crypto';
import {
  formatInboundReviewMarkdown,
  formatVoucherAutoUpdatedMarkdown,
  type TelegramClient,
  type TelegramInboundReviewOptions,
  type TelegramVoucherAutoUpdatedOptions,
} from '@/lib/telegram-client';
import * as parsers from './inbound-email-parsers';
import {
  acceptInboundMatch,
  countPendingInboundReviews,
  enableInboundMailbox,
  enableWorkspaceInboundMailbox,
  extractAliasTokenFromRecipient,
  formatInboundAliasAddress,
  getWorkspaceInboundMailbox,
  INBOUND_EMAIL_DOMAIN,
  listInboundMailboxes,
  listInboundReviewItems,
  parseGmailForwardingConfirmation,
  processInboundEmail,
  purgeExpiredInboundPayloads,
  rejectInboundMessage,
  revokeInboundMailbox,
  revokeWorkspaceInboundMailbox,
  rotateInboundMailbox,
  rotateWorkspaceInboundMailbox,
  WORKSPACE_MAILBOX_LABEL,
  type IngestionCtx,
} from './inbound-email';

const { inboundMailboxes, inboundMessages, inboundMessageMatches } = inboundEmailTables;
const { automationSettings, portalAccounts, portalCardMappings } = automationTables;
const { cardHolders, cards } = cardTables;
const { bankCardTypes, benefitCatalogVersions, benefitOptions, benefits } = catalogTables;

vi.mock('./inbound-email-parsers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./inbound-email-parsers')>();
  return {
    ...actual,
    runDeterministicParsers: vi.fn(actual.runDeterministicParsers),
  };
});

process.env.VOUCHER_ENCRYPTION_KEY = randomBytes(32).toString('base64');

let db: Ctx['db'];
let close: () => Promise<void>;
let ctxA: Ctx;
let ctxB: Ctx;
let ingestCtx: IngestionCtx;

let holderA: string;
let holderB: string;
let cardTypeId: string;
let benefitSwiggyId: string;
let versionSwiggyId: string;
let benefitPickOneId: string;
let versionPickOneId: string;
let optionAmazonId: string;
let portalAccountA: string;
let portalAccountA2: string;
let portalAccountB: string;
let cardA1: string;
let cardA2: string;
let cardB1: string;
let instanceSeq = 0;

function createSpyTelegramClient() {
  const autoUpdatedCalls: TelegramVoucherAutoUpdatedOptions[] = [];
  const reviewRequiredCalls: TelegramInboundReviewOptions[] = [];
  const client: TelegramClient = {
    sendMessage: vi.fn(async () => ({ success: true, messageId: 'tg-1' })),
    sendMessageWithInlineKeyboard: vi.fn(async () => ({ success: true, messageId: 'tg-2' })),
    editMessageText: vi.fn(async () => ({ success: true })),
    answerCallbackQuery: vi.fn(async () => ({ success: true })),
    sendOtpPrompt: vi.fn(async () => ({ success: true, messageId: 'tg-3' })),
    sendBookingConfirmation: vi.fn(async () => ({ success: true })),
    sendOrderAttempt: vi.fn(async () => ({ success: true })),
    sendOrderFailure: vi.fn(async () => ({ success: true })),
    sendOrderFailureWithScreenshot: vi.fn(async () => ({ success: true, messageId: 'tg-4' })),
    sendReminderDigest: vi.fn(async () => ({ success: true, messageId: 'tg-5' })),
    sendVoucherAutoUpdated: vi.fn(async (opts: TelegramVoucherAutoUpdatedOptions) => {
      autoUpdatedCalls.push(opts);
      return { success: true, messageId: 'tg-auto-1' };
    }),
    sendInboundReviewRequired: vi.fn(async (opts: TelegramInboundReviewOptions) => {
      reviewRequiredCalls.push(opts);
      return { success: true, messageId: 'tg-rev-1' };
    }),
  };
  return { client, autoUpdatedCalls, reviewRequiredCalls };
}

async function createInstance(opts: {
  workspaceId: string;
  cardId: string;
  benefitId?: string;
  versionId?: string;
  chosenOptionId?: string | null;
  status?: string;
  rupayBookingId?: string | null;
  codePlain?: string | null;
  orderDate?: string | null;
  expiryDate?: string | null;
  portalAccountId?: string | null;
}): Promise<string> {
  instanceSeq += 1;
  const id = randomUUID();
  await db.insert(benefitInstances).values({
    id,
    workspaceId: opts.workspaceId,
    cardId: opts.cardId,
    bankCardTypeId: cardTypeId,
    benefitId: opts.benefitId ?? benefitSwiggyId,
    generatedFromVersion: opts.versionId ?? versionSwiggyId,
    chosenOptionId: opts.chosenOptionId ?? null,
    periodStart: `2026-0${(instanceSeq % 9) + 1}-01`,
    periodEnd: `2026-0${(instanceSeq % 9) + 1}-28`,
    periodLabel: `2026-0${(instanceSeq % 9) + 1}`,
    orderDeadline: `2026-0${(instanceSeq % 9) + 1}-28`,
    orderStatus: opts.status ?? 'Not Ordered',
    rupayBookingId: opts.rupayBookingId ?? null,
    codeEncrypted: opts.codePlain ? encryptCode(opts.codePlain, id) : null,
    orderDate: opts.orderDate ?? null,
    expiryDate: opts.expiryDate ?? null,
    portalAccountId: opts.portalAccountId ?? null,
    instanceNumber: instanceSeq,
  });
  return id;
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [wa] = await db.insert(workspaces).values({ name: 'Workspace A' }).returning();
  const [wb] = await db.insert(workspaces).values({ name: 'Workspace B' }).returning();
  ctxA = { userId: randomUUID(), workspaceId: wa.id, role: 'admin', db, today: '2026-07-10' };
  ctxB = { userId: randomUUID(), workspaceId: wb.id, role: 'admin', db, today: '2026-07-10' };
  ingestCtx = { db, today: '2026-07-10' };

  await db.insert(automationSettings).values([
    { workspaceId: wa.id, enabled: true, telegramChatId: '111222333' },
    { workspaceId: wb.id, enabled: true, telegramChatId: '999888777' },
  ]);

  const [bct] = await db
    .insert(bankCardTypes)
    .values({ displayName: 'PNB RuPay Select' })
    .returning();
  cardTypeId = bct.id;

  const [b1] = await db.insert(benefits).values({ bankCardTypeId: cardTypeId }).returning();
  benefitSwiggyId = b1.id;
  const [v1] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId: benefitSwiggyId,
      benefitType: 'Food & Dining',
      benefitProvider: 'Swiggy',
      exactBenefit: 'Swiggy One Voucher ₹500',
      frequency: 'Monthly',
      defaultCashValue: '500.00',
      effectiveFrom: '2026-01-01',
    })
    .returning();
  versionSwiggyId = v1.id;

  const [b2] = await db.insert(benefits).values({ bankCardTypeId: cardTypeId }).returning();
  benefitPickOneId = b2.id;
  const [v2] = await db
    .insert(benefitCatalogVersions)
    .values({
      benefitId: benefitPickOneId,
      benefitType: 'Shopping',
      benefitProvider: null,
      exactBenefit: 'Pick Any One Gift Voucher',
      frequency: 'Quarterly',
      defaultCashValue: '250.00',
      effectiveFrom: '2026-01-01',
    })
    .returning();
  versionPickOneId = v2.id;
  const [opt] = await db
    .insert(benefitOptions)
    .values({
      versionId: versionPickOneId,
      provider: 'Amazon',
      offerName: 'Amazon Pay Gift Card ₹250',
      cashValue: '250.00',
    })
    .returning();
  optionAmazonId = opt.id;

  const [ha] = await db
    .insert(cardHolders)
    .values({ workspaceId: wa.id, name: 'Alice' })
    .returning();
  holderA = ha.id;
  const [hb] = await db
    .insert(cardHolders)
    .values({ workspaceId: wb.id, name: 'Bob' })
    .returning();
  holderB = hb.id;

  const [ca1] = await db
    .insert(cards)
    .values({
      workspaceId: wa.id,
      holderId: holderA,
      bankCardTypeId: cardTypeId,
      displayName: 'PNB Primary',
      lastDigits: '1234',
      trackingFrom: '2026-01-01',
    })
    .returning();
  cardA1 = ca1.id;

  const [ca2] = await db
    .insert(cards)
    .values({
      workspaceId: wa.id,
      holderId: holderA,
      bankCardTypeId: cardTypeId,
      displayName: 'PNB Secondary',
      lastDigits: '5678',
      trackingFrom: '2026-01-01',
    })
    .returning();
  cardA2 = ca2.id;

  const [cb1] = await db
    .insert(cards)
    .values({
      workspaceId: wb.id,
      holderId: holderB,
      bankCardTypeId: cardTypeId,
      displayName: 'Bob RuPay',
      lastDigits: '1234',
      trackingFrom: '2026-01-01',
    })
    .returning();
  cardB1 = cb1.id;

  const [pa1] = await db
    .insert(portalAccounts)
    .values({
      workspaceId: wa.id,
      label: 'Alice Portal',
      credentialsEncrypted: 'enc-cred-a1',
    })
    .returning();
  portalAccountA = pa1.id;

  const [pa2] = await db
    .insert(portalAccounts)
    .values({
      workspaceId: wa.id,
      label: 'Alice Second Portal',
      credentialsEncrypted: 'enc-cred-a2',
    })
    .returning();
  portalAccountA2 = pa2.id;

  const [pb1] = await db
    .insert(portalAccounts)
    .values({
      workspaceId: wb.id,
      label: 'Bob Portal',
      credentialsEncrypted: 'enc-cred-b1',
    })
    .returning();
  portalAccountB = pb1.id;

  await db.insert(portalCardMappings).values([
    { workspaceId: wa.id, portalAccountId: portalAccountA, cardId: cardA1, active: true },
    { workspaceId: wa.id, portalAccountId: portalAccountA, cardId: cardA2, active: true },
    { workspaceId: wb.id, portalAccountId: portalAccountB, cardId: cardB1, active: true },
  ]);
});

afterAll(() => close());

beforeEach(async () => {
  vi.mocked(parsers.runDeterministicParsers).mockReset();
  vi.mocked(parsers.runDeterministicParsers).mockReturnValue(null);
  await db.delete(inboundMessageMatches);
  await db.delete(inboundMessages);
  await db.delete(inboundMailboxes);
  await db.delete(benefitInstances);
});

describe('alias token formatting and extraction', () => {
  it('formats alias address with default and custom domains', () => {
    expect(formatInboundAliasAddress('AbCdEfGh_1234')).toBe(
      `vouchers+AbCdEfGh_1234@${INBOUND_EMAIL_DOMAIN}`,
    );
    expect(formatInboundAliasAddress('AbCdEfGh_1234', 'custom.example')).toBe(
      'vouchers+AbCdEfGh_1234@custom.example',
    );
  });

  it('extracts valid tokens from bare and display-name recipients case-insensitively', () => {
    expect(extractAliasTokenFromRecipient('vouchers+AbCdEfGh_12-3@in.cardperks.in')).toBe(
      'AbCdEfGh_12-3',
    );
    expect(
      extractAliasTokenFromRecipient('"RuPay Alerts" <VOUCHERS+AbCdEfGh_12-3@IN.CARDPERKS.IN>'),
    ).toBe('AbCdEfGh_12-3');
    expect(
      extractAliasTokenFromRecipient(
        '"Last, First" <other@example.com>, <vouchers+TokenValue99@in.cardperks.in>',
      ),
    ).toBe('TokenValue99');
    expect(
      extractAliasTokenFromRecipient('vouchers+TokenValue99@mail.custom.dev', 'mail.custom.dev'),
    ).toBe('TokenValue99');
  });

  it('rejects missing +token, malformed characters, invalid lengths, and wrong domain/local-part', () => {
    expect(extractAliasTokenFromRecipient(null)).toBeNull();
    expect(extractAliasTokenFromRecipient(undefined)).toBeNull();
    expect(extractAliasTokenFromRecipient('')).toBeNull();
    expect(extractAliasTokenFromRecipient('vouchers@in.cardperks.in')).toBeNull();
    expect(extractAliasTokenFromRecipient('vouchers+@in.cardperks.in')).toBeNull();
    expect(extractAliasTokenFromRecipient('vouchers+short7@in.cardperks.in')).toBeNull();
    expect(extractAliasTokenFromRecipient(`vouchers+${'a'.repeat(129)}@in.cardperks.in`)).toBeNull();
    expect(extractAliasTokenFromRecipient('vouchers+bad$token12@in.cardperks.in')).toBeNull();
    expect(extractAliasTokenFromRecipient('vouchers+bad.token12@in.cardperks.in')).toBeNull();
    expect(extractAliasTokenFromRecipient('other+AbCdEfGh1234@in.cardperks.in')).toBeNull();
    expect(extractAliasTokenFromRecipient('vouchers+AbCdEfGh1234@evil.example.com')).toBeNull();
  });
});

describe('mailbox lifecycle & tenant isolation', () => {
  it('enables idempotently, lists active mailboxes, rotates, and revokes', async () => {
    const first = await enableInboundMailbox(ctxA, portalAccountA);
    expect(first.portalAccountId).toBe(portalAccountA);
    expect(first.portalAccountLabel).toBe('Alice Portal');
    expect(first.status).toBe('active');
    expect(first.aliasToken).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(first.aliasAddress).toBe(`vouchers+${first.aliasToken}@${INBOUND_EMAIL_DOMAIN}`);

    const second = await enableInboundMailbox(ctxA, portalAccountA);
    expect(second.id).toBe(first.id);
    expect(second.aliasToken).toBe(first.aliasToken);

    const listed1 = await listInboundMailboxes(ctxA);
    expect(listed1).toHaveLength(1);
    expect(listed1[0].id).toBe(first.id);

    const rotated = await rotateInboundMailbox(ctxA, portalAccountA);
    expect(rotated.id).not.toBe(first.id);
    expect(rotated.aliasToken).not.toBe(first.aliasToken);
    expect(rotated.status).toBe('active');

    const [oldRow] = await db
      .select()
      .from(inboundMailboxes)
      .where(eq(inboundMailboxes.id, first.id));
    expect(oldRow.status).toBe('rotated');
    expect(oldRow.rotatedAt).not.toBeNull();

    const listed2 = await listInboundMailboxes(ctxA);
    expect(listed2).toHaveLength(1);
    expect(listed2[0].id).toBe(rotated.id);

    const rev1 = await revokeInboundMailbox(ctxA, portalAccountA);
    expect(rev1).toEqual({ revoked: true });
    const rev2 = await revokeInboundMailbox(ctxA, portalAccountA);
    expect(rev2).toEqual({ revoked: false });

    const [revokedRow] = await db
      .select()
      .from(inboundMailboxes)
      .where(eq(inboundMailboxes.id, rotated.id));
    expect(revokedRow.status).toBe('revoked');
    expect(revokedRow.revokedAt).not.toBeNull();

    expect(await listInboundMailboxes(ctxA)).toHaveLength(0);
  });

  it('enforces workspace isolation across mailbox operations', async () => {
    await enableInboundMailbox(ctxA, portalAccountA);

    expect(await listInboundMailboxes(ctxB)).toHaveLength(0);
    await expect(enableInboundMailbox(ctxB, portalAccountA)).rejects.toBeInstanceOf(NotFoundError);
    await expect(rotateInboundMailbox(ctxB, portalAccountA)).rejects.toBeInstanceOf(NotFoundError);
    await expect(revokeInboundMailbox(ctxB, portalAccountA)).rejects.toBeInstanceOf(NotFoundError);

    expect(await listInboundMailboxes(ctxA)).toHaveLength(1);
  });
});

describe('ingestion alias validation and idempotency', () => {
  it('ignores malformed, unknown, rotated, and revoked aliases with zero DB writes', async () => {
    const m1 = await enableInboundMailbox(ctxA, portalAccountA);
    const m2 = await rotateInboundMailbox(ctxA, portalAccountA);
    await revokeInboundMailbox(ctxA, portalAccountA);

    const attempts = [
      'not-a-valid-recipient',
      'vouchers@in.cardperks.in',
      formatInboundAliasAddress('UnknownToken123456'),
      formatInboundAliasAddress(m1.aliasToken), // rotated
      formatInboundAliasAddress(m2.aliasToken), // revoked
    ];

    for (let i = 0; i < attempts.length; i += 1) {
      const res = await processInboundEmail(ingestCtx, {
        providerEventId: `evt-ignored-${i}`,
        to: attempts[i],
        text: 'Hello',
      });
      expect(res).toEqual({ status: 'ignored_mailbox' });
    }

    const rows = await db.select().from(inboundMessages);
    expect(rows).toHaveLength(0);
  });

  it('deduplicates on providerEventId and normalized sourceMessageKey (messageId or body hash)', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const { client: tg } = createSpyTelegramClient();

    const r1 = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-dup-1',
        to: mb.aliasAddress,
        messageId: '<Order-100@RuPay.IN>',
        text: 'Unknown email content',
      },
      { telegram: tg, llmExtractor: async () => ({ ok: false, reason: 'disabled' }) },
    );
    expect(r1.status).toBe('needs_review');

    // Same providerEventId -> duplicate
    const r2 = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-dup-1',
        to: mb.aliasAddress,
        messageId: '<Different@RuPay.IN>',
        text: 'Different text',
      },
      { telegram: tg, llmExtractor: async () => ({ ok: false, reason: 'disabled' }) },
    );
    expect(r2).toEqual({ status: 'duplicate' });

    // Different providerEventId, same normalized messageId -> duplicate
    const r3 = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-dup-2',
        to: mb.aliasAddress,
        messageId: '  order-100@rupay.in  ',
        text: 'Unknown email content',
      },
      { telegram: tg, llmExtractor: async () => ({ ok: false, reason: 'disabled' }) },
    );
    expect(r3).toEqual({ status: 'duplicate' });

    // Without messageId -> hashes body/subject
    const r4 = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-body-1',
        to: mb.aliasAddress,
        subject: 'Same Subject',
        text: 'Same Body',
      },
      { telegram: tg, llmExtractor: async () => ({ ok: false, reason: 'disabled' }) },
    );
    expect(r4.status).toBe('needs_review');

    const r5 = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-body-2',
        to: mb.aliasAddress,
        subject: 'Same Subject',
        text: 'Same Body',
      },
      { telegram: tg, llmExtractor: async () => ({ ok: false, reason: 'disabled' }) },
    );
    expect(r5).toEqual({ status: 'duplicate' });

    const rows = await db.select().from(inboundMessages);
    expect(rows).toHaveLength(2);
  });

  it('parses rawBase64 MIME emails via postal-mime and redacts sensitive subject details', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const { client: tg, reviewRequiredCalls } = createSpyTelegramClient();

    const rawEmail = [
      'From: "RuPay Alerts" <alerts@RuPay.co.in>',
      `To: <${mb.aliasAddress}>`,
      'Subject: Order RUP999-123456 for user@example.com OTP 482910',
      'Message-ID: <mime-msg-001@rupay.co.in>',
      'Content-Type: text/plain; charset="utf-8"',
      '',
      'Unrecognized custom email template body.',
    ].join('\r\n');

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-mime-1',
        to: mb.aliasAddress,
        rawBase64: Buffer.from(rawEmail, 'utf8').toString('base64'),
      },
      {
        telegram: tg,
        llmExtractor: async () => ({ ok: false, reason: 'disabled' }),
        appUrl: 'https://app.example.com',
      },
    );

    expect(res.status).toBe('needs_review');
    expect(res.reviewReason).toBe('unrecognized_template');
    expect(res.parseSource).toBe('none');

    const [msg] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, res.messageId!));
    expect(msg.senderDomain).toBe('rupay.co.in');
    expect(msg.parseState).toBe('unrecognized');
    expect(msg.subjectRedacted).toContain('RUP999-123456');
    expect(msg.subjectRedacted).not.toContain('user@example.com');
    expect(msg.subjectRedacted).not.toContain('482910');

    expect(reviewRequiredCalls).toHaveLength(1);
    expect(reviewRequiredCalls[0].senderDomain).toBe('rupay.co.in');
  });

  it('prefers MIME From header over SMTP envelope relay sender (Gmail auto-forward)', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const rawEmail = [
      'From: RuPay Select <noreply@truztee.com>',
      `To: ${mb.aliasAddress}`,
      'Subject: Booking ID: RUPS-0EF17F75 - RuPay Select Confirmation for Reliance Digital Benefit',
      'Message-ID: <autoforward-1@truztee.com>',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<html><body><p>Benefit</p><p>Reliance Digital &ndash; Quarterly</p><p>Reference ID</p><p>RUPS-0EF17F75</p><p>Coupon Code</p><p>Processing</p></body></html>',
    ].join('\r\n');

    const res = await processInboundEmail(
      { db, today: ctxA.today },
      {
        providerEventId: 'evt-autoforward-mime-from',
        to: mb.aliasAddress,
        // Gmail auto-forward rewrites SMTP envelope From to a mail-*.google.com relay address
        from: 'user+caf_=alias=in.cardperks.in@mail-dl1-x122c.google.com',
        rawBase64: Buffer.from(rawEmail, 'utf8').toString('base64'),
      },
      {
        llmExtractor: async () => ({ ok: false, reason: 'disabled' }),
        telegram: {
          sendInboundAutoApplied: async () => ({ success: true }),
          sendInboundReviewRequired: async () => ({ success: true }),
        },
      },
    );

    const [msg] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, res.messageId!));
    expect(msg.senderDomain).toBe('truztee.com');
    expect(vi.mocked(parsers.runDeterministicParsers)).toHaveBeenCalledWith(
      expect.objectContaining({ senderDomain: 'truztee.com' }),
    );
  });
});

describe('deterministic auto-apply, matching priority, conflicts, and LLM review', () => {
  it('auto-applies deterministic order_confirmation and sends metadata-only Telegram', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const instId = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Not Ordered',
    });
    const { client: tg, autoUpdatedCalls } = createSpyTelegramClient();

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'rupay-order-v1',
      parserVersion: '1.0',
      kind: 'order_confirmation',
      bookingId: 'BK-ORDER-7788',
      merchant: 'Swiggy',
      cardLast4: '1234',
      orderDate: '2026-07-08',
      cashValue: 500,
    });

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-order-1',
        to: mb.aliasAddress,
        from: 'orders@rupay.in',
        subject: 'Order confirmed BK-ORDER-7788',
        text: 'Order BK-ORDER-7788 confirmed for Swiggy on card 1234',
      },
      { telegram: tg, appUrl: 'https://tracker.example.com' },
    );

    expect(res).toEqual({
      status: 'auto_applied',
      messageId: expect.any(String),
      matchedInstanceId: instId,
      parseSource: 'deterministic',
    });

    const [updatedInst] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(updatedInst.orderStatus).toBe('Ordered but Coupon not received');
    expect(updatedInst.orderDate).toBe('2026-07-08');
    expect(updatedInst.rupayBookingId).toBe('BK-ORDER-7788');
    expect(updatedInst.portalAccountId).toBe(portalAccountA);

    const [msgRow] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, res.messageId!));
    expect(msgRow.parseState).toBe('parsed');
    expect(msgRow.reviewState).toBe('auto_applied');
    expect(msgRow.extractedEncrypted).toBeNull();
    expect(msgRow.matchedInstanceId).toBe(instId);

    const matches = await db
      .select()
      .from(inboundMessageMatches)
      .where(eq(inboundMessageMatches.messageId, res.messageId!));
    expect(matches).toHaveLength(1);
    expect(matches[0].decision).toBe('auto_applied');
    expect(matches[0].fieldsChanged).toEqual(
      expect.arrayContaining(['orderStatus', 'orderDate', 'rupayBookingId', 'portalAccountId']),
    );

    expect(autoUpdatedCalls).toHaveLength(1);
    const rendered = formatVoucherAutoUpdatedMarkdown(autoUpdatedCalls[0]);
    expect(rendered).toContain('Swiggy');
    expect(rendered).toContain('1234');
    expect(rendered).toContain('• *Order ID:* BK-ORDER-7788');
  });

  it('auto-applies deterministic voucher_delivery with two-token code+pin and calls expiryFiller when expiry missing', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const instId = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Ordered but Coupon not received',
      rupayBookingId: 'BK-DELIV-9001',
    });
    const { client: tg, autoUpdatedCalls } = createSpyTelegramClient();
    const expiryFiller = vi.fn(async () => '2026-12-31');

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'gyftr-voucher-v1',
      parserVersion: '1.0',
      kind: 'voucher_delivery',
      bookingId: 'bk-deliv-9001', // case-insensitive bookingId match!
      merchant: 'Swiggy',
      voucherCode: '9876543210123456',
      voucherPin: '4321',
    });

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-deliv-1',
        to: mb.aliasAddress,
        from: 'vouchers@gyftr.com',
        subject: 'Your Swiggy Voucher',
        text: 'Booking bk-deliv-9001 Code 9876543210123456 PIN 4321',
      },
      { telegram: tg, expiryFiller },
    );

    expect(res).toEqual({
      status: 'auto_applied',
      messageId: expect.any(String),
      matchedInstanceId: instId,
      parseSource: 'deterministic',
    });

    const [updatedInst] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(updatedInst.orderStatus).toBe('Coupon Received');
    expect(updatedInst.codeEncrypted).toMatch(/^v1\./);
    expect(decryptCode(updatedInst.codeEncrypted!, instId)).toBe('9876543210123456 4321');

    expect(expiryFiller).toHaveBeenCalledTimes(1);
    expect(expiryFiller).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: ctxA.workspaceId }),
      {
        instanceId: instId,
        code: '9876543210123456 4321',
        merchant: 'Swiggy',
      },
    );

    expect(autoUpdatedCalls).toHaveLength(1);
    expect(autoUpdatedCalls[0].expiryDate).toBe('2026-12-31');
    const rendered = formatVoucherAutoUpdatedMarkdown(autoUpdatedCalls[0]);
    expect(rendered).not.toContain('9876543210123456');
    expect(rendered).not.toContain('4321');
    expect(rendered).toContain('• *Order ID:* bk-deliv-9001');
  });

  it('matches benefitOptions merchant and respects workspace isolation for bookingId priority', async () => {
    const mbA = await enableInboundMailbox(ctxA, portalAccountA);
    // Booking ID exists in Workspace B ONLY!
    const instB = await createInstance({
      workspaceId: ctxB.workspaceId,
      cardId: cardB1,
      status: 'Ordered but Coupon not received',
      rupayBookingId: 'BK-CROSS-TENANT-1',
    });

    // Instance in WS A with unchosen Amazon option on cardA1
    const instAOption = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      benefitId: benefitPickOneId,
      versionId: versionPickOneId,
      chosenOptionId: optionAmazonId,
      status: 'Not Ordered',
    });

    const { client: tg } = createSpyTelegramClient();

    // Email arrives at WS A with WS B's bookingId and no matching card/merchant in WS A
    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'p1',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'BK-CROSS-TENANT-1',
      merchant: 'Flipkart',
      cardLast4: '1234',
      voucherCode: 'SECRET-CROSS-1',
    });

    const crossRes = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-cross-1',
        to: mbA.aliasAddress,
        text: 'Booking BK-CROSS-TENANT-1 SECRET-CROSS-1',
      },
      { telegram: tg },
    );
    expect(crossRes.status).toBe('needs_review');
    expect(crossRes.reviewReason).toBe('no_matching_instance');

    const [rowB] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instB));
    expect(rowB.codeEncrypted).toBeNull();
    expect(rowB.orderStatus).toBe('Ordered but Coupon not received');

    // Now test matching against benefitOptions.provider ('Amazon') on WS A
    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'p1',
      parserVersion: '1',
      kind: 'voucher_delivery',
      merchant: 'Amazon',
      cardLast4: '1234',
      voucherCode: 'AMZN-9999',
      expiryDate: '2027-01-15',
    });

    const optRes = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-opt-1',
        to: mbA.aliasAddress,
        text: 'Amazon code AMZN-9999',
      },
      { telegram: tg },
    );
    expect(optRes.status).toBe('auto_applied');
    expect(optRes.matchedInstanceId).toBe(instAOption);

    const [updatedOpt] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instAOption));
    expect(updatedOpt.expiryDate).toBe('2027-01-15');
    expect(decryptCode(updatedOpt.codeEncrypted!, instAOption)).toBe('AMZN-9999');
  });

  it('routes ambiguous multi-card matches to needs_review without mutating instances', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    // Give cardA2 the same last4 as cardA1 or omit cardLast4 so both cardA1 and cardA2 match Swiggy
    const i1 = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Not Ordered',
    });
    const i2 = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA2,
      status: 'Not Ordered',
    });
    const { client: tg, reviewRequiredCalls } = createSpyTelegramClient();

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'p1',
      parserVersion: '1',
      kind: 'order_confirmation',
      merchant: 'Swiggy',
      bookingId: 'BK-AMBIG-1',
    });

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ambig-1',
        to: mb.aliasAddress,
        from: 'noreply@rupay.in',
        text: 'Swiggy order BK-AMBIG-1',
      },
      { telegram: tg },
    );

    expect(res.status).toBe('needs_review');
    expect(res.reviewReason).toBe('ambiguous_candidates');
    expect(reviewRequiredCalls).toHaveLength(1);

    const matches = await db
      .select()
      .from(inboundMessageMatches)
      .where(eq(inboundMessageMatches.messageId, res.messageId!));
    expect(matches).toHaveLength(2);
    expect(matches.map((m) => m.instanceId).sort()).toEqual([i1, i2].sort());
    expect(matches.every((m) => m.decision === 'candidate')).toBe(true);

    const [r1] = await db.select().from(benefitInstances).where(eq(benefitInstances.id, i1));
    const [r2] = await db.select().from(benefitInstances).where(eq(benefitInstances.id, i2));
    expect(r1.orderStatus).toBe('Not Ordered');
    expect(r2.orderStatus).toBe('Not Ordered');
  });

  it('routes conflicts (existing code, bookingId, expiry) to needs_review and never overwrites', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const { client: tg } = createSpyTelegramClient();

    // 1. Conflict with existing voucher code
    const instWithCode = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Ordered but Coupon not received',
      rupayBookingId: 'BK-CONFLICT-CODE',
      codePlain: 'EXISTING-CODE-111',
    });

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'p1',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'BK-CONFLICT-CODE',
      voucherCode: 'NEW-CODE-222',
    });

    const codeConflict = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-conf-code',
        to: mb.aliasAddress,
        text: 'BK-CONFLICT-CODE NEW-CODE-222',
      },
      { telegram: tg },
    );
    expect(codeConflict.status).toBe('needs_review');
    expect(codeConflict.reviewReason).toBe('conflict_existing_code');
    const [afterCode] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instWithCode));
    expect(decryptCode(afterCode.codeEncrypted!, instWithCode)).toBe('EXISTING-CODE-111');

    // 2. Conflict with existing rupayBookingId on order_confirmation
    const instWithBooking = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Not Ordered',
      rupayBookingId: 'BK-EXISTING-999',
    });

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'p1',
      parserVersion: '1',
      kind: 'order_confirmation',
      bookingId: 'BK-DIFFERENT-888',
      merchant: 'Swiggy',
      cardLast4: '1234',
    });

    const bookingConflict = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-conf-bk',
        to: mb.aliasAddress,
        text: 'Swiggy 1234 BK-DIFFERENT-888',
      },
      { telegram: tg },
    );
    expect(bookingConflict.status).toBe('needs_review');
    expect(bookingConflict.reviewReason).toBe('conflict_booking_id');
    const [afterBk] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instWithBooking));
    expect(afterBk.rupayBookingId).toBe('BK-EXISTING-999');

    // 3. Conflict with existing expiryDate on voucher_delivery
    const instWithExpiry = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA2,
      status: 'Ordered but Coupon not received',
      rupayBookingId: 'BK-CONFLICT-EXP',
      expiryDate: '2026-08-31',
    });

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'p1',
      parserVersion: '1',
      kind: 'voucher_delivery',
      bookingId: 'BK-CONFLICT-EXP',
      voucherCode: 'EXP-CODE-1',
      expiryDate: '2026-09-30',
    });

    const expConflict = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-conf-exp',
        to: mb.aliasAddress,
        text: 'BK-CONFLICT-EXP EXP-CODE-1',
      },
      { telegram: tg },
    );
    expect(expConflict.status).toBe('needs_review');
    expect(expConflict.reviewReason).toBe('conflict_expiry');
    const [afterExp] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instWithExpiry));
    expect(afterExp.expiryDate).toBe('2026-08-31');
    expect(afterExp.codeEncrypted).toBeNull();
  });

  it('always routes LLM fallback to needs_review even with 1 high-confidence match, then acceptInboundMatch applies and clears payload', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const instId = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Ordered but Coupon not received',
      rupayBookingId: 'BK-LLM-101',
    });
    const { client: tg, autoUpdatedCalls, reviewRequiredCalls } = createSpyTelegramClient();

    const secretCode = 'LLM-SECRET-7777';
    const secretPin = '5544';
    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-llm-1',
        to: mb.aliasAddress,
        from: 'deals@partner.in',
        subject: 'Your voucher has arrived',
        text: `Booking BK-LLM-101 Swiggy card 1234 code ${secretCode} pin ${secretPin}`,
      },
      {
        telegram: tg,
        llmExtractor: async () => ({
          ok: true,
          parsed: {
            parserId: 'gemini:gemini-flash-lite-latest',
            parserVersion: '1',
            kind: 'voucher_delivery',
            bookingId: 'BK-LLM-101',
            merchant: 'Swiggy',
            cardLast4: '1234',
            voucherCode: secretCode,
            voucherPin: secretPin,
            expiryDate: '2026-11-30',
            cashValue: 500,
          },
        }),
      },
    );

    expect(res.status).toBe('needs_review');
    expect(res.parseSource).toBe('llm');
    expect(res.reviewReason).toBe('llm_requires_review');
    expect(autoUpdatedCalls).toHaveLength(0);
    expect(reviewRequiredCalls).toHaveLength(1);

    // Telegram alert never contains secrets
    const tgText = formatInboundReviewMarkdown(reviewRequiredCalls[0]);
    expect(tgText).not.toContain(secretCode);
    expect(tgText).not.toContain(secretPin);
    expect(tgText).toContain('BK-LLM-101');

    // Review queue visibility and safe summary (no raw voucher code/PIN!)
    expect(await countPendingInboundReviews(ctxA)).toBe(1);
    expect(await countPendingInboundReviews(ctxB)).toBe(0);

    const itemsA = await listInboundReviewItems(ctxA);
    expect(itemsA).toHaveLength(1);
    expect(itemsA[0].hasExtractedData).toBe(true);
    expect(itemsA[0].extractedSummary).toEqual({
      bookingId: 'BK-LLM-101',
      merchant: 'Swiggy',
      cardLast4: '1234',
      expiryDate: '2026-11-30',
      cashValue: 500,
      hasVoucherCode: true,
      hasVoucherPin: true,
    });
    const serialized = JSON.stringify(itemsA);
    expect(serialized).not.toContain(secretCode);
    expect(serialized).not.toContain(secretPin);
    expect(itemsA[0].candidates).toHaveLength(1);
    expect(itemsA[0].candidates[0].instanceId).toBe(instId);

    // Tenant isolation on review queue actions
    expect(await listInboundReviewItems(ctxB)).toHaveLength(0);
    await expect(
      acceptInboundMatch(ctxB, { messageId: res.messageId!, instanceId: instId }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      rejectInboundMessage(ctxB, { messageId: res.messageId! }),
    ).rejects.toBeInstanceOf(NotFoundError);

    // WS A cannot apply its own message to WS B's instance
    const instB = await createInstance({
      workspaceId: ctxB.workspaceId,
      cardId: cardB1,
      status: 'Not Ordered',
    });
    await expect(
      acceptInboundMatch(ctxA, { messageId: res.messageId!, instanceId: instB }),
    ).rejects.toBeInstanceOf(NotFoundError);

    // Accept in WS A
    const accepted = await acceptInboundMatch(ctxA, {
      messageId: res.messageId!,
      instanceId: instId,
    });
    expect(accepted.applied).toBe(true);
    expect(accepted.fieldsChanged).toEqual(
      expect.arrayContaining(['codeEncrypted', 'orderStatus', 'expiryDate', 'portalAccountId']),
    );

    const [instAfter] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(instAfter.orderStatus).toBe('Coupon Received');
    expect(instAfter.expiryDate).toBe('2026-11-30');
    expect(decryptCode(instAfter.codeEncrypted!, instId)).toBe(`${secretCode} ${secretPin}`);

    const [msgAfter] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, res.messageId!));
    expect(msgAfter.reviewState).toBe('accepted');
    expect(msgAfter.extractedEncrypted).toBeNull();
    expect(msgAfter.matchedInstanceId).toBe(instId);

    const [matchAfter] = await db
      .select()
      .from(inboundMessageMatches)
      .where(
        and(
          eq(inboundMessageMatches.messageId, res.messageId!),
          eq(inboundMessageMatches.instanceId, instId),
        ),
      );
    expect(matchAfter.decision).toBe('accepted');
    expect(await countPendingInboundReviews(ctxA)).toBe(0);
  });

  it('rejectInboundMessage clears extractedEncrypted and marks message & candidates rejected', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA2);
    const { client: tg } = createSpyTelegramClient();

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-reject-1',
        to: mb.aliasAddress,
        text: 'Some promo code REJECT-ME-123',
      },
      {
        telegram: tg,
        llmExtractor: async () => ({
          ok: true,
          parsed: {
            parserId: 'gemini:test',
            parserVersion: '1',
            kind: 'voucher_delivery',
            voucherCode: 'REJECT-ME-123',
            merchant: 'Swiggy',
          },
        }),
      },
    );

    expect(res.status).toBe('needs_review');
    expect(await countPendingInboundReviews(ctxA)).toBe(1);

    const rej = await rejectInboundMessage(ctxA, { messageId: res.messageId! });
    expect(rej).toEqual({ rejected: true });

    const [msgAfter] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, res.messageId!));
    expect(msgAfter.reviewState).toBe('rejected');
    expect(msgAfter.extractedEncrypted).toBeNull();
    expect(await countPendingInboundReviews(ctxA)).toBe(0);
  });
});

describe('retention purge', () => {
  it('purges only expired extractedEncrypted payloads while preserving unexpired rows', async () => {
    const mb = await enableInboundMailbox(ctxA, portalAccountA);
    const { client: tg } = createSpyTelegramClient();

    const expiredRes = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ret-expired',
        to: mb.aliasAddress,
        text: 'Code EXP-111',
      },
      {
        telegram: tg,
        retentionDays: -1, // already expired
        llmExtractor: async () => ({
          ok: true,
          parsed: {
            parserId: 'gemini:test',
            parserVersion: '1',
            kind: 'voucher_delivery',
            voucherCode: 'EXP-111',
          },
        }),
      },
    );

    const freshRes = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ret-fresh',
        to: mb.aliasAddress,
        text: 'Code FRESH-222',
      },
      {
        telegram: tg,
        retentionDays: 7,
        llmExtractor: async () => ({
          ok: true,
          parsed: {
            parserId: 'gemini:test',
            parserVersion: '1',
            kind: 'voucher_delivery',
            voucherCode: 'FRESH-222',
          },
        }),
      },
    );

    const purge = await purgeExpiredInboundPayloads(db, new Date());
    expect(purge).toEqual({ purgedCount: 1 });

    const [expiredRow] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, expiredRes.messageId!));
    expect(expiredRow.extractedEncrypted).toBeNull();

    const [freshRow] = await db
      .select()
      .from(inboundMessages)
      .where(eq(inboundMessages.id, freshRes.messageId!));
    expect(freshRow.extractedEncrypted).toMatch(/^v1\./);
  });
});

describe('workspace-wide inbound mailbox', () => {
  it('supports workspace-wide mailbox lifecycle (enable, idempotency, rotate, revoke)', async () => {
    const first = await enableWorkspaceInboundMailbox(ctxA);
    expect(first.portalAccountId).toBeNull();
    expect(first.portalAccountLabel).toBe(WORKSPACE_MAILBOX_LABEL);
    expect(first.status).toBe('active');

    const second = await enableWorkspaceInboundMailbox(ctxA);
    expect(second.id).toBe(first.id);
    expect(second.aliasToken).toBe(first.aliasToken);

    const fetched = await getWorkspaceInboundMailbox(ctxA);
    expect(fetched?.id).toBe(first.id);

    const listed = await listInboundMailboxes(ctxA);
    expect(listed.some((m) => m.id === first.id && m.portalAccountId === null)).toBe(true);

    const rotated = await rotateWorkspaceInboundMailbox(ctxA);
    expect(rotated.id).not.toBe(first.id);
    expect(rotated.aliasToken).not.toBe(first.aliasToken);
    expect(rotated.portalAccountId).toBeNull();

    const [oldRow] = await db
      .select({ status: inboundMailboxes.status })
      .from(inboundMailboxes)
      .where(eq(inboundMailboxes.id, first.id));
    expect(oldRow.status).toBe('rotated');

    const revoked = await revokeWorkspaceInboundMailbox(ctxA);
    expect(revoked).toEqual({ revoked: true });
    expect(await getWorkspaceInboundMailbox(ctxA)).toBeNull();
  });

  it('matches workspace-wide mailbox emails across all accounts by booking ID without clearing portalAccountId', async () => {
    const wsMailbox = await enableWorkspaceInboundMailbox(ctxA);
    const instId = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA2,
      status: 'Ordered but Coupon not received',
      rupayBookingId: 'RS-WS-9001',
      portalAccountId: portalAccountA2,
    });

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'rupay-select-v2',
      parserVersion: '1.0',
      kind: 'voucher_delivery',
      bookingId: 'RS-WS-9001',
      merchant: 'Swiggy',
      voucherCode: 'WSVCH-7788',
      expiryDate: '2027-06-30',
    });

    const { client: tg } = createSpyTelegramClient();
    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ws-auto-1',
        to: wsMailbox.aliasAddress,
        from: 'concierge@rupayselect.example',
        subject: 'Your voucher code is ready',
        text: 'Voucher delivery email body.',
      },
      { telegram: tg },
    );

    expect(res.status).toBe('auto_applied');
    expect(res.matchedInstanceId).toBe(instId);

    const [updated] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(updated.orderStatus).toBe('Coupon Received');
    expect(updated.portalAccountId).toBe(portalAccountA2);
    expect(decryptCode(updated.codeEncrypted!, instId)).toBe('WSVCH-7788');
  });

  it('lists workspace-wide ambiguous messages in /inbox with workspace label', async () => {
    const wsMailbox = await enableWorkspaceInboundMailbox(ctxA);
    await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Not Ordered',
    });
    const { client: tg } = createSpyTelegramClient();

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ws-review-1',
        to: wsMailbox.aliasAddress,
        from: 'concierge@rupayselect.example',
        subject: 'Your order is confirmed',
        text: 'Order confirmed for ambiguous benefit.',
      },
      {
        telegram: tg,
        llmExtractor: async () => ({
          ok: true,
          parsed: {
            parserId: 'gemini:test',
            parserVersion: '1',
            kind: 'order_confirmation',
            bookingId: 'RS-WS-AMBIG',
          },
        }),
      },
    );

    expect(res.status).toBe('needs_review');
    const items = await listInboundReviewItems(ctxA);
    const found = items.find((i) => i.id === res.messageId);
    expect(found).toBeDefined();
    expect(found?.portalAccountId).toBeNull();
    expect(found?.portalAccountLabel).toBe(WORKSPACE_MAILBOX_LABEL);
  });

  it('parses Gmail forwarding confirmation code and allowlists only Google verification URLs', () => {
    const valid = parseGmailForwardingConfirmation({
      senderDomain: 'google.com',
      fromAddress: 'forwarding-noreply@google.com',
      subject: 'Gmail Forwarding Confirmation - Receive Mail from user@example.com',
      text: [
        'Confirmation code: 987654321',
        'Please click https://mail-settings.google.com/mail/vf-%5Babc%5D to confirm.',
      ].join('\n'),
    });
    expect(valid).toEqual({
      confirmationCode: '987654321',
      verificationUrl: 'https://mail-settings.google.com/mail/vf-%5Babc%5D',
    });

    const spoofedDomain = parseGmailForwardingConfirmation({
      senderDomain: 'evil-google.com',
      fromAddress: 'forwarding-noreply@evil-google.com',
      subject: 'Gmail Forwarding Confirmation',
      text: 'Confirmation code: 123456789 https://mail-settings.google.com/mail/vf-123',
    });
    expect(spoofedDomain).toBeNull();

    const phishingLink = parseGmailForwardingConfirmation({
      senderDomain: 'google.com',
      fromAddress: 'forwarding-noreply@google.com',
      subject: 'Gmail Forwarding Confirmation',
      text: 'Confirmation code: 123456789 https://phishing.example.com/steal',
    });
    expect(phishingLink).toEqual({
      confirmationCode: '123456789',
      verificationUrl: null,
    });
  });

  it('forwards Gmail forwarding confirmation to workspace admin email without invoking LLM or polluting /inbox', async () => {
    const wsMailbox = await enableWorkspaceInboundMailbox(ctxA);
    const { client: tg } = createSpyTelegramClient();
    const sendDigest = vi.fn(async () => ({
      success: true,
      provider: 'brevo' as const,
      messageId: 'brevo-1',
    }));
    const llmExtractor = vi.fn();

    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-gmail-verify-1',
        to: wsMailbox.aliasAddress,
        from: 'forwarding-noreply@google.com',
        subject: 'Gmail Forwarding Confirmation - Receive Mail from owner@example.com',
        text: [
          'Confirmation code: 445566778',
          'To confirm, visit https://mail-settings.google.com/mail/vf-xyz123',
        ].join('\n'),
      },
      {
        telegram: tg,
        emailClient: { provider: 'brevo', sendDigest },
        resolveWorkspaceEmails: async () => ['owner@example.com'],
        llmExtractor,
      },
    );

    expect(res.status).toBe('forwarding_verification_forwarded');
    expect(llmExtractor).not.toHaveBeenCalled();
    expect(sendDigest).toHaveBeenCalledTimes(1);
    const sent = (sendDigest.mock.calls[0] as unknown[])[0] as {
      to: string[];
      subject: string;
      text: string;
      html: string;
    };
    expect(sent.to).toEqual(['owner@example.com']);
    expect(sent.text).toContain('445566778');
    expect(sent.text).toContain('https://mail-settings.google.com/mail/vf-xyz123');
    expect(await countPendingInboundReviews(ctxA)).toBe(0);
  });

  it('resolves and saves portalAccountId when a shared-mailbox email matches a linked RuPay account label', async () => {
    const wsMailbox = await enableWorkspaceInboundMailbox(ctxA);
    const linkedEmail = 'linked-member@gmail.com';
    await db
      .update(portalAccounts)
      .set({ label: linkedEmail })
      .where(eq(portalAccounts.id, portalAccountA));

    const instId = await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Not Ordered',
    });

    vi.mocked(parsers.runDeterministicParsers).mockReturnValueOnce({
      parserId: 'rupay-select-v2',
      parserVersion: '1.0',
      kind: 'order_confirmation',
      bookingId: 'RUPS-SHARED-2001',
      merchant: 'Swiggy',
      cardLast4: '1234',
      orderDate: '2027-01-02',
    });

    const { client: tg } = createSpyTelegramClient();
    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ws-linked-acct-1',
        to: wsMailbox.aliasAddress,
        from: linkedEmail,
        subject: 'Fwd: Order Confirmed RUPS-SHARED-2001',
        text: '---------- Forwarded message ---------\nFrom: concierge@rupayselect.example\nOrder ID: RUPS-SHARED-2001',
      },
      { telegram: tg },
    );

    expect(res.status).toBe('auto_applied');
    expect(res.matchedInstanceId).toBe(instId);

    const [updated] = await db
      .select()
      .from(benefitInstances)
      .where(eq(benefitInstances.id, instId));
    expect(updated.rupayBookingId).toBe('RUPS-SHARED-2001');
    expect(updated.portalAccountId).toBe(portalAccountA);
  });

  it('ignores shared-mailbox emails sent from an unlinked personal RuPay account', async () => {
    const wsMailbox = await enableWorkspaceInboundMailbox(ctxA);
    await createInstance({
      workspaceId: ctxA.workspaceId,
      cardId: cardA1,
      status: 'Not Ordered',
    });

    const { client: tg } = createSpyTelegramClient();
    const llmExtractor = vi.fn();
    const res = await processInboundEmail(
      ingestCtx,
      {
        providerEventId: 'evt-ws-unlinked-acct-1',
        to: wsMailbox.aliasAddress,
        from: 'stranger-unlinked@gmail.com',
        subject: 'Fwd: Your RuPay voucher is ready',
        text: 'Voucher code: SHOULD-BE-IGNORED',
      },
      { telegram: tg, llmExtractor },
    );

    expect(res.status).toBe('ignored_unlinked_account');
    expect(llmExtractor).not.toHaveBeenCalled();
    expect(await countPendingInboundReviews(ctxA)).toBe(0);
  });
});
