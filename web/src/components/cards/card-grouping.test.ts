import { describe, expect, it } from 'vitest';
import { groupCards, parseCardGroupBy, resolveBankGroupLabel } from './card-grouping';

describe('parseCardGroupBy', () => {
  it('accepts supported values and falls back to none', () => {
    expect(parseCardGroupBy('holder')).toBe('holder');
    expect(parseCardGroupBy('bank')).toBe('bank');
    expect(parseCardGroupBy('variant')).toBe('variant');
    expect(parseCardGroupBy('status')).toBe('status');
    expect(parseCardGroupBy('none')).toBe('none');
    expect(parseCardGroupBy('unknown')).toBe('none');
    expect(parseCardGroupBy(undefined)).toBe('none');
  });
});

describe('resolveBankGroupLabel', () => {
  it('normalizes abbreviations and full names to the same bank group', () => {
    expect(resolveBankGroupLabel({ bankName: 'PNB' })).toBe('Punjab National Bank');
    expect(resolveBankGroupLabel({ bankCardTypeName: 'Punjab National Bank Select Credit' })).toBe(
      'Punjab National Bank',
    );
    expect(resolveBankGroupLabel({ bankCardTypeName: 'BOI Select Credit' })).toBe('Bank of India');
    expect(resolveBankGroupLabel({ bankName: 'Bank of India' })).toBe('Bank of India');
    expect(resolveBankGroupLabel({ bankCardTypeName: 'BOBCARD Tiara Select' })).toBe('Bank of Baroda');
  });

  it('keeps explicit unknown bank name or falls back to Other banks', () => {
    expect(resolveBankGroupLabel({ bankName: 'Custom Co-op Bank' })).toBe('Custom Co-op Bank');
    expect(resolveBankGroupLabel({ bankCardTypeName: 'Unlisted Card' })).toBe('Other banks');
  });

  it('distinguishes Punjab & Sind from PNB', () => {
    expect(resolveBankGroupLabel({ bankCardTypeName: 'Punjab & Sind Bank Select' })).toBe(
      'Punjab & Sind Bank',
    );
  });
});

describe('groupCards', () => {
  const sample = [
    { id: '1', displayName: 'Card A', holderName: 'Zoya', bankName: 'HDFC', variantName: 'Select Debit', active: true },
    { id: '2', displayName: 'Card B', holderName: 'Aarav', bankCardTypeName: 'PNB Select Credit', variantName: 'Select Credit', active: false },
    { id: '3', displayName: 'Card C', holderName: null, bankCardTypeName: 'Punjab National Bank Select', variantName: null, active: true },
  ];

  it('returns a single ungrouped bucket for none', () => {
    const groups = groupCards(sample, 'none');
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((i) => i.id)).toEqual(['1', '2', '3']);
  });

  it('groups by holder alphabetically with Unassigned last', () => {
    const groups = groupCards(sample, 'holder');
    expect(groups.map((g) => g.label)).toEqual(['Aarav', 'Zoya', 'Unassigned']);
  });

  it('groups by normalized bank name', () => {
    const groups = groupCards(sample, 'bank');
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ['HDFC Bank', 1],
      ['Punjab National Bank', 2],
    ]);
  });

  it('groups by variant with No variant last', () => {
    const groups = groupCards(sample, 'variant');
    expect(groups.map((g) => g.label)).toEqual(['Select Credit', 'Select Debit', 'No variant']);
  });

  it('groups by status with Active before Inactive', () => {
    const groups = groupCards(sample, 'status');
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ['Active', 2],
      ['Inactive', 1],
    ]);
  });
});
