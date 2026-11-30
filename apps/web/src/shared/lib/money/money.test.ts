import { describe, expect, it } from 'vitest';

import { formatMoneyMinor, parseMoneyToMinor } from './money';

describe('money minor units', () => {
  it('formats integer minor units without fractional number arithmetic', () => {
    expect(formatMoneyMinor(1_234_567_89)).toBe('1 234 567,89 ₽');
    expect(formatMoneyMinor(5)).toBe('0,05 ₽');
    expect(formatMoneyMinor(-1_250)).toBe('−12,50 ₽');
  });

  it('parses ruble input into exact integer minor units', () => {
    expect(parseMoneyToMinor('1234,56')).toBe(123_456);
    expect(parseMoneyToMinor('1234.5')).toBe(123_450);
    expect(parseMoneyToMinor('7')).toBe(700);
  });

  it('rejects invalid or fractional inputs beyond kopecks', () => {
    expect(parseMoneyToMinor('1.234')).toBeNull();
    expect(parseMoneyToMinor('-10')).toBeNull();
    expect(parseMoneyToMinor('abc')).toBeNull();
  });
});
