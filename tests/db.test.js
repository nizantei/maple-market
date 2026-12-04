import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';

let dir;
let db;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maple-'));
  db = openDb(join(dir, 'test.db'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('openDb', () => {
  it('creates default settings on first open', () => {
    const settings = db.getSettings();
    expect(settings.world).toBe('Windia');
    expect(settings.budget).toBeGreaterThan(0);
    expect(settings.resaleTargetPct).toBe(0.95);
  });

  it('round-trips settings updates and leaves other fields alone', () => {
    db.updateSettings({ budget: 5_000_000, minTripProfit: 250 });

    expect(db.getSettings().budget).toBe(5_000_000);
    expect(db.getSettings().minTripProfit).toBe(250);
    expect(db.getSettings().world).toBe('Windia');
  });

  it('upserts items by lowercased name and finds them case-insensitively', () => {
    db.upsertItem({
      name: 'Blue Potion', npcSellPrice: 220, npcBuyPrice: 44,
      npcShopName: 'Potion Shop', sourceUrl: 'https://meowdb.com/x',
    });

    expect(db.findItem('  blue   POTION ')).toMatchObject({ npcSellPrice: 220, npcBuyPrice: 44 });
  });

  it('overwrites an item on a second upsert rather than duplicating', () => {
    db.upsertItem({ name: 'Blue Potion', npcSellPrice: 220 });
    db.upsertItem({ name: 'Blue Potion', npcSellPrice: 230 });

    expect(db.findItem('Blue Potion').npcSellPrice).toBe(230);
    expect(db.allItems()).toHaveLength(1);
  });

  it('inserts listings idempotently by fingerprint', () => {
    const listing = {
      fingerprint: 'fp1', itemName: 'Blue Potion', price: 180, quantity: 100,
      world: 'Windia', channel: 12, shopName: 'Shop', seller: 'P',
      kind: 'asking', seenAt: 1000,
    };
    const batch = db.createBatch({
      pastedAt: 1000, format: 'table', rowsParsed: 1, rowsFailed: 0, rawText: 'x',
    });

    expect(db.insertListings([listing], batch)).toBe(1);
    expect(db.insertListings([listing], batch)).toBe(0);
  });

  it('records price history with source=sale for sold rows and asking otherwise', () => {
    const batch = db.createBatch({
      pastedAt: 1000, format: 'table', rowsParsed: 2, rowsFailed: 0, rawText: 'x',
    });
    db.insertListings([
      { fingerprint: 'a', itemName: 'Blue Potion', price: 180, quantity: 1, world: 'Windia', kind: 'sold', seenAt: 1000 },
      { fingerprint: 'b', itemName: 'Blue Potion', price: 200, quantity: 1, world: 'Windia', kind: 'asking', seenAt: 1000 },
    ], batch);

    const history = db.historyFor('Blue Potion');
    expect(history.map((h) => h.source).sort()).toEqual(['asking', 'sale']);
  });

  it('tracks chases and reports chased fingerprints', () => {
    db.recordChase({ fingerprint: 'fp1', outcome: 'bought', boughtPrice: 180, qty: 100, notedAt: 1000 });
    expect(db.chasedFingerprints().has('fp1')).toBe(true);
  });

  it('computes realized profit from bought-and-sold chases only', () => {
    db.recordChase({ fingerprint: 'a', outcome: 'sold', boughtPrice: 180, soldPrice: 209, qty: 100, notedAt: 1000 });
    db.recordChase({ fingerprint: 'b', outcome: 'bought', boughtPrice: 180, qty: 10, notedAt: 1000 });
    db.recordChase({ fingerprint: 'c', outcome: 'gone', notedAt: 1000 });

    expect(db.realizedProfit(0)).toBe(2_900);
  });

  it('round-trips watchlist entries keyed by lowercased name', () => {
    db.addWatch({ itemName: 'Blue Potion', maxBuyPrice: 200, note: 'bulk', alertOn: 1 });
    expect(db.watchlistMap().get('blue potion')).toMatchObject({ maxBuyPrice: 200, alertOn: 1 });
  });

  it('remembers which fingerprints were alerted', () => {
    db.markAlerted(['fp1', 'fp2']);
    const set = db.alertedFingerprints();

    expect(set.has('fp1')).toBe(true);
    expect(set.has('fp3')).toBe(false);
  });

  it('excludes a batch from history when asked, so a first sighting has no history', () => {
    const batch = db.createBatch({
      pastedAt: 1000, format: 'table', rowsParsed: 1, rowsFailed: 0, rawText: 'x',
    });
    db.insertListings([
      { fingerprint: 'a', itemName: 'Odd Thing', price: 999, quantity: 1, world: 'Windia', kind: 'asking', seenAt: 1000 },
    ], batch);

    expect(db.historyFor('Odd Thing')).toHaveLength(1);
    expect(db.historyFor('Odd Thing', { excludeBatchId: batch })).toHaveLength(0);
  });

  it('returns only buyable listings from openListings', () => {
    const batch = db.createBatch({
      pastedAt: 1000, format: 'table', rowsParsed: 2, rowsFailed: 0, rawText: 'x',
    });
    db.insertListings([
      { fingerprint: 'a', itemName: 'Blue Potion', price: 180, quantity: 1, world: 'Windia', kind: 'sold', seenAt: 1000 },
      { fingerprint: 'b', itemName: 'Red Potion', price: 90, quantity: 1, world: 'Windia', kind: 'asking', seenAt: 1000 },
    ], batch);

    const open = db.openListings();
    expect(open).toHaveLength(1);
    expect(open[0].itemName).toBe('Red Potion');
  });
});
