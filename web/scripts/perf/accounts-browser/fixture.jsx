import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { AccountDetailSheet } from '@/components/accounts/account-detail-sheet';

const params = new URL(location.href).searchParams;
const count = Number(params.get('count') || 1);
const numMaps = Number(params.get('maps') || 2);
const accounts = Array.from({ length: count }, (_, i) => ({ id: `acc-${i}`, workspaceId: 'ws', label: `Account ${i}`, active: true, status: 'connected', automationEnabled: true, phoneNumber: null, cooldownUntil: null, mappingsCount: numMaps, rulesCount: 0, lastConfirmedOrderAt: null }));
const mapping = (i, j) => ({ id: `map-${i}-${j}`, workspaceId: 'ws', portalAccountId: `acc-${i}`, cardId: `card-${i}-${j}`, cardName: `Card ${i}-${j}`, holderName: 'Holder', last4: null, paymentDetails: null });
let mappings = accounts.flatMap((_, i) => Array.from({ length: numMaps }, (_, j) => mapping(i, j)));
const root = createRoot(document.getElementById('root'));
function render() {
  flushSync(() => root.render(<>{accounts.map((a) => <AccountDetailSheet key={a.id} account={a} allAccounts={accounts} mappings={mappings} availableCards={[]} />)}</>));
}
window.refreshMappings = () => { mappings = [...mappings.filter((x) => x.portalAccountId !== 'acc-0'), { ...mapping(0, 9), cardName: 'Refreshed card' }]; render(); };
const start = performance.now();
render();
window.renderDuration = performance.now() - start;
