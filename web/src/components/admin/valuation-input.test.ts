import { describe, expect, it } from 'vitest';
import { parseValuationInput } from './valuation-input';

describe('parseValuationInput', () => {
  it('does not turn empty or invalid input into a zero valuation', () => {
    for (const input of ['', '  ', 'NaN', 'Infinity', '-1', '100000000']) {
      expect(parseValuationInput(input)).toBeNull();
    }
  });

  it('preserves explicit zero and valid valuations', () => {
    expect(parseValuationInput('0')).toBe(0);
    expect(parseValuationInput(' 250.50 ')).toBe(250.5);
  });
});
