import { describe, it, expect } from 'vitest';
import { parseNiaDbLive, looksLikeNiaDbLive } from '../server/parse/niadb-live.js';

const NOW = 1_764_800_000_000;
const MIN = 60_000;

// Mirrors the line shape a real browser Ctrl+A / Ctrl+C produces on the live
// Free Market page: each listing is a block of lines, and only the
// quantity/location line carries tabs. Items, sellers and prices are invented;
// only the structure is copied from the real page.
//
// This fixture replaced one that had tab-only separator lines between the
// fields. That shape read perfectly and never occurred in practice, so the
// parser it protected read zero rows out of every genuine paste.
const PAGE = [
  'niadb',
  'Free Market Prices',
  'Windia',
  'Last 24 hours',
  '380,076',
  'prices observed',
  'ITEM\tPRICE EACH\tQTY\tWHERE\tWHEN\tACTIONS',
  '',
  'Demo Catalyst',
  'Stimulator',
  '30.0k',
  'SOLD\tx1\tCh 8 · Room 8',
  'Nemodol',
  'Sold just now\t',
  '',
  'Sample Leather',
  'Monster Drop',
  '75',
  'x57\tCh 12 · Room 3',
  'someseller',
  '5m ago\t',
  '',
  'Invented Helm',
  'CLEAN ACC 5 · DEX 5 · W. DEF 53 (-1) · 7 slots',
  '18k',
  'x1\tCh 15 · Room 8',
  'Diomedea',
  'just now',
  'Price dropped',
  '',
  'Pretend Wood',
  'Crafting Material',
  '250',
  'each',
  '16% under',
  'x99\tCh 5 · Room 20',
  'Juccool',
  'just now\t',
  '',
  'Barter Only Hat',
  'Cash Weapon',
  'Trade',
  'x1\tCh 2 · Room 8',
  'neoncat',
  'just now\t',
  '',
  'Made Up Star',
  'Throwing Star',
  '310k',
  'a set',
  '1 set\tCh 6 · Room 15',
  'looseball',
  '2h ago\t',
  '',
  'Nameless Cape',
  'Monster Drop',
  '4,200',
  'x3\tCh 21 · Room 1',
  'just now\t',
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

  it('reads every row that has a price, from a real browser copy', () => {
    expect(failed).toEqual([]);
    expect(listings.map((l) => l.itemName)).toEqual([
      'Demo Catalyst', 'Sample Leather', 'Invented Helm', 'Pretend Wood',
      'Made Up Star', 'Nameless Cape',
    ]);
  });

  it('never takes a header cell for an item', () => {
    for (const bad of ['ACTIONS', 'ITEM', 'PRICE EACH', 'QTY', 'WHERE', 'WHEN']) {
      expect(byName(bad)).toBeUndefined();
    }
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

  it('keeps the descriptor under the item name', () => {
    expect(byName('Sample Leather').descriptor).toBe('Monster Drop');
    expect(byName('Invented Helm').descriptor)
      .toBe('CLEAN ACC 5 · DEX 5 · W. DEF 53 (-1) · 7 slots');
  });

  it('does not mistake a stat line or a success rate for a price', () => {
    // "CLEAN ... W. DEF 53 (-1) ... 7 slots" holds plenty of digits.
    expect(byName('Invented Helm').price).toBe(18_000);
  });

  it('reads the usual price out of an "N% under" note', () => {
    // 250 at 16% under means the usual price is 250 / 0.84.
    expect(byName('Pretend Wood')).toMatchObject({
      price: 250, quantity: 99, typicalHint: 298, channel: 5, fmRoom: 'Room 20',
    });
  });

  it('leaves the usual price unknown when no note is printed', () => {
    expect(byName('Sample Leather').typicalHint).toBeNull();
  });

  it('is not derailed by a "Price dropped" trailer under a row', () => {
    // The trailer belongs to the row above it, so the next item must still be
    // read by its own name rather than called "Price dropped".
    expect(byName('Price dropped')).toBeUndefined();
    expect(byName('Pretend Wood')).toBeDefined();
  });

  it('skips a barter listing without calling it a failure', () => {
    expect(byName('Barter Only Hat')).toBeUndefined();
    expect(failed).toEqual([]);
  });

  it('reads a quantity written as a set', () => {
    expect(byName('Made Up Star')).toMatchObject({ price: 310_000, quantity: 1 });
  });

  it('copes with a row that has no seller', () => {
    expect(byName('Nameless Cape')).toMatchObject({
      price: 4_200, quantity: 3, seller: null, channel: 21, seenAt: NOW,
    });
  });

  it('turns relative times into timestamps', () => {
    expect(byName('Demo Catalyst').seenAt).toBe(NOW);
    expect(byName('Sample Leather').seenAt).toBe(NOW - 5 * MIN);
    expect(byName('Made Up Star').seenAt).toBe(NOW - 120 * MIN);
  });

  it('gives every listing a fingerprint', () => {
    for (const l of listings) expect(l.fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });

  it('keeps each row on its own seller rather than drifting', () => {
    expect(listings.map((l) => l.seller)).toEqual([
      'Nemodol', 'someseller', 'Diomedea', 'Juccool', 'looseball', null,
    ]);
  });

  it('ignores the figures in the page furniture above the table', () => {
    // "380,076 prices observed" sits above the header and must not become a row.
    expect(listings.some((l) => l.price === 380_076)).toBe(false);
  });
});
