import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { ensureCardTabSelected } from './payment-gateway-automation';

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
