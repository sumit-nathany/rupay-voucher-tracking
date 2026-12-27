/**
 * Minimal client for the unofficial Woohoo wallet GraphQL API.
 * See docs/woohoo-wallet-api.md for observed request/response shapes.
 *
 * Security: never log authorization tokens, x-auth-token, x-user-email,
 * card numbers, or PINs. Error messages must never echo secrets.
 */

export const WOOHOO_WALLET_GRAPHQL_URL = 'https://wallet.woohoo.in/api/v1/graphql';
const WOOHOO_TIMEOUT_MS = 8_000;

function buildTimeoutSignal(callerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(WOOHOO_TIMEOUT_MS);
  return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
}

export interface WoohooSession {
  /** JWT token (with or without leading "Bearer "). */
  authorization: string;
  /** Value of the `x-auth-token` header. */
  xAuthToken: string;
  /** Value of the `x-user-email` header (phone number or email). */
  xUserEmail: string;
}

export interface WoohooBrandCard {
  cardId: string;
  cardNumber: string;
  /** Current remaining balance as a number (NaN-safe fallback null). */
  remainingBalance: number | null;
  /** Initial activated amount as a number (NaN-safe fallback null). */
  initialAmount: number | null;
  /** Raw UTC ISO expiry timestamp from Woohoo. */
  expiryIso: string | null;
  /** Expiry converted to `YYYY-MM-DD` in `Asia/Kolkata`. */
  expiryDateIst: string | null;
  balanceUpdatedOn: string | null;
  brandCode: string | null;
  brandName: string | null;
  status: string | null;
  cardStatus: string | null;
}

export interface WoohooClientOptions {
  fetchFn?: typeof fetch;
  pageSize?: number;
  maxPages?: number;
  signal?: AbortSignal;
}

interface RawWalletCard {
  cardId?: unknown;
  cardNumber?: unknown;
  amount?: unknown;
  cardActivatedAmount?: unknown;
  expiry?: unknown;
  balanceUpdatedOn?: unknown;
  status?: unknown;
  cardStatus?: unknown;
  paymentGroup?: {
    code?: unknown;
    name?: unknown;
  } | null;
}

interface GetWalletPaymentCardsResponse {
  data?: {
    getWalletPaymentCards?: {
      status?: boolean;
      err?: unknown;
      code?: unknown;
      message?: unknown;
      data?: {
        cards?: RawWalletCard[];
        totalNoOfCards?: number;
      } | null;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

const GET_WALLET_PAYMENT_CARDS_QUERY = `query getWalletPaymentCards($limit: Int!, $offset: Int!, $cardsOf: [String!]!, $paymentMethod: String!) { getWalletPaymentCards(limit: $limit, offset: $offset, cardsOf: $cardsOf, paymentMethod: $paymentMethod) { data status err code message } }`;
const ADD_CARD_TO_WALLET_MUTATION = `mutation AddCard($cardNumber: String!, $cardPin: String!) { addCardToWallet(cardNumber: $cardNumber, cardPin: $cardPin) { message card } }`;

interface AddCardToWalletResponse {
  data?: {
    addCardToWallet?: {
      message?: unknown;
      card?: Record<string, unknown> | null;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

export interface AddCardToWalletResult {
  ok: boolean;
  message: string | null;
  card: Record<string, unknown> | null;
}

/**
 * Splits a decrypted voucher string into `{ number, pin }` only when it is
 * exactly two whitespace-separated tokens and the second token is a 4–6 digit
 * numeric PIN (e.g. 6 digits for most brands, 4 digits for Decathlon).
 */
export function parseCodeAndPin(plaintext: string): { number: string; pin: string } | null {
  const parts = plaintext.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const [number, pin] = parts;
  if (!number || !pin || !/^\d{4,6}$/.test(pin)) return null;
  return { number, pin };
}

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Converts a UTC ISO timestamp (e.g. `2027-12-06T20:00:00+00:00`) to a
 * calendar date string (`YYYY-MM-DD`) in `Asia/Kolkata`.
 */
export function isoToIstDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return IST_DATE_FORMATTER.format(d);
}

/** Masks all but the last 4 digits of a card number for safe display. */
export function maskCardNumber(cardNumber: string): string {
  const trimmed = cardNumber.trim();
  if (trimmed.length <= 4) return trimmed;
  return `${'•'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

function toFiniteNumber(val: unknown): number | null {
  if (val == null || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function toNonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildHeaders(session: WoohooSession): Record<string, string> {
  const auth = session.authorization.trim();
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth : `Bearer ${auth}`;
  return {
    accept: '*/*',
    'content-type': 'application/json',
    origin: 'https://www.woohoo.in',
    authorization: bearer,
    'x-auth-token': session.xAuthToken.trim(),
    'x-user-email': session.xUserEmail.trim(),
  };
}

function normalizeCard(raw: RawWalletCard): WoohooBrandCard | null {
  const cardNumber = toNonEmptyString(raw.cardNumber);
  const cardId = toNonEmptyString(raw.cardId);
  if (!cardNumber || !cardId) return null;

  const expiryIso = toNonEmptyString(raw.expiry);
  return {
    cardId,
    cardNumber,
    remainingBalance: toFiniteNumber(raw.amount),
    initialAmount: toFiniteNumber(raw.cardActivatedAmount),
    expiryIso,
    expiryDateIst: isoToIstDate(expiryIso),
    balanceUpdatedOn: toNonEmptyString(raw.balanceUpdatedOn),
    brandCode: toNonEmptyString(raw.paymentGroup?.code),
    brandName: toNonEmptyString(raw.paymentGroup?.name),
    status: toNonEmptyString(raw.status),
    cardStatus: toNonEmptyString(raw.cardStatus),
  };
}

/**
 * Fetches all active brand gift cards from the Woohoo wallet, paginating
 * until `totalNoOfCards` is reached.
 */
export async function fetchAllWoohooBrandCards(
  session: WoohooSession,
  opts: WoohooClientOptions = {},
): Promise<WoohooBrandCard[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const pageSize = Math.max(1, Math.min(opts.pageSize ?? 100, 100));
  const maxPages = Math.max(1, opts.maxPages ?? 50);

  const headers = buildHeaders(session);
  const cards: WoohooBrandCard[] = [];
  let offset = 0;

  for (let page = 0; page < maxPages; page++) {
    const res = await fetchFn(WOOHOO_WALLET_GRAPHQL_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query: GET_WALLET_PAYMENT_CARDS_QUERY,
        variables: {
          limit: pageSize,
          offset,
          cardsOf: ['ACTIVE'],
          paymentMethod: 'brand_cards',
        },
      }),
      signal: buildTimeoutSignal(opts.signal),
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Woohoo session rejected (HTTP ${res.status}). Tokens expire after ~24h; refresh them from a logged-in browser session.`,
      );
    }
    if (!res.ok) {
      throw new Error(`Woohoo API request failed (HTTP ${res.status})`);
    }

    const json = (await res.json()) as GetWalletPaymentCardsResponse;
    if (json.errors?.length) {
      const msg = json.errors[0]?.message ?? 'GraphQL error';
      throw new Error(`Woohoo GraphQL error: ${msg}`);
    }

    const payload = json.data?.getWalletPaymentCards;
    if (!payload || payload.status === false) {
      const msg =
        toNonEmptyString(payload?.message) ??
        (payload?.code != null ? `code ${String(payload.code)}` : 'unsuccessful response');
      throw new Error(`Woohoo wallet query failed: ${msg}`);
    }

    const pageCards = payload.data?.cards ?? [];
    for (const raw of pageCards) {
      const normalized = normalizeCard(raw);
      if (normalized) cards.push(normalized);
    }

    const total = payload.data?.totalNoOfCards;
    offset += pageCards.length;
    if (pageCards.length === 0) break;
    if (typeof total === 'number' && offset >= total) break;
    if (pageCards.length < pageSize) break;
  }

  return cards;
}

/**
 * Registers a gift card (`cardNumber` + 6-digit `cardPin`) in the logged-in
 * Woohoo wallet. Note: adding a card binds it to that Woohoo account.
 */
export async function addCardToWoohooWallet(
  session: WoohooSession,
  cardNumber: string,
  cardPin: string,
  opts: Pick<WoohooClientOptions, 'fetchFn' | 'signal'> = {},
): Promise<AddCardToWalletResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const res = await fetchFn(WOOHOO_WALLET_GRAPHQL_URL, {
    method: 'POST',
    headers: buildHeaders(session),
    body: JSON.stringify({
      query: ADD_CARD_TO_WALLET_MUTATION,
      variables: {
        cardNumber: cardNumber.trim(),
        cardPin: cardPin.trim(),
      },
    }),
    signal: buildTimeoutSignal(opts.signal),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `Woohoo session rejected (HTTP ${res.status}). Tokens expire after ~24h; refresh them from a logged-in browser session.`,
    );
  }
  if (!res.ok) {
    return {
      ok: false,
      message: `HTTP ${res.status}`,
      card: null,
    };
  }

  const json = (await res.json()) as AddCardToWalletResponse;
  if (json.errors?.length) {
    return {
      ok: false,
      message: json.errors[0]?.message ?? 'GraphQL error',
      card: null,
    };
  }

  const payload = json.data?.addCardToWallet;
  if (!payload) {
    return { ok: false, message: 'Empty response from addCardToWallet', card: null };
  }

  const message = toNonEmptyString(payload.message);
  const card = payload.card && typeof payload.card === 'object' ? payload.card : null;
  return {
    ok: card !== null,
    message,
    card,
  };
}
