import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { importPaste, currentDeals, currentUnknownItems } from '../server/pipeline.js';

const NOW = 1_764_800_000_000;
let dir;
let db;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maple-'));
  db = openDb(join(dir, 'test.db'));
  db.upsertItem({
    name: 'Blue Potion', npcSellPrice: 220, npcBuyPrice: 44,
    sourceUrl: 'https://meowdb.com/x',
  });
  db.updateSettings({ minTripProfit: 1, alertTripProfit: 1_000 });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const PASTE = [
  'Item\tPrice\tQty\tChannel\tShop',
  'Blue Potion\t180\t100\tCh 12\tCheap Pots',
  'Unknown Thing\t999\t1\tCh 3\tMystery',
].join('\n');

describe('importPaste', () => {
  it('imports, ranks and reports in one call', () => {
    const result = importPaste(db, PASTE, { now: NOW });

    expect(result.ok).toBe(true);
    expect(result.rowsParsed).toBe(2);
    expect(result.deals[0]).toMatchObject({
      type: 'UNDERCUT', unitMargin: 29, qtyAffordable: 100, tripProfit: 2_900,
    });
  });

  it('alerts on the first import and stays quiet on a repeat', () => {
    expect(importPaste(db, PASTE, { now: NOW }).alerts).toHaveLength(1);
    expect(importPaste(db, PASTE, { now: NOW }).alerts).toHaveLength(0);
  });

  it('surfaces items with no reference instead of hiding them', () => {
    expect(importPaste(db, PASTE, { now: NOW }).unknownItems).toContain('Unknown Thing');
  });

  it('returns a failure result for an unreadable paste and imports nothing', () => {
    const result = importPaste(db, 'prose with no table', { now: NOW });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no header row/i);
    expect(result.preview).toBe('prose with no table');
    expect(db.openListings()).toHaveLength(0);
  });

  it('excludes a chased deal from later results', () => {
    const first = importPaste(db, PASTE, { now: NOW });
    const fp = first.deals[0].listing.fingerprint;

    db.recordChase({ fingerprint: fp, outcome: 'bought', boughtPrice: 180, qty: 100, notedAt: NOW });

    expect(currentDeals(db, { now: NOW }).some((d) => d.listing.fingerprint === fp)).toBe(false);
  });
});

describe('setting a reference price inline', () => {
  it('turns an unknown item into a ranked deal once an NPC price is supplied', () => {
    const first = importPaste(db, PASTE, { now: NOW });
    expect(first.unknownItems).toContain('Unknown Thing');
    expect(first.deals.some((d) => d.listing.itemName === 'Unknown Thing')).toBe(false);

    db.upsertItem({
      name: 'Unknown Thing', npcSellPrice: 5_000, npcBuyPrice: null,
      sourceUrl: 'https://meowdb.com/y',
    });

    const after = currentDeals(db, { now: NOW });
    const deal = after.find((d) => d.listing.itemName === 'Unknown Thing');

    expect(deal).toBeDefined();
    expect(deal.type).toBe('UNDERCUT');
  });
});

describe('currentUnknownItems', () => {
  it('still reports an unknown item after the import that saw it', () => {
    importPaste(db, PASTE, { now: NOW });
    expect(currentUnknownItems(db, { now: NOW })).toContain('Unknown Thing');
  });

  it('drops an item from the list once it has a price', () => {
    importPaste(db, PASTE, { now: NOW });
    db.upsertItem({ name: 'Unknown Thing', npcSellPrice: 5_000, sourceUrl: 'x' });
    expect(currentUnknownItems(db, { now: NOW })).not.toContain('Unknown Thing');
  });
});

describe('currentDeals', () => {
  it('re-ranks stored listings without a new paste', () => {
    importPaste(db, PASTE, { now: NOW });
    expect(currentDeals(db, { now: NOW })[0].type).toBe('UNDERCUT');
  });

  it('reflects a settings change', () => {
    importPaste(db, PASTE, { now: NOW });
    db.updateSettings({ minTripProfit: 10_000 });
    expect(currentDeals(db, { now: NOW })).toEqual([]);
  });
});

describe('the funnel that accounts for every row', () => {
  it('says where each row went, and the parts add up to the whole', () => {
    const { funnel } = importPaste(db, PASTE, { now: NOW });

    expect(funnel.read).toBe(2);
    // Blue Potion at 180 against an NPC price of 220 is worth the walk;
    // Unknown Thing has nothing to judge it against.
    expect(funnel.worthWalking).toBe(1);
    expect(funnel.noReference).toBe(1);

    const accounted = funnel.sold + funnel.tooOld + funnel.noReference
      + funnel.notCheaper + funnel.tooSmall + funnel.worthWalking;
    expect(accounted).toBe(funnel.read);
  });

  it('counts a row that is too old rather than silently dropping it', () => {
    // The live page states each row's age, so this one is two hours gone.
    const stale = [
      'Item\tPrice each\tQty\tWhere\tWhen\tActions',
      '',
      'Blue Potion',
      'Potion',
      '180',
      'x100\tCh 12 · Room 4',
      'someseller',
      '2h ago\t',
      '',
    ].join('\n');
    const { funnel } = importPaste(db, stale, { now: NOW });

    expect(funnel.read).toBe(1);
    expect(funnel.tooOld).toBe(1);
    expect(funnel.worthWalking).toBe(0);
  });

  it('separates "cannot judge it" from "judged it, not cheap enough"', () => {
    // Blue Potion at 219 is below the NPC price but not by enough to clear
    // the discount threshold, which is a different answer from not knowing.
    const paste = [
      'Item\tPrice\tQty\tChannel\tShop',
      'Blue Potion\t219\t1\tCh 12\tBarely Cheaper',
    ].join('\n');
    const { funnel } = importPaste(db, paste, { now: NOW });

    expect(funnel.noReference).toBe(0);
    expect(funnel.notCheaper + funnel.tooSmall).toBe(1);
    expect(funnel.worthWalking).toBe(0);
  });
});
