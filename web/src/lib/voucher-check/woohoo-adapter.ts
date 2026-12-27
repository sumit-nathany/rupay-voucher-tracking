import {
  addCardToWoohooWallet,
  fetchAllWoohooBrandCards,
  parseCodeAndPin,
  type WoohooBrandCard,
  type WoohooSession,
} from '@/lib/woohoo-client';
import type {
  VoucherCheckAdapter,
  VoucherCheckContext,
  VoucherCheckInput,
  VoucherCheckResult,
} from './types';

function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('HTTP 401') || msg.includes('HTTP 403') || msg.toLowerCase().includes('session rejected');
}

function normalizeWoohooCardResult(card: WoohooBrandCard, checkedAt: string, note?: string): VoucherCheckResult {
  const status =
    card.remainingBalance === 0
      ? 'used'
      : card.status?.toLowerCase() === 'expired'
        ? 'expired'
        : 'active';

  return {
    source: 'woohoo',
    status,
    expiryDateIst: card.expiryDateIst,
    remainingBalance: card.remainingBalance,
    initialAmount: card.initialAmount,
    checkedAt,
    ...(note ? { note } : {}),
  };
}

function extractNumberAndPin(input: VoucherCheckInput): { number: string; pin: string } | null {
  const code = input.code.trim();
  const explicitPin = input.pin?.trim();
  if (explicitPin && /^\d{4,6}$/.test(explicitPin) && code) {
    return { number: code, pin: explicitPin };
  }
  return parseCodeAndPin(code);
}

/**
 * Checks voucher details against the Woohoo wallet GraphQL API.
 * Only supports vouchers with a 4–6 digit numeric PIN.
 */
export function createWoohooAdapter(): VoucherCheckAdapter {
  return {
    provider: 'woohoo',
    sideEffect: 'read_only',

    canHandle(input: VoucherCheckInput): boolean {
      if (input.providerHint && input.providerHint !== 'woohoo') return false;
      return extractNumberAndPin(input) !== null;
    },

    async check(input: VoucherCheckInput, context: VoucherCheckContext): Promise<VoucherCheckResult> {
      const checkedAt = (context.now ?? new Date()).toISOString();
      const parsed = extractNumberAndPin(input);
      if (!parsed) {
        return {
          source: 'woohoo',
          status: 'unsupported',
          expiryDateIst: null,
          remainingBalance: null,
          initialAmount: null,
          checkedAt,
          note: 'No 4–6 digit numeric PIN (not eligible for Woohoo wallet).',
        };
      }

      const session: WoohooSession | undefined = context.woohooSession;
      if (!session) {
        return {
          source: 'woohoo',
          status: 'auth_required',
          expiryDateIst: null,
          remainingBalance: null,
          initialAmount: null,
          checkedAt,
          note: 'Woohoo session required.',
        };
      }

      try {
        const cards = await fetchAllWoohooBrandCards(session, { fetchFn: context.fetchFn });
        const existing = cards.find((c) => c.cardNumber.trim() === parsed.number);
        if (existing) {
          return normalizeWoohooCardResult(existing, checkedAt, 'Matched existing card in Woohoo wallet.');
        }

        if (!input.allowAccountBind) {
          return {
            source: 'woohoo',
            status: 'not_found',
            expiryDateIst: null,
            remainingBalance: null,
            initialAmount: null,
            checkedAt,
            note: 'Card is not yet in your Woohoo wallet.',
          };
        }

        const addRes = await addCardToWoohooWallet(session, parsed.number, parsed.pin, {
          fetchFn: context.fetchFn,
        });
        if (!addRes.ok) {
          return {
            source: 'woohoo',
            status: 'error',
            expiryDateIst: null,
            remainingBalance: null,
            initialAmount: null,
            checkedAt,
            note: addRes.message ?? 'Rejected by Woohoo wallet.',
          };
        }

        const refreshed = await fetchAllWoohooBrandCards(session, { fetchFn: context.fetchFn });
        const addedCard = refreshed.find((c) => c.cardNumber.trim() === parsed.number);
        if (!addedCard) {
          return {
            source: 'woohoo',
            status: 'not_found',
            expiryDateIst: null,
            remainingBalance: null,
            initialAmount: null,
            checkedAt,
            note: 'Added to Woohoo wallet, but expiry was not returned on refresh.',
          };
        }

        return normalizeWoohooCardResult(addedCard, checkedAt, 'Added to Woohoo wallet and fetched expiry.');
      } catch (err) {
        if (isAuthError(err)) {
          return {
            source: 'woohoo',
            status: 'auth_required',
            expiryDateIst: null,
            remainingBalance: null,
            initialAmount: null,
            checkedAt,
            note: 'Woohoo session expired or rejected (HTTP 401/403). Refresh session tokens.',
          };
        }
        return {
          source: 'woohoo',
          status: 'error',
          expiryDateIst: null,
          remainingBalance: null,
          initialAmount: null,
          checkedAt,
          note: err instanceof Error ? err.message : 'Woohoo lookup failed.',
        };
      }
    },
  };
}

/**
 * Parses a pasted DevTools "Copy as cURL" snippet (or raw headers) into a
 * `WoohooSession`. Never logs or echoes header values on failure.
 */
export function parseWoohooSessionFromText(raw: string): WoohooSession | null {
  const getHeader = (name: string): string | null => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match `-H 'name: value'`, `-H "name: value"`, or plain `name: value` lines.
    const re = new RegExp(`(?:-H\\s+['"]|^\\s*)${escaped}\\s*:\\s*([^'"\\r\\n]+)`, 'im');
    const m = re.exec(raw);
    const val = m?.[1]?.trim();
    return val && val.length > 0 ? val : null;
  };

  const authorization = getHeader('authorization');
  const xAuthToken = getHeader('x-auth-token');
  const xUserEmail = getHeader('x-user-email');

  if (!authorization || !xAuthToken || !xUserEmail) return null;
  return { authorization, xAuthToken, xUserEmail };
}

/**
 * Reads a Woohoo session from server environment variables when configured.
 * Returns `null` if any required variable is missing. Never logs tokens.
 */
export function getWoohooSessionFromEnv(
  env: Record<string, string | undefined> = process.env,
): WoohooSession | null {
  const authorization = env.WOOHOO_AUTHORIZATION?.trim();
  const xAuthToken = env.WOOHOO_AUTH_TOKEN?.trim();
  const xUserEmail = env.WOOHOO_USER_EMAIL?.trim();
  if (!authorization || !xAuthToken || !xUserEmail) return null;
  return { authorization, xAuthToken, xUserEmail };
}
