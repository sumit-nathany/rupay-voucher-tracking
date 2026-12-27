import type {
  VoucherCheckAdapter,
  VoucherCheckContext,
  VoucherCheckInput,
  VoucherCheckResult,
} from './types';
import { createWoohooAdapter } from './woohoo-adapter';

export * from './types';
export {
  createWoohooAdapter,
  getWoohooSessionFromEnv,
  parseWoohooSessionFromText,
} from './woohoo-adapter';

const DEFAULT_ADAPTERS: readonly VoucherCheckAdapter[] = [createWoohooAdapter()];

/**
 * Selects the first registered adapter that can handle the voucher input.
 * Additional portals (GVHelpDesk, Amazon, Flipkart) plug in here as adapters.
 */
export function selectVoucherAdapter(
  input: VoucherCheckInput,
  adapters: readonly VoucherCheckAdapter[] = DEFAULT_ADAPTERS,
): VoucherCheckAdapter | null {
  if (input.providerHint) {
    return (
      adapters.find((a) => a.provider === input.providerHint && a.canHandle(input)) ?? null
    );
  }
  return adapters.find((a) => a.canHandle(input)) ?? null;
}

/**
 * Routes a single voucher lookup to the matching portal adapter.
 * Always returns a structured, secret-free `VoucherCheckResult`.
 */
export async function checkVoucher(
  input: VoucherCheckInput,
  context: VoucherCheckContext = {},
  adapters: readonly VoucherCheckAdapter[] = DEFAULT_ADAPTERS,
): Promise<VoucherCheckResult> {
  const adapter = selectVoucherAdapter(input, adapters);
  if (!adapter) {
    return {
      source: 'unsupported',
      status: 'unsupported',
      expiryDateIst: null,
      remainingBalance: null,
      initialAmount: null,
      checkedAt: (context.now ?? new Date()).toISOString(),
      note: 'No supported checker is configured for this voucher yet.',
    };
  }
  return adapter.check(input, context);
}
