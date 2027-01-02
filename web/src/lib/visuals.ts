/**
 * Shared visual identity helpers: emojis, color tints, bank logos, and
 * locally-hosted RuPay card artwork.
 *
 * All assets live under `web/public/` so nothing hotlinks an external portal.
 */

export interface CategoryVisual {
  emoji: string;
  /** Subtle tint class for icon tiles / pills (works in light & dark mode). */
  tintClass: string;
  /** Locally-hosted RuPay category icon under `web/public/categories/`. */
  image?: string;
}

export interface MerchantVisual {
  emoji: string;
  /** Background gradient or solid tint class for compact merchant badges. */
  badgeClass: string;
  /** Locally-hosted RuPay merchant logo (or category icon fallback). */
  image?: string;
}

export interface BankVisual {
  short: string;
  gradient: string;
  logo?: string;
}

const DEFAULT_CATEGORY_VISUAL: CategoryVisual = {
  emoji: '🎁',
  tintClass: 'bg-primary/10 text-primary',
};

const CATEGORY_RULES: Array<{ match: RegExp; visual: CategoryVisual }> = [
  { match: /spa|massage|salon|beauty|groom/i, visual: { emoji: '💆', tintClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/categories/spa-services.png' } },
  { match: /ott|stream|video|tv/i, visual: { emoji: '📺', tintClass: 'bg-purple-500/12 text-purple-700 dark:text-purple-300', image: '/categories/ott-entertainment.png' } },
  { match: /movie|cinema|entertainment/i, visual: { emoji: '🎬', tintClass: 'bg-purple-500/12 text-purple-700 dark:text-purple-300', image: '/categories/entertainment.png' } },
  { match: /music|audio|podcast/i, visual: { emoji: '🎵', tintClass: 'bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300', image: '/categories/online-music.png' } },
  { match: /gym|fitness|workout|yoga|sport|cult/i, visual: { emoji: '🏋️', tintClass: 'bg-orange-500/12 text-orange-700 dark:text-orange-300', image: '/categories/fitness-access.png' } },
  { match: /health|check.?up|diagnostic|lab|medical|doctor|wellness/i, visual: { emoji: '🩺', tintClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300', image: '/categories/health-check-up.png' } },
  { match: /pharmacy|medicine|pharma/i, visual: { emoji: '💊', tintClass: 'bg-teal-500/12 text-teal-700 dark:text-teal-300', image: '/categories/online-pharmacy.png' } },
  { match: /grocer|supermarket|mart/i, visual: { emoji: '🛒', tintClass: 'bg-lime-500/15 text-lime-800 dark:text-lime-300', image: '/categories/online-groceries.png' } },
  { match: /food|dining|restaurant|delivery|cafe|coffee/i, visual: { emoji: '🍔', tintClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', image: '/categories/food-delivery.png' } },
  { match: /travel|flight|hotel|holiday|vacation/i, visual: { emoji: '✈️', tintClass: 'bg-sky-500/12 text-sky-700 dark:text-sky-300', image: '/categories/travel.png' } },
  { match: /cab|ride|taxi|airport|transfer|mobility/i, visual: { emoji: '🚕', tintClass: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300', image: '/categories/cab-services.png' } },
  { match: /lounge/i, visual: { emoji: '🛋️', tintClass: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300' } },
  { match: /golf/i, visual: { emoji: '⛳', tintClass: 'bg-green-500/12 text-green-700 dark:text-green-300' } },
  { match: /tax|compliance|finance|insurance/i, visual: { emoji: '🧾', tintClass: 'bg-slate-500/12 text-slate-700 dark:text-slate-300', image: '/categories/tax-compliance.png' } },
  { match: /shop|retail|fashion|jewel|apparel|ecommerce|e-commerce|online/i, visual: { emoji: '🛍️', tintClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300', image: '/categories/online-shopping.png' } },
  { match: /fuel|petrol|diesel/i, visual: { emoji: '⛽', tintClass: 'bg-red-500/12 text-red-700 dark:text-red-300' } },
  { match: /education|learn|course|book/i, visual: { emoji: '📚', tintClass: 'bg-blue-500/12 text-blue-700 dark:text-blue-300' } },
];

export function getCategoryVisual(category?: string | null): CategoryVisual {
  const s = (category ?? '').trim();
  if (!s) return DEFAULT_CATEGORY_VISUAL;
  for (const rule of CATEGORY_RULES) {
    if (rule.match.test(s)) return rule.visual;
  }
  return DEFAULT_CATEGORY_VISUAL;
}

const MERCHANT_RULES: Array<{ match: RegExp; visual: MerchantVisual }> = [
  { match: /bookmyshow|bms/i, visual: { emoji: '🎟️', badgeClass: 'bg-red-500/12 text-red-700 dark:text-red-300', image: '/merchants/bookmyshow.png' } },
  { match: /swiggy/i, visual: { emoji: '🧡', badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300', image: '/merchants/swiggy-one.png' } },
  { match: /zomato/i, visual: { emoji: '🍽️', badgeClass: 'bg-red-500/12 text-red-700 dark:text-red-300' } },
  { match: /dominos|domino's|pizza/i, visual: { emoji: '🍕', badgeClass: 'bg-blue-500/12 text-blue-700 dark:text-blue-300' } },
  { match: /starbucks|ccd|cafe coffee/i, visual: { emoji: '☕', badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' } },
  { match: /cult\.?fit|cure\.?fit/i, visual: { emoji: '💪', badgeClass: 'bg-zinc-900/10 text-zinc-800 dark:bg-white/10 dark:text-zinc-200', image: '/merchants/cult-fit.png' } },
  { match: /hotstar/i, visual: { emoji: '⭐', badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300', image: '/merchants/hotstar.png' } },
  { match: /prime video|amazon prime/i, visual: { emoji: '📺', badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300', image: '/merchants/prime-video.png' } },
  { match: /netflix/i, visual: { emoji: '🍿', badgeClass: 'bg-red-600/15 text-red-700 dark:text-red-300' } },
  { match: /sonyliv|sony liv/i, visual: { emoji: '🎬', badgeClass: 'bg-purple-500/12 text-purple-700 dark:text-purple-300', image: '/merchants/sonyliv.png' } },
  { match: /zee5/i, visual: { emoji: '🎬', badgeClass: 'bg-purple-500/12 text-purple-700 dark:text-purple-300', image: '/merchants/zee5.png' } },
  { match: /gaana/i, visual: { emoji: '🎧', badgeClass: 'bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300', image: '/merchants/gaana.png' } },
  { match: /spotify|jiosaavn|saavn|wynk/i, visual: { emoji: '🎧', badgeClass: 'bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300' } },
  { match: /big\s?basket|\bbb\b/i, visual: { emoji: '🧺', badgeClass: 'bg-lime-500/15 text-lime-800 dark:text-lime-300', image: '/merchants/big-basket.png' } },
  { match: /blinkit|zepto|instamart/i, visual: { emoji: '⚡', badgeClass: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300' } },
  { match: /apollo/i, visual: { emoji: '🏥', badgeClass: 'bg-teal-500/12 text-teal-700 dark:text-teal-300', image: '/merchants/apollo-pharmacy.png' } },
  { match: /1mg|pharmeasy|netmeds/i, visual: { emoji: '💊', badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' } },
  { match: /thyrocare/i, visual: { emoji: '🧪', badgeClass: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300', image: '/merchants/thyrocare.jpg' } },
  { match: /srl|agilus/i, visual: { emoji: '🧪', badgeClass: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300', image: '/merchants/srl-diagnostics.jpg' } },
  { match: /lal path|metropolis/i, visual: { emoji: '🧪', badgeClass: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300' } },
  { match: /decathlon/i, visual: { emoji: '🏃', badgeClass: 'bg-blue-500/12 text-blue-700 dark:text-blue-300', image: '/merchants/decathlon.png' } },
  { match: /kalyan/i, visual: { emoji: '💎', badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', image: '/merchants/kalyan-jewellery.png' } },
  { match: /tanishq|caratlane|malabar/i, visual: { emoji: '💎', badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300' } },
  { match: /myntra/i, visual: { emoji: '👗', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/merchants/myntra.png' } },
  { match: /ajio|nykaa/i, visual: { emoji: '👗', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300' } },
  { match: /reliance digital/i, visual: { emoji: '📱', badgeClass: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300', image: '/merchants/reliance-digital.png' } },
  { match: /croma|vijay sales/i, visual: { emoji: '📱', badgeClass: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300' } },
  { match: /amazon/i, visual: { emoji: '📦', badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300' } },
  { match: /flipkart/i, visual: { emoji: '🛒', badgeClass: 'bg-blue-500/12 text-blue-700 dark:text-blue-300' } },
  { match: /lakme/i, visual: { emoji: '💄', badgeClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300', image: '/merchants/lakme-salon.png' } },
  { match: /four fountains/i, visual: { emoji: '🪷', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/merchants/four-fountains-de-stress-spa.jpg' } },
  { match: /aromathai/i, visual: { emoji: '🪷', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/merchants/aromathai-day-spa.png' } },
  { match: /kairali/i, visual: { emoji: '🪷', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/merchants/kairali-ayurvedic-centre.png' } },
  { match: /ode spa|\bode\b/i, visual: { emoji: '🪷', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/merchants/ode-spa.jpg' } },
  { match: /hr wellness/i, visual: { emoji: '🪷', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300', image: '/merchants/hr-wellness-spa.png' } },
  { match: /tattva|spa/i, visual: { emoji: '🪷', badgeClass: 'bg-pink-500/12 text-pink-700 dark:text-pink-300' } },
  { match: /taxspanner/i, visual: { emoji: '🧾', badgeClass: 'bg-slate-500/12 text-slate-700 dark:text-slate-300', image: '/merchants/taxspanner.png' } },
  { match: /cleartax/i, visual: { emoji: '🧾', badgeClass: 'bg-slate-500/12 text-slate-700 dark:text-slate-300' } },
  { match: /makemytrip|\bmmt\b/i, visual: { emoji: '🧳', badgeClass: 'bg-sky-500/12 text-sky-700 dark:text-sky-300', image: '/merchants/makemytrip.png' } },
  { match: /easemytrip|cleartrip|goibibo|ixigo|yatra/i, visual: { emoji: '🧳', badgeClass: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' } },
  { match: /\bola\b/i, visual: { emoji: '🚖', badgeClass: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300', image: '/merchants/ola.png' } },
  { match: /\buber\b/i, visual: { emoji: '🚖', badgeClass: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300', image: '/merchants/uber.png' } },
  { match: /blusmart|meru|savaari/i, visual: { emoji: '🚖', badgeClass: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300' } },
];

export function getMerchantVisual(
  merchant?: string | null,
  category?: string | null,
): MerchantVisual {
  const cat = getCategoryVisual(category);
  const m = (merchant ?? '').trim();
  if (m) {
    for (const rule of MERCHANT_RULES) {
      if (rule.match.test(m)) {
        return {
          ...rule.visual,
          image: rule.visual.image ?? cat.image,
        };
      }
    }
  }
  return { emoji: cat.emoji, badgeClass: cat.tintClass, image: cat.image };
}

export function getBankVisual(name: string): BankVisual {
  const upper = name.toUpperCase();
  if (upper.includes('HDFC')) return { short: 'HDFC', logo: '/logos/hdfc.svg', gradient: 'from-[#102A43] via-[#1D4E89] to-[#0B1D30]' };
  if (upper.includes('AXIS')) return { short: 'AXIS', logo: '/logos/axis.svg', gradient: 'from-[#4A1128] via-[#831843] to-[#2D0A18]' };
  if (upper.includes('SBI')) return { short: 'SBI', logo: '/logos/sbi.svg', gradient: 'from-[#0E374D] via-[#0E7490] to-[#082433]' };
  if (upper.includes('ICICI')) return { short: 'ICICI', logo: '/logos/icici.svg', gradient: 'from-[#4A2311] via-[#9A3412] to-[#2B140A]' };
  if (upper.includes('KOTAK')) return { short: 'KOTAK', logo: '/logos/kotak.svg', gradient: 'from-[#1F2937] via-[#374151] to-[#111827]' };
  if (upper.includes('BOB') || upper.includes('BARODA')) return { short: 'BOB', logo: '/logos/bob.svg', gradient: 'from-[#134E4A] via-[#0F766E] to-[#0A2E2B]' };
  if (upper.includes('BOI') || upper.includes('BANK OF INDIA')) return { short: 'BOI', logo: '/logos/boi.png', gradient: 'from-[#1E293B] via-[#334155] to-[#0F172A]' };
  if (upper.includes('INDUS')) return { short: 'INDUS', logo: '/logos/indusind.svg', gradient: 'from-[#3B1D38] via-[#6B2158] to-[#231021]' };
  if (upper.includes('AU ')) return { short: 'AU', logo: '/logos/au.svg', gradient: 'from-[#3F204F] via-[#6D28D9] to-[#261133]' };
  if (upper.includes('YES')) return { short: 'YES', logo: '/logos/yes.svg', gradient: 'from-[#172554] via-[#1E40AF] to-[#0F172A]' };
  if (upper.includes('FEDERAL')) return { short: 'FED', logo: '/logos/federal.svg', gradient: 'from-[#0C2D48] via-[#145DA0] to-[#061A2B]' };
  if (upper.includes('IDFC')) return { short: 'IDFC', logo: '/logos/idfc.svg', gradient: 'from-[#450A0A] via-[#7F1D1D] to-[#280707]' };
  if (upper.includes('PNB') || upper.includes('PUNJAB')) return { short: 'PNB', logo: '/logos/pnb.svg', gradient: 'from-[#4C1D24] via-[#881337] to-[#2D0E14]' };
  const word = upper.split(/\s+/)[0]?.replace(/[^A-Z]/g, '').slice(0, 5) || 'CARD';
  return { short: word, gradient: 'from-[#1F2937] via-[#334155] to-[#0F172A]' };
}

/**
 * Downloaded official RuPay Select card-face artwork under `web/public/cards/`.
 * Only landscape card images look right in the wide card banner slot; vertical
 * card images are displayed neatly centered inside the bank gradient frame.
 */
export interface CardArtwork {
  src: string;
  orientation: 'landscape' | 'portrait';
}

const CARD_ARTWORK_BY_NAME: Array<{ match: RegExp; artwork: CardArtwork }> = [
  { match: /bank of india.*select.*credit|boi.*select.*credit/i, artwork: { src: '/cards/card-126.png', orientation: 'landscape' } },
  { match: /punjab national bank.*select.*credit|pnb.*select.*credit/i, artwork: { src: '/cards/card-106.png', orientation: 'landscape' } },
  { match: /sbi wealth.*select/i, artwork: { src: '/cards/card-129.png', orientation: 'portrait' } },
  { match: /sbi.*(platinum|rhodium).*debit/i, artwork: { src: '/cards/card-119.png', orientation: 'portrait' } },
  { match: /punjab national bank.*select|pnb.*rupay select/i, artwork: { src: '/cards/card-93.png', orientation: 'portrait' } },
  { match: /punjab\s*&\s*sind.*select/i, artwork: { src: '/cards/card-135.png', orientation: 'portrait' } },
  { match: /pnb.*mrb.*sangai/i, artwork: { src: '/cards/card-186.png', orientation: 'portrait' } },
  { match: /pnb.*zaggle/i, artwork: { src: '/cards/card-183.png', orientation: 'portrait' } },
  { match: /bobcard.*tiara/i, artwork: { src: '/cards/card-134.png', orientation: 'portrait' } },
  { match: /ujjivan.*select/i, artwork: { src: '/cards/card-147.png', orientation: 'portrait' } },
  { match: /utkarsh.*small finance/i, artwork: { src: '/cards/card-118.png', orientation: 'portrait' } },
  { match: /idbi.*select/i, artwork: { src: '/cards/card-82.png', orientation: 'portrait' } },
  { match: /tjsb.*select/i, artwork: { src: '/cards/card-175.png', orientation: 'portrait' } },
  { match: /union bank.*elite metal/i, artwork: { src: '/cards/card-136.png', orientation: 'portrait' } },
  { match: /indian overseas bank.*select.*credit/i, artwork: { src: '/cards/card-136.png', orientation: 'portrait' } },
];

export function getCardArtwork(cardTypeName?: string | null, cardDisplayName?: string | null): CardArtwork | null {
  const combined = `${cardTypeName ?? ''} ${cardDisplayName ?? ''}`.trim();
  if (!combined) return null;
  for (const rule of CARD_ARTWORK_BY_NAME) {
    if (rule.match.test(combined)) return rule.artwork;
  }
  return null;
}

export function getStatusEmoji(opts: {
  status: string;
  lapsed?: boolean;
  couponExpired?: boolean;
  soldFor?: number | string | null;
  portalRefusal?: string | null;
}): string {
  if (opts.portalRefusal) return '⚠️';
  if (opts.lapsed) return '⏰';
  if (opts.couponExpired) return '⌛';
  switch (opts.status) {
    case 'Not Ordered':
      return '⚪';
    case 'Ordered but Coupon not received':
      return '⏳';
    case 'Coupon Received':
      return opts.soldFor != null ? '💸' : '🎟️';
    case 'Coupon Redeemed':
      return opts.soldFor != null ? '💰' : '✅';
    case 'Skipped':
      return '⏭️';
    case 'Withdrawn':
      return '🚫';
    default:
      return '•';
  }
}
