import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  name_key TEXT PRIMARY KEY, name TEXT NOT NULL,
  npc_sell_price INTEGER, npc_buy_price INTEGER,
  npc_shop_name TEXT, npc_shop_location TEXT,
  is_npc_item INTEGER NOT NULL DEFAULT 1,
  market_usual INTEGER,
  source_url TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS listings (
  fingerprint TEXT PRIMARY KEY, item_name TEXT NOT NULL,
  price INTEGER NOT NULL, quantity INTEGER NOT NULL,
  world TEXT, channel INTEGER, fm_room TEXT, shop_name TEXT, seller TEXT,
  kind TEXT NOT NULL, seen_at INTEGER NOT NULL,
  imported_at INTEGER NOT NULL, import_batch_id INTEGER,
  typical_hint REAL, descriptor TEXT, source TEXT
);
CREATE TABLE IF NOT EXISTS price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name_key TEXT NOT NULL,
  price INTEGER NOT NULL, quantity INTEGER, seen_at INTEGER NOT NULL, source TEXT NOT NULL,
  import_batch_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_history_item ON price_history(name_key, seen_at);
CREATE TABLE IF NOT EXISTS chases (
  fingerprint TEXT PRIMARY KEY, outcome TEXT NOT NULL,
  bought_price INTEGER, sold_price INTEGER, qty INTEGER, noted_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS watchlist (
  name_key TEXT PRIMARY KEY, item_name TEXT NOT NULL,
  max_buy_price INTEGER NOT NULL, note TEXT, alert_on INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS alerted (fingerprint TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pasted_at INTEGER NOT NULL,
  format TEXT, rows_parsed INTEGER, rows_failed INTEGER, raw_text TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  budget INTEGER NOT NULL, min_profit_per_unit INTEGER NOT NULL,
  min_trip_profit INTEGER NOT NULL, discount_threshold_pct REAL NOT NULL,
  resale_target_pct REAL NOT NULL, max_listing_age_min INTEGER NOT NULL,
  alert_trip_profit INTEGER NOT NULL, world TEXT NOT NULL
);
`;

const DEFAULTS = {
  // Zero, not one: stacked goods earn through volume. Arrows at 0.3 with a
  // 0.7 margin and 8,000 in stock are worth 5,600 on the trip, and a
  // per-unit floor of 1 would throw that away. min_trip_profit is the
  // filter that actually matters.
  budget: 1_000_000, min_profit_per_unit: 0, min_trip_profit: 500,
  discount_threshold_pct: 0.1, resale_target_pct: 0.95,
  // The live feed only carries the last ~10 minutes of sightings, measured.
  // Anything older is a listing nobody has seen lately.
  max_listing_age_min: 15, alert_trip_profit: 5_000, world: 'Windia',
};

const SETTING_COLUMNS = {
  budget: 'budget', minProfitPerUnit: 'min_profit_per_unit',
  minTripProfit: 'min_trip_profit', discountThresholdPct: 'discount_threshold_pct',
  resaleTargetPct: 'resale_target_pct', maxListingAgeMin: 'max_listing_age_min',
  alertTripProfit: 'alert_trip_profit', world: 'world',
};

const key = (name) => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

const camel = (row) => {
  if (!row) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  return out;
};

export function openDb(file) {
  mkdirSync(dirname(file), { recursive: true });
  const raw = new Database(file);
  raw.pragma('journal_mode = WAL');
  raw.exec(SCHEMA);

  // Add columns introduced after a database was first created, so an existing
  // local database keeps its history instead of having to be thrown away.
  const columns = raw.prepare('PRAGMA table_info(listings)').all().map((c) => c.name);
  if (!columns.includes('typical_hint')) {
    raw.exec('ALTER TABLE listings ADD COLUMN typical_hint REAL');
  }
  if (!columns.includes('descriptor')) {
    raw.exec('ALTER TABLE listings ADD COLUMN descriptor TEXT');
  }
  if (!columns.includes('source')) {
    raw.exec('ALTER TABLE listings ADD COLUMN source TEXT');
  }
  const itemCols = raw.prepare('PRAGMA table_info(items)').all().map((c) => c.name);
  if (!itemCols.includes('market_usual')) {
    raw.exec('ALTER TABLE items ADD COLUMN market_usual INTEGER');
  }

  const cols = Object.keys(DEFAULTS);
  raw.prepare(
    `INSERT OR IGNORE INTO settings (id, ${cols.join(', ')})
     VALUES (1, ${cols.map(() => '?').join(', ')})`
  ).run(...cols.map((c) => DEFAULTS[c]));

  return {
    close: () => raw.close(),

    getSettings: () => camel(raw.prepare('SELECT * FROM settings WHERE id = 1').get()),

    updateSettings(patch) {
      const entries = Object.entries(patch ?? {})
        .filter(([k, v]) => SETTING_COLUMNS[k] && v !== undefined && v !== null);
      if (!entries.length) return;
      raw.prepare(
        `UPDATE settings SET ${entries.map(([k]) => `${SETTING_COLUMNS[k]} = ?`).join(', ')}
         WHERE id = 1`
      ).run(...entries.map(([, v]) => v));
    },

    upsertItem(item) {
      raw.prepare(`
        INSERT INTO items (name_key, name, npc_sell_price, npc_buy_price, npc_shop_name,
                           npc_shop_location, is_npc_item, source_url, updated_at)
        VALUES (@nameKey, @name, @npcSellPrice, @npcBuyPrice, @npcShopName,
                @npcShopLocation, @isNpcItem, @sourceUrl, @updatedAt)
        ON CONFLICT(name_key) DO UPDATE SET
          name = excluded.name, npc_sell_price = excluded.npc_sell_price,
          npc_buy_price = excluded.npc_buy_price, npc_shop_name = excluded.npc_shop_name,
          npc_shop_location = excluded.npc_shop_location, is_npc_item = excluded.is_npc_item,
          source_url = excluded.source_url, updated_at = excluded.updated_at
      `).run({
        nameKey: key(item.name), name: item.name,
        npcSellPrice: item.npcSellPrice ?? null, npcBuyPrice: item.npcBuyPrice ?? null,
        npcShopName: item.npcShopName ?? null, npcShopLocation: item.npcShopLocation ?? null,
        isNpcItem: item.isNpcItem ?? 1, sourceUrl: item.sourceUrl ?? null,
        updatedAt: item.updatedAt ?? Date.now(),
      });
    },

    // The usual market price, learned from the deals page. Kept on the item so
    // a live listing of the same thing can be judged against it later, when
    // the live feed itself carries no usual price.
    setMarketUsual(name, marketUsual) {
      raw.prepare(`
        INSERT INTO items (name_key, name, market_usual, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(name_key) DO UPDATE SET
          market_usual = excluded.market_usual, updated_at = excluded.updated_at
      `).run(key(name), name, marketUsual, Date.now());
    },

    // Records what an NPC pays for an item, leaving every other field alone.
    // A plain upsert would wipe the seeded sell price, which is read from a
    // NiaDB page and must not be lost to an import that does not carry it.
    setNpcBuyPrice(name, npcBuyPrice, sourceUrl = null) {
      raw.prepare(`
        INSERT INTO items (name_key, name, npc_buy_price, source_url, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(name_key) DO UPDATE SET
          npc_buy_price = excluded.npc_buy_price, updated_at = excluded.updated_at
      `).run(key(name), name, npcBuyPrice, sourceUrl, Date.now());
    },

    findItem: (name) =>
      camel(raw.prepare('SELECT * FROM items WHERE name_key = ?').get(key(name))),

    allItems: () => raw.prepare('SELECT * FROM items').all().map(camel),

    createBatch: (b) => raw.prepare(
      `INSERT INTO import_batches (pasted_at, format, rows_parsed, rows_failed, raw_text)
       VALUES (?, ?, ?, ?, ?)`
    ).run(b.pastedAt, b.format, b.rowsParsed, b.rowsFailed, b.rawText).lastInsertRowid,

    insertListings(listings, batchId) {
      const insertListing = raw.prepare(`
        INSERT OR IGNORE INTO listings
          (fingerprint, item_name, price, quantity, world, channel, fm_room, shop_name,
           seller, kind, seen_at, imported_at, import_batch_id, typical_hint, descriptor, source)
        VALUES (@fingerprint, @itemName, @price, @quantity, @world, @channel, @fmRoom,
                @shopName, @seller, @kind, @seenAt, @importedAt, @batchId, @typicalHint, @descriptor, @source)
      `);
      const insertHistory = raw.prepare(
        `INSERT INTO price_history (name_key, price, quantity, seen_at, source, import_batch_id)
         VALUES (?, ?, ?, ?, ?, ?)`
      );

      const run = raw.transaction((rows) => {
        let inserted = 0;
        for (const l of rows) {
          const result = insertListing.run({
            fingerprint: l.fingerprint, itemName: l.itemName, price: l.price,
            quantity: l.quantity, world: l.world ?? null, channel: l.channel ?? null,
            fmRoom: l.fmRoom ?? null, shopName: l.shopName ?? null, seller: l.seller ?? null,
            kind: l.kind, seenAt: l.seenAt, importedAt: Date.now(), batchId,
            typicalHint: l.typicalHint ?? null, descriptor: l.descriptor ?? null,
            source: l.source ?? null,
          });
          if (result.changes === 0) continue;
          inserted += 1;
          insertHistory.run(
            key(l.itemName), l.price, l.quantity, l.seenAt,
            l.kind === 'sold' ? 'sale' : 'asking', batchId
          );
        }
        return inserted;
      });

      return run(listings);
    },

    // `excludeBatchId` values an item against what was known BEFORE a paste.
    // Without it, a first-ever sighting would be valued against its own row and
    // would look like a known market price instead of an unknown item.
    historyFor: (name, { excludeBatchId = null } = {}) => (
      excludeBatchId === null
        ? raw.prepare(
            'SELECT price, seen_at AS seenAt, source FROM price_history WHERE name_key = ?'
          ).all(key(name))
        : raw.prepare(
            `SELECT price, seen_at AS seenAt, source FROM price_history
             WHERE name_key = ? AND (import_batch_id IS NULL OR import_batch_id != ?)`
          ).all(key(name), excludeBatchId)
    ),

    recordChase: (c) => raw.prepare(`
      INSERT INTO chases (fingerprint, outcome, bought_price, sold_price, qty, noted_at)
      VALUES (@fingerprint, @outcome, @boughtPrice, @soldPrice, @qty, @notedAt)
      ON CONFLICT(fingerprint) DO UPDATE SET
        outcome = excluded.outcome, bought_price = excluded.bought_price,
        sold_price = excluded.sold_price, qty = excluded.qty, noted_at = excluded.noted_at
    `).run({
      fingerprint: c.fingerprint, outcome: c.outcome,
      boughtPrice: c.boughtPrice ?? null, soldPrice: c.soldPrice ?? null,
      qty: c.qty ?? null, notedAt: c.notedAt ?? Date.now(),
    }),

    chasedFingerprints: () =>
      new Set(raw.prepare('SELECT fingerprint FROM chases').all().map((r) => r.fingerprint)),

    realizedProfit: (since = 0) => raw.prepare(`
      SELECT COALESCE(SUM((sold_price - bought_price) * qty), 0) AS total
      FROM chases
      WHERE outcome = 'sold' AND sold_price IS NOT NULL
        AND bought_price IS NOT NULL AND noted_at >= ?
    `).get(since).total,

    addWatch: (w) => raw.prepare(`
      INSERT INTO watchlist (name_key, item_name, max_buy_price, note, alert_on)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(name_key) DO UPDATE SET
        max_buy_price = excluded.max_buy_price, note = excluded.note,
        alert_on = excluded.alert_on
    `).run(key(w.itemName), w.itemName, w.maxBuyPrice, w.note ?? null, w.alertOn ?? 1),

    removeWatch: (itemName) =>
      raw.prepare('DELETE FROM watchlist WHERE name_key = ?').run(key(itemName)),

    watchlistMap: () => new Map(
      raw.prepare('SELECT * FROM watchlist').all().map((r) => [
        r.name_key,
        {
          itemName: r.item_name, maxBuyPrice: r.max_buy_price,
          note: r.note, alertOn: r.alert_on,
        },
      ])
    ),

    markAlerted(fingerprints) {
      const stmt = raw.prepare('INSERT OR IGNORE INTO alerted (fingerprint, at) VALUES (?, ?)');
      const now = Date.now();
      raw.transaction((list) => { for (const fp of list) stmt.run(fp, now); })(fingerprints);
    },

    alertedFingerprints: () =>
      new Set(raw.prepare('SELECT fingerprint FROM alerted').all().map((r) => r.fingerprint)),

    openListings: () => raw.prepare(
      `SELECT fingerprint, item_name AS itemName, price, quantity, world, channel,
              fm_room AS fmRoom, shop_name AS shopName, seller, kind, seen_at AS seenAt,
              typical_hint AS typicalHint, descriptor, source
       FROM listings WHERE kind = 'asking'`
    ).all(),
  };
}
