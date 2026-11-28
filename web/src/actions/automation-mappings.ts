'use server';

import { z } from 'zod';
import { getCtx } from '@/lib/session';
import * as auto from '@/domain/automation';
import { revalidateRoutes } from './revalidation';

export async function listPortalCardMappingsAction(): Promise<auto.PortalCardMappingView[]> {
  const ctx = await getCtx();
  return auto.listPortalCardMappings(ctx);
}

const saveMappingSchema = z.object({
  id: z.string().uuid().optional(),
  portalAccountId: z.string().uuid(),
  cardId: z.string().uuid(),
  portalCardId: z.string().nullable().optional(),
  portalCardbinId: z.string().nullable().optional(),
  portalCardLabel: z.string().nullable().optional(),
  paymentDetails: z
    .object({
      version: z.literal(1).default(1),
      mode: z.enum(['full', 'saved_card']).default('full'),
      cardNumber: z.string().optional(),
      expiryMonth: z.string().optional(),
      expiryYear: z.string().optional(),
      cvv: z.string().optional(),
      nameOnCard: z.string().optional(),
    })
    .nullable()
    .optional(),
  active: z.boolean().optional(),
});

export async function savePortalCardMappingAction(input: z.infer<typeof saveMappingSchema>) {
  const ctx = await getCtx();
  const parsed = saveMappingSchema.parse(input);
  await auto.savePortalCardMapping(ctx, parsed);
  revalidateRoutes('accountsLight');
}

export async function deletePortalCardMappingAction(input: { id: string }) {
  const ctx = await getCtx();
  await auto.deletePortalCardMapping(ctx, input.id);
  revalidateRoutes('accountsLight');
}

const setCardPortalAccountsSchema = z.object({
  cardId: z.string().uuid(),
  portalAccountIds: z.array(z.string().uuid()),
});

export async function setCardPortalAccountsAction(input: z.infer<typeof setCardPortalAccountsSchema>) {
  const ctx = await getCtx();
  const parsed = setCardPortalAccountsSchema.parse(input);
  await auto.setCardPortalAccounts(ctx, parsed);
  revalidateRoutes('cardAccounts');
}

const setPortalAccountCardsSchema = z.object({
  portalAccountId: z.string().uuid(),
  cardIds: z.array(z.string().uuid()),
});

export async function setPortalAccountCardsAction(input: z.infer<typeof setPortalAccountCardsSchema>) {
  const ctx = await getCtx();
  const parsed = setPortalAccountCardsSchema.parse(input);
  await auto.setPortalAccountCards(ctx, parsed);
  revalidateRoutes('cardAccounts');
}
