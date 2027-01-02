import { describe, expect, it } from 'vitest';
import {
  getBankVisual,
  getCardArtwork,
  getCategoryVisual,
  getMerchantVisual,
  getStatusEmoji,
} from './visuals';

describe('visuals helpers', () => {
  it('maps benefit categories to emojis and downloaded icons with safe fallback', () => {
    expect(getCategoryVisual('Spa Services')).toMatchObject({ emoji: '💆', image: '/categories/spa-services.png' });
    expect(getCategoryVisual('OTT Entertainment')).toMatchObject({ emoji: '📺', image: '/categories/ott-entertainment.png' });
    expect(getCategoryVisual('Gym Access')).toMatchObject({ emoji: '🏋️', image: '/categories/fitness-access.png' });
    expect(getCategoryVisual('Online Groceries')).toMatchObject({ emoji: '🛒', image: '/categories/online-groceries.png' });
    expect(getCategoryVisual('Something Unknown').emoji).toBe('🎁');
    expect(getCategoryVisual('Something Unknown').image).toBeUndefined();
    expect(getCategoryVisual(null).emoji).toBe('🎁');
  });

  it('prefers specific merchant logo over category icon fallback', () => {
    expect(getMerchantVisual('Swiggy One', 'Food Delivery')).toMatchObject({ emoji: '🧡', image: '/merchants/swiggy-one.png' });
    expect(getMerchantVisual('BookMyShow', 'Entertainment')).toMatchObject({ emoji: '🎟️', image: '/merchants/bookmyshow.png' });
    expect(getMerchantVisual('Unknown Local Spa', 'Spa Services')).toMatchObject({ emoji: '🪷', image: '/categories/spa-services.png' });
    expect(getMerchantVisual('Mystery Vendor', 'Health Check Up')).toMatchObject({ emoji: '🩺', image: '/categories/health-check-up.png' });
  });

  it('matches bundled bank logos', () => {
    expect(getBankVisual('HDFC Bank Select').logo).toBe('/logos/hdfc.svg');
    expect(getBankVisual('Bank of India RuPay').logo).toBe('/logos/boi.png');
    expect(getBankVisual('Custom Co-op Bank').logo).toBeUndefined();
  });

  it('maps downloaded RuPay card artwork with orientation', () => {
    expect(getCardArtwork('Bank of India RuPay Select Credit Card')).toEqual({
      src: '/cards/card-126.png',
      orientation: 'landscape',
    });
    expect(getCardArtwork('SBI Wealth RuPay Select Card')).toEqual({
      src: '/cards/card-129.png',
      orientation: 'portrait',
    });
    expect(getCardArtwork('Axis Bank RuPay Select Card')).toBeNull();
  });

  it('maps statuses and derived flags to emojis', () => {
    expect(getStatusEmoji({ status: 'Not Ordered', lapsed: true })).toBe('⏰');
    expect(getStatusEmoji({ status: 'Coupon Received', couponExpired: true })).toBe('⌛');
    expect(getStatusEmoji({ status: 'Coupon Received', soldFor: 500 })).toBe('💸');
    expect(getStatusEmoji({ status: 'Coupon Redeemed' })).toBe('✅');
    expect(getStatusEmoji({ status: 'Not Ordered', portalRefusal: 'card_limit_reached' })).toBe('⚠️');
  });
});
