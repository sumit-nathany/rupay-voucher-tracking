import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, lt, ne, or, isNull, sql } from 'drizzle-orm';
import PostalMime from 'postal-mime';
import { z } from 'zod';
import {
  automationTables,
  benefitInstances,
  cardTables,
  catalogTables,
  inboundEmailTables,
} from '@/db/tables';
import { NotFoundError, type Ctx, type Database } from '@/lib/context';
import { decryptCode, encryptCode } from '@/lib/crypto';
import type { EmailClient } from '@/lib/email-client';
import { extractInboundEmailWithLlm } from '@/lib/inbound-email-llm';
import { redactLogText } from '@/lib/log-redact';
import { getTelegramClient, type TelegramClient } from '@/lib/telegram-client';
import { benefitOptionLabel } from './benefit-label';
import { formatCardLabel } from './card-label';
import {
  extractSenderDomain,
  normalizeEmailText,
  runDeterministicParsers,
  type InboundEmailInput,
  type ParsedInboundEmail,
} from './inbound-email-parsers';
import { tryFillExpiryForInstance } from './voucher-expiry-sync';

const { inboundMailboxes, inboundMessages, inboundMessageMatches } = inboundEmailTables;
const { automationSettings, portalAccounts, portalCardMappings } = automationTables;
const { cardBenefitOverrides, cardHolders, cards } = cardTables;
const { benefitCatalogVersions, benefitOptions } = catalogTables;

export const INBOUND_EMAIL_LOCAL_PART = 'vouchers';
export const INBOUND_EMAIL_DOMAIN = 'in.cardperks.in';
export const DEFAULT_RETENTION_DAYS = 7;

export class InboundEmailStateError extends Error {}

const uuidSchema = z.string().uuid();
const ALIAS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export function formatInboundAliasAddress(
  aliasToken: string,
  domain: string = INBOUND_EMAIL_DOMAIN,
): string {
  return `${INBOUND_EMAIL_LOCAL_PART}+${aliasToken}@${domain}`;
}

function splitRecipientsOutsideQuotes(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inQuotes) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function extractTokenFromAddress(address: string, targetDomain: string): string | null {
  const trimmed = address.trim();
  if (!trimmed) return null;

  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) return null;

  const localPart = trimmed.slice(0, atIndex);
  const domainPart = trimmed.slice(atIndex + 1).toLowerCase();
  if (domainPart !== targetDomain) return null;

  const plusIndex = localPart.indexOf('+');
  if (plusIndex <= 0) return null;

  const prefix = localPart.slice(0, plusIndex).toLowerCase();
  if (prefix !== INBOUND_EMAIL_LOCAL_PART) return null;

  const token = localPart.slice(plusIndex + 1);
  if (!ALIAS_TOKEN_PATTERN.test(token)) return null;

  return token;
}

export function extractAliasTokenFromRecipient(
  toAddress: string | null | undefined,
  expectedDomain?: string,
): string | null {
  if (typeof toAddress !== 'string') return null;
  const trimmed = toAddress.trim();
  if (!trimmed) return null;

  const targetDomain = (expectedDomain ?? INBOUND_EMAIL_DOMAIN).trim().toLowerCase();
  if (!targetDomain) return null;

  const segments = splitRecipientsOutsideQuotes(trimmed);
  for (const segment of segments) {
    const part = segment.trim();
    if (!part) continue;

    if (part.includes('<') || part.includes('>')) {
      const angleMatch = part.match(/<([^<>]+)>/);
      if (!angleMatch) continue;
      const token = extractTokenFromAddress(angleMatch[1], targetDomain);
      if (token) return token;
    } else {
      const token = extractTokenFromAddress(part, targetDomain);
      if (token) return token;
    }
  }

  return null;
}

export interface IngestionCtx {
  db: Database;
  today: string;
}

export const WORKSPACE_MAILBOX_LABEL = 'All Accounts (Workspace)';

export interface InboundMailboxView {
  id: string;
  portalAccountId: string | null;
  portalAccountLabel: string;
  aliasToken: string;
  aliasAddress: string;
  status: 'active' | 'revoked' | 'rotated';
  createdAt: string;
}

function toMailboxView(row: {
  id: string;
  portalAccountId: string | null;
  portalAccountLabel: string | null;
  aliasToken: string;
  status: string;
  createdAt: Date;
}): InboundMailboxView {
  return {
    id: row.id,
    portalAccountId: row.portalAccountId,
    portalAccountLabel: row.portalAccountLabel ?? WORKSPACE_MAILBOX_LABEL,
    aliasToken: row.aliasToken,
    aliasAddress: formatInboundAliasAddress(row.aliasToken),
    status: row.status as 'active' | 'revoked' | 'rotated',
    createdAt: row.createdAt.toISOString(),
  };
}

async function requirePortalAccountInWorkspace(
  db: Database,
  workspaceId: string,
  portalAccountId: string,
): Promise<{ id: string; label: string }> {
  const [account] = await db
    .select({ id: portalAccounts.id, label: portalAccounts.label })
    .from(portalAccounts)
    .where(
      and(
        eq(portalAccounts.id, portalAccountId),
        eq(portalAccounts.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!account) {
    throw new NotFoundError('Portal account not found');
  }
  return account;
}

function generateAliasToken(): string {
  return randomBytes(16).toString('base64url');
}

export async function listInboundMailboxes(ctx: Ctx): Promise<InboundMailboxView[]> {
  const rows = await ctx.db
    .select({
      id: inboundMailboxes.id,
      portalAccountId: inboundMailboxes.portalAccountId,
      portalAccountLabel: portalAccounts.label,
      aliasToken: inboundMailboxes.aliasToken,
      status: inboundMailboxes.status,
      createdAt: inboundMailboxes.createdAt,
    })
    .from(inboundMailboxes)
    .leftJoin(
      portalAccounts,
      and(
        eq(portalAccounts.id, inboundMailboxes.portalAccountId),
        eq(portalAccounts.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        eq(inboundMailboxes.workspaceId, ctx.workspaceId),
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .orderBy(asc(portalAccounts.label));

  return rows
    .map(toMailboxView)
    .sort((a, b) => {
      if (a.portalAccountId === null && b.portalAccountId !== null) return -1;
      if (a.portalAccountId !== null && b.portalAccountId === null) return 1;
      return a.portalAccountLabel.localeCompare(b.portalAccountLabel);
    });
}

export async function getWorkspaceInboundMailbox(ctx: Ctx): Promise<InboundMailboxView | null> {
  const [row] = await ctx.db
    .select({
      id: inboundMailboxes.id,
      portalAccountId: inboundMailboxes.portalAccountId,
      aliasToken: inboundMailboxes.aliasToken,
      status: inboundMailboxes.status,
      createdAt: inboundMailboxes.createdAt,
    })
    .from(inboundMailboxes)
    .where(
      and(
        eq(inboundMailboxes.workspaceId, ctx.workspaceId),
        isNull(inboundMailboxes.portalAccountId),
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .limit(1);

  return row ? toMailboxView({ ...row, portalAccountLabel: WORKSPACE_MAILBOX_LABEL }) : null;
}

export async function enableWorkspaceInboundMailbox(ctx: Ctx): Promise<InboundMailboxView> {
  const existing = await getWorkspaceInboundMailbox(ctx);
  if (existing) {
    return existing;
  }

  const [inserted] = await ctx.db
    .insert(inboundMailboxes)
    .values({
      workspaceId: ctx.workspaceId,
      portalAccountId: null,
      aliasToken: generateAliasToken(),
      status: 'active',
    })
    .onConflictDoNothing()
    .returning({
      id: inboundMailboxes.id,
      portalAccountId: inboundMailboxes.portalAccountId,
      aliasToken: inboundMailboxes.aliasToken,
      status: inboundMailboxes.status,
      createdAt: inboundMailboxes.createdAt,
    });

  if (inserted) {
    return toMailboxView({ ...inserted, portalAccountLabel: WORKSPACE_MAILBOX_LABEL });
  }

  const winner = await getWorkspaceInboundMailbox(ctx);
  if (!winner) {
    throw new Error('Failed to enable workspace inbound mailbox');
  }
  return winner;
}

export async function rotateWorkspaceInboundMailbox(ctx: Ctx): Promise<InboundMailboxView> {
  const created = await ctx.db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .update(inboundMailboxes)
      .set({ status: 'rotated', rotatedAt: now })
      .where(
        and(
          eq(inboundMailboxes.workspaceId, ctx.workspaceId),
          isNull(inboundMailboxes.portalAccountId),
          eq(inboundMailboxes.status, 'active'),
        ),
      );

    const [inserted] = await tx
      .insert(inboundMailboxes)
      .values({
        workspaceId: ctx.workspaceId,
        portalAccountId: null,
        aliasToken: generateAliasToken(),
        status: 'active',
      })
      .returning({
        id: inboundMailboxes.id,
        portalAccountId: inboundMailboxes.portalAccountId,
        aliasToken: inboundMailboxes.aliasToken,
        status: inboundMailboxes.status,
        createdAt: inboundMailboxes.createdAt,
      });

    return inserted;
  });

  return toMailboxView({ ...created, portalAccountLabel: WORKSPACE_MAILBOX_LABEL });
}

export async function revokeWorkspaceInboundMailbox(ctx: Ctx): Promise<{ revoked: boolean }> {
  const updated = await ctx.db
    .update(inboundMailboxes)
    .set({ status: 'revoked', revokedAt: new Date() })
    .where(
      and(
        eq(inboundMailboxes.workspaceId, ctx.workspaceId),
        isNull(inboundMailboxes.portalAccountId),
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .returning({ id: inboundMailboxes.id });

  return { revoked: updated.length > 0 };
}

export async function enableInboundMailbox(
  ctx: Ctx,
  portalAccountId: string,
): Promise<InboundMailboxView> {
  const id = uuidSchema.parse(portalAccountId);
  const account = await requirePortalAccountInWorkspace(ctx.db, ctx.workspaceId, id);

  const [existing] = await ctx.db
    .select({
      id: inboundMailboxes.id,
      portalAccountId: inboundMailboxes.portalAccountId,
      aliasToken: inboundMailboxes.aliasToken,
      status: inboundMailboxes.status,
      createdAt: inboundMailboxes.createdAt,
    })
    .from(inboundMailboxes)
    .where(
      and(
        eq(inboundMailboxes.workspaceId, ctx.workspaceId),
        eq(inboundMailboxes.portalAccountId, id),
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .limit(1);

  if (existing) {
    return toMailboxView({ ...existing, portalAccountLabel: account.label });
  }

  const [inserted] = await ctx.db
    .insert(inboundMailboxes)
    .values({
      workspaceId: ctx.workspaceId,
      portalAccountId: id,
      aliasToken: generateAliasToken(),
      status: 'active',
    })
    .onConflictDoNothing()
    .returning({
      id: inboundMailboxes.id,
      portalAccountId: inboundMailboxes.portalAccountId,
      aliasToken: inboundMailboxes.aliasToken,
      status: inboundMailboxes.status,
      createdAt: inboundMailboxes.createdAt,
    });

  if (inserted) {
    return toMailboxView({ ...inserted, portalAccountLabel: account.label });
  }

  const [winner] = await ctx.db
    .select({
      id: inboundMailboxes.id,
      portalAccountId: inboundMailboxes.portalAccountId,
      aliasToken: inboundMailboxes.aliasToken,
      status: inboundMailboxes.status,
      createdAt: inboundMailboxes.createdAt,
    })
    .from(inboundMailboxes)
    .where(
      and(
        eq(inboundMailboxes.workspaceId, ctx.workspaceId),
        eq(inboundMailboxes.portalAccountId, id),
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .limit(1);

  if (!winner) {
    throw new Error('Failed to enable inbound mailbox');
  }

  return toMailboxView({ ...winner, portalAccountLabel: account.label });
}

export async function rotateInboundMailbox(
  ctx: Ctx,
  portalAccountId: string,
): Promise<InboundMailboxView> {
  const id = uuidSchema.parse(portalAccountId);
  const account = await requirePortalAccountInWorkspace(ctx.db, ctx.workspaceId, id);

  const created = await ctx.db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .update(inboundMailboxes)
      .set({ status: 'rotated', rotatedAt: now })
      .where(
        and(
          eq(inboundMailboxes.workspaceId, ctx.workspaceId),
          eq(inboundMailboxes.portalAccountId, id),
          eq(inboundMailboxes.status, 'active'),
        ),
      );

    const [inserted] = await tx
      .insert(inboundMailboxes)
      .values({
        workspaceId: ctx.workspaceId,
        portalAccountId: id,
        aliasToken: generateAliasToken(),
        status: 'active',
      })
      .returning({
        id: inboundMailboxes.id,
        portalAccountId: inboundMailboxes.portalAccountId,
        aliasToken: inboundMailboxes.aliasToken,
        status: inboundMailboxes.status,
        createdAt: inboundMailboxes.createdAt,
      });

    return inserted;
  });

  return toMailboxView({ ...created, portalAccountLabel: account.label });
}

export async function revokeInboundMailbox(
  ctx: Ctx,
  portalAccountId: string,
): Promise<{ revoked: boolean }> {
  const id = uuidSchema.parse(portalAccountId);
  await requirePortalAccountInWorkspace(ctx.db, ctx.workspaceId, id);

  const updated = await ctx.db
    .update(inboundMailboxes)
    .set({ status: 'revoked', revokedAt: new Date() })
    .where(
      and(
        eq(inboundMailboxes.workspaceId, ctx.workspaceId),
        eq(inboundMailboxes.portalAccountId, id),
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .returning({ id: inboundMailboxes.id });

  return { revoked: updated.length > 0 };
}

// ── Ingestion Pipeline ──────────────────────────────────────────────────────

export interface InboundEmailWebhookPayload {
  providerEventId: string;
  to: string;
  from?: string | null;
  subject?: string | null;
  messageId?: string | null;
  receivedAt?: string | null;
  rawBase64?: string | null;
  text?: string | null;
  html?: string | null;
}

export interface ProcessInboundEmailDeps {
  telegram?: TelegramClient;
  llmExtractor?: typeof extractInboundEmailWithLlm;
  expiryFiller?: typeof tryFillExpiryForInstance;
  emailClient?: EmailClient;
  resolveWorkspaceEmails?: (workspaceId: string) => Promise<string[]>;
  retentionDays?: number;
  appUrl?: string;
  expectedDomain?: string;
}

export type ProcessInboundEmailResult = {
  status:
    | 'ignored_mailbox'
    | 'ignored_unlinked_account'
    | 'duplicate'
    | 'auto_applied'
    | 'needs_review'
    | 'forwarding_verification_forwarded'
    | 'forwarding_verification_no_recipient';
  messageId?: string;
  matchedInstanceId?: string;
  reviewReason?: string;
  parseSource?: 'deterministic' | 'llm' | 'none';
};

const EMAIL_ADDR_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

function extractEmailsFromHeaderOrText(value: string | null | undefined): string[] {
  if (!value) return [];
  const matches = value.match(EMAIL_ADDR_RE);
  return matches ? Array.from(new Set(matches.map((m) => m.trim().toLowerCase()))) : [];
}

/**
 * Resolves the workspace's active RuPay portal account for emails ingested
 * through a shared (workspace-wide) inbound mailbox by matching sender,
 * recipient, and forwarded header email addresses against linked portal
 * account labels (case-insensitive). Returns `null` if ambiguous or unmatched.
 */
async function resolvePortalAccountForSharedMailbox(
  db: IngestionCtx['db'],
  workspaceId: string,
  candidates: {
    from?: string | null;
    to?: string | null;
    text?: string | null;
    inboundAlias?: string | null;
  },
): Promise<{ portalAccountId: string | null; hasUnlinkedPersonalEmail: boolean }> {
  const accounts = await db
    .select({ id: portalAccounts.id, label: portalAccounts.label })
    .from(portalAccounts)
    .where(and(eq(portalAccounts.workspaceId, workspaceId), eq(portalAccounts.active, true)));

  const emailToAccountId = new Map<string, string>();
  for (const acc of accounts) {
    const labelLower = acc.label.trim().toLowerCase();
    if (labelLower.includes('@')) {
      emailToAccountId.set(labelLower, acc.id);
    }
  }

  const aliasLower = candidates.inboundAlias?.trim().toLowerCase() ?? '';
  const fromEmails = extractEmailsFromHeaderOrText(candidates.from).filter((e) => e !== aliasLower);
  const toEmails = extractEmailsFromHeaderOrText(candidates.to).filter((e) => e !== aliasLower);

  // Extract only header-style lines from the top of the body (forwarded message metadata).
  const headerLines = (candidates.text ?? '')
    .slice(0, 4000)
    .split(/\r?\n/)
    .filter((line) => /^\s*(?:from|to|cc|delivered-to|x-forwarded-for|reply-to)\s*:/i.test(line))
    .join('\n');
  const bodyHeaderEmails = extractEmailsFromHeaderOrText(headerLines).filter((e) => e !== aliasLower);

  const ordered = [...fromEmails, ...bodyHeaderEmails, ...toEmails];
  const matchedIds = new Set<string>();
  for (const email of ordered) {
    const id = emailToAccountId.get(email);
    if (id) matchedIds.add(id);
  }

  if (matchedIds.size === 1) {
    return { portalAccountId: Array.from(matchedIds)[0], hasUnlinkedPersonalEmail: false };
  }

  if (matchedIds.size > 1) {
    // Ambiguous across multiple linked accounts — do not guess.
    return { portalAccountId: null, hasUnlinkedPersonalEmail: false };
  }

  // Flag if the email was sent/forwarded directly from a personal mailbox domain
  // (e.g. Gmail/Outlook/Yahoo) that does NOT match any active RuPay account in this workspace.
  const personalDomains = new Set([
    'gmail.com',
    'googlemail.com',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'yahoo.com',
    'yahoo.in',
    'icloud.com',
    'proton.me',
    'protonmail.com',
    'rediffmail.com',
  ]);
  const allExternalEmails = [...fromEmails, ...bodyHeaderEmails];
  const hasUnlinkedPersonalEmail = allExternalEmails.some((addr) => {
    const domain = addr.split('@')[1] ?? '';
    return personalDomains.has(domain) && !emailToAccountId.has(addr);
  });

  return { portalAccountId: null, hasUnlinkedPersonalEmail };
}

export interface GmailForwardingConfirmation {
  confirmationCode: string | null;
  verificationUrl: string | null;
}

const ALLOWED_GOOGLE_VERIFY_HOSTS = new Set([
  'mail-settings.google.com',
  'mail.google.com',
]);

/**
 * Detects Gmail forwarding confirmation emails (from forwarding-noreply@google.com)
 * and extracts only the numeric confirmation code and allowlisted Google verification URL.
 */
export function parseGmailForwardingConfirmation(input: {
  senderDomain: string | null;
  fromAddress?: string | null;
  subject: string;
  text: string;
}): GmailForwardingConfirmation | null {
  const domain = (input.senderDomain ?? '').trim().toLowerCase();
  if (domain !== 'google.com') {
    return null;
  }

  const fromLower = (input.fromAddress ?? '').trim().toLowerCase();
  const isGmailForwardingSender =
    fromLower.startsWith('forwarding-noreply@') ||
    /gmail forwarding confirmation/i.test(input.subject);

  if (!isGmailForwardingSender) {
    return null;
  }

  const codeMatch = input.text.match(/(?:confirmation\s+code|code)\s*[:#-]?\s*(\d{6,12})\b/i);
  const confirmationCode = codeMatch ? codeMatch[1] : null;

  let verificationUrl: string | null = null;
  const urlMatches = input.text.match(/https:\/\/[^\s<>")]+/gi) ?? [];
  for (const rawUrl of urlMatches) {
    const cleaned = rawUrl.replace(/[.,;:!?)'"\]]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'https:' && ALLOWED_GOOGLE_VERIFY_HOSTS.has(parsed.hostname.toLowerCase())) {
        verificationUrl = parsed.toString();
        break;
      }
    } catch {
      continue;
    }
  }

  if (!confirmationCode && !verificationUrl) {
    return null;
  }

  return { confirmationCode, verificationUrl };
}

function escapeHtmlBasic(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

type Confidence = 'high' | 'medium' | 'low';

interface CandidateRecord {
  id: string;
  orderStatus: string;
  rupayBookingId: string | null;
  codeEncrypted: string | null;
  orderDate: string | null;
  expiryDate: string | null;
  portalAccountId: string | null;
  cashValue: string | null;
  cardLast4: string;
  cardLabel: string;
  merchantLabel: string | null;
  confidence: Confidence;
  matchReason: string;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function computeSourceMessageKey(
  payload: InboundEmailWebhookPayload,
  mimeMessageId?: string,
): string {
  const rawMessageId = payload.messageId ?? mimeMessageId ?? '';
  const normalizedMsgId = rawMessageId.trim().replace(/^<+|>+$/g, '').trim().toLowerCase();
  if (normalizedMsgId) {
    return sha256Hex(`msgid:${normalizedMsgId}`);
  }
  if (payload.rawBase64 && payload.rawBase64.trim().length > 0) {
    return sha256Hex(`raw:${payload.rawBase64}`);
  }
  return sha256Hex(
    `body:${JSON.stringify([
      payload.text ?? '',
      payload.html ?? '',
      payload.subject ?? '',
    ])}`,
  );
}

function matchesMerchantText(merchant: string, candidates: Array<string | null | undefined>): boolean {
  const m = merchant.trim().toLowerCase();
  if (!m) return false;
  for (const raw of candidates) {
    const s = raw?.trim().toLowerCase();
    if (!s) continue;
    if (s.includes(m) || (s.length >= 3 && m.includes(s))) {
      return true;
    }
  }
  return false;
}

function reasonToLabel(reason: string): string {
  switch (reason) {
    case 'unrecognized_template':
      return 'Unrecognized email template';
    case 'no_matching_instance':
      return 'No matching card benefit found';
    case 'ambiguous_candidates':
      return 'Multiple matching card benefits';
    case 'low_confidence':
      return 'Uncertain match confidence';
    case 'llm_requires_review':
      return 'AI-extracted email requires review';
    case 'conflict_booking_id':
      return 'Booking ID conflicts with existing order';
    case 'conflict_existing_code':
      return 'Benefit already has a voucher code';
    case 'conflict_expiry':
      return 'Expiry date conflicts with existing value';
    case 'conflict_status':
      return 'Benefit status is not eligible for auto-update';
    case 'missing_voucher_code':
      return 'Voucher code missing in delivery email';
    default:
      return 'Manual review required';
  }
}

function detectConflict(parsed: ParsedInboundEmail, candidate: CandidateRecord): string | null {
  if (parsed.kind === 'order_confirmation') {
    if (
      candidate.rupayBookingId != null &&
      parsed.bookingId != null &&
      candidate.rupayBookingId.trim().toLowerCase() !== parsed.bookingId.trim().toLowerCase()
    ) {
      return 'conflict_booking_id';
    }
    if (candidate.orderStatus !== 'Not Ordered') {
      return 'conflict_status';
    }
    return null;
  }

  // voucher_delivery
  if (!parsed.voucherCode || !parsed.voucherCode.trim()) {
    return 'missing_voucher_code';
  }
  if (candidate.codeEncrypted != null) {
    return 'conflict_existing_code';
  }
  if (
    candidate.expiryDate != null &&
    parsed.expiryDate != null &&
    candidate.expiryDate !== parsed.expiryDate
  ) {
    return 'conflict_expiry';
  }
  if (
    candidate.orderStatus !== 'Ordered but Coupon not received' &&
    candidate.orderStatus !== 'Not Ordered'
  ) {
    return 'conflict_status';
  }
  return null;
}

async function getWorkspaceTelegramChatId(db: Database, workspaceId: string): Promise<string | null> {
  const [row] = await db
    .select({ telegramChatId: automationSettings.telegramChatId })
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, workspaceId))
    .limit(1);
  const chatId = row?.telegramChatId?.trim();
  return chatId || null;
}

async function sendReviewAlertBestEffort(
  db: Database,
  workspaceId: string,
  deps: ProcessInboundEmailDeps | undefined,
  opts: {
    senderDomain: string | null;
    merchant: string | null;
    bookingId?: string | null;
    reason: string;
  },
): Promise<void> {
  try {
    const chatId = await getWorkspaceTelegramChatId(db, workspaceId);
    if (!chatId) return;
    const telegram = deps?.telegram ?? getTelegramClient();
    const res = await telegram.sendInboundReviewRequired({
      chatId,
      senderDomain: opts.senderDomain,
      merchant: opts.merchant,
      bookingId: opts.bookingId ?? null,
      reasonLabel: reasonToLabel(opts.reason),
      appUrl: deps?.appUrl,
    });
    if (!res.success) {
      console.warn(
        `[inbound-email] Telegram review alert failed: reason=${opts.reason} error=${redactLogText(res.error ?? 'unknown')}`,
      );
    }
  } catch {
    // Best-effort notification: never fail ingestion.
  }
}

export async function processInboundEmail(
  ingestionCtx: IngestionCtx,
  payload: InboundEmailWebhookPayload,
  deps?: ProcessInboundEmailDeps,
): Promise<ProcessInboundEmailResult> {
  const aliasToken = extractAliasTokenFromRecipient(payload.to, deps?.expectedDomain);
  if (!aliasToken) {
    return { status: 'ignored_mailbox' };
  }

  const [mailbox] = await ingestionCtx.db
    .select({
      id: inboundMailboxes.id,
      workspaceId: inboundMailboxes.workspaceId,
      portalAccountId: inboundMailboxes.portalAccountId,
    })
    .from(inboundMailboxes)
    .where(
      and(
        sql`lower(${inboundMailboxes.aliasToken}) = ${aliasToken.toLowerCase()}`,
        eq(inboundMailboxes.status, 'active'),
      ),
    )
    .limit(1);

  if (!mailbox) {
    return { status: 'ignored_mailbox' };
  }

  let parsedMime: Awaited<ReturnType<typeof PostalMime.parse>> | null = null;
  if (payload.rawBase64 && !payload.text && !payload.html) {
    try {
      const buffer = Buffer.from(payload.rawBase64, 'base64');
      parsedMime = await PostalMime.parse(buffer);
    } catch {
      parsedMime = null;
    }
  }

  const sourceMessageKey = computeSourceMessageKey(payload, parsedMime?.messageId);

  const mimeFromAddress =
    parsedMime?.from && 'address' in parsedMime.from && parsedMime.from.address
      ? parsedMime.from.address
      : parsedMime?.from?.group?.[0]?.address;
  const senderDomain = extractSenderDomain(mimeFromAddress ?? payload.from);
  const rawSubject = payload.subject ?? parsedMime?.subject ?? '';
function redactInboundSubject(subject: string): string {
  const orderIds: string[] = [];
  const withPlaceholders = subject.replace(/\bRUP[A-Z0-9]*-[A-Z0-9][A-Z0-9-]*\b/gi, (match) => {
    const token = `__ORDER_ID_${orderIds.length}__`;
    orderIds.push(match);
    return token;
  });
  const redacted = redactLogText(withPlaceholders);
  return redacted.replace(/__ORDER_ID_(\d+)__/g, (_, index) => orderIds[Number(index)] ?? '');
}

  const trimmedSubject = rawSubject.trim();
  const subjectRedacted = trimmedSubject ? redactInboundSubject(trimmedSubject.slice(0, 200)) : null;

  const normalizedText = normalizeEmailText({
    text: payload.text ?? parsedMime?.text ?? null,
    html: payload.html ?? parsedMime?.html ?? null,
    subject: rawSubject || null,
  });

  const parsedReceivedAt = payload.receivedAt ? new Date(payload.receivedAt) : null;
  const receivedAt =
    parsedReceivedAt && !Number.isNaN(parsedReceivedAt.getTime()) ? parsedReceivedAt : new Date();

  const resolvedShared =
    mailbox.portalAccountId === null
      ? await resolvePortalAccountForSharedMailbox(ingestionCtx.db, mailbox.workspaceId, {
          from: mimeFromAddress ?? payload.from ?? null,
          to: parsedMime?.to?.map((a) => a.address).filter(Boolean).join(', ') || payload.to || null,
          text: normalizedText,
          inboundAlias: payload.to ?? null,
        })
      : { portalAccountId: mailbox.portalAccountId, hasUnlinkedPersonalEmail: false };

  const effectivePortalAccountId = mailbox.portalAccountId ?? resolvedShared.portalAccountId;

  const [insertedMessage] = await ingestionCtx.db
    .insert(inboundMessages)
    .values({
      workspaceId: mailbox.workspaceId,
      mailboxId: mailbox.id,
      portalAccountId: effectivePortalAccountId,
      providerEventId: payload.providerEventId,
      sourceMessageKey,
      receivedAt,
      senderDomain,
      subjectRedacted,
      parseState: 'pending',
      reviewState: 'none',
    })
    .onConflictDoNothing()
    .returning({ id: inboundMessages.id });

  if (!insertedMessage) {
    return { status: 'duplicate' };
  }

  const messageId = insertedMessage.id;

  // Handle Gmail forwarding confirmation emails before voucher parsing / LLM fallback.
  const gmailConfirmation = parseGmailForwardingConfirmation({
    senderDomain,
    fromAddress: payload.from ?? mimeFromAddress ?? null,
    subject: rawSubject,
    text: normalizedText,
  });

  if (gmailConfirmation) {
    const recipients = deps?.resolveWorkspaceEmails
      ? await deps.resolveWorkspaceEmails(mailbox.workspaceId).catch(() => [])
      : [];

    let forwarded = false;
    if (deps?.emailClient && recipients.length > 0) {
      const lines = [
        'Gmail sent a forwarding verification request for your CardPerks inbound email address.',
        '',
        ...(gmailConfirmation.confirmationCode
          ? [`Confirmation code: ${gmailConfirmation.confirmationCode}`]
          : []),
        ...(gmailConfirmation.verificationUrl
          ? [`Verification link: ${gmailConfirmation.verificationUrl}`]
          : []),
        '',
        'Only confirm this if you just added this forwarding address in your Gmail settings.',
      ];
      const htmlParts = [
        '<p>Gmail sent a forwarding verification request for your CardPerks inbound email address.</p>',
        ...(gmailConfirmation.confirmationCode
          ? [
              `<p><strong>Confirmation code:</strong> <code>${escapeHtmlBasic(gmailConfirmation.confirmationCode)}</code></p>`,
            ]
          : []),
        ...(gmailConfirmation.verificationUrl
          ? [
              `<p><strong>Verification link:</strong> <a href="${escapeHtmlBasic(gmailConfirmation.verificationUrl)}">Confirm Gmail forwarding</a></p>`,
            ]
          : []),
        '<p>Only confirm this if you just added this forwarding address in your Gmail settings.</p>',
      ];

      try {
        const sendRes = await deps.emailClient.sendDigest({
          to: recipients,
          subject: 'Gmail Forwarding Confirmation for CardPerks',
          text: lines.join('\n'),
          html: htmlParts.join('\n'),
        });
        forwarded = sendRes.success;
      } catch {
        forwarded = false;
      }
    }

    await ingestionCtx.db
      .update(inboundMessages)
      .set({
        parseState: 'parsed',
        parserId: 'gmail-forwarding-confirmation',
        parserVersion: '1.0',
        extractedEncrypted: null,
        reviewState: 'none',
        reviewReason: forwarded
          ? 'gmail_forwarding_verification_forwarded'
          : 'gmail_forwarding_verification_no_recipient',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inboundMessages.id, messageId),
          eq(inboundMessages.workspaceId, mailbox.workspaceId),
        ),
      );

    return {
      status: forwarded
        ? 'forwarding_verification_forwarded'
        : 'forwarding_verification_no_recipient',
      messageId,
      parseSource: 'deterministic',
    };
  }

  // Ignore voucher/order emails arriving in a shared mailbox from a personal
  // RuPay account email that is not linked to this workspace (before running
  // parsers or LLM extraction).
  if (
    mailbox.portalAccountId === null &&
    effectivePortalAccountId === null &&
    resolvedShared.hasUnlinkedPersonalEmail
  ) {
    await ingestionCtx.db
      .update(inboundMessages)
      .set({
        parseState: 'unrecognized',
        reviewState: 'rejected',
        reviewReason: 'unlinked_portal_account',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inboundMessages.id, messageId),
          eq(inboundMessages.workspaceId, mailbox.workspaceId),
        ),
      );
    return { status: 'ignored_unlinked_account', messageId };
  }

  const emailInput: InboundEmailInput = {
    senderDomain,
    subject: rawSubject,
    text: normalizedText,
  };

  let parseSource: 'deterministic' | 'llm' | 'none' = 'none';
  let parsed: ParsedInboundEmail | null = runDeterministicParsers(emailInput);

  if (parsed) {
    parseSource = 'deterministic';
  } else {
    const llmExtractor = deps?.llmExtractor ?? extractInboundEmailWithLlm;
    try {
      const llmResult = await llmExtractor(emailInput);
      if (llmResult.ok) {
        parsed = llmResult.parsed;
        parseSource = 'llm';
      }
    } catch {
      parsed = null;
    }
  }

  if (!parsed) {
    const reviewReason = 'unrecognized_template';
    await ingestionCtx.db
      .update(inboundMessages)
      .set({
        parseState: 'unrecognized',
        reviewState: 'needs_review',
        reviewReason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inboundMessages.id, messageId),
          eq(inboundMessages.workspaceId, mailbox.workspaceId),
        ),
      );

    await sendReviewAlertBestEffort(ingestionCtx.db, mailbox.workspaceId, deps, {
      senderDomain,
      merchant: null,
      reason: reviewReason,
    });

    return {
      status: 'needs_review',
      messageId,
      reviewReason,
      parseSource: 'none',
    };
  }

  const retentionDays = deps?.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const retentionExpiresAt = new Date(Date.now() + retentionDays * 86_400_000);
  const extractedEncrypted = encryptCode(JSON.stringify(parsed), messageId);

  const matchOutcome = await ingestionCtx.db.transaction(async (tx) => {
    const candidates: CandidateRecord[] = [];

    // Priority 1: workspace-unique exact case-insensitive match on rupay_booking_id (non-archived).
    if (parsed.bookingId && parsed.bookingId.trim().length > 0) {
      const bookingTrimmed = parsed.bookingId.trim();
      const bookingRows = await tx
        .select({
          id: benefitInstances.id,
          orderStatus: benefitInstances.orderStatus,
          rupayBookingId: benefitInstances.rupayBookingId,
          codeEncrypted: benefitInstances.codeEncrypted,
          orderDate: benefitInstances.orderDate,
          expiryDate: benefitInstances.expiryDate,
          portalAccountId: benefitInstances.portalAccountId,
          cashValue: benefitInstances.cashValue,
          cardLast4: cards.lastDigits,
          cardName: cards.displayName,
          holderName: cardHolders.name,
          vProvider: benefitCatalogVersions.benefitProvider,
          vExact: benefitCatalogVersions.exactBenefit,
          oProvider: cardBenefitOverrides.benefitProvider,
          oExact: cardBenefitOverrides.exactBenefit,
          optProvider: benefitOptions.provider,
          optOffer: benefitOptions.offerName,
        })
        .from(benefitInstances)
        .innerJoin(
          cards,
          and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, mailbox.workspaceId)),
        )
        .leftJoin(
          cardHolders,
          and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, mailbox.workspaceId)),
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
            eq(cardBenefitOverrides.workspaceId, mailbox.workspaceId),
          ),
        )
        .where(
          and(
            eq(benefitInstances.workspaceId, mailbox.workspaceId),
            eq(benefitInstances.archived, false),
            sql`lower(trim(${benefitInstances.rupayBookingId})) = lower(${bookingTrimmed})`,
          ),
        );

      for (const r of bookingRows) {
        const merchantLabel = r.optProvider ?? r.oProvider ?? r.vProvider ?? r.optOffer ?? r.oExact ?? r.vExact ?? null;
        candidates.push({
          id: r.id,
          orderStatus: r.orderStatus,
          rupayBookingId: r.rupayBookingId,
          codeEncrypted: r.codeEncrypted,
          orderDate: r.orderDate,
          expiryDate: r.expiryDate,
          portalAccountId: r.portalAccountId,
          cashValue: r.cashValue,
          cardLast4: r.cardLast4,
          cardLabel: formatCardLabel({
            holderName: r.holderName,
            cardName: r.cardName,
            lastDigits: r.cardLast4,
          }),
          merchantLabel,
          confidence: 'high',
          matchReason: 'booking_id_exact',
        });
      }
    }

    // Priority 2: candidates on cards actively mapped to mailbox.portalAccountId,
    // or across all cards in the workspace when using a workspace-wide mailbox.
    if (candidates.length === 0) {
      const eligibleStatuses =
        parsed.kind === 'order_confirmation'
          ? ['Not Ordered']
          : ['Ordered but Coupon not received', 'Not Ordered'];

      const baseQuery = tx
        .select({
          id: benefitInstances.id,
          orderStatus: benefitInstances.orderStatus,
          rupayBookingId: benefitInstances.rupayBookingId,
          codeEncrypted: benefitInstances.codeEncrypted,
          orderDate: benefitInstances.orderDate,
          expiryDate: benefitInstances.expiryDate,
          portalAccountId: benefitInstances.portalAccountId,
          cashValue: benefitInstances.cashValue,
          generatedFromVersion: benefitInstances.generatedFromVersion,
          chosenOptionId: benefitInstances.chosenOptionId,
          overrideId: benefitInstances.overrideId,
          cardLast4: cards.lastDigits,
          cardName: cards.displayName,
          holderName: cardHolders.name,
          vProvider: benefitCatalogVersions.benefitProvider,
          vExact: benefitCatalogVersions.exactBenefit,
          oProvider: cardBenefitOverrides.benefitProvider,
          oExact: cardBenefitOverrides.exactBenefit,
          optProvider: benefitOptions.provider,
          optOffer: benefitOptions.offerName,
        })
        .from(benefitInstances)
        .innerJoin(
          cards,
          and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, mailbox.workspaceId)),
        );

      const mappedQuery =
        effectivePortalAccountId !== null
          ? baseQuery.innerJoin(
              portalCardMappings,
              and(
                eq(portalCardMappings.cardId, cards.id),
                eq(portalCardMappings.workspaceId, mailbox.workspaceId),
                eq(portalCardMappings.portalAccountId, effectivePortalAccountId),
                eq(portalCardMappings.active, true),
              ),
            )
          : baseQuery;

      const mappedRows = await mappedQuery
        .leftJoin(
          cardHolders,
          and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, mailbox.workspaceId)),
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
            eq(cardBenefitOverrides.workspaceId, mailbox.workspaceId),
          ),
        )
        .where(
          and(
            eq(benefitInstances.workspaceId, mailbox.workspaceId),
            eq(benefitInstances.archived, false),
            inArray(benefitInstances.orderStatus, eligibleStatuses),
          ),
        )
        .orderBy(asc(benefitInstances.periodStart), asc(benefitInstances.instanceNumber));

      // Preload benefitOptions for unchosen "redeem any one" instances so merchant matching covers options.
      const unchosenVersionIds = Array.from(
        new Set(
          mappedRows
            .filter((r) => !r.overrideId && !r.chosenOptionId && r.generatedFromVersion)
            .map((r) => r.generatedFromVersion as string),
        ),
      );
      const versionOptionsMap = new Map<string, Array<{ provider: string; offerName: string }>>();
      if (unchosenVersionIds.length > 0) {
        const optRows = await tx
          .select({
            versionId: benefitOptions.versionId,
            provider: benefitOptions.provider,
            offerName: benefitOptions.offerName,
          })
          .from(benefitOptions)
          .where(inArray(benefitOptions.versionId, unchosenVersionIds));
        for (const o of optRows) {
          const arr = versionOptionsMap.get(o.versionId) ?? [];
          arr.push({ provider: o.provider, offerName: o.offerName });
          versionOptionsMap.set(o.versionId, arr);
        }
      }

      const wantLast4 = parsed.cardLast4?.trim() || null;
      const wantMerchant = parsed.merchant?.trim() || null;

      for (const r of mappedRows) {
        if (wantLast4 && r.cardLast4.trim() !== wantLast4) {
          continue;
        }

        const versionOpts =
          !r.overrideId && !r.chosenOptionId && r.generatedFromVersion
            ? (versionOptionsMap.get(r.generatedFromVersion) ?? [])
            : [];

        const merchantTexts = [
          r.vProvider,
          r.vExact,
          r.oProvider,
          r.oExact,
          r.optProvider,
          r.optOffer,
          ...versionOpts.flatMap((o) => [o.provider, o.offerName]),
        ];

        const merchantMatched = wantMerchant ? matchesMerchantText(wantMerchant, merchantTexts) : false;
        if (wantMerchant && !merchantMatched) {
          continue;
        }

        let confidence: Confidence;
        let matchReason: string;
        if (wantLast4 && merchantMatched) {
          confidence = 'high';
          matchReason = 'card_last4_and_merchant';
        } else if (wantLast4) {
          confidence = 'medium';
          matchReason = 'card_last4_only';
        } else if (merchantMatched) {
          confidence = 'medium';
          matchReason = 'merchant_only';
        } else {
          confidence = 'low';
          matchReason = 'account_eligible_only';
        }

        const merchantLabel =
          r.optProvider ?? r.oProvider ?? r.vProvider ?? r.optOffer ?? r.oExact ?? r.vExact ?? null;
        candidates.push({
          id: r.id,
          orderStatus: r.orderStatus,
          rupayBookingId: r.rupayBookingId,
          codeEncrypted: r.codeEncrypted,
          orderDate: r.orderDate,
          expiryDate: r.expiryDate,
          portalAccountId: r.portalAccountId,
          cashValue: r.cashValue,
          cardLast4: r.cardLast4,
          cardLabel: formatCardLabel({
            holderName: r.holderName,
            cardName: r.cardName,
            lastDigits: r.cardLast4,
          }),
          merchantLabel,
          confidence,
          matchReason,
        });
      }

      if (parsed.kind === 'voucher_delivery') {
        candidates.sort((a, b) => {
          const aOrdered = a.orderStatus === 'Ordered but Coupon not received' ? 0 : 1;
          const bOrdered = b.orderStatus === 'Ordered but Coupon not received' ? 0 : 1;
          return aOrdered - bOrdered;
        });
      }
    }

    const highCandidates = candidates.filter((c) => c.confidence === 'high');
    const singleHighCandidate =
      candidates.length === 1 && highCandidates.length === 1 ? highCandidates[0] : null;
    const conflictReason = singleHighCandidate ? detectConflict(parsed, singleHighCandidate) : null;

    const needsPortalAccountForNewBooking =
      parsed.kind === 'order_confirmation' &&
      Boolean(parsed.bookingId && parsed.bookingId.trim().length > 0) &&
      singleHighCandidate !== null &&
      singleHighCandidate.rupayBookingId == null &&
      singleHighCandidate.portalAccountId == null &&
      effectivePortalAccountId == null;

    const canAutoApply =
      parseSource === 'deterministic' &&
      singleHighCandidate !== null &&
      conflictReason === null &&
      !needsPortalAccountForNewBooking;

    if (canAutoApply && singleHighCandidate) {
      const candidate = singleHighCandidate;
      const now = new Date();
      const fieldsChanged: string[] = [];
      const patch: Partial<typeof benefitInstances.$inferInsert> = {
        updatedAt: now,
      };

      let appliedOrderStatus = candidate.orderStatus;
      let appliedCodePlain: string | null = null;
      let finalExpiryDate = candidate.expiryDate;

      if (parsed.kind === 'order_confirmation') {
        if (candidate.orderStatus !== 'Ordered but Coupon not received') {
          patch.orderStatus = 'Ordered but Coupon not received';
          appliedOrderStatus = 'Ordered but Coupon not received';
          fieldsChanged.push('orderStatus');
        }
        if (parsed.orderDate) {
          patch.orderDate = parsed.orderDate;
          fieldsChanged.push('orderDate');
        }
        if (parsed.bookingId && candidate.rupayBookingId == null) {
          patch.rupayBookingId = parsed.bookingId.trim();
          fieldsChanged.push('rupayBookingId');
        }
        if (effectivePortalAccountId !== null && candidate.portalAccountId !== effectivePortalAccountId) {
          patch.portalAccountId = effectivePortalAccountId;
          fieldsChanged.push('portalAccountId');
        }
      } else {
        // voucher_delivery
        const voucherCode = parsed.voucherCode!.trim();
        appliedCodePlain = parsed.voucherPin?.trim()
          ? `${voucherCode} ${parsed.voucherPin.trim()}`
          : voucherCode;
        patch.codeEncrypted = encryptCode(appliedCodePlain, candidate.id);
        fieldsChanged.push('codeEncrypted');

        patch.orderStatus = 'Coupon Received';
        appliedOrderStatus = 'Coupon Received';
        fieldsChanged.push('orderStatus');

        if (parsed.expiryDate && candidate.expiryDate == null) {
          patch.expiryDate = parsed.expiryDate;
          finalExpiryDate = parsed.expiryDate;
          fieldsChanged.push('expiryDate');
        }
        if (effectivePortalAccountId !== null && candidate.portalAccountId == null) {
          patch.portalAccountId = effectivePortalAccountId;
          fieldsChanged.push('portalAccountId');
        }
      }

      await tx
        .update(benefitInstances)
        .set(patch)
        .where(
          and(
            eq(benefitInstances.id, candidate.id),
            eq(benefitInstances.workspaceId, mailbox.workspaceId),
            eq(benefitInstances.archived, false),
          ),
        );

      await tx
        .update(inboundMessages)
        .set({
          parseState: 'parsed',
          parserId: parsed.parserId,
          parserVersion: parsed.parserVersion,
          extractedType: parsed.kind,
          extractedEncrypted: null,
          reviewState: 'auto_applied',
          reviewReason: null,
          matchedInstanceId: candidate.id,
          retentionExpiresAt,
          updatedAt: now,
        })
        .where(
          and(
            eq(inboundMessages.id, messageId),
            eq(inboundMessages.workspaceId, mailbox.workspaceId),
          ),
        );

      await tx.insert(inboundMessageMatches).values({
        workspaceId: mailbox.workspaceId,
        messageId,
        instanceId: candidate.id,
        confidence: 'high',
        matchReason: candidate.matchReason,
        decision: 'auto_applied',
        fieldsChanged,
        appliedAt: now,
      });

      return {
        outcome: 'auto_applied' as const,
        candidate,
        appliedOrderStatus,
        appliedCodePlain,
        finalExpiryDate,
      };
    }

    // Otherwise -> needs_review
    let reviewReason: string;
    if (conflictReason) {
      reviewReason = conflictReason;
    } else if (needsPortalAccountForNewBooking) {
      reviewReason = 'missing_portal_account';
    } else if (parseSource === 'llm') {
      reviewReason = candidates.length === 0 ? 'no_matching_instance' : 'llm_requires_review';
    } else if (candidates.length === 0) {
      reviewReason = 'no_matching_instance';
    } else if (candidates.length > 1) {
      reviewReason = 'ambiguous_candidates';
    } else {
      reviewReason = 'low_confidence';
    }

    const topCandidates = candidates.slice(0, 10);
    if (topCandidates.length > 0) {
      await tx.insert(inboundMessageMatches).values(
        topCandidates.map((c) => ({
          workspaceId: mailbox.workspaceId,
          messageId,
          instanceId: c.id,
          confidence: c.confidence,
          matchReason: c.matchReason,
          decision: 'candidate' as const,
        })),
      );
    }

    await tx
      .update(inboundMessages)
      .set({
        parseState: 'parsed',
        parserId: parsed.parserId,
        parserVersion: parsed.parserVersion,
        extractedType: parsed.kind,
        extractedEncrypted,
        reviewState: 'needs_review',
        reviewReason,
        retentionExpiresAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inboundMessages.id, messageId),
          eq(inboundMessages.workspaceId, mailbox.workspaceId),
        ),
      );

    return {
      outcome: 'needs_review' as const,
      reviewReason,
    };
  });

  if (matchOutcome.outcome === 'auto_applied') {
    const { candidate, appliedOrderStatus, appliedCodePlain, finalExpiryDate } = matchOutcome;
    let resolvedExpiry = finalExpiryDate;

    if (
      parsed.kind === 'voucher_delivery' &&
      candidate.expiryDate == null &&
      parsed.expiryDate == null &&
      appliedCodePlain
    ) {
      const expiryFiller = deps?.expiryFiller ?? tryFillExpiryForInstance;
      try {
        const filled = await expiryFiller(
          {
            userId: 'system:inbound-email',
            workspaceId: mailbox.workspaceId,
            role: 'admin',
            db: ingestionCtx.db,
            today: ingestionCtx.today,
          },
          {
            instanceId: candidate.id,
            code: appliedCodePlain,
            merchant: parsed.merchant ?? candidate.merchantLabel ?? '',
          },
        );
        if (filled) {
          resolvedExpiry = filled;
        }
      } catch {
        // Best-effort expiry sync; never fail ingestion.
      }
    }

    try {
      const chatId = await getWorkspaceTelegramChatId(ingestionCtx.db, mailbox.workspaceId);
      if (chatId) {
        const telegram = deps?.telegram ?? getTelegramClient();
        const tgRes = await telegram.sendVoucherAutoUpdated({
          chatId,
          merchant: parsed.merchant ?? candidate.merchantLabel ?? 'RuPay Voucher',
          bookingId: parsed.bookingId ?? null,
          cardLabel: candidate.cardLabel,
          cardLast4: candidate.cardLast4,
          cashValue: parsed.cashValue ?? candidate.cashValue,
          expiryDate: resolvedExpiry ?? null,
          orderStatus: appliedOrderStatus,
          appUrl: deps?.appUrl,
        });
        if (!tgRes.success) {
          console.warn(
            `[inbound-email] Telegram auto-update alert failed: error=${redactLogText(tgRes.error ?? 'unknown')}`,
          );
        }
      }
    } catch {
      // Best-effort notification; never fail ingestion.
    }

    return {
      status: 'auto_applied',
      messageId,
      matchedInstanceId: candidate.id,
      parseSource,
    };
  }

  await sendReviewAlertBestEffort(ingestionCtx.db, mailbox.workspaceId, deps, {
    senderDomain,
    merchant: parsed.merchant ?? null,
    bookingId: parsed.bookingId ?? null,
    reason: matchOutcome.reviewReason,
  });

  return {
    status: 'needs_review',
    messageId,
    reviewReason: matchOutcome.reviewReason,
    parseSource,
  };
}

// ── Authenticated Review Queue ──────────────────────────────────────────────

export interface InboundReviewExtractedSummary {
  bookingId?: string;
  merchant?: string;
  cardLast4?: string;
  orderDate?: string;
  expiryDate?: string;
  cashValue?: number;
  hasVoucherCode?: boolean;
  hasVoucherPin?: boolean;
}

export interface InboundReviewCandidateView {
  instanceId: string;
  confidence: 'high' | 'medium' | 'low';
  matchReason: string;
  benefitLabel: string;
  cardLabel: string;
  orderStatus: string;
  periodLabel: string;
}

export interface InboundReviewItemView {
  id: string;
  portalAccountId: string | null;
  portalAccountLabel: string;
  receivedAt: string;
  senderDomain: string | null;
  subjectRedacted: string | null;
  parseState: 'pending' | 'parsed' | 'unrecognized' | 'failed';
  parserId: string | null;
  extractedType: 'order_confirmation' | 'voucher_delivery' | null;
  reviewState: 'none' | 'auto_applied' | 'needs_review' | 'accepted' | 'rejected';
  reviewReason: string | null;
  hasExtractedData: boolean;
  extractedSummary: InboundReviewExtractedSummary | null;
  candidates: InboundReviewCandidateView[];
}

function buildSafeExtractedSummary(
  extractedEncrypted: string | null,
  messageId: string,
): InboundReviewExtractedSummary | null {
  if (!extractedEncrypted) return null;
  try {
    const rawJson = decryptCode(extractedEncrypted, messageId);
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const summary: InboundReviewExtractedSummary = {};
    if (typeof parsed.bookingId === 'string' && parsed.bookingId.trim()) {
      summary.bookingId = parsed.bookingId.trim();
    }
    if (typeof parsed.merchant === 'string' && parsed.merchant.trim()) {
      summary.merchant = parsed.merchant;
    }
    if (typeof parsed.cardLast4 === 'string' && parsed.cardLast4.trim()) {
      summary.cardLast4 = parsed.cardLast4;
    }
    if (typeof parsed.orderDate === 'string' && parsed.orderDate.trim()) {
      summary.orderDate = parsed.orderDate;
    }
    if (typeof parsed.expiryDate === 'string' && parsed.expiryDate.trim()) {
      summary.expiryDate = parsed.expiryDate;
    }
    if (typeof parsed.cashValue === 'number' && Number.isFinite(parsed.cashValue)) {
      summary.cashValue = parsed.cashValue;
    }
    if (typeof parsed.voucherCode === 'string' && parsed.voucherCode.trim()) {
      summary.hasVoucherCode = true;
    }
    if (typeof parsed.voucherPin === 'string' && parsed.voucherPin.trim()) {
      summary.hasVoucherPin = true;
    }
    return summary;
  } catch {
    return null;
  }
}

export async function countPendingInboundReviews(ctx: Ctx): Promise<number> {
  const [row] = await ctx.db
    .select({ count: sql<number>`count(*)::int` })
    .from(inboundMessages)
    .where(
      and(
        eq(inboundMessages.workspaceId, ctx.workspaceId),
        eq(inboundMessages.reviewState, 'needs_review'),
      ),
    );
  return Number(row?.count ?? 0);
}

export async function listInboundReviewItems(ctx: Ctx): Promise<InboundReviewItemView[]> {
  const messageRows = await ctx.db
    .select({
      id: inboundMessages.id,
      portalAccountId: inboundMessages.portalAccountId,
      portalAccountLabel: portalAccounts.label,
      receivedAt: inboundMessages.receivedAt,
      senderDomain: inboundMessages.senderDomain,
      subjectRedacted: inboundMessages.subjectRedacted,
      parseState: inboundMessages.parseState,
      parserId: inboundMessages.parserId,
      extractedType: inboundMessages.extractedType,
      extractedEncrypted: inboundMessages.extractedEncrypted,
      reviewState: inboundMessages.reviewState,
      reviewReason: inboundMessages.reviewReason,
    })
    .from(inboundMessages)
    .leftJoin(
      portalAccounts,
      and(
        eq(portalAccounts.id, inboundMessages.portalAccountId),
        eq(portalAccounts.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        eq(inboundMessages.workspaceId, ctx.workspaceId),
        eq(inboundMessages.reviewState, 'needs_review'),
      ),
    )
    .orderBy(desc(inboundMessages.receivedAt), desc(inboundMessages.createdAt));

  if (messageRows.length === 0) {
    return [];
  }

  const messageIds = messageRows.map((m) => m.id);
  const candidateRows = await ctx.db
    .select({
      messageId: inboundMessageMatches.messageId,
      instanceId: inboundMessageMatches.instanceId,
      confidence: inboundMessageMatches.confidence,
      matchReason: inboundMessageMatches.matchReason,
      orderStatus: benefitInstances.orderStatus,
      periodLabel: benefitInstances.periodLabel,
      overrideId: benefitInstances.overrideId,
      chosenOptionId: benefitInstances.chosenOptionId,
      cardName: cards.displayName,
      cardLast4: cards.lastDigits,
      holderName: cardHolders.name,
      vType: benefitCatalogVersions.benefitType,
      vProvider: benefitCatalogVersions.benefitProvider,
      vExact: benefitCatalogVersions.exactBenefit,
      oType: cardBenefitOverrides.benefitType,
      oProvider: cardBenefitOverrides.benefitProvider,
      oExact: cardBenefitOverrides.exactBenefit,
      optProvider: benefitOptions.provider,
      optOffer: benefitOptions.offerName,
    })
    .from(inboundMessageMatches)
    .innerJoin(
      benefitInstances,
      and(
        eq(benefitInstances.id, inboundMessageMatches.instanceId),
        eq(benefitInstances.workspaceId, ctx.workspaceId),
      ),
    )
    .innerJoin(
      cards,
      and(eq(cards.id, benefitInstances.cardId), eq(cards.workspaceId, ctx.workspaceId)),
    )
    .leftJoin(
      cardHolders,
      and(eq(cardHolders.id, cards.holderId), eq(cardHolders.workspaceId, ctx.workspaceId)),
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
    .where(
      and(
        eq(inboundMessageMatches.workspaceId, ctx.workspaceId),
        inArray(inboundMessageMatches.messageId, messageIds),
      ),
    )
    .orderBy(asc(inboundMessageMatches.createdAt));

  const candidatesByMessage = new Map<string, InboundReviewCandidateView[]>();
  for (const row of candidateRows) {
    const fromOverride = row.overrideId != null;
    const chosen = !fromOverride && row.chosenOptionId != null;
    const benefitType = (fromOverride ? row.oType : row.vType) ?? null;
    const benefitProvider = (chosen ? row.optProvider : fromOverride ? row.oProvider : row.vProvider) ?? null;
    const exactBenefit = (chosen ? row.optOffer : fromOverride ? row.oExact : row.vExact) ?? null;

    const list = candidatesByMessage.get(row.messageId) ?? [];
    list.push({
      instanceId: row.instanceId,
      confidence: row.confidence as 'high' | 'medium' | 'low',
      matchReason: row.matchReason,
      benefitLabel: benefitOptionLabel(benefitType, benefitProvider, exactBenefit),
      cardLabel: formatCardLabel({
        holderName: row.holderName,
        cardName: row.cardName,
        lastDigits: row.cardLast4,
      }),
      orderStatus: row.orderStatus,
      periodLabel: row.periodLabel,
    });
    candidatesByMessage.set(row.messageId, list);
  }

  return messageRows.map((row) => ({
    id: row.id,
    portalAccountId: row.portalAccountId,
    portalAccountLabel: row.portalAccountLabel ?? WORKSPACE_MAILBOX_LABEL,
    receivedAt: row.receivedAt.toISOString(),
    senderDomain: row.senderDomain,
    subjectRedacted: row.subjectRedacted,
    parseState: row.parseState as InboundReviewItemView['parseState'],
    parserId: row.parserId,
    extractedType: (row.extractedType as InboundReviewItemView['extractedType']) ?? null,
    reviewState: row.reviewState as InboundReviewItemView['reviewState'],
    reviewReason: row.reviewReason,
    hasExtractedData: row.extractedEncrypted != null,
    extractedSummary: buildSafeExtractedSummary(row.extractedEncrypted, row.id),
    candidates: candidatesByMessage.get(row.id) ?? [],
  }));
}

const acceptInputSchema = z
  .object({
    messageId: uuidSchema,
    instanceId: uuidSchema,
  })
  .strict();

export async function acceptInboundMatch(
  ctx: Ctx,
  input: { messageId: string; instanceId: string },
): Promise<{ applied: boolean; fieldsChanged: string[] }> {
  const { messageId, instanceId } = acceptInputSchema.parse(input);

  return ctx.db.transaction(async (tx) => {
    const [msg] = await tx
      .select()
      .from(inboundMessages)
      .where(
        and(
          eq(inboundMessages.id, messageId),
          eq(inboundMessages.workspaceId, ctx.workspaceId),
        ),
      )
      .limit(1);

    if (!msg) {
      throw new NotFoundError('Inbound message not found');
    }
    if (msg.reviewState !== 'needs_review') {
      throw new InboundEmailStateError('Inbound message is not pending review');
    }
    if (!msg.extractedEncrypted) {
      throw new InboundEmailStateError('No extracted payload available to apply');
    }

    const [instance] = await tx
      .select()
      .from(benefitInstances)
      .where(
        and(
          eq(benefitInstances.id, instanceId),
          eq(benefitInstances.workspaceId, ctx.workspaceId),
          eq(benefitInstances.archived, false),
        ),
      )
      .limit(1);

    if (!instance) {
      throw new NotFoundError('Benefit instance not found');
    }
    if (instance.orderStatus === 'Withdrawn') {
      throw new InboundEmailStateError('Cannot apply inbound email to a Withdrawn instance');
    }

    const parsed = JSON.parse(decryptCode(msg.extractedEncrypted, msg.id)) as ParsedInboundEmail;
    const now = new Date();
    const fieldsChanged: string[] = [];
    const patch: Partial<typeof benefitInstances.$inferInsert> = {
      updatedAt: now,
    };

    if (parsed.kind === 'order_confirmation') {
      if (instance.orderStatus === 'Not Ordered') {
        patch.orderStatus = 'Ordered but Coupon not received';
        fieldsChanged.push('orderStatus');
      }
      if (parsed.orderDate && instance.orderDate !== parsed.orderDate) {
        patch.orderDate = parsed.orderDate;
        fieldsChanged.push('orderDate');
      }
      if (parsed.bookingId && parsed.bookingId.trim().length > 0) {
        const trimmedBookingId = parsed.bookingId.trim();
        if (
          instance.rupayBookingId == null ||
          instance.rupayBookingId.trim().toLowerCase() !== trimmedBookingId.toLowerCase()
        ) {
          const [dup] = await tx
            .select({ id: benefitInstances.id })
            .from(benefitInstances)
            .where(
              and(
                eq(benefitInstances.workspaceId, ctx.workspaceId),
                ne(benefitInstances.id, instance.id),
                sql`lower(trim(${benefitInstances.rupayBookingId})) = lower(${trimmedBookingId})`,
              ),
            )
            .limit(1);
          if (dup) {
            throw new InboundEmailStateError(
              'Booking ID from this email is already assigned to another benefit instance',
            );
          }
          if (instance.portalAccountId == null && msg.portalAccountId == null) {
            throw new InboundEmailStateError(
              'This email is not linked to a RuPay portal account. Link the portal account on the voucher before saving a booking ID.',
            );
          }
          patch.rupayBookingId = trimmedBookingId;
          fieldsChanged.push('rupayBookingId');
        }
      }
      if (instance.portalAccountId == null && msg.portalAccountId != null) {
        patch.portalAccountId = msg.portalAccountId;
        fieldsChanged.push('portalAccountId');
      }
    } else {
      if (parsed.voucherCode && parsed.voucherCode.trim().length > 0) {
        const codePlain = parsed.voucherPin?.trim()
          ? `${parsed.voucherCode.trim()} ${parsed.voucherPin.trim()}`
          : parsed.voucherCode.trim();
        patch.codeEncrypted = encryptCode(codePlain, instance.id);
        fieldsChanged.push('codeEncrypted');
      }
      if (
        instance.orderStatus === 'Not Ordered' ||
        instance.orderStatus === 'Ordered but Coupon not received'
      ) {
        patch.orderStatus = 'Coupon Received';
        fieldsChanged.push('orderStatus');
      }
      if (parsed.expiryDate && instance.expiryDate !== parsed.expiryDate) {
        patch.expiryDate = parsed.expiryDate;
        fieldsChanged.push('expiryDate');
      }
      if (instance.portalAccountId == null && msg.portalAccountId != null) {
        patch.portalAccountId = msg.portalAccountId;
        fieldsChanged.push('portalAccountId');
      }
    }

    if (fieldsChanged.length > 0) {
      await tx
        .update(benefitInstances)
        .set(patch)
        .where(
          and(
            eq(benefitInstances.id, instance.id),
            eq(benefitInstances.workspaceId, ctx.workspaceId),
            eq(benefitInstances.archived, false),
          ),
        );
    }

    await tx
      .update(inboundMessages)
      .set({
        extractedEncrypted: null,
        reviewState: 'accepted',
        matchedInstanceId: instance.id,
        updatedAt: now,
      })
      .where(
        and(
          eq(inboundMessages.id, msg.id),
          eq(inboundMessages.workspaceId, ctx.workspaceId),
        ),
      );

    await tx
      .update(inboundMessageMatches)
      .set({ decision: 'rejected' })
      .where(
        and(
          eq(inboundMessageMatches.workspaceId, ctx.workspaceId),
          eq(inboundMessageMatches.messageId, msg.id),
          ne(inboundMessageMatches.instanceId, instance.id),
        ),
      );

    await tx
      .insert(inboundMessageMatches)
      .values({
        workspaceId: ctx.workspaceId,
        messageId: msg.id,
        instanceId: instance.id,
        confidence: 'medium',
        matchReason: 'manual_selection',
        decision: 'accepted',
        fieldsChanged,
        appliedAt: now,
      })
      .onConflictDoUpdate({
        target: [inboundMessageMatches.messageId, inboundMessageMatches.instanceId],
        set: {
          decision: 'accepted',
          fieldsChanged,
          appliedAt: now,
        },
      });

    return { applied: true, fieldsChanged };
  });
}

const rejectInputSchema = z
  .object({
    messageId: uuidSchema,
  })
  .strict();

export async function rejectInboundMessage(
  ctx: Ctx,
  input: { messageId: string },
): Promise<{ rejected: boolean }> {
  const { messageId } = rejectInputSchema.parse(input);

  return ctx.db.transaction(async (tx) => {
    const [msg] = await tx
      .select({ id: inboundMessages.id })
      .from(inboundMessages)
      .where(
        and(
          eq(inboundMessages.id, messageId),
          eq(inboundMessages.workspaceId, ctx.workspaceId),
        ),
      )
      .limit(1);

    if (!msg) {
      throw new NotFoundError('Inbound message not found');
    }

    await tx
      .update(inboundMessages)
      .set({
        extractedEncrypted: null,
        reviewState: 'rejected',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inboundMessages.id, msg.id),
          eq(inboundMessages.workspaceId, ctx.workspaceId),
        ),
      );

    await tx
      .update(inboundMessageMatches)
      .set({ decision: 'rejected' })
      .where(
        and(
          eq(inboundMessageMatches.workspaceId, ctx.workspaceId),
          eq(inboundMessageMatches.messageId, msg.id),
        ),
      );

    return { rejected: true };
  });
}

// ── Retention Cleanup ───────────────────────────────────────────────────────

export async function purgeExpiredInboundPayloads(
  db: Database,
  now: Date = new Date(),
): Promise<{ purgedCount: number }> {
  const purged = await db
    .update(inboundMessages)
    .set({
      extractedEncrypted: null,
      updatedAt: now,
    })
    .where(
      and(
        isNotNull(inboundMessages.extractedEncrypted),
        lt(inboundMessages.retentionExpiresAt, now),
      ),
    )
    .returning({ id: inboundMessages.id });

  return { purgedCount: purged.length };
}
