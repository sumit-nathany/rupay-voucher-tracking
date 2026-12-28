'use client';

import * as React from 'react';
import { indexCardAccounts } from './card-account-options';
import type { CardPortalAccountOption } from './card-detail-sheet';

const CardAccountIndex = React.createContext<ReturnType<typeof indexCardAccounts> | null>(null);

export function CardAccountProvider({ accounts, children }: { accounts: CardPortalAccountOption[]; children: React.ReactNode }) {
  const index = React.useMemo(() => indexCardAccounts(accounts), [accounts]);
  return <CardAccountIndex.Provider value={index}>{children}</CardAccountIndex.Provider>;
}

export function useCardAccountIndex() {
  const index = React.useContext(CardAccountIndex);
  if (!index) throw new Error('CardAccountProvider is missing');
  return index;
}
