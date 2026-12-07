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
  // A shared-shop record: no stock count, no seller, and two trailing times.
  'Imaginary Jacket',
  'Cash Top',
  '90.0k',
  'Sold\tUnknown\tCh 29 · Room 9\t',
  'Sold 12h ago',
  'Added 10m ago',
  '',
  'Notional Cap',
  'Cash Hat',
  '80.0k',
  'Asking',
  'Unknown\tCh 12 · Room 7\t',
  'Added 10m ago',
  '',
  'Fictitious Slippers',
  'Cash Shoes',
  '115.0k',
  'Sold\tUnknown\tLocation unknown\t',
  'Sold 12h ago',
  'Added 10m ago',
  '',
  'Notional Shouldermail',
  'Clean W. DEF 76 (+1) · 7 slots',
  '16k',
  'x1\tDirect',
  'Reflecting',
  '4m ago\t',
  '',
  'Imagined Ribbon',
  'Monster Drop',
  '59',
  'each',
  '20% over',
  'x110\tCh 6 · Room 15',
  'kahzdemo',
  'just now\t',
  '',
  'Invented Ingot',
  'Ore & Mineral',
  '844',
  'each',
  'about usual',
  'x113\tCh 17 · Room 1',
  'demoseller',
  '6m ago\t',
  '',
].join('\n');

// The header is styled uppercase in CSS, so a screen reading shows
// "ITEM  PRICE EACH" while the clipboard carries this. Matching the rendered
// form meant no real paste was ever recognised.
const REAL_HEADER_CASE = PAGE.replace(
  'ITEM\tPRICE EACH\tQTY\tWHERE\tWHEN\tACTIONS',
  'Item\tPrice each\tQty\tWhere\tWhen\tActions',
);

describe('looksLikeNiaDbLive', () => {
  it('recognises the live page', () => {
    expect(looksLikeNiaDbLive(PAGE)).toBe(true);
  });

  it('rejects an ordinary table', () => {
    expect(looksLikeNiaDbLive('Item\tPrice\nArrow\t10')).toBe(false);
  });

  it('recognises the header as the clipboard actually spells it', () => {
    // The page renders it uppercase through CSS; the copied text is title case.
    expect(looksLikeNiaDbLive(REAL_HEADER_CASE)).toBe(true);
  });
});

describe('parseNiaDbLive, header casing', () => {
  it('reads the same rows whichever case the header arrives in', () => {
    const upper = parseNiaDbLive(PAGE, { now: NOW, world: 'Windia' });
    const title = parseNiaDbLive(REAL_HEADER_CASE, { now: NOW, world: 'Windia' });

    expect(title.listings.map((l) => l.itemName)).toEqual(upper.listings.map((l) => l.itemName));
    expect(title.failed).toEqual([]);
  });
});

describe('parseNiaDbLive', () => {
  const { listings, failed } = parseNiaDbLive(PAGE, { now: NOW, world: 'Windia' });
  const byName = (n) => listings.find((l) => l.itemName === n);

  it('reads every row that has a price, from a real browser copy', () => {
    expect(failed).toEqual([]);
    expect(listings.map((l) => l.itemName)).toEqual([
      'Demo Catalyst', 'Sample Leather', 'Invented Helm', 'Pretend Wood',
      'Made Up Star', 'Nameless Cape', 'Imaginary Jacket', 'Notional Cap',
      'Fictitious Slippers', 'Notional Shouldermail', 'Imagined Ribbon',
      'Invented Ingot',
    ]);
  });

  it('reads a shared-shop row that gives no stock count', () => {
    expect(byName('Imaginary Jacket')).toMatchObject({
      price: 90_000, quantity: 1, channel: 29, fmRoom: 'Room 9',
      kind: 'sold', seller: null,
    });
  });

  it('reads a row whose only marker is "Asking"', () => {
    expect(byName('Notional Cap')).toMatchObject({
      price: 80_000, quantity: 1, channel: 12, kind: 'asking',
    });
  });

  it('keeps a row whose location is unknown, without inventing one', () => {
    expect(byName('Fictitious Slippers')).toMatchObject({
      price: 115_000, channel: null, fmRoom: null,
    });
  });

  it('records a direct trade as such rather than as a shop', () => {
    expect(byName('Notional Shouldermail')).toMatchObject({
      price: 16_000, channel: null, fmRoom: 'Direct trade', seller: 'Reflecting',
    });
  });

  it('never lets a trailing time line become a seller or the next item name', () => {
    // "Added 10m ago" sits where a seller would. Misreading it costs two rows:
    // this one gets a timestamp for a seller, the next loses its name.
    expect(listings.some((l) => /ago$/i.test(String(l.seller ?? '')))).toBe(false);
    expect(byName('Cash Top')).toBeUndefined();
    expect(byName('Added 10m ago')).toBeUndefined();
  });

  it('reads the usual price out of an "N% over" note', () => {
    // 59 at 20% over means the usual price is 59 / 1.2.
    expect(byName('Imagined Ribbon')).toMatchObject({ price: 59, typicalHint: 49 });
  });

  it('treats "about usual" as the price being the going rate', () => {
    expect(byName('Invented Ingot')).toMatchObject({ price: 844, typicalHint: 844 });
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
      null, null, null, 'Reflecting', 'kahzdemo', 'demoseller',
    ]);
  });

  it('ignores the figures in the page furniture above the table', () => {
    // "380,076 prices observed" sits above the header and must not become a row.
    expect(listings.some((l) => l.price === 380_076)).toBe(false);
  });
});
