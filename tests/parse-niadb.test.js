import { describe, it, expect } from 'vitest';
import { parseNiaDbDeals, looksLikeNiaDbDeals } from '../server/parse/niadb-deals.js';

const NOW = 1_764_800_000_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

// Mirrors the shape of a whole-page copy of the NiaDB deals page: page chrome,
// then sections, each with the item name on its own line and the figures on
// the next, tab separated. The items and numbers here are invented.
const PAGE = [
  'Heads up',
  'niadb',
  'MapleStory Classic',
  'Database',
  'Search database',
  '',
  'Free Market Deals',
  'Listed under the usual price',
  '',
  'Item\tPrice each\tUsual\tUnder\tWhere\tPriced',
  '',
  'Widget Scroll: Greater',
  '4,000\t13,000\t69%\tCh 34 · FM 7\t13h ago',
  '',
  'Tiny Darts',
  '0.38,000 for sale\t1\t70%\tCh 31 · FM 1\t5h ago',
  '',
  'Green Potion',
  '15167 for sale\t35\t57%\tCh 5 · FM 16\t1h ago',
  '',
  'Nowhere Trinket',
  '254\t499\t49%\tnot given\t2d ago',
  '',
  'Seen cheap in a shop',
  'Shop prices recorded in the last 2 hours with their channel and room.',
  '',
  'Item\tPrice each\tUsual\tUnder\tWhere\tSeen',
  '',
  'Topwear Widget Scroll',
  '500\t1,999\t75%\tCh 3 · FM 1\t1h ago',
  '',
  'NPC pays more',
  'Items whose NPC Sell-back is at least their usual Free Market price.',
  '',
  'Item\tNPC Sell-back\tUsual\tNPC pays',
  '',
  'Sharp Throwing Stars',
  '25,000\t99914d\t2403% more',
  '',
  'Brown Basic Boots',
  '600\t5007d\t20% more',
  '',
  'A cozy fan database kept by a little cat family.',
  'Privacy',
  'Terms',
].join('\n');

describe('looksLikeNiaDbDeals', () => {
  it('recognises the deals page', () => {
    expect(looksLikeNiaDbDeals(PAGE)).toBe(true);
  });

  it('rejects an ordinary table', () => {
    expect(looksLikeNiaDbDeals('Item\tPrice\nArrow\t10')).toBe(false);
  });
});

describe('parseNiaDbDeals', () => {
  const { listings, npcPrices, failed } = parseNiaDbDeals(PAGE, { now: NOW, world: 'Windia' });
  const byName = (n) => listings.find((l) => l.itemName === n);

  it('pairs each item name with the figures on the following line', () => {
    expect(failed).toEqual([]);
    expect(listings.map((l) => l.itemName)).toEqual([
      'Widget Scroll: Greater', 'Tiny Darts', 'Green Potion',
      'Nowhere Trinket', 'Topwear Widget Scroll',
    ]);
  });

  it('reads a plain price, the usual price and the location', () => {
    expect(byName('Widget Scroll: Greater')).toMatchObject({
      price: 4_000, quantity: 1, typicalHint: 13_000,
      channel: 34, fmRoom: 'FM 7', world: 'Windia', kind: 'asking',
    });
  });

  it('separates a price run together with a quantity', () => {
    // "0.38,000 for sale" is 0.3 each with 8,000 for sale, and only the
    // 70%-under figure against a usual of 1 can tell those apart.
    // The fraction is kept: rounding 0.3 to 0 would destroy the margin.
    expect(byName('Tiny Darts')).toMatchObject({ price: 0.3, quantity: 8_000 });

    // "15167 for sale" is 15 each with 167 for sale, not 15,167.
    expect(byName('Green Potion')).toMatchObject({ price: 15, quantity: 167, typicalHint: 35 });
  });

  it('handles a missing location without inventing one', () => {
    expect(byName('Nowhere Trinket')).toMatchObject({
      price: 254, typicalHint: 499, channel: null, fmRoom: null,
    });
  });

  it('reads both listing sections, including "seen in a shop"', () => {
    expect(byName('Topwear Widget Scroll')).toMatchObject({
      price: 500, typicalHint: 1_999, channel: 3, fmRoom: 'FM 1',
    });
  });

  it('turns relative ages into timestamps', () => {
    expect(byName('Widget Scroll: Greater').seenAt).toBe(NOW - 13 * HOUR);
    expect(byName('Nowhere Trinket').seenAt).toBe(NOW - 2 * DAY);
  });

  it('gives every listing a fingerprint', () => {
    for (const l of listings) expect(l.fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });

  it('collects NPC sell-back prices from the third section', () => {
    expect(npcPrices).toEqual([
      // "99914d" is a usual price of 999 with a 14-day window stuck to it.
      { name: 'Sharp Throwing Stars', npcBuyPrice: 25_000, marketUsual: 999 },
      { name: 'Brown Basic Boots', npcBuyPrice: 600, marketUsual: 500 },
    ]);
  });

  it('does not treat NPC sell-back rows as buyable listings', () => {
    expect(byName('Sharp Throwing Stars')).toBeUndefined();
  });

  it('ignores page chrome above and below the sections', () => {
    expect(listings.some((l) => /cozy fan database|Privacy|niadb/.test(l.itemName))).toBe(false);
  });

  it('throws a tagged error on something that is not the deals page', () => {
    expect(() => parseNiaDbDeals('just some prose', { now: NOW }))
      .toThrowError(/does not look like the NiaDB deals page/i);
  });
});
