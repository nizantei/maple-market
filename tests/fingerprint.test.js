import { describe, it, expect } from 'vitest';
import { fingerprint } from '../server/lib/fingerprint.js';

const base = {
  itemName: 'Blue Potion',
  price: 180,
  world: 'Windia',
  channel: 12,
  shopName: 'Cheap Pots',
  seller: 'SomePlayer',
};

describe('fingerprint', () => {
  it('is stable across calls', () => {
    expect(fingerprint(base)).toBe(fingerprint({ ...base }));
  });

  it('ignores quantity, so a partially sold stack matches', () => {
    expect(fingerprint({ ...base, quantity: 100 })).toBe(
      fingerprint({ ...base, quantity: 40 })
    );
  });

  it('ignores seenAt, so a re-sighting matches', () => {
    expect(fingerprint({ ...base, seenAt: 1 })).toBe(
      fingerprint({ ...base, seenAt: 999999 })
    );
  });

  it('is case and whitespace insensitive on names', () => {
    expect(fingerprint({ ...base, itemName: '  blue   potion ' })).toBe(
      fingerprint(base)
    );
  });

  it('changes when the price changes', () => {
    expect(fingerprint({ ...base, price: 181 })).not.toBe(fingerprint(base));
  });

  it('changes when the channel changes', () => {
    expect(fingerprint({ ...base, channel: 13 })).not.toBe(fingerprint(base));
  });

  it('treats missing optional fields as empty, not as undefined text', () => {
    const fp = fingerprint({ itemName: 'Arrow', price: 10 });
    expect(fp).toMatch(/^[0-9a-f]{32}$/);
    expect(fp).toBe(fingerprint({ itemName: 'Arrow', price: 10, seller: null }));
  });
});
