export type CardGroupBy = 'none' | 'holder' | 'bank' | 'variant' | 'status';

export const CARD_GROUP_OPTIONS: ReadonlyArray<{ value: CardGroupBy; label: string }> = [
  { value: 'none', label: 'No grouping' },
  { value: 'holder', label: 'Group by holder' },
  { value: 'bank', label: 'Group by bank' },
  { value: 'variant', label: 'Group by variant' },
  { value: 'status', label: 'Group by status' },
];

export function parseCardGroupBy(raw: string | undefined): CardGroupBy {
  switch (raw) {
    case 'holder':
    case 'bank':
    case 'variant':
    case 'status':
      return raw;
    default:
      return 'none';
  }
}

const BANK_NAME_RULES: ReadonlyArray<{ match: RegExp; label: string }> = [
  { match: /\bHDFC\b/i, label: 'HDFC Bank' },
  { match: /\bAXIS\b/i, label: 'Axis Bank' },
  { match: /\bSBI\b|STATE BANK/i, label: 'SBI' },
  { match: /\bICICI\b/i, label: 'ICICI Bank' },
  { match: /\bKOTAK\b/i, label: 'Kotak Mahindra Bank' },
  { match: /\bBOB\b|BOBCARD|BARODA/i, label: 'Bank of Baroda' },
  { match: /\bBOI\b|BANK OF INDIA/i, label: 'Bank of India' },
  { match: /\bINDUS\b/i, label: 'IndusInd Bank' },
  { match: /\bAU\b/i, label: 'AU Small Finance Bank' },
  { match: /\bYES\b/i, label: 'Yes Bank' },
  { match: /\bFEDERAL\b/i, label: 'Federal Bank' },
  { match: /\bIDFC\b/i, label: 'IDFC FIRST Bank' },
  { match: /PUNJAB\s*&\s*SIND/i, label: 'Punjab & Sind Bank' },
  { match: /\bPNB\b|PUNJAB NATIONAL/i, label: 'Punjab National Bank' },
  { match: /\bUJJIVAN\b/i, label: 'Ujjivan Small Finance Bank' },
  { match: /\bUTKARSH\b/i, label: 'Utkarsh Small Finance Bank' },
  { match: /\bIDBI\b/i, label: 'IDBI Bank' },
  { match: /\bTJSB\b/i, label: 'TJSB Bank' },
  { match: /UNION BANK/i, label: 'Union Bank of India' },
  { match: /INDIAN OVERSEAS|\bIOB\b/i, label: 'Indian Overseas Bank' },
  { match: /\bCANARA\b/i, label: 'Canara Bank' },
  { match: /CENTRAL BANK/i, label: 'Central Bank of India' },
  { match: /INDIAN BANK/i, label: 'Indian Bank' },
  { match: /\bUCO\b/i, label: 'UCO Bank' },
  { match: /\bRBL\b/i, label: 'RBL Bank' },
  { match: /\bBANDHAN\b/i, label: 'Bandhan Bank' },
  { match: /\bSARASWAT\b/i, label: 'Saraswat Bank' },
];

export function resolveBankGroupLabel(input: {
  bankName?: string | null;
  bankCardTypeName?: string | null;
  cardDisplayName?: string | null;
}): string {
  const candidates = [input.bankName, input.bankCardTypeName, input.cardDisplayName]
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s));

  for (const candidate of candidates) {
    for (const rule of BANK_NAME_RULES) {
      if (rule.match.test(candidate)) return rule.label;
    }
  }

  const explicit = input.bankName?.trim();
  if (explicit) return explicit;
  return 'Other banks';
}

export interface CardGroupableItem {
  displayName: string;
  active?: boolean | null;
  holderName?: string | null;
  bankName?: string | null;
  bankCardTypeName?: string | null;
  variantName?: string | null;
}

export interface CardGroup<T> {
  key: string;
  label: string;
  items: T[];
}

const FALLBACK_LABELS = new Set(['Unassigned', 'Other banks', 'No variant']);

export function groupCards<T extends CardGroupableItem>(
  items: T[],
  groupBy: CardGroupBy,
): CardGroup<T>[] {
  if (groupBy === 'none' || items.length === 0) {
    return [{ key: 'all', label: 'All cards', items }];
  }

  const map = new Map<string, CardGroup<T>>();

  for (const item of items) {
    let key: string;
    let label: string;
    switch (groupBy) {
      case 'holder': {
        label = item.holderName?.trim() || 'Unassigned';
        key = `holder:${label.toLowerCase()}`;
        break;
      }
      case 'bank': {
        label = resolveBankGroupLabel({
          bankName: item.bankName,
          bankCardTypeName: item.bankCardTypeName,
          cardDisplayName: item.displayName,
        });
        key = `bank:${label.toLowerCase()}`;
        break;
      }
      case 'variant': {
        label = item.variantName?.trim() || 'No variant';
        key = `variant:${label.toLowerCase()}`;
        break;
      }
      case 'status': {
        const isActive = item.active ?? true;
        label = isActive ? 'Active' : 'Inactive';
        key = `status:${isActive ? '0' : '1'}`;
        break;
      }
    }

    let group = map.get(key);
    if (!group) {
      group = { key, label, items: [] };
      map.set(key, group);
    }
    group.items.push(item);
  }

  const groups = Array.from(map.values());
  if (groupBy === 'status') {
    groups.sort((a, b) => a.key.localeCompare(b.key));
  } else {
    groups.sort((a, b) => {
      const aFallback = FALLBACK_LABELS.has(a.label);
      const bFallback = FALLBACK_LABELS.has(b.label);
      if (aFallback !== bFallback) return aFallback ? 1 : -1;
      return a.label.localeCompare(b.label, 'en', { sensitivity: 'base' });
    });
  }

  return groups;
}
