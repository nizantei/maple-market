import { describe, it, expect } from 'vitest';
import { parseMeso } from '../server/lib/meso.js';

describe('parseMeso', () => {
  it('parses plain integers', () => {
    expect(parseMeso('220')).toBe(220);
  });

  it('strips thousands separators and spaces', () => {
    expect(parseMeso('1,234,567')).toBe(1234567);
    expect(parseMeso(' 2 500 ')).toBe(2500);
  });

  it('expands k and m suffixes, case-insensitively', () => {
    expect(parseMeso('15k')).toBe(15000);
    expect(parseMeso('1.2K')).toBe(1200);
    expect(parseMeso('3m')).toBe(3000000);
    expect(parseMeso('2.5M')).toBe(2500000);
  });

  it('ignores a trailing meso unit', () => {
    expect(parseMeso('180 mesos')).toBe(180);
  });

  it('returns null for things that are not prices', () => {
    for (const bad of ['', '   ', '-', 'n/a', 'free', null, undefined, 'abc']) {
      expect(parseMeso(bad)).toBeNull();
    }
  });

  it('rejects negative and zero prices', () => {
    expect(parseMeso('-5')).toBeNull();
    expect(parseMeso('0')).toBeNull();
  });
});
