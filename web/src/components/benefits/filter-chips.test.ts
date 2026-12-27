import { describe, it, expect } from 'vitest';
import { buildActiveFilterChips } from './filter-chips';

describe('buildActiveFilterChips', () => {
  const base = {
    holdersSelected: [] as string[],
    cardsSelected: [] as string[],
    accountsSelected: [] as string[],
    categoriesSelected: [] as string[],
    merchantsSelected: [] as string[],
    statusesSelected: [] as string[],
    discounts: '',
    lapsed: '',
    urlSearch: '',
    searchScope: 'current' as const,
    sort: '',
    groupRaw: null,
    groupMode: 'category' as const,
    groupDefault: 'category' as const,
    holders: [
      { id: 'h1', label: 'Papa' },
      { id: 'h2', label: 'Mummy' },
    ],
    cards: [{ id: 'c1', label: 'Papa HDFC Select (1234)' }],
    categories: [{ id: 'cat1', label: 'Cab' }],
    merchants: [
      { id: 'Zomato', label: 'Zomato' },
      { id: 'Swiggy', label: 'Swiggy' },
    ],
    portalAccounts: [{ id: 'a1', label: 'Primary Portal' }],
  };

  it('returns an empty array when no filters are active', () => {
    expect(buildActiveFilterChips(base)).toEqual([]);
  });

  it('produces human-readable removable chips leaving other filters intact', () => {
    const chips = buildActiveFilterChips({
      ...base,
      holdersSelected: ['h1'],
      statusesSelected: ['Coupon Received'],
      urlSearch: 'cab',
      sort: 'value-asc',
    });

    expect(chips.map((c) => `${c.label}: ${c.value}`)).toEqual([
      'Search: cab',
      'Holder: Papa',
      'Status: Coupon Received',
      'Sort: Value: low to high',
    ]);
    expect(chips.find((c) => c.key === 'holder:h1')?.removeParamValue).toEqual({
      param: 'holder',
      value: 'h1',
    });
    expect(chips.find((c) => c.key === 'q')?.clearChanges).toEqual({ q: '', search_scope: '' });
  });

  it('includes global scope chip only when searchScope=all and query is present', () => {
    const withoutQuery = buildActiveFilterChips({ ...base, searchScope: 'all' });
    expect(withoutQuery).toEqual([]);

    const withQuery = buildActiveFilterChips({ ...base, urlSearch: 'spa', searchScope: 'all' });
    expect(withQuery.map((c) => c.key)).toEqual(['q', 'search_scope']);
  });

  it('produces individual removable chips for multi-select values', () => {
    const chips = buildActiveFilterChips({
      ...base,
      holdersSelected: ['h1', 'h2'],
      merchantsSelected: ['Zomato', 'Swiggy'],
    });
    expect(chips).toEqual([
      {
        key: 'holder:h1',
        label: 'Holder',
        value: 'Papa',
        clearChanges: {},
        removeParamValue: { param: 'holder', value: 'h1' },
      },
      {
        key: 'holder:h2',
        label: 'Holder',
        value: 'Mummy',
        clearChanges: {},
        removeParamValue: { param: 'holder', value: 'h2' },
      },
      {
        key: 'merchant:Zomato',
        label: 'Merchant',
        value: 'Zomato',
        clearChanges: {},
        removeParamValue: { param: 'merchant', value: 'Zomato' },
      },
      {
        key: 'merchant:Swiggy',
        label: 'Merchant',
        value: 'Swiggy',
        clearChanges: {},
        removeParamValue: { param: 'merchant', value: 'Swiggy' },
      },
    ]);
  });
});
