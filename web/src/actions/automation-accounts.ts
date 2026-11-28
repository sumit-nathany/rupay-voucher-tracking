'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import * as auto from '@/domain/automation';
import { revalidateRoutes } from './revalidation';

export async function listPortalAccountsAction() {
  const ctx = await getCtx();
  return auto.listPortalAccounts(ctx);
}

const createAccountSchema = z.object({
  label: z.string().min(1, 'Label is required'),
  phoneNumber: z.string().optional().nullable(),
  credentials: z.object({
    loginId: z.string().min(1, 'Login ID is required'),
    password: z.string().min(1, 'Password is required'),
    extra: z.record(z.string(), z.string()).optional(),
  }),
});

export async function createPortalAccountAction(input: z.infer<typeof createAccountSchema>) {
  const ctx = await getCtx();
  const parsed = createAccountSchema.parse(input);
  const result = await auto.createPortalAccount(ctx, parsed);
  revalidateRoutes('accountsLight');
  return result;
}

const updateAccountSchema = z.object({
  id: z.string().uuid(),
  label: z.string().min(1).optional(),
  phoneNumber: z.string().optional().nullable(),
  active: z.boolean().optional(),
  automationEnabled: z.boolean().optional(),
  credentials: z
    .object({
      loginId: z.string().min(1),
      password: z.string().min(1),
      extra: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
});

export async function updatePortalAccountAction(input: z.infer<typeof updateAccountSchema>) {
  const ctx = await getCtx();
  const parsed = updateAccountSchema.parse(input);
  const result = await auto.updatePortalAccount(ctx, parsed);
  revalidateRoutes('accounts');
  return result;
}

export async function togglePortalAccountActiveAction(input: { id: string; active: boolean }) {
  const ctx = await getCtx();
  await auto.setPortalAccountActive(ctx, input.id, input.active);
  revalidateRoutes('accounts');
}

export async function togglePortalAccountAutomationAction(input: { id: string; enabled: boolean }) {
  const ctx = await getCtx();
  await auto.togglePortalAccountAutomation(ctx, input.id, input.enabled);
  revalidateRoutes('accountsLight');
}

export async function pausePortalAccountAction(input: { id: string }) {
  const ctx = await getCtx();
  await auto.pausePortalAccount(ctx, input.id);
  revalidateRoutes('accountsLight');
}

export async function resumePortalAccountAction(input: { id: string }) {
  const ctx = await getCtx();
  await auto.resumePortalAccount(ctx, input.id);
  revalidateRoutes('accountsLight');
}

export async function reconnectPortalAccountAction(input: { id: string }) {
  return resumePortalAccountAction(input);
}

export async function deletePortalAccountAction(input: { id: string }) {
  const ctx = await getCtx();
  await auto.deletePortalAccount(ctx, input.id);
  revalidateRoutes('accountsLight');
}
