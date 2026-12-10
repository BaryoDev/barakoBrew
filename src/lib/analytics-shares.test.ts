import { describe, it, expect } from 'vitest';
import { sharesOf } from './analytics-shares';

describe('sharesOf', () => {
  it('adds up to 100 where plain rounding would not', () => {
    const shares = sharesOf([1, 1, 1]);
    expect(shares).toHaveLength(3);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expect(sharesOf([4, 6, 3])).toEqual([31, 46, 23]);
  });

  it('gives the biggest value the biggest share', () => {
    const shares = sharesOf([9, 1]);
    expect(shares).toEqual([90, 10]);
  });

  it('gives zeros, not a made-up share, when there is nothing to share', () => {
    expect(sharesOf([0, 0])).toEqual([0, 0]);
    expect(sharesOf([])).toEqual([]);
  });

  it('ignores a negative value', () => {
    expect(sharesOf([-5, 5])).toEqual([0, 100]);
  });
});
