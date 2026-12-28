import type { CardMappingOption, CardPortalAccountOption } from './card-detail-sheet';

export function indexCardAccounts(accounts: CardPortalAccountOption[]) {
  return new Map(accounts.map((account, index) => [account.id, index]));
}

export function selectCardAccounts(
  accounts: CardPortalAccountOption[],
  accountIndex: ReturnType<typeof indexCardAccounts>,
  mappings: CardMappingOption[],
  cardId: string,
  open: boolean,
) {
  const ids = new Set(mappings.filter((m) => m.cardId === cardId).map((m) => m.portalAccountId));
  const linkedAccounts = Array.from(ids, (id) => accountIndex.get(id))
    .filter((index): index is number => index !== undefined)
    .sort((a, b) => a - b)
    .map((index) => accounts[index]);
  const activeUnlinkedAccounts = open ? accounts.filter((a) => a.active && !ids.has(a.id)) : [];
  return { linkedAccounts, activeUnlinkedAccounts, linkedAccountIds: Array.from(ids) };
}
