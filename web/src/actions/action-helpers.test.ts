import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '@/lib/context';

const revalidatePathMock = vi.fn();
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePathMock(...args),
}));

const getCtxMock = vi.fn();
vi.mock('@/lib/session', () => ({
  getCtx: () => getCtxMock(),
}));

import { revalidateRoutes } from './revalidation';
import { withAction } from './action-utils';

describe('action helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('revalidateRoutes', () => {
    it('revalidates all routes in a scope', () => {
      revalidateRoutes('overrides');
      expect(revalidatePathMock).toHaveBeenCalledTimes(2);
      expect(revalidatePathMock).toHaveBeenCalledWith('/overrides');
      expect(revalidatePathMock).toHaveBeenCalledWith('/cards');
    });

    it('deduplicates overlapping routes across multiple scopes', () => {
      revalidateRoutes('accountsLight', 'cardAccounts');
      expect(revalidatePathMock).toHaveBeenCalledTimes(3);
      expect(revalidatePathMock).toHaveBeenCalledWith('/automation');
      expect(revalidatePathMock).toHaveBeenCalledWith('/accounts');
      expect(revalidatePathMock).toHaveBeenCalledWith('/cards');
    });
  });

  describe('withAction', () => {
    it('resolves ctx, forwards arguments, and returns result', async () => {
      const fakeCtx = { userId: 'u1', workspaceId: 'w1' } as unknown as Ctx;
      getCtxMock.mockResolvedValueOnce(fakeCtx);

      const wrapped = withAction('testOp', async (ctx, value: number) => {
        expect(ctx).toBe(fakeCtx);
        return value * 2;
      });

      await expect(wrapped(21)).resolves.toBe(42);
      expect(getCtxMock).toHaveBeenCalledTimes(1);
    });

    it('logs labeled error and rethrows without swallowing', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      getCtxMock.mockResolvedValueOnce({} as Ctx);
      const boom = new Error('db failure');

      const wrapped = withAction('failingOp', async () => {
        throw boom;
      });

      await expect(wrapped()).rejects.toThrow('db failure');
      expect(errSpy).toHaveBeenCalledWith('[failingOp]', boom);
      errSpy.mockRestore();
    });
  });
});
