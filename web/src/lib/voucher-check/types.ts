/**
 * Portal-agnostic voucher checking contract.
 *
 * Designed as a self-contained, DB-free module so `web/` and `worker/` share
 * one interface today — and the folder can be extracted into a standalone
 * service later if another app or runtime needs it.
 *
 * Security: adapters must never log or return plaintext voucher codes, PINs,
 * OTPs, or session tokens in results or error messages.
 */

export type VoucherProvider = 'woohoo' | 'gvhelpdesk' | 'amazon' | 'flipkart';

export type VoucherCheckSideEffect = 'read_only' | 'binds_to_account';

export type VoucherCheckStatus =
  | 'active'
  | 'expired'
  | 'used'
  | 'not_found'
  | 'auth_required'
  | 'unsupported'
  | 'error';

export interface VoucherCheckInput {
  merchant: string;
  code: string;
  pin?: string | null;
  providerHint?: VoucherProvider;
  /** Opt-in flag required before any adapter binds a card to an account. */
  allowAccountBind?: boolean;
}

export interface VoucherCheckResult {
  source: VoucherProvider | 'unsupported';
  status: VoucherCheckStatus;
  /** Expiry date normalized to `YYYY-MM-DD` in `Asia/Kolkata`. */
  expiryDateIst: string | null;
  remainingBalance: number | null;
  initialAmount: number | null;
  /** ISO-8601 UTC timestamp of when the check ran. */
  checkedAt: string;
  /** Safe human-readable note (never includes secrets). */
  note?: string;
}

export interface WoohooCheckSession {
  authorization: string;
  xAuthToken: string;
  xUserEmail: string;
}

export interface VoucherCheckContext {
  woohooSession?: WoohooCheckSession;
  fetchFn?: typeof fetch;
  now?: Date;
}

export interface VoucherCheckAdapter {
  readonly provider: VoucherProvider;
  readonly sideEffect: VoucherCheckSideEffect;
  canHandle(input: VoucherCheckInput): boolean;
  check(input: VoucherCheckInput, context: VoucherCheckContext): Promise<VoucherCheckResult>;
}
