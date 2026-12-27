import { type BenefitGroupMode } from './group';

export interface ActiveFilterChip {
  key: string;
  label: string;
  value: string;
  clearChanges: Record<string, string>;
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
  holder: string;
  card: string;
  accountId: string;
  category: string;
  merchant: string;
  status: string;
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

  if (input.holder) {
    chips.push({
      key: 'holder',
      label: 'Holder',
      value: input.holders.find((h) => h.id === input.holder)?.label ?? input.holder,
      clearChanges: { holder: '' },
    });
  }

  if (input.card) {
    chips.push({
      key: 'card',
      label: 'Card',
      value: input.cards.find((c) => c.id === input.card)?.label ?? input.card,
      clearChanges: { card: '' },
    });
  }

  if (input.accountId) {
    chips.push({
      key: 'account',
      label: 'RuPay Account',
      value: input.portalAccounts?.find((a) => a.id === input.accountId)?.label ?? input.accountId,
      clearChanges: { account: '', portal_account: '' },
    });
  }

  if (input.status) {
    chips.push({
      key: 'status',
      label: 'Status',
      value: input.status,
      clearChanges: { status: '' },
    });
  }

  if (input.category) {
    chips.push({
      key: 'category',
      label: 'Category',
      value: input.categories.find((c) => c.id === input.category)?.label ?? input.category,
      clearChanges: { category: '', benefit: '' },
    });
  }

  if (input.merchant) {
    chips.push({
      key: 'merchant',
      label: 'Merchant',
      value: input.merchants?.find((m) => m.id === input.merchant)?.label ?? input.merchant,
      clearChanges: { merchant: '' },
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
