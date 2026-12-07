import { describe, it, expect } from 'vitest';
import { parseTable } from '../server/parse/table.js';

const NOW = 1_764_800_000_000;

describe('parseTable', () => {
  it('maps columns by header name, not position', () => {
    const pasted = [
      'Item\tPrice\tQty\tChannel\tShop\tSeller',
      'Blue Potion\t180\t100\tCh 12\tCheap Pots\tSomePlayer',
    ].join('\n');

    const { listings, failed } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(failed).toEqual([]);
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      itemName: 'Blue Potion',
      price: 180,
      quantity: 100,
      channel: 12,
      shopName: 'Cheap Pots',
      seller: 'SomePlayer',
      world: 'Windia',
      kind: 'asking',
    });
  });

  it('accepts alternative header spellings', () => {
    const pasted = [
      'Name\tAsking\tStock\tCh\tUsual',
      'Red Potion\t90\t50\t3\t120',
    ].join('\n');

    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings[0]).toMatchObject({
      itemName: 'Red Potion',
      price: 90,
      quantity: 50,
      channel: 3,
      typicalHint: 120,
    });
  });

  it('splits on runs of two or more spaces when there are no tabs', () => {
    const pasted = ['Item    Price   Qty', 'Blue Potion    180    100'].join('\n');

    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings[0]).toMatchObject({ itemName: 'Blue Potion', price: 180, quantity: 100 });
  });

  it('defaults quantity to 1 when no quantity column exists', () => {
    const pasted = ['Item\tPrice', 'Maple Shield\t500000'].join('\n');
    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });
    expect(listings[0].quantity).toBe(1);
  });

  it('marks sold rows as kind=sold', () => {
    const pasted = [
      'Item\tPrice\tStatus',
      'Blue Potion\t180\tSold',
      'Red Potion\t90\tAsking',
    ].join('\n');

    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings.map((l) => l.kind)).toEqual(['sold', 'asking']);
  });

  it('converts relative ages into absolute seenAt timestamps', () => {
    const pasted = [
      'Item\tPrice\tAge',
      'Blue Potion\t180\t15m ago',
      'Red Potion\t90\t2h ago',
      'Arrow\t10\tjust now',
    ].join('\n');

    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings[0].seenAt).toBe(NOW - 15 * 60_000);
    expect(listings[1].seenAt).toBe(NOW - 2 * 3_600_000);
    expect(listings[2].seenAt).toBe(NOW);
  });

  it('falls back to now when there is no age column', () => {
    const pasted = ['Item\tPrice', 'Arrow\t10'].join('\n');
    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });
    expect(listings[0].seenAt).toBe(NOW);
  });

  it('reports unparseable rows instead of dropping them silently', () => {
    const pasted = [
      'Item\tPrice\tQty',
      'Blue Potion\t180\t100',
      'Broken Row\tnot-a-price\t5',
      '',
      'Arrow\t10\t900',
    ].join('\n');

    const { listings, failed } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings).toHaveLength(2);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ line: 2, reason: 'unreadable price' });
    expect(failed[0].text).toContain('Broken Row');
  });

  it('handles a whole-page copy: skips the chrome above and the footer below', () => {
    const pasted = [
      'Heads up', 'niadb', 'MapleStory Classic', 'Market', 'Log In',
      'Free Market Deals',
      'Item\tPrice\tQty\tChannel\tShop',
      'Blue Potion\t180\t100\tCh 12\tCheap Pots',
      'White Potion\t250\t60\tCh 7\tPotionKing',
      'A cozy fan database kept by a little cat family.',
      'BROWSE ALL', 'Items', 'Monsters', 'Privacy', 'Terms', 'English',
    ].join('\n');

    const { listings, failed } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings).toHaveLength(2);
    // The footer is not broken data, it is the end of the table. Reporting it
    // as unreadable would cry wolf on every single paste.
    expect(failed).toEqual([]);
  });

  it('keeps going past one or two broken rows inside the table', () => {
    const pasted = [
      'Item\tPrice',
      'Blue Potion\t180',
      'Broken A\tnope',
      'Broken B\tnope',
      'Arrow\t10',
    ].join('\n');

    const { listings, failed } = parseTable(pasted, { now: NOW, world: 'Windia' });

    expect(listings.map((l) => l.itemName)).toEqual(['Blue Potion', 'Arrow']);
    expect(failed).toHaveLength(2);
  });

  it('throws a tagged error when no header row can be found', () => {
    expect(() => parseTable('just some prose\nwith no columns', { now: NOW }))
      .toThrowError(/no header row/i);
  });

  it('attaches a fingerprint to every listing', () => {
    const pasted = ['Item\tPrice', 'Arrow\t10'].join('\n');
    const { listings } = parseTable(pasted, { now: NOW, world: 'Windia' });
    expect(listings[0].fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });
});
