import { describe, it, expect } from 'vitest';
import { rankDeals } from '../server/rank/rank.js';

const NOW = 1_764_800_000_000;
const MIN = 60_000;

const SETTINGS = {
  budget: 1_000_000,
  minProfitPerUnit: 1,
  minTripProfit: 100,
  maxListingAgeMin: 60,
  world: 'Windia',
};

const deal = (over = {}) => ({
  type: 'UNDERCUT',
  unitMargin: 29,
  target: 209,
  confidence: 'high',
  upside: null,
  reference: { kind: 'npc' },
  ...over,
  listing: {
    fingerprint: 'fp-default',
    itemName: 'Blue Potion',
    price: 180,
    quantity: 100,
    world: 'Windia',
    seenAt: NOW,
    ...over.listing,
  },
});

describe('rankDeals', () => {
  it('ranks by trip profit, not by discount percentage', () => {
    const singleBigDiscount = deal({
      unitMargin: 50_000,
      listing: { fingerprint: 'a', itemName: 'Rare Hat', price: 50_000, quantity: 1 },
    });
    const bigStack = deal({
      unitMargin: 30,
      listing: { fingerprint: 'b', itemName: 'Blue Potion', price: 180, quantity: 100 },
    });

    const ranked = rankDeals([bigStack, singleBigDiscount], SETTINGS, { now: NOW, chased: new Set() });

    expect(ranked[0].tripProfit).toBe(50_000);
    expect(ranked[1].tripProfit).toBe(3_000);
  });

  it('puts a big stack above a flashier single item when the stack earns more', () => {
    const single = deal({
      unitMargin: 1_000,
      listing: { fingerprint: 'a', itemName: 'Rare Hat', price: 50_000, quantity: 1 },
    });
    const stack = deal({
      unitMargin: 30,
      listing: { fingerprint: 'b', itemName: 'Blue Potion', price: 180, quantity: 100 },
    });

    const ranked = rankDeals([single, stack], SETTINGS, { now: NOW, chased: new Set() });

    expect(ranked[0].listing.itemName).toBe('Blue Potion');
    expect(ranked[0].tripProfit).toBe(3_000);
  });

  it('caps quantity by the budget', () => {
    const d = deal({
      unitMargin: 30,
      listing: { fingerprint: 'c', price: 180, quantity: 100 },
    });

    const ranked = rankDeals([d], { ...SETTINGS, budget: 1_800 }, { now: NOW, chased: new Set() });

    expect(ranked[0].qtyAffordable).toBe(10);
    expect(ranked[0].tripProfit).toBe(300);
  });

  it('drops deals the budget cannot afford at all', () => {
    const d = deal({ listing: { fingerprint: 'd', price: 5_000, quantity: 1 } });
    expect(rankDeals([d], { ...SETTINGS, budget: 100 }, { now: NOW, chased: new Set() })).toEqual([]);
  });

  it('filters out deals below the minimum trip profit', () => {
    const d = deal({ unitMargin: 1, listing: { fingerprint: 'e', price: 10, quantity: 5 } });
    expect(rankDeals([d], SETTINGS, { now: NOW, chased: new Set() })).toEqual([]);
  });

  it('filters out deals below the minimum unit margin', () => {
    const d = deal({ unitMargin: 2, listing: { fingerprint: 'f', price: 10, quantity: 1000 } });
    const ranked = rankDeals([d], { ...SETTINGS, minProfitPerUnit: 5 }, { now: NOW, chased: new Set() });
    expect(ranked).toEqual([]);
  });

  it('excludes already chased fingerprints', () => {
    const d = deal({ listing: { fingerprint: 'chased-one' } });
    const ranked = rankDeals([d], SETTINGS, { now: NOW, chased: new Set(['chased-one']) });
    expect(ranked).toEqual([]);
  });

  it('excludes other worlds', () => {
    const d = deal({ listing: { fingerprint: 'g', world: 'Scania' } });
    expect(rankDeals([d], SETTINGS, { now: NOW, chased: new Set() })).toEqual([]);
  });

  it('keeps stale deals but marks them, and sorts them last', () => {
    const fresh = deal({ listing: { fingerprint: 'h', itemName: 'Fresh', quantity: 10 } });
    const stale = deal({
      unitMargin: 10_000,
      listing: { fingerprint: 'i', itemName: 'Stale', quantity: 10, seenAt: NOW - 120 * MIN },
    });

    const ranked = rankDeals([stale, fresh], SETTINGS, { now: NOW, chased: new Set() });

    expect(ranked.map((d) => d.listing.itemName)).toEqual(['Fresh', 'Stale']);
    expect(ranked[1].stale).toBe(true);
    expect(ranked[0].stale).toBe(false);
  });

  it('computes age in minutes', () => {
    const d = deal({ listing: { fingerprint: 'j', seenAt: NOW - 15 * MIN } });
    expect(rankDeals([d], SETTINGS, { now: NOW, chased: new Set() })[0].ageMin).toBe(15);
  });

  it('prefers high confidence when trip profit ties', () => {
    const low = deal({
      confidence: 'low',
      listing: { fingerprint: 'k', itemName: 'LowConf', price: 100, quantity: 10 },
    });
    const high = deal({
      confidence: 'high',
      listing: { fingerprint: 'l', itemName: 'HighConf', price: 100, quantity: 10 },
    });

    const ranked = rankDeals([low, high], SETTINGS, { now: NOW, chased: new Set() });

    expect(ranked[0].listing.itemName).toBe('HighConf');
  });
});
