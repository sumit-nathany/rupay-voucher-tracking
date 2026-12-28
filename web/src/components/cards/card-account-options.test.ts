import { describe, expect, it } from 'vitest';
import { indexCardAccounts, selectCardAccounts } from './card-account-options';

describe('card account options', () => {
  const accounts = [
    { id: 'a', label: 'A', active: true, phoneNumber: null, status: 'active' },
    { id: 'b', label: 'B', active: false, phoneNumber: null, status: 'active' },
    { id: 'c', label: 'C', active: true, phoneNumber: null, status: 'active' },
  ];
  const index = indexCardAccounts(accounts);
  const mapping = (id: string, cardId = 'card') => ({ id, cardId, portalAccountId: id });

  it('preserves account order and recomputes the available options when opened or mappings change', () => {
    const mappings = [mapping('c'), mapping('a'), mapping('b', 'another')];
    const closed = selectCardAccounts(accounts, index, mappings, 'card', false);
    expect(closed.linkedAccounts.map((a) => a.id)).toEqual(['a', 'c']);
    expect(closed.activeUnlinkedAccounts).toEqual([]);
    const opened = selectCardAccounts(accounts, index, [mapping('b')], 'card', true);
    expect(opened.linkedAccounts.map((a) => a.id)).toEqual(['b']);
    expect(opened.activeUnlinkedAccounts.map((a) => a.id)).toEqual(['a', 'c']);
    expect(selectCardAccounts(accounts, index, [], 'card', true).linkedAccounts).toEqual([]);
  });

  it('handles missing or duplicate mappings without duplicating a linked account', () => {
    const result = selectCardAccounts(accounts, index, [mapping('a'), mapping('a'), mapping('missing')], 'card', true);
    expect(result.linkedAccounts.map((a) => a.id)).toEqual(['a']);
    expect(result.activeUnlinkedAccounts.map((a) => a.id)).toEqual(['c']);
  });
});
