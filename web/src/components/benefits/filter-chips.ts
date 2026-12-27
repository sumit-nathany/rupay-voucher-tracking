import { type BenefitGroupMode } from './group';

export interface ActiveFilterChip {
  key: string;
  label: string;
  value: string;
  clearChanges: Record<string, string>;
  /** When set, removes only this single value from a multi-value URL param. */
  removeParamValue?: { param: string; aliases?: string[]; value: string };
  clientOnly?: { sort?: string; group?: string };
}

export interface ChipFilterOption {
  id: string;
  label: string;
}

const SORT_LABELS: Record<string, string> = {
  'value-asc': 'Value: low to high',
  'time-asc': 'Time range: earliest to latest',
  'time-desc': 'Time range: latest to earliest',
};

const GROUP_LABELS: Record<BenefitGroupMode, string> = {
  period: 'Period',
  category: 'Category',
  card: 'Card',
  holder: 'Holder',
  benefit: 'Benefit',
};

export function buildActiveFilterChips(input: {
  holdersSelected: string[];
  cardsSelected: string[];
  accountsSelected: string[];
  categoriesSelected: string[];
  merchantsSelected: string[];
  statusesSelected: string[];
  discounts: string;
  lapsed: string;
  urlSearch: string;
  searchScope: 'current' | 'all';
  sort: string;
  groupRaw: string | null;
  groupMode: BenefitGroupMode;
  groupDefault: BenefitGroupMode;
  holders: ChipFilterOption[];
  cards: ChipFilterOption[];
  categories: ChipFilterOption[];
  merchants?: ChipFilterOption[];
  portalAccounts?: ChipFilterOption[];
}): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];

  if (input.urlSearch) {
    chips.push({
      key: 'q',
      label: 'Search',
      value: input.urlSearch,
      clearChanges: { q: '', search_scope: '' },
    });
  }

  if (input.searchScope === 'all' && input.urlSearch) {
    chips.push({
      key: 'search_scope',
      label: 'Scope',
      value: 'Across everything',
      clearChanges: { search_scope: '' },
    });
  }

  for (const hId of input.holdersSelected) {
    chips.push({
      key: `holder:${hId}`,
      label: 'Holder',
      value: input.holders.find((h) => h.id === hId)?.label ?? hId,
      clearChanges: {},
      removeParamValue: { param: 'holder', value: hId },
    });
  }

  for (const cId of input.cardsSelected) {
    chips.push({
      key: `card:${cId}`,
      label: 'Card',
      value: input.cards.find((c) => c.id === cId)?.label ?? cId,
      clearChanges: {},
      removeParamValue: { param: 'card', value: cId },
    });
  }

  for (const aId of input.accountsSelected) {
    chips.push({
      key: `account:${aId}`,
      label: 'RuPay Account',
      value: input.portalAccounts?.find((a) => a.id === aId)?.label ?? aId,
      clearChanges: {},
      removeParamValue: { param: 'account', aliases: ['portal_account'], value: aId },
    });
  }

  for (const s of input.statusesSelected) {
    chips.push({
      key: `status:${s}`,
      label: 'Status',
      value: s,
      clearChanges: {},
      removeParamValue: { param: 'status', value: s },
    });
  }

  for (const cat of input.categoriesSelected) {
    chips.push({
      key: `category:${cat}`,
      label: 'Category',
      value: input.categories.find((c) => c.id === cat)?.label ?? cat,
      clearChanges: {},
      removeParamValue: { param: 'category', aliases: ['benefit'], value: cat },
    });
  }

  for (const merch of input.merchantsSelected) {
    chips.push({
      key: `merchant:${merch}`,
      label: 'Merchant',
      value: input.merchants?.find((m) => m.id === merch)?.label ?? merch,
      clearChanges: {},
      removeParamValue: { param: 'merchant', value: merch },
    });
  }

  if (input.discounts === '1' || input.discounts === 'only') {
    chips.push({
      key: 'discounts',
      label: 'Offer type',
      value: input.discounts === '1' ? 'Gift Vouchers + Discount Coupons' : 'Discount coupons only',
      clearChanges: { discounts: '' },
    });
  }

  if (input.lapsed === '1' || input.lapsed === '0') {
    chips.push({
      key: 'lapsed',
      label: 'Lapsed',
      value: input.lapsed === '1' ? 'Lapsed only' : 'In period',
      clearChanges: { lapsed: '' },
    });
  }

  if (input.sort && input.sort !== 'value-desc') {
    chips.push({
      key: 'sort',
      label: 'Sort',
      value: SORT_LABELS[input.sort] ?? input.sort,
      clearChanges: { sort: '' },
      clientOnly: { sort: '' },
    });
  }

  if (input.groupRaw && input.groupMode !== input.groupDefault) {
    chips.push({
      key: 'group',
      label: 'Group',
      value: GROUP_LABELS[input.groupMode] ?? input.groupMode,
      clearChanges: { group: '' },
      clientOnly: { group: '' },
    });
  }

  return chips;
}
