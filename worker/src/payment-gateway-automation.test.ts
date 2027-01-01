import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { ensureCardTabSelected, isGatewayFailurePage } from './payment-gateway-automation';

describe('card tab selection', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('leaves the tab alone when a card form is visible in a child frame', async () => {
    const element = { getBoundingClientRect: () => ({ width: 100, height: 20 }) };
    vi.stubGlobal('document', { querySelectorAll: (selector: string) => selector === '#cno' ? [element] : [] });
    vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
    const mainFrame = { evaluate: vi.fn().mockResolvedValue(false) };
    const childFrame = { evaluate: vi.fn(async (fn, arg) => fn(arg)) };
    const locator = vi.fn();
    const page = { frames: () => [mainFrame, childFrame], locator } as unknown as Page;

    await ensureCardTabSelected(page);

    expect(childFrame.evaluate).toHaveBeenCalledOnce();
    expect(locator).not.toHaveBeenCalled();
  });
});

describe('isGatewayFailurePage', () => {
  it('detects Juspay AUTHORIZATION_FAILED redirect URLs', () => {
    expect(
      isGatewayFailurePage(
        '',
        'https://apirupayselect.truztee.com/api/Payment/JuspayResponse?status=AUTHORIZATION_FAILED&status_id=27&order_id=TEST123',
      ),
    ).toBe(true);
  });

  it('detects generic status=failed and authentication_failed URLs', () => {
    expect(isGatewayFailurePage('', 'https://example.com/cb?status=failed')).toBe(true);
    expect(isGatewayFailurePage('', 'https://example.com/cb?error=AUTHENTICATION_FAILED')).toBe(true);
  });

  it('does not flag a normal payment or success page', () => {
    expect(isGatewayFailurePage('Enter OTP', 'https://secure-acs.wibmo.com/creq')).toBe(false);
    expect(isGatewayFailurePage('Order Confirmed', 'https://rupayselect.truztee.com/#/Success/RUPS-123')).toBe(false);
  });
});
