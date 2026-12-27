import { describe, it, expect } from 'vitest';
import { buildActiveFilterChips } from './filter-chips';

describe('buildActiveFilterChips', () => {
  const base = {
    holder: '',
    card: '',
    accountId: '',
    category: '',
    merchant: '',
    status: '',
    discounts: '',
    lapsed: '',
    urlSearch: '',
    searchScope: 'current' as const,
    sort: '',
    groupRaw: null,
    groupMode: 'category' as const,
    groupDefault: 'category' as const,
    holders: [{ id: 'h1', label: 'Papa' }],
    cards: [{ id: 'c1', label: 'Papa HDFC Select (1234)' }],
    categories: [{ id: 'cat1', label: 'Cab' }],
    merchants: [{ id: 'Zomato', label: 'Zomato' }],
    portalAccounts: [{ id: 'a1', label: 'Primary Portal' }],
  };

  it('returns an empty array when no filters are active', () => {
    expect(buildActiveFilterChips(base)).toEqual([]);
  });

  it('produces human-readable removable chips leaving other filters intact', () => {
    const chips = buildActiveFilterChips({
      ...base,
      holder: 'h1',
      status: 'Coupon Received',
      urlSearch: 'cab',
      sort: 'value-asc',
    });

    expect(chips.map((c) => `${c.label}: ${c.value}`)).toEqual([
      'Search: cab',
      'Holder: Papa',
      'Status: Coupon Received',
      'Sort: Value: low to high',
    ]);
    expect(chips.find((c) => c.key === 'holder')?.clearChanges).toEqual({ holder: '' });
    expect(chips.find((c) => c.key === 'q')?.clearChanges).toEqual({ q: '', search_scope: '' });
  });

  it('includes global scope chip only when searchScope=all and query is present', () => {
    const withoutQuery = buildActiveFilterChips({ ...base, searchScope: 'all' });
    expect(withoutQuery).toEqual([]);

    const withQuery = buildActiveFilterChips({ ...base, urlSearch: 'spa', searchScope: 'all' });
    expect(withQuery.map((c) => c.key)).toEqual(['q', 'search_scope']);
  });

  it('produces a removable chip for merchant', () => {
    const chips = buildActiveFilterChips({ ...base, merchant: 'Zomato' });
    expect(chips).toEqual([
      {
        key: 'merchant',
        label: 'Merchant',
        value: 'Zomato',
        clearChanges: { merchant: '' },
      },
    ]);
  });
});
