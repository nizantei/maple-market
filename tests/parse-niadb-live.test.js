import { describe, it, expect } from 'vitest';
import { parseNiaDbLive, looksLikeNiaDbLive } from '../server/parse/niadb-live.js';

const NOW = 1_764_800_000_000;
const MIN = 60_000;

// Mirrors a whole-page copy of the live Free Market page. Each row is six tab
// separated fields, but several fields hold more than one line, so rows do not
// line up with lines of text. Items and sellers here are invented.
const PAGE = [
  'niadb',
  'Free Market Prices',
  'Selling',
  'Filters',
  'ITEM\tPRICE EACH\tQTY\tWHERE\tWHEN\t',
  'ACTIONS',
  '',
  '',
  'Demo Catalyst',
  'Stimulator',
  '\t',
  '30.0k',
  'SOLD\tx1\tCh 8 · Room 8',
  'Nemodol',
  '\tSold just now\t',
  '',
  '',
  'Sample Leather',
  'Monster Drop',
  '\t',
  '75',
  '\tx57\tCh 12 · Room 3',
  'someseller',
  '\t5m ago\t',
  '',
  '',
  'Barter Only Hat',
  'Cash Weapon',
  '\t',
  'Trade',
  '\tx1\tCh 2 · Room 8',
  'neoncat',
  '\tjust now\t',
  '',
  '',
  'Demo Top',
  'Throwing Star',
  '\t',
  '310k',
  'a set',
  '\t1 set\tCh 6 · Room 15',
  'looseball',
  '\t2h ago\t',
  '',
].join('\n');

describe('looksLikeNiaDbLive', () => {
  it('recognises the live page', () => {
    expect(looksLikeNiaDbLive(PAGE)).toBe(true);
  });

  it('rejects an ordinary table', () => {
    expect(looksLikeNiaDbLive('Item\tPrice\nArrow\t10')).toBe(false);
  });
});

describe('parseNiaDbLive', () => {
  const { listings, failed } = parseNiaDbLive(PAGE, { now: NOW, world: 'Windia' });
  const byName = (n) => listings.find((l) => l.itemName === n);

  it('reads every row that has a price', () => {
    expect(failed).toEqual([]);
    expect(listings.map((l) => l.itemName)).toEqual([
      'Demo Catalyst', 'Sample Leather', 'Demo Top',
    ]);
  });

  it('does not name the first row after the ACTIONS header cell', () => {
    expect(byName('ACTIONS')).toBeUndefined();
    expect(listings[0].itemName).toBe('Demo Catalyst');
  });

  it('marks a SOLD row as a completed sale, not something to buy', () => {
    expect(byName('Demo Catalyst')).toMatchObject({ kind: 'sold', price: 30_000 });
  });

  it('reads quantity, channel, room and seller', () => {
    expect(byName('Sample Leather')).toMatchObject({
      price: 75, quantity: 57, channel: 12, fmRoom: 'Room 3',
      seller: 'someseller', kind: 'asking', world: 'Windia',
    });
  });

  it('keeps the descriptor line under the item name', () => {
    expect(byName('Sample Leather').descriptor).toBe('Monster Drop');
    expect(byName('Demo Catalyst').descriptor).toBe('Stimulator');
  });

  it('skips a barter listing without calling it a failure', () => {
    expect(byName('Barter Only Hat')).toBeUndefined();
    expect(failed).toEqual([]);
  });

  it('reads a quantity written as a set', () => {
    expect(byName('Demo Top')).toMatchObject({ price: 310_000, quantity: 1 });
  });

  it('turns relative times into timestamps', () => {
    expect(byName('Demo Catalyst').seenAt).toBe(NOW);
    expect(byName('Sample Leather').seenAt).toBe(NOW - 5 * MIN);
    expect(byName('Demo Top').seenAt).toBe(NOW - 120 * MIN);
  });

  it('gives every listing a fingerprint', () => {
    for (const l of listings) expect(l.fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });

  it('resynchronises on each row rather than drifting on a stray tab', () => {
    // Every row still lands on its own seller, which only holds if the reader
    // re-anchors instead of counting fields from the start.
    expect(listings.map((l) => l.seller)).toEqual(['Nemodol', 'someseller', 'looseball']);
  });
});
