export interface ParsedInboundEmail {
  parserId: string;
  parserVersion: string;
  kind: 'order_confirmation' | 'voucher_delivery';
  bookingId?: string;
  merchant?: string;
  voucherCode?: string;
  voucherPin?: string;
  cardLast4?: string;
  orderDate?: string; // YYYY-MM-DD
  expiryDate?: string; // YYYY-MM-DD
  cashValue?: number;
}

export interface NormalizeEmailTextInput {
  text?: string | null;
  html?: string | null;
  subject?: string | null;
  maxLength?: number;
}

export interface InboundEmailInput {
  senderDomain: string | null;
  subject: string;
  text: string;
}

export interface DeterministicEmailParser {
  id: string;
  version: string;
  senderDomains?: readonly string[];
  parse(input: InboundEmailInput): ParsedInboundEmail | null;
}

export interface SecretVerificationResult {
  ok: boolean;
  unverifiedFields: string[];
}

const DEFAULT_MAX_TEXT_LENGTH = 12000;

function decodeCommonHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&ndash;|&#8211;/gi, '–')
    .replace(/&mdash;|&#8212;/gi, '—')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function decodeQuotedPrintableIfNeeded(input: string): string {
  // Only decode when quoted-printable soft line breaks or `=3D` (encoded `=`) are present,
  // avoiding accidental modification of ordinary URLs or voucher codes.
  if (!/=\r?\n/.test(input) && !/=3D/i.test(input)) {
    return input;
  }
  const unfolded = input.replace(/=\r?\n/g, '');
  return unfolded.replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

function htmlToPlainText(html: string): string {
  const withoutHiddenBlocks = html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const withLineBreaks = withoutHiddenBlocks
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(?:p|tr|div|li)>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, ' ');

  const withoutTags = withLineBreaks.replace(/<[^>]+>/g, '');
  return decodeCommonHtmlEntities(withoutTags);
}

function collapseWhitespace(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeEmailText(input: NormalizeEmailTextInput): string {
  const maxLength =
    typeof input.maxLength === 'number' && Number.isFinite(input.maxLength) && input.maxLength >= 0
      ? Math.floor(input.maxLength)
      : DEFAULT_MAX_TEXT_LENGTH;

  let raw = '';
  if (typeof input.text === 'string' && input.text.trim().length > 0) {
    raw = decodeQuotedPrintableIfNeeded(input.text);
  } else if (typeof input.html === 'string' && input.html.trim().length > 0) {
    raw = htmlToPlainText(decodeQuotedPrintableIfNeeded(input.html));
  }

  let normalized = collapseWhitespace(raw);
  if (!normalized && typeof input.subject === 'string' && input.subject.trim().length > 0) {
    normalized = collapseWhitespace(input.subject);
  }

  if (normalized.length <= maxLength) {
    return normalized;
  }
  return normalized.slice(0, maxLength).trim();
}

const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export function extractSenderDomain(fromHeader: string | null | undefined): string | null {
  if (typeof fromHeader !== 'string') return null;
  const trimmed = fromHeader.trim();
  if (!trimmed) return null;

  // Prefer address inside angle brackets (display names can contain '@' or quotes).
  const angleMatch = trimmed.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  const candidate = angleMatch
    ? angleMatch[1]
    : (trimmed.match(/[^\s<>@,;"']+@[^\s<>@,;"']+/)?.[0] ?? null);

  if (!candidate) return null;
  const atIndex = candidate.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === candidate.length - 1) return null;

  const domain = candidate
    .slice(atIndex + 1)
    .replace(/[.,;:]+$/, '')
    .toLowerCase();

  if (!DOMAIN_PATTERN.test(domain)) return null;
  return domain;
}

function collapseInlineWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isSecretPresentVerbatim(
  value: string,
  normalizedText: string,
  collapsedText: string,
  caseInsensitive: boolean,
): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;

  if (caseInsensitive) {
    const target = collapseInlineWhitespace(trimmed).toLowerCase();
    return (
      normalizedText.toLowerCase().includes(trimmed.toLowerCase()) ||
      collapsedText.toLowerCase().includes(target)
    );
  }

  const collapsedValue = collapseInlineWhitespace(value);
  if (!collapsedValue) return false;
  return normalizedText.includes(value) || collapsedText.includes(collapsedValue);
}

export function verifyParsedSecretsVerbatim(
  parsed: ParsedInboundEmail,
  normalizedText: string,
): SecretVerificationResult {
  const unverifiedFields: string[] = [];
  const collapsedText = collapseInlineWhitespace(normalizedText);

  if (
    parsed.bookingId !== undefined &&
    !isSecretPresentVerbatim(parsed.bookingId, normalizedText, collapsedText, true)
  ) {
    unverifiedFields.push('bookingId');
  }

  if (
    parsed.voucherCode !== undefined &&
    !isSecretPresentVerbatim(parsed.voucherCode, normalizedText, collapsedText, false)
  ) {
    unverifiedFields.push('voucherCode');
  }

  if (
    parsed.voucherPin !== undefined &&
    !isSecretPresentVerbatim(parsed.voucherPin, normalizedText, collapsedText, false)
  ) {
    unverifiedFields.push('voucherPin');
  }

  return {
    ok: unverifiedFields.length === 0,
    unverifiedFields,
  };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const BOOKING_ID_LABELED_PATTERN = /Booking\s+ID\s*:\s*(RUP[A-Z]*-[A-Z0-9-]+)/i;
const BOOKING_ID_TOKEN_PATTERN = /\b(RUP[A-Z]*-[A-Z0-9-]+)\b/i;

const LABEL_BOUNDARY_PATTERN =
  /^(?:benefit|reference\s+id|booking\s+id|coupon\s+code|voucher\s+code|valid\s+(?:till|until)|date\s+of\s+issue|service(?:\s+provider)?|(?:voucher\s+|coupon\s+)?pin)\b\s*:?/i;

const INLINE_TRAILING_LABEL_PATTERN =
  /\s+(?:valid\s+(?:till|until)|date\s+of\s+issue|service\s+provider|service|coupon\s+code|voucher\s+code|reference\s+id|booking\s+id|(?:voucher\s+|coupon\s+)?pin)\b(?:\s*:|\s|$)/i;

const COUPON_PLACEHOLDER_PATTERN =
  /^(?:processing|pending|n\/?a|na|none|null|nil|blank|not\s+generated|not\s+available|awaiting|in\s+progress|tbd|to\s+be\s+(?:generated|sent|shared)|coming\s+soon|-+|—+|–+|\.+|\*+)$/i;

const COUPON_PLACEHOLDER_PREFIX_PATTERN =
  /^(?:processing|pending|not\s+generated|not\s+available|n\/?a|blank|will\s+be\s+(?:sent|shared|delivered))\b/i;

function isAllowedRuPaySelectSender(senderDomain: string | null): boolean {
  if (senderDomain === null) return true;
  const normalized = senderDomain.trim().toLowerCase();
  if (!normalized) return true;
  return normalized === 'truztee.com' || normalized.endsWith('.truztee.com');
}

function hasForwardedRuPaySelectSender(text: string): boolean {
  return /(?:^|\n)(?:\s*>)*\s*from\s*:[^\n]*@(?:[a-z0-9-]+\.)*truztee\.com\b/i.test(text);
}

function isRuPaySelectEmail(input: InboundEmailInput): boolean {
  return isAllowedRuPaySelectSender(input.senderDomain) || hasForwardedRuPaySelectSender(input.text);
}

function parseDayMonthYearDate(raw: string): string | undefined {
  const match = raw.match(/\b(\d{1,2})[\s-]+([A-Za-z]{3,9}),?[\s-]+(\d{4})\b/);
  if (!match) return undefined;

  const day = Number.parseInt(match[1], 10);
  const monthIndex = MONTH_INDEX[match[2].toLowerCase()];
  const year = Number.parseInt(match[3], 10);

  if (monthIndex === undefined || !Number.isInteger(day) || !Number.isInteger(year)) {
    return undefined;
  }
  if (year < 1900 || year > 2100 || day < 1 || day > 31) {
    return undefined;
  }

  const utc = new Date(Date.UTC(year, monthIndex, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== monthIndex ||
    utc.getUTCDate() !== day
  ) {
    return undefined;
  }

  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function findNextNonEmptyLine(
  lines: readonly string[],
  startIndex: number,
  maxExclusiveIndex: number = lines.length,
): string | undefined {
  for (let i = startIndex; i < maxExclusiveIndex; i += 1) {
    if (lines[i].length > 0) {
      return lines[i];
    }
  }
  return undefined;
}

function stripTrailingFieldLabels(raw: string): string {
  const match = INLINE_TRAILING_LABEL_PATTERN.exec(raw);
  if (!match) return raw.trim();
  return raw.slice(0, match.index).trim();
}

function isPlaceholderValue(raw: string | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('(')) return true;
  if (COUPON_PLACEHOLDER_PATTERN.test(trimmed)) return true;
  if (COUPON_PLACEHOLDER_PREFIX_PATTERN.test(trimmed)) return true;
  return false;
}

function splitBenefitMerchant(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Reject forwarded email headers (e.g., "To: <user@example.com>") or email addresses.
  if (/^(?:from|to|cc|bcc|subject|date|reply-to)\s*:/i.test(trimmed) || trimmed.includes('@')) {
    return undefined;
  }
  const left = trimmed.split(/\s*[–—]\s*|\s+-\s+/)[0]?.trim();
  return left || undefined;
}

function extractSubjectMerchant(subject: string): string | undefined {
  const match = subject.match(/\bfor\s+(.+?)(?:\s+(?:Benefit|Voucher))?\s*$/i);
  if (!match) return undefined;
  return splitBenefitMerchant(match[1]);
}

function extractValidTillDate(lines: readonly string[]): string | undefined {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inline = line.match(/\bvalid\s+(?:till|until)\s*:?\s*(.+)$/i);
    if (inline) {
      const parsed = parseDayMonthYearDate(inline[1]);
      if (parsed) return parsed;
    }
    if (/^valid\s+(?:till|until)\s*:?$/i.test(line)) {
      const next = findNextNonEmptyLine(lines, i + 1);
      if (next) {
        const parsed = parseDayMonthYearDate(next);
        if (parsed) return parsed;
      }
    }
  }
  return undefined;
}

function extractDateOfIssue(lines: readonly string[]): string | undefined {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inline = line.match(/\bdate\s+of\s+issue\s*:?\s*(.+)$/i);
    if (inline) {
      const parsed = parseDayMonthYearDate(inline[1]);
      if (parsed) return parsed;
    }
    if (/^date\s+of\s+issue\s*:?$/i.test(line)) {
      const next = findNextNonEmptyLine(lines, i + 1);
      if (next) {
        const parsed = parseDayMonthYearDate(next);
        if (parsed) return parsed;
      }
    }
  }
  return undefined;
}

function extractVoucherPin(lines: readonly string[]): string | undefined {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    const colonMatch = line.match(/\b(?:(?:voucher|coupon)\s+)?pin\s*:\s*(.+)$/i);
    if (colonMatch) {
      const candidate = stripTrailingFieldLabels(colonMatch[1]);
      if (!isPlaceholderValue(candidate) && !LABEL_BOUNDARY_PATTERN.test(candidate)) {
        const token = candidate.split(/\s+/)[0];
        if (token && /^[A-Za-z0-9-]+$/.test(token)) {
          return token;
        }
      }
    }

    if (/^(?:(?:voucher|coupon)\s+)?pin\s*:?$/i.test(line)) {
      const next = findNextNonEmptyLine(lines, i + 1);
      if (
        next &&
        !LABEL_BOUNDARY_PATTERN.test(next) &&
        !isPlaceholderValue(next) &&
        /^[A-Za-z0-9-]+$/.test(next)
      ) {
        return next;
      }
    }

    const spaceMatch = line.match(/^(?:(?:voucher|coupon)\s+)?pin\s+([A-Za-z0-9-]+)$/i);
    if (
      spaceMatch &&
      !isPlaceholderValue(spaceMatch[1]) &&
      !/^(?:is|are|code|number|required|details?)$/i.test(spaceMatch[1])
    ) {
      return spaceMatch[1];
    }
  }

  return undefined;
}

function extractColonFieldValue(
  lines: readonly string[],
  labelRegex: RegExp,
): string | undefined {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const match = line.match(labelRegex);
    if (!match) continue;

    const inline = stripTrailingFieldLabels(match[1] ?? '');
    if (inline) {
      return inline;
    }

    const next = findNextNonEmptyLine(lines, i + 1);
    if (next && !LABEL_BOUNDARY_PATTERN.test(next)) {
      return stripTrailingFieldLabels(next);
    }

    return undefined;
  }

  return undefined;
}

function findV2ReferenceSection(
  lines: readonly string[],
): { index: number; rawValue?: string } | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (/^reference\s+id\s*:?$/i.test(line)) {
      const next = findNextNonEmptyLine(lines, i + 1);
      const rawValue =
        next && !LABEL_BOUNDARY_PATTERN.test(next) ? stripTrailingFieldLabels(next) : undefined;
      return { index: i, rawValue };
    }

    const colonMatch = line.match(/^reference\s+id\s*:\s*(.*)$/i);
    if (colonMatch) {
      const inline = stripTrailingFieldLabels(colonMatch[1]);
      if (inline) {
        return { index: i, rawValue: inline };
      }
      const next = findNextNonEmptyLine(lines, i + 1);
      const rawValue =
        next && !LABEL_BOUNDARY_PATTERN.test(next) ? stripTrailingFieldLabels(next) : undefined;
      return { index: i, rawValue };
    }

    const spaceMatch = line.match(/^reference\s+id\s+(RUP[A-Z]*-[A-Z0-9-]+)\b/i);
    if (spaceMatch) {
      return { index: i, rawValue: spaceMatch[1] };
    }
  }

  return null;
}

function findV2BenefitSection(
  lines: readonly string[],
  refLineIndex: number,
): { index: number; rawValue?: string } | null {
  for (let i = 0; i < refLineIndex; i += 1) {
    const line = lines[i];

    if (/^benefit\s*:?$/i.test(line)) {
      const next = findNextNonEmptyLine(lines, i + 1, refLineIndex);
      const rawValue =
        next && !LABEL_BOUNDARY_PATTERN.test(next) ? stripTrailingFieldLabels(next) : undefined;
      return { index: i, rawValue };
    }

    const colonMatch = line.match(/^benefit\s*:\s*(.+)$/i);
    if (colonMatch) {
      return { index: i, rawValue: stripTrailingFieldLabels(colonMatch[1]) };
    }

    const spaceMatch = line.match(/^benefit\s+(.+)$/i);
    if (
      spaceMatch &&
      refLineIndex - i <= 4 &&
      !/^(?:from|of|to|is|are|for|with|details?)\b/i.test(spaceMatch[1].trim())
    ) {
      return { index: i, rawValue: stripTrailingFieldLabels(spaceMatch[1]) };
    }
  }

  return null;
}

function findV2CouponSection(
  lines: readonly string[],
  refLineIndex: number,
): { index: number; rawValue?: string } | null {
  // Pass 1: explicit standalone/colon Coupon Code label at or after Reference ID.
  for (let i = refLineIndex; i < lines.length; i += 1) {
    const line = lines[i];

    if (/^coupon\s+code\s*:?$/i.test(line)) {
      const next = findNextNonEmptyLine(lines, i + 1);
      const rawValue =
        next && !LABEL_BOUNDARY_PATTERN.test(next) ? stripTrailingFieldLabels(next) : undefined;
      return { index: i, rawValue };
    }

    const colonMatch = line.match(/\bcoupon\s+code\s*:\s*(.*)$/i);
    if (colonMatch) {
      const inline = stripTrailingFieldLabels(colonMatch[1]);
      if (inline) {
        return { index: i, rawValue: inline };
      }
      const next = findNextNonEmptyLine(lines, i + 1);
      const rawValue =
        next && !LABEL_BOUNDARY_PATTERN.test(next) ? stripTrailingFieldLabels(next) : undefined;
      return { index: i, rawValue };
    }
  }

  // Pass 2: two-column table format (`<td>Coupon Code</td><td>VALUE</td>`) near Reference ID.
  for (let i = refLineIndex; i < Math.min(lines.length, refLineIndex + 5); i += 1) {
    const spaceMatch = lines[i].match(/^coupon\s+code\s+(.+)$/i);
    if (
      spaceMatch &&
      !/^(?:is|can|will|should|must|may|cannot|has|valid)\b/i.test(spaceMatch[1].trim())
    ) {
      return { index: i, rawValue: stripTrailingFieldLabels(spaceMatch[1]) };
    }
  }

  return null;
}

const RUPAY_SELECT_V2_PARSER: DeterministicEmailParser = {
  id: 'rupay-select-v2',
  version: '1',
  parse(input) {
    if (!isRuPaySelectEmail(input)) {
      return null;
    }

    const lines = input.text.split('\n').map((line) => line.replace(/^(?:>\s*)+/, '').trim());
    const refSection = findV2ReferenceSection(lines);
    if (!refSection) {
      return null;
    }

    const benefitSection = findV2BenefitSection(lines, refSection.index);
    if (!benefitSection) {
      return null;
    }

    const couponSection = findV2CouponSection(lines, refSection.index);
    if (!couponSection) {
      return null;
    }

    const rawRef =
      refSection.rawValue && !isPlaceholderValue(refSection.rawValue)
        ? refSection.rawValue.split(/\s+/)[0]
        : undefined;
    const bookingId = rawRef ?? input.subject.match(BOOKING_ID_LABELED_PATTERN)?.[1];

    const merchant =
      splitBenefitMerchant(benefitSection.rawValue) ?? extractSubjectMerchant(input.subject);

    const voucherCode = !isPlaceholderValue(couponSection.rawValue)
      ? couponSection.rawValue?.trim()
      : undefined;

    const voucherPin = voucherCode ? extractVoucherPin(lines) : undefined;
    const expiryDate = extractValidTillDate(lines);
    const orderDate = extractDateOfIssue(lines);

    const parsed: ParsedInboundEmail = {
      parserId: 'rupay-select-v2',
      parserVersion: '1',
      kind: voucherCode ? 'voucher_delivery' : 'order_confirmation',
    };

    if (bookingId) parsed.bookingId = bookingId;
    if (merchant) parsed.merchant = merchant;
    if (voucherCode) parsed.voucherCode = voucherCode;
    if (voucherPin) parsed.voucherPin = voucherPin;
    if (orderDate) parsed.orderDate = orderDate;
    if (expiryDate) parsed.expiryDate = expiryDate;

    return parsed;
  },
};

const RUPAY_SELECT_LEGACY_V1_PARSER: DeterministicEmailParser = {
  id: 'rupay-select-legacy-v1',
  version: '1',
  parse(input) {
    if (!isRuPaySelectEmail(input)) {
      return null;
    }

    const text = input.text;
    if (!/\bcoupon\s+code\s*:/i.test(text)) {
      return null;
    }
    if (!/\b(?:service\s+provider|date\s+of\s+issue)\s*:/i.test(text)) {
      return null;
    }

    const bookingId =
      text.match(BOOKING_ID_LABELED_PATTERN)?.[1] ??
      input.subject.match(BOOKING_ID_LABELED_PATTERN)?.[1] ??
      text.match(BOOKING_ID_TOKEN_PATTERN)?.[1] ??
      input.subject.match(BOOKING_ID_TOKEN_PATTERN)?.[1];

    if (!bookingId) {
      return null;
    }

    const lines = text.split('\n').map((line) => line.replace(/^(?:>\s*)+/, '').trim());

    const rawCoupon = extractColonFieldValue(lines, /\bcoupon\s+code\s*:\s*(.*)$/i);
    const voucherCode = !isPlaceholderValue(rawCoupon) ? rawCoupon?.trim() : undefined;

    const rawProvider = extractColonFieldValue(lines, /\bservice\s+provider\s*:\s*(.*)$/i);
    const merchant =
      (rawProvider && !isPlaceholderValue(rawProvider) ? rawProvider.trim() : undefined) ??
      extractSubjectMerchant(input.subject);

    const orderDate = extractDateOfIssue(lines);
    const expiryDate = extractValidTillDate(lines);
    const voucherPin = voucherCode ? extractVoucherPin(lines) : undefined;

    const parsed: ParsedInboundEmail = {
      parserId: 'rupay-select-legacy-v1',
      parserVersion: '1',
      kind: voucherCode ? 'voucher_delivery' : 'order_confirmation',
      bookingId,
    };

    if (merchant) parsed.merchant = merchant;
    if (voucherCode) parsed.voucherCode = voucherCode;
    if (voucherPin) parsed.voucherPin = voucherPin;
    if (orderDate) parsed.orderDate = orderDate;
    if (expiryDate) parsed.expiryDate = expiryDate;

    return parsed;
  },
};

/**
 * Sample-backed deterministic parser allow-list.
 * Evaluated in order; newer layouts precede legacy layouts.
 */
export const DETERMINISTIC_PARSERS: readonly DeterministicEmailParser[] = [
  RUPAY_SELECT_V2_PARSER,
  RUPAY_SELECT_LEGACY_V1_PARSER,
];

export function parseWithRegistry(
  input: InboundEmailInput,
  parsers: readonly DeterministicEmailParser[],
): ParsedInboundEmail | null {
  const senderDomain = input.senderDomain?.toLowerCase() ?? null;

  for (const parser of parsers) {
    if (parser.senderDomains && parser.senderDomains.length > 0) {
      if (
        !senderDomain ||
        !parser.senderDomains.some((allowed) => allowed.toLowerCase() === senderDomain)
      ) {
        continue;
      }
    }

    try {
      const parsed = parser.parse(input);
      if (parsed) return parsed;
    } catch {
      // Isolate individual parser failures so later parsers can still run and callers receive null on no match.
      continue;
    }
  }

  return null;
}

export function runDeterministicParsers(input: InboundEmailInput): ParsedInboundEmail | null {
  return parseWithRegistry(input, DETERMINISTIC_PARSERS);
}
