# Maple Market Deal Desk Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local web app that takes pasted NiaDB Free Market data, ranks Windia listings by how much profit they can actually make on one trip, and tells the user where to walk to buy them.

**Architecture:** Pure functions do all the thinking (parse, value, classify, rank, alert-decide) with no I/O, no database and no clock — time is always a parameter. A thin Fastify server and a SQLite module are the only side-effecting code. The browser UI is three plain files, no build step.

**Tech Stack:** Node 22, Fastify 5, better-sqlite3, Vitest, vanilla ES modules in the browser.

**Spec:** `docs/superpowers/specs/2026-12-04-maple-market-deal-desk-design.md`

---

## File Structure

| File | Responsibility |
|---|---|
| `package.json` | deps, `npm start`, `npm test` |
| `server/lib/meso.js` | parse meso strings (`1,234`, `15k`, `3m`) to numbers |
| `server/lib/fingerprint.js` | stable listing identity hash |
| `server/parse/detect.js` | decide which parser a pasted blob needs |
| `server/parse/table.js` | tab/multi-space table paste to `Listing[]` |
| `server/rank/valuation.js` | item to reference prices (`npc` / `market` / `unknown`) |
| `server/rank/profit.js` | `Listing` + reference to classified `Deal` |
| `server/rank/rank.js` | `Deal[]` + settings to ordered, filtered list |
| `server/alerts.js` | which deals are alert-worthy |
| `server/db.js` | SQLite schema and queries |
| `server/pipeline.js` | wire parse to valuation to rank to alerts |
| `server/index.js` | Fastify server, JSON API, static hosting |
| `data/npc-prices.json` | seeded NPC prices, each with a NiaDB source URL |
| `web/index.html`, `web/app.js`, `web/style.css` | the single page |
| `README.md` | NiaDB credit and link (required before the permission email) |

Pure modules (`lib/`, `parse/`, `rank/`, `alerts.js`) import nothing from `db.js` or `index.js`. That is what makes them testable without a server.

---

## Task 1: Scaffold and prove the toolchain

**Files:**
- Create: `package.json`, `vitest.config.js`, `server/lib/meso.js`, `tests/meso.test.js`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "maple-market",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node server/index.js",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@fastify/static": "^8.0.0",
    "better-sqlite3": "^11.5.0",
    "fastify": "^5.1.0"
  },
  "devDependencies": {
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Install**

Run: `npm install`

Expected: completes, `node_modules/` appears. `better-sqlite3` ships prebuilt binaries for Node 22 on Windows; if it tries to compile from source and fails, that is the one dependency to report back rather than fight.

- [ ] **Step 3: Create `vitest.config.js`**

```js
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.js'], environment: 'node' },
});
```

- [ ] **Step 4: Write the failing test** — `tests/meso.test.js`

```js
import { describe, it, expect } from 'vitest';
import { parseMeso } from '../server/lib/meso.js';

describe('parseMeso', () => {
  it('parses plain integers', () => {
    expect(parseMeso('220')).toBe(220);
  });

  it('strips thousands separators and spaces', () => {
    expect(parseMeso('1,234,567')).toBe(1234567);
    expect(parseMeso(' 2 500 ')).toBe(2500);
  });

  it('expands k and m suffixes, case-insensitively', () => {
    expect(parseMeso('15k')).toBe(15000);
    expect(parseMeso('1.2K')).toBe(1200);
    expect(parseMeso('3m')).toBe(3000000);
    expect(parseMeso('2.5M')).toBe(2500000);
  });

  it('ignores a trailing meso unit', () => {
    expect(parseMeso('180 mesos')).toBe(180);
  });

  it('returns null for things that are not prices', () => {
    for (const bad of ['', '   ', '-', 'n/a', 'free', null, undefined, 'abc']) {
      expect(parseMeso(bad)).toBeNull();
    }
  });

  it('rejects negative and zero prices', () => {
    expect(parseMeso('-5')).toBeNull();
    expect(parseMeso('0')).toBeNull();
  });
});
```

- [ ] **Step 5: Run it and confirm it fails**

Run: `npm test -- tests/meso.test.js`

Expected: FAIL — cannot resolve `../server/lib/meso.js`.

- [ ] **Step 6: Implement** — `server/lib/meso.js`

```js
// Parse a meso amount as it appears in pasted market data.
// Returns a positive integer, or null when the text is not a price.
export function parseMeso(raw) {
  if (typeof raw !== 'string') return null;

  // Drop a trailing unit word, then separators. Keep the k/m suffix.
  const cleaned = raw
    .toLowerCase()
    .replace(/\bmesos?\b/g, '')
    .replace(/[,\s]/g, '');

  const match = /^(\d+(?:\.\d+)?)([km])?$/.exec(cleaned);
  if (!match) return null;

  const multiplier = match[2] === 'm' ? 1_000_000 : match[2] === 'k' ? 1_000 : 1;
  const value = Math.round(Number(match[1]) * multiplier);

  return value > 0 ? value : null;
}
```

- [ ] **Step 7: Run it and confirm it passes**

Run: `npm test -- tests/meso.test.js`

Expected: PASS, 6 tests.

- [ ] **Step 8: Commit**

`.gitignore` already holds `node_modules/` and `data/maple.db`. Verify with `cat .gitignore` first, then:

```bash
git add package.json package-lock.json vitest.config.js server/lib/meso.js tests/meso.test.js
git commit -m "feat: scaffold project and add meso string parsing"
```

---

## Task 2: Stable listing fingerprints

A fingerprint must survive re-pasting the same page, so re-importing never re-alerts or duplicates. Quantity is deliberately excluded: a stack that partially sold is still the same listing.

**Files:**
- Create: `server/lib/fingerprint.js`, `tests/fingerprint.test.js`

- [ ] **Step 1: Write the failing test** — `tests/fingerprint.test.js`

```js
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
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/fingerprint.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/lib/fingerprint.js`

```js
import { createHash } from 'node:crypto';

const norm = (v) =>
  v === null || v === undefined
    ? ''
    : String(v).trim().toLowerCase().replace(/\s+/g, ' ');

// Identity of a listing. Excludes quantity and seenAt on purpose: the same shop
// row seen again, or partially sold, is still the same listing.
export function fingerprint(listing) {
  const parts = [
    norm(listing.itemName),
    norm(listing.price),
    norm(listing.world),
    norm(listing.channel),
    norm(listing.fmRoom),
    norm(listing.shopName),
    norm(listing.seller),
  ];
  return createHash('md5').update(parts.join('\u0000')).digest('hex').slice(0, 32);
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/fingerprint.test.js`

Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add server/lib/fingerprint.js tests/fingerprint.test.js
git commit -m "feat: add stable listing fingerprints"
```

---

## Task 3: Table paste parser

Selecting an HTML table in a browser and copying it yields tab-separated text with a header row. The parser maps columns by header keyword rather than by position, so it survives NiaDB reordering or adding columns.

**Files:**
- Create: `server/parse/table.js`, `tests/parse-table.test.js`

- [ ] **Step 1: Write the failing test** — `tests/parse-table.test.js`

```js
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
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/parse-table.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/parse/table.js`

```js
import { parseMeso } from '../lib/meso.js';
import { fingerprint } from '../lib/fingerprint.js';

// Header keyword to canonical field name.
const COLUMNS = [
  ['item', 'itemName'], ['name', 'itemName'],
  ['price', 'price'], ['asking', 'price'], ['cost', 'price'],
  ['qty', 'quantity'], ['quantity', 'quantity'], ['stock', 'quantity'], ['count', 'quantity'],
  ['channel', 'channel'], ['ch', 'channel'],
  ['room', 'fmRoom'],
  ['shop', 'shopName'], ['store', 'shopName'],
  ['seller', 'seller'], ['owner', 'seller'],
  ['status', 'status'], ['state', 'status'],
  ['age', 'age'], ['seen', 'age'], ['when', 'age'],
  ['usual', 'typicalHint'], ['typical', 'typicalHint'], ['median', 'typicalHint'],
];

function splitRow(line) {
  return line.includes('\t') ? line.split('\t') : line.split(/ {2,}/);
}

function mapHeader(cells) {
  const map = {};
  cells.forEach((cell, index) => {
    const key = cell.trim().toLowerCase().replace(/[^a-z ]/g, '').trim();
    if (!key) return;
    const hit = COLUMNS.find(([word]) => key === word || key.startsWith(word + ' '));
    if (hit && map[hit[1]] === undefined) map[hit[1]] = index;
  });
  return map;
}

function parseChannel(text) {
  const m = /(\d+)/.exec(text ?? '');
  return m ? Number(m[1]) : null;
}

function parseAge(text, now) {
  if (!text) return now;
  const t = text.trim().toLowerCase();
  if (/just now|^now|<\s*1/.test(t)) return now;
  const m = /(\d+(?:\.\d+)?)\s*([smhd])/.exec(t);
  if (!m) return now;
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
  return now - Math.round(Number(m[1]) * unit);
}

export function parseTable(raw, { now, world = null } = {}) {
  const lines = String(raw ?? '').split(/\r?\n/);

  let headerIndex = -1;
  let header = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    const candidate = mapHeader(splitRow(lines[i]));
    if (candidate.itemName !== undefined && candidate.price !== undefined) {
      headerIndex = i;
      header = candidate;
      break;
    }
  }

  if (!header) {
    const err = new Error('No header row found: need a column for the item and one for the price.');
    err.code = 'NO_HEADER';
    throw err;
  }

  const listings = [];
  const failed = [];

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const text = lines[i];
    if (!text.trim()) continue;

    const cells = splitRow(text).map((c) => c.trim());
    const at = (field) =>
      header[field] === undefined ? null : (cells[header[field]] ?? null);

    const itemName = at('itemName');
    const price = parseMeso(at('price') ?? '');

    if (!itemName) {
      failed.push({ line: i, text, reason: 'no item name' });
      continue;
    }
    if (price === null) {
      failed.push({ line: i, text, reason: 'unreadable price' });
      continue;
    }

    const status = (at('status') ?? '').toLowerCase();
    const listing = {
      itemName,
      price,
      quantity: parseMeso(at('quantity') ?? '') ?? 1,
      world,
      channel: parseChannel(at('channel')),
      fmRoom: at('fmRoom') || null,
      shopName: at('shopName') || null,
      seller: at('seller') || null,
      kind: status.includes('sold') ? 'sold' : 'asking',
      seenAt: parseAge(at('age'), now),
      typicalHint: parseMeso(at('typicalHint') ?? ''),
    };
    listing.fingerprint = fingerprint(listing);
    listings.push(listing);
  }

  return { listings, failed };
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/parse-table.test.js`

Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add server/parse/table.js tests/parse-table.test.js
git commit -m "feat: parse pasted market tables by header keyword"
```

---

## Task 4: Format detection

**Files:**
- Create: `server/parse/detect.js`, `tests/parse-detect.test.js`

- [ ] **Step 1: Write the failing test** — `tests/parse-detect.test.js`

```js
import { describe, it, expect } from 'vitest';
import { parsePaste } from '../server/parse/detect.js';

const NOW = 1_764_800_000_000;

describe('parsePaste', () => {
  it('parses a recognisable table', () => {
    const pasted = ['Item\tPrice', 'Arrow\t10'].join('\n');
    const result = parsePaste(pasted, { now: NOW, world: 'Windia' });

    expect(result.ok).toBe(true);
    expect(result.format).toBe('table');
    expect(result.listings).toHaveLength(1);
  });

  it('reports failure with a preview instead of throwing', () => {
    const result = parsePaste('some prose with no columns at all', { now: NOW });

    expect(result.ok).toBe(false);
    expect(result.format).toBe('unknown');
    expect(result.listings).toEqual([]);
    expect(result.preview).toBe('some prose with no columns at all');
    expect(result.error).toMatch(/no header row/i);
  });

  it('truncates the preview to 200 characters', () => {
    const result = parsePaste('x'.repeat(500), { now: NOW });
    expect(result.preview).toHaveLength(200);
  });

  it('rejects empty pastes', () => {
    const result = parsePaste('   ', { now: NOW });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/empty/i);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/parse-detect.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/parse/detect.js`

```js
import { parseTable } from './table.js';

// Single entry point for a pasted blob. Never throws: an unreadable paste is a
// result, not an exception, because the UI has to show the user what it saw.
export function parsePaste(raw, { now, world = null } = {}) {
  const text = String(raw ?? '');
  const preview = text.slice(0, 200);

  if (!text.trim()) {
    return {
      ok: false, format: 'unknown', listings: [], failed: [],
      preview, error: 'Paste was empty.',
    };
  }

  try {
    const { listings, failed } = parseTable(text, { now, world });
    return { ok: true, format: 'table', listings, failed, preview, error: null };
  } catch (err) {
    return {
      ok: false, format: 'unknown', listings: [], failed: [],
      preview, error: err.message,
    };
  }
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/parse-detect.test.js`

Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add server/parse/detect.js tests/parse-detect.test.js
git commit -m "feat: add paste format detection that never throws"
```

---

## Task 5: Valuation

Spec section 6. NPC data wins. Otherwise the median of the user's own history, preferring completed sales; asking-only estimates are low confidence.

**Files:**
- Create: `server/rank/valuation.js`, `tests/valuation.test.js`

- [ ] **Step 1: Write the failing test** — `tests/valuation.test.js`

```js
import { describe, it, expect } from 'vitest';
import { valuate, median } from '../server/rank/valuation.js';

const NOW = 1_764_800_000_000;
const DAY = 86_400_000;
const hist = (price, source, daysAgo = 0) => ({ price, source, seenAt: NOW - daysAgo * DAY });

describe('median', () => {
  it('handles odd and even counts', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('returns null for an empty list', () => {
    expect(median([])).toBeNull();
  });
});

describe('valuate', () => {
  it('prefers NPC data over history', () => {
    const ref = valuate({
      item: { npcSellPrice: 220, npcBuyPrice: 44 },
      history: [hist(500, 'sale'), hist(520, 'sale')],
      now: NOW,
    });

    expect(ref).toMatchObject({ kind: 'npc', npcSell: 220, npcBuy: 44, confidence: 'high' });
  });

  it('treats a missing buy-back price as absent, not zero', () => {
    const ref = valuate({ item: { npcSellPrice: 220, npcBuyPrice: null }, history: [], now: NOW });
    expect(ref.kind).toBe('npc');
    expect(ref.npcBuy).toBeNull();
  });

  it('uses the median of completed sales when there is no NPC data', () => {
    const history = [hist(100, 'sale'), hist(120, 'sale'), hist(140, 'sale'),
                     hist(160, 'sale'), hist(180, 'sale')];
    const ref = valuate({ item: null, history, now: NOW });

    expect(ref).toMatchObject({ kind: 'market', marketTypical: 140, n: 5, confidence: 'high' });
  });

  it('falls back to asking prices but marks them low confidence', () => {
    const history = [hist(100, 'asking'), hist(200, 'asking'), hist(300, 'asking'),
                     hist(400, 'asking'), hist(500, 'asking'), hist(600, 'asking')];
    const ref = valuate({ item: null, history, now: NOW });

    expect(ref.kind).toBe('market');
    expect(ref.marketTypical).toBe(350);
    expect(ref.confidence).toBe('low');
  });

  it('is low confidence with fewer than five sales', () => {
    const ref = valuate({ item: null, history: [hist(100, 'sale'), hist(200, 'sale')], now: NOW });
    expect(ref.confidence).toBe('low');
    expect(ref.n).toBe(2);
  });

  it('ignores history outside the window', () => {
    const history = [hist(100, 'sale', 1), hist(900, 'sale', 30)];
    const ref = valuate({ item: null, history, now: NOW, windowDays: 7 });

    expect(ref.n).toBe(1);
    expect(ref.marketTypical).toBe(100);
  });

  it('returns unknown when there is neither NPC data nor history', () => {
    const ref = valuate({ item: null, history: [], now: NOW });
    expect(ref).toMatchObject({ kind: 'unknown', confidence: 'low', n: 0 });
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/valuation.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/rank/valuation.js`

```js
const DAY = 86_400_000;
const MIN_SALES_FOR_CONFIDENCE = 5;

export function median(numbers) {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Reference prices for one item. Pure: `now` and `history` are supplied.
export function valuate({ item, history = [], now, windowDays = 7 }) {
  if (item && (item.npcSellPrice || item.npcBuyPrice)) {
    return {
      kind: 'npc',
      npcSell: item.npcSellPrice ?? null,
      npcBuy: item.npcBuyPrice ?? null,
      marketTypical: null,
      n: 0,
      confidence: 'high',
    };
  }

  const cutoff = now - windowDays * DAY;
  const inWindow = history.filter((h) => h.seenAt >= cutoff);
  const sales = inWindow.filter((h) => h.source === 'sale');
  const usingSales = sales.length >= MIN_SALES_FOR_CONFIDENCE;
  const sample = usingSales ? sales : inWindow;

  if (!sample.length) {
    return {
      kind: 'unknown', npcSell: null, npcBuy: null,
      marketTypical: null, n: 0, confidence: 'low',
    };
  }

  return {
    kind: 'market',
    npcSell: null,
    npcBuy: null,
    marketTypical: median(sample.map((h) => h.price)),
    n: sample.length,
    // High only when the estimate rests on enough completed sales. An asking
    // price is what a seller hoped for, not what the item fetched.
    confidence: usingSales ? 'high' : 'low',
  };
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/valuation.test.js`

Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add server/rank/valuation.js tests/valuation.test.js
git commit -m "feat: add item valuation preferring NPC data then completed sales"
```

---

## Task 6: Deal classification

Spec section 7. Three trade types, RISK_FREE wins ties, `sold` rows are never deals.

**Files:**
- Create: `server/rank/profit.js`, `tests/profit.test.js`

- [ ] **Step 1: Write the failing test** — `tests/profit.test.js`

```js
import { describe, it, expect } from 'vitest';
import { classify } from '../server/rank/profit.js';

const SETTINGS = { discountThresholdPct: 0.1, resaleTargetPct: 0.95 };
const npc = (sell, buy) => ({
  kind: 'npc', npcSell: sell, npcBuy: buy,
  marketTypical: null, n: 0, confidence: 'high',
});
const market = (typical, confidence = 'high', n = 10) => ({
  kind: 'market', npcSell: null, npcBuy: null,
  marketTypical: typical, n, confidence,
});
const listing = (over = {}) => ({
  itemName: 'Blue Potion', price: 180, quantity: 100, kind: 'asking', ...over,
});

describe('classify', () => {
  it('finds a RISK_FREE deal when the NPC pays more than the asking price', () => {
    const deal = classify(listing({ price: 30 }), npc(220, 44), SETTINGS);

    expect(deal).toMatchObject({
      type: 'RISK_FREE', unitMargin: 14, target: 44, confidence: 'high',
    });
  });

  it('reports the undercut upside alongside a RISK_FREE deal', () => {
    const deal = classify(listing({ price: 30 }), npc(220, 44), SETTINGS);
    // Resale target is 220 * 0.95 = 209, so the upside margin is 209 - 30.
    expect(deal.upside).toMatchObject({ type: 'UNDERCUT', unitMargin: 179 });
  });

  it('finds an UNDERCUT deal below the discounted NPC price', () => {
    // Threshold price is 220 * 0.9 = 198; target is 220 * 0.95 = 209.
    const deal = classify(listing({ price: 180 }), npc(220, 44), SETTINGS);

    expect(deal).toMatchObject({
      type: 'UNDERCUT', unitMargin: 29, target: 209, confidence: 'high',
    });
    expect(deal.upside).toBeNull();
  });

  it('rejects a price at the UNDERCUT boundary', () => {
    expect(classify(listing({ price: 198 }), npc(220, 44), SETTINGS)).toBeNull();
  });

  it('accepts a price one meso inside the UNDERCUT boundary', () => {
    expect(classify(listing({ price: 197 }), npc(220, 44), SETTINGS).type).toBe('UNDERCUT');
  });

  it('rejects a price at the RISK_FREE boundary but allows UNDERCUT to apply', () => {
    const deal = classify(listing({ price: 44 }), npc(220, 44), SETTINGS);
    expect(deal.type).toBe('UNDERCUT');
  });

  it('finds a MARKET deal below the discounted typical price', () => {
    // Threshold is 1000 * 0.9 = 900; target is 1000 * 0.95 = 950.
    const deal = classify(listing({ price: 800 }), market(1000), SETTINGS);

    expect(deal).toMatchObject({
      type: 'MARKET', unitMargin: 150, target: 950, confidence: 'high',
    });
  });

  it('carries low confidence through from a thin market estimate', () => {
    const deal = classify(listing({ price: 800 }), market(1000, 'low', 2), SETTINGS);
    expect(deal.confidence).toBe('low');
  });

  it('never classifies a sold row, because it cannot be bought', () => {
    expect(classify(listing({ price: 30, kind: 'sold' }), npc(220, 44), SETTINGS)).toBeNull();
  });

  it('returns null for an unknown reference', () => {
    const unknown = {
      kind: 'unknown', npcSell: null, npcBuy: null,
      marketTypical: null, n: 0, confidence: 'low',
    };
    expect(classify(listing(), unknown, SETTINGS)).toBeNull();
  });

  it('handles an NPC item with no buy-back price', () => {
    const deal = classify(listing({ price: 180 }), npc(220, null), SETTINGS);
    expect(deal.type).toBe('UNDERCUT');
  });

  it('returns null for a price above the discount threshold', () => {
    expect(classify(listing({ price: 950 }), market(1000), SETTINGS)).toBeNull();
  });

  it('returns null when the target leaves no positive margin', () => {
    // Threshold 0 lets any price through, so only the margin check can reject it.
    const wideOpen = { discountThresholdPct: 0, resaleTargetPct: 0.95 };
    expect(classify(listing({ price: 1000 }), market(1000), wideOpen)).toBeNull();
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/profit.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/rank/profit.js`

```js
// Classify one listing against its reference prices.
// Returns a Deal, or null when the listing is not a deal.
// `discountThresholdPct` and `resaleTargetPct` are the only tunables; no ratio
// is hardcoded here.
export function classify(listing, reference, settings) {
  // A sold row records a completed sale. It cannot be purchased, so it is never
  // a deal; it only ever feeds price history.
  if (listing.kind === 'sold') return null;

  const { discountThresholdPct, resaleTargetPct } = settings;
  const price = listing.price;

  const deal = (type, target, confidence) => {
    const unitMargin = target - price;
    return unitMargin > 0
      ? { listing, reference, type, target, unitMargin, confidence, upside: null }
      : null;
  };

  if (reference.kind === 'npc') {
    const riskFree = reference.npcBuy !== null && price < reference.npcBuy
      ? deal('RISK_FREE', reference.npcBuy, 'high')
      : null;

    const undercut = reference.npcSell !== null
      && price < reference.npcSell * (1 - discountThresholdPct)
      ? deal('UNDERCUT', Math.round(reference.npcSell * resaleTargetPct), 'high')
      : null;

    // Guaranteed profit beats probable profit, so RISK_FREE is reported as the
    // deal. The larger UNDERCUT margin rides along as upside if the user is
    // willing to wait for a buyer.
    if (riskFree) {
      if (undercut) {
        riskFree.upside = {
          type: undercut.type, target: undercut.target, unitMargin: undercut.unitMargin,
        };
      }
      return riskFree;
    }
    return undercut;
  }

  if (reference.kind === 'market' && reference.marketTypical !== null
      && price < reference.marketTypical * (1 - discountThresholdPct)) {
    return deal(
      'MARKET',
      Math.round(reference.marketTypical * resaleTargetPct),
      reference.confidence
    );
  }

  return null;
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/profit.test.js`

Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add server/rank/profit.js tests/profit.test.js
git commit -m "feat: classify deals as risk-free, undercut or market"
```

---

## Task 7: Ranking

Spec sections 8 and 9. Trip profit, not discount percentage. Budget caps quantity. Stale and chased rows are handled.

**Files:**
- Create: `server/rank/rank.js`, `tests/rank.test.js`

- [ ] **Step 1: Write the failing test** — `tests/rank.test.js`

```js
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
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/rank.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/rank/rank.js`

```js
const CONFIDENCE_ORDER = { high: 0, low: 1 };

// Order deals by how much profit is actually available on one trip.
// Ranking by discount percentage would put a 40%-off single item worth 50
// mesos above a 15%-off stack of 100 potions worth 3,000.
export function rankDeals(deals, settings, { now, chased }) {
  const { budget, minProfitPerUnit, minTripProfit, maxListingAgeMin, world } = settings;

  const scored = [];

  for (const deal of deals) {
    const { listing } = deal;

    if (world && listing.world && listing.world !== world) continue;
    if (chased.has(listing.fingerprint)) continue;
    if (deal.unitMargin < minProfitPerUnit) continue;

    const qtyAffordable = Math.min(listing.quantity, Math.floor(budget / listing.price));
    if (qtyAffordable < 1) continue;

    const tripProfit = deal.unitMargin * qtyAffordable;
    if (tripProfit < minTripProfit) continue;

    const ageMin = Math.floor((now - listing.seenAt) / 60_000);

    scored.push({
      ...deal, qtyAffordable, tripProfit, ageMin, stale: ageMin > maxListingAgeMin,
    });
  }

  // Stale rows stay visible but sort last: the user can still choose to gamble.
  scored.sort((a, b) =>
    Number(a.stale) - Number(b.stale)
    || b.tripProfit - a.tripProfit
    || CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence]
    || a.ageMin - b.ageMin
  );

  return scored;
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/rank.test.js`

Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add server/rank/rank.js tests/rank.test.js
git commit -m "feat: rank deals by trip profit capped by budget"
```

---

## Task 8: Alert decisions

Spec section 11. Low confidence, unknown references and stale rows never alert.

**Files:**
- Create: `server/alerts.js`, `tests/alerts.test.js`

- [ ] **Step 1: Write the failing test** — `tests/alerts.test.js`

```js
import { describe, it, expect } from 'vitest';
import { selectAlerts } from '../server/alerts.js';

const SETTINGS = { alertTripProfit: 5_000 };

const ranked = (over = {}) => ({
  type: 'UNDERCUT',
  confidence: 'high',
  stale: false,
  tripProfit: 10_000,
  unitMargin: 29,
  reference: { kind: 'npc' },
  ...over,
  listing: {
    fingerprint: 'fp1', itemName: 'Blue Potion', price: 180, ...over.listing,
  },
});

const ctx = (over = {}) => ({ alreadyAlerted: new Set(), watchlist: new Map(), ...over });

describe('selectAlerts', () => {
  it('alerts on a big fresh high-confidence deal', () => {
    expect(selectAlerts([ranked()], SETTINGS, ctx())).toHaveLength(1);
  });

  it('does not alert below the trip profit floor', () => {
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx())).toEqual([]);
  });

  it('alerts on a watchlisted item at or below its max buy price, whatever the size', () => {
    const watchlist = new Map([['blue potion', { maxBuyPrice: 200, alertOn: 1 }]]);
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx({ watchlist }))).toHaveLength(1);
  });

  it('does not alert on a watchlisted item above its max buy price', () => {
    const watchlist = new Map([['blue potion', { maxBuyPrice: 150, alertOn: 1 }]]);
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx({ watchlist }))).toEqual([]);
  });

  it('respects a watchlist entry with alerts switched off', () => {
    const watchlist = new Map([['blue potion', { maxBuyPrice: 200, alertOn: 0 }]]);
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx({ watchlist }))).toEqual([]);
  });

  it('never alerts on low confidence', () => {
    expect(selectAlerts([ranked({ confidence: 'low' })], SETTINGS, ctx())).toEqual([]);
  });

  it('never alerts on an unknown reference', () => {
    expect(selectAlerts([ranked({ reference: { kind: 'unknown' } })], SETTINGS, ctx())).toEqual([]);
  });

  it('never alerts on a stale row', () => {
    expect(selectAlerts([ranked({ stale: true })], SETTINGS, ctx())).toEqual([]);
  });

  it('does not re-alert a fingerprint already alerted, so re-pasting is quiet', () => {
    const alreadyAlerted = new Set(['fp1']);
    expect(selectAlerts([ranked()], SETTINGS, ctx({ alreadyAlerted }))).toEqual([]);
  });

  it('deduplicates within a single batch', () => {
    expect(selectAlerts([ranked(), ranked()], SETTINGS, ctx())).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/alerts.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/alerts.js`

```js
// Decide which ranked deals deserve to interrupt the user.
// Pure: the set of already-alerted fingerprints and the watchlist are supplied.
export function selectAlerts(rankedDeals, settings, { alreadyAlerted, watchlist }) {
  const seen = new Set();
  const out = [];

  for (const deal of rankedDeals) {
    const fp = deal.listing.fingerprint;

    if (alreadyAlerted.has(fp) || seen.has(fp)) continue;
    if (deal.confidence !== 'high') continue;
    if (deal.reference.kind === 'unknown') continue;
    if (deal.stale) continue;

    const watched = watchlist.get(deal.listing.itemName.trim().toLowerCase());
    const watchHit = Boolean(watched)
      && watched.alertOn
      && deal.listing.price <= watched.maxBuyPrice;

    if (!watchHit && deal.tripProfit < settings.alertTripProfit) continue;

    seen.add(fp);
    out.push(deal);
  }

  return out;
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/alerts.test.js`

Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add server/alerts.js tests/alerts.test.js
git commit -m "feat: decide which deals are alert-worthy"
```

---

## Task 9: SQLite layer

**Files:**
- Create: `server/db.js`, `tests/db.test.js`

- [ ] **Step 1: Write the failing test** — `tests/db.test.js`

```js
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
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/db.test.js`

Expected: FAIL — cannot resolve the module.

- [ ] **Step 3: Implement** — `server/db.js`

```js
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  name_key TEXT PRIMARY KEY, name TEXT NOT NULL,
  npc_sell_price INTEGER, npc_buy_price INTEGER,
  npc_shop_name TEXT, npc_shop_location TEXT,
  is_npc_item INTEGER NOT NULL DEFAULT 1,
  source_url TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS listings (
  fingerprint TEXT PRIMARY KEY, item_name TEXT NOT NULL,
  price INTEGER NOT NULL, quantity INTEGER NOT NULL,
  world TEXT, channel INTEGER, fm_room TEXT, shop_name TEXT, seller TEXT,
  kind TEXT NOT NULL, seen_at INTEGER NOT NULL,
  imported_at INTEGER NOT NULL, import_batch_id INTEGER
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
  budget: 1_000_000, min_profit_per_unit: 1, min_trip_profit: 500,
  discount_threshold_pct: 0.1, resale_target_pct: 0.95,
  max_listing_age_min: 60, alert_trip_profit: 5_000, world: 'Windia',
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
           seller, kind, seen_at, imported_at, import_batch_id)
        VALUES (@fingerprint, @itemName, @price, @quantity, @world, @channel, @fmRoom,
                @shopName, @seller, @kind, @seenAt, @importedAt, @batchId)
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
              fm_room AS fmRoom, shop_name AS shopName, seller, kind, seen_at AS seenAt
       FROM listings WHERE kind = 'asking'`
    ).all(),
  };
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/db.test.js`

Expected: PASS, 12 tests.

- [ ] **Step 5: Commit**

```bash
git add server/db.js tests/db.test.js
git commit -m "feat: add SQLite layer for items, listings, history and chases"
```

---

## Task 10: NPC price seed data

Spec section 14: individual facts, each with its NiaDB source URL. Start with items that actually flip.

**Files:**
- Create: `data/npc-prices.json`, `tests/seed.test.js`

- [ ] **Step 1: Write the failing test** — `tests/seed.test.js`

```js
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const seed = JSON.parse(readFileSync('data/npc-prices.json', 'utf8'));

describe('npc-prices.json', () => {
  it('credits NiaDB as the source', () => {
    expect(seed.credit).toMatch(/niadb/i);
    expect(seed.creditUrl).toMatch(/meowdb\.com/);
  });

  it('has entries', () => {
    expect(Array.isArray(seed.items)).toBe(true);
    expect(seed.items.length).toBeGreaterThan(0);
  });

  it('gives every entry a name, a sell price and a source URL', () => {
    for (const item of seed.items) {
      expect(typeof item.name).toBe('string');
      expect(item.name.trim()).not.toBe('');
      expect(Number.isInteger(item.npcSellPrice)).toBe(true);
      expect(item.npcSellPrice).toBeGreaterThan(0);
      expect(item.sourceUrl).toMatch(/^https:\/\/meowdb\.com\//);
    }
  });

  it('uses null rather than 0 for an unknown buy-back price', () => {
    for (const item of seed.items) {
      expect(item.npcBuyPrice === null || Number.isInteger(item.npcBuyPrice)).toBe(true);
      expect(item.npcBuyPrice).not.toBe(0);
    }
  });

  it('has no duplicate names', () => {
    const names = seed.items.map((i) => i.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/seed.test.js`

Expected: FAIL — `data/npc-prices.json` does not exist.

- [ ] **Step 3: Create the seed file** — `data/npc-prices.json`

**Every price must be read off the NiaDB page named in `sourceUrl`, not recalled from memory.** MapleStory Classic prices differ from other versions, and a wrong NPC price produces a confidently wrong profit figure, which is worse than no figure at all. Set `npcBuyPrice` to `null` unless the buy-back price is actually shown on the page.

```json
{
  "credit": "NPC prices from NiaDB (meowdb.com), used as individual facts under their content reuse policy.",
  "creditUrl": "https://meowdb.com/msclassic/npc-shops",
  "items": [
    {
      "name": "Blue Potion",
      "npcSellPrice": 220,
      "npcBuyPrice": null,
      "npcShopName": "",
      "npcShopLocation": "",
      "sourceUrl": "https://meowdb.com/msclassic/npc-shops"
    }
  ]
}
```

Then expand it to the items that actually flip, verifying each against NiaDB: potions (red, orange, white, blue, mana elixir, elixir), arrows and throwing stars, and the cheap starter equipment sold in the Victoria Island town shops. Aim for 50-200 entries. The app works with one entry and improves with each addition, so this does not block the remaining tasks.

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/seed.test.js`

Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add data/npc-prices.json tests/seed.test.js
git commit -m "feat: seed NPC prices with NiaDB attribution"
```

---

## Task 11: Pipeline and server

**Files:**
- Create: `server/pipeline.js`, `server/index.js`, `tests/pipeline.test.js`

- [ ] **Step 1: Write the failing test** — `tests/pipeline.test.js`

```js
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { importPaste, currentDeals } from '../server/pipeline.js';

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
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -- tests/pipeline.test.js`

Expected: FAIL — cannot resolve `../server/pipeline.js`.

- [ ] **Step 3: Implement** — `server/pipeline.js`

```js
import { parsePaste } from './parse/detect.js';
import { valuate } from './rank/valuation.js';
import { classify } from './rank/profit.js';
import { rankDeals } from './rank/rank.js';
import { selectAlerts } from './alerts.js';

function buildDeals(db, listings, settings, now, excludeBatchId = null) {
  const deals = [];
  const unknownItems = new Set();

  for (const listing of listings) {
    const reference = valuate({
      item: db.findItem(listing.itemName),
      history: db.historyFor(listing.itemName, { excludeBatchId }),
      now,
    });

    if (reference.kind === 'unknown') unknownItems.add(listing.itemName);

    const deal = classify(listing, reference, settings);
    if (deal) deals.push(deal);
  }

  return { deals, unknownItems: [...unknownItems] };
}

// Rank everything currently stored, without importing anything new.
export function currentDeals(db, { now }) {
  const settings = db.getSettings();
  const { deals } = buildDeals(db, db.openListings(), settings, now);
  return rankDeals(deals, settings, { now, chased: db.chasedFingerprints() });
}

// Import a pasted blob, then rank and decide alerts in one pass.
export function importPaste(db, rawText, { now }) {
  const settings = db.getSettings();
  const parsed = parsePaste(rawText, { now, world: settings.world });

  // The batch is always recorded, successful or not, so an unreadable paste can
  // be diagnosed later from its raw text.
  const batchId = db.createBatch({
    pastedAt: now,
    format: parsed.format,
    rowsParsed: parsed.listings.length,
    rowsFailed: parsed.failed.length,
    rawText,
  });

  if (!parsed.ok) {
    return {
      ok: false, error: parsed.error, preview: parsed.preview,
      rowsParsed: 0, rowsFailed: 0, failed: [],
      deals: [], alerts: [], unknownItems: [],
    };
  }

  db.insertListings(parsed.listings, batchId);

  // Value every listing against what was known before this paste, so a brand
  // new item is reported as unknown rather than compared against itself.
  const { deals, unknownItems } = buildDeals(db, db.openListings(), settings, now, batchId);
  const ranked = rankDeals(deals, settings, { now, chased: db.chasedFingerprints() });

  const alerts = selectAlerts(ranked, settings, {
    alreadyAlerted: db.alertedFingerprints(),
    watchlist: db.watchlistMap(),
  });
  if (alerts.length) db.markAlerted(alerts.map((a) => a.listing.fingerprint));

  return {
    ok: true, error: null, preview: parsed.preview,
    rowsParsed: parsed.listings.length, rowsFailed: parsed.failed.length,
    failed: parsed.failed, deals: ranked, alerts, unknownItems,
  };
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `npm test -- tests/pipeline.test.js`

Expected: PASS, 8 tests.

- [ ] **Step 5: Implement the server** — `server/index.js`

```js
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { importPaste, currentDeals } from './pipeline.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const PORT = Number(process.env.PORT ?? 5173);

const db = openDb(join(root, 'data', 'maple.db'));

// Seed NPC prices on every boot, so edits to the JSON take effect on restart.
try {
  const seed = JSON.parse(readFileSync(join(root, 'data', 'npc-prices.json'), 'utf8'));
  for (const item of seed.items) db.upsertItem(item);
  console.log(`Seeded ${seed.items.length} NPC prices.`);
} catch (err) {
  console.warn(`Could not read data/npc-prices.json: ${err.message}`);
}

const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
await app.register(fastifyStatic, { root: join(root, 'web'), prefix: '/' });

app.get('/api/state', () => ({
  settings: db.getSettings(),
  deals: currentDeals(db, { now: Date.now() }),
  watchlist: [...db.watchlistMap().values()],
  realizedToday: db.realizedProfit(new Date().setHours(0, 0, 0, 0)),
}));

app.post('/api/import', (req) => importPaste(db, req.body?.text ?? '', { now: Date.now() }));

app.post('/api/settings', (req) => {
  db.updateSettings(req.body ?? {});
  return { settings: db.getSettings(), deals: currentDeals(db, { now: Date.now() }) };
});

app.post('/api/chase', (req) => {
  db.recordChase({ ...req.body, notedAt: Date.now() });
  return { deals: currentDeals(db, { now: Date.now() }) };
});

app.post('/api/item', (req) => {
  db.upsertItem({ ...req.body, updatedAt: Date.now() });
  return { deals: currentDeals(db, { now: Date.now() }) };
});

app.post('/api/watch', (req) => {
  if (req.body?.remove) db.removeWatch(req.body.itemName);
  else db.addWatch(req.body);
  return { watchlist: [...db.watchlistMap().values()] };
});

// Bound to localhost on purpose: this is a single-user tool and must not be
// reachable from the network.
await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`Maple Market ready at http://127.0.0.1:${PORT}`);
```

- [ ] **Step 6: Smoke test the server by hand**

Run: `npm start`

Expected: prints the seed count, then `Maple Market ready at http://127.0.0.1:5173`.

In a second terminal:

```bash
curl -s http://127.0.0.1:5173/api/state
```

Expected: JSON whose `settings.world` is `"Windia"` and whose `deals` array is empty.

Stop the server with Ctrl+C.

- [ ] **Step 7: Commit**

```bash
git add server/pipeline.js server/index.js tests/pipeline.test.js
git commit -m "feat: add import pipeline and local API server"
```

---

## Task 12: The page

**Files:**
- Create: `web/index.html`, `web/style.css`, `web/app.js`

- [ ] **Step 1: Create `web/index.html`**

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Maple Market</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <header>
    <h1>Maple Market</h1>
    <div id="status">loading…</div>
  </header>

  <section id="import">
    <textarea id="paste" rows="3"
      placeholder="Paste the NiaDB deals table here (select the table, Ctrl+C, then Ctrl+V in this box)"></textarea>
    <button id="import-btn">Import</button>
    <div id="import-report"></div>
  </section>

  <main>
    <table id="deals">
      <thead>
        <tr>
          <th>Item</th><th>Type</th><th>Buy</th><th>Ref</th>
          <th>Margin</th><th>Qty</th><th>Trip profit</th><th>Age</th><th>Route</th>
        </tr>
      </thead>
      <tbody id="deal-rows"></tbody>
    </table>
    <p id="empty" hidden>No deals. Paste some data, or loosen your thresholds.</p>

    <section id="unknown-panel" hidden>
      <h2>No reference price</h2>
      <p class="note">These were seen but cannot be judged. Give each one its NPC selling
        price (read it off NiaDB) and it will be ranked from now on.</p>
      <ul id="unknown-list"></ul>
    </section>
  </main>

  <aside>
    <h2>Watchlist</h2>
    <form id="watch-form">
      <label>Item <input name="itemName" required></label>
      <label>Buy at or below <input name="maxBuyPrice" type="number" min="1" required></label>
      <button type="submit">Watch</button>
    </form>
    <ul id="watch-list"></ul>

    <h2>Settings</h2>
    <form id="settings">
      <label>Budget <input name="budget" type="number" min="1"></label>
      <label>Min trip profit <input name="minTripProfit" type="number" min="0"></label>
      <label>Min profit / unit <input name="minProfitPerUnit" type="number" min="0"></label>
      <label>Discount threshold <input name="discountThresholdPct" type="number" step="0.01" min="0" max="0.99"></label>
      <label>Resale target <input name="resaleTargetPct" type="number" step="0.01" min="0.01" max="1"></label>
      <label>Max age (min) <input name="maxListingAgeMin" type="number" min="1"></label>
      <label>Alert above <input name="alertTripProfit" type="number" min="0"></label>
      <button type="submit">Save</button>
    </form>

    <h2>Today</h2>
    <p id="realized">—</p>

    <h2>Keys</h2>
    <p class="keys"><kbd>j</kbd>/<kbd>k</kbd> move · <kbd>Enter</kbd> chase + copy route · <kbd>x</kbd> dismiss</p>
  </aside>

  <footer>
    Price and item data from <a href="https://meowdb.com/msclassic" target="_blank" rel="noopener">NiaDB</a>.
    Personal use only. MapleStory is a trademark of NEXON; this tool is unaffiliated.
  </footer>

  <script type="module" src="/app.js"></script>
</body>
</html>
```

- [ ] **Step 2: Create `web/style.css`**

```css
:root { --bg:#11151c; --fg:#e6edf3; --dim:#8b949e; --line:#283039;
        --good:#3fb950; --warn:#d29922; --bad:#f85149; --accent:#58a6ff; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg);
       font:14px/1.45 "Segoe UI", system-ui, sans-serif;
       display:grid; grid-template-columns:1fr 260px;
       grid-template-areas:"header header" "import import" "main aside" "footer footer"; }
header { grid-area:header; display:flex; justify-content:space-between; align-items:center;
         padding:10px 16px; border-bottom:1px solid var(--line); }
h1 { font-size:16px; margin:0; letter-spacing:.04em; }
#status { color:var(--dim); font-size:12px; }
#import { grid-area:import; display:flex; gap:8px; padding:10px 16px;
          border-bottom:1px solid var(--line); align-items:flex-start; }
#paste { flex:1; background:#0d1117; color:var(--fg); border:1px solid var(--line);
         border-radius:6px; padding:8px; font-family:Consolas, monospace; resize:vertical; }
button { background:var(--accent); color:#06121f; border:0; border-radius:6px;
         padding:8px 14px; font-weight:600; cursor:pointer; }
#import-report { color:var(--dim); font-size:12px; max-width:32ch; }
#import-report.error { color:var(--bad); }
main { grid-area:main; padding:0 16px 16px; overflow:auto; }
aside { grid-area:aside; padding:10px 16px; border-left:1px solid var(--line); }
aside h2 { font-size:12px; text-transform:uppercase; color:var(--dim); margin:14px 0 6px; }
#settings { display:grid; gap:6px; }
#settings label { display:grid; gap:2px; font-size:12px; color:var(--dim); }
#settings input { background:#0d1117; color:var(--fg); border:1px solid var(--line);
                  border-radius:4px; padding:5px; }
table { width:100%; border-collapse:collapse; }
th { text-align:left; font-size:11px; text-transform:uppercase; color:var(--dim);
     padding:8px 6px; border-bottom:1px solid var(--line);
     position:sticky; top:0; background:var(--bg); }
td { padding:7px 6px; border-bottom:1px solid var(--line); }
tr.sel { outline:2px solid var(--accent); outline-offset:-2px; }
tr.stale { opacity:.5; }
tr.flash { animation:flash 1.2s ease-out; }
@keyframes flash { from { background:#1f6feb55; } to { background:transparent; } }
.trip { font-weight:700; font-size:15px; color:var(--good); }
.route { font-weight:600; color:var(--accent); cursor:pointer; }
.badge { font-size:10px; padding:2px 6px; border-radius:10px; font-weight:700; }
.RISK_FREE { background:var(--good); color:#06200c; }
.UNDERCUT { background:var(--accent); color:#06121f; }
.MARKET { background:var(--warn); color:#241a02; }
.age-green { color:var(--good); } .age-amber { color:var(--warn); } .age-red { color:var(--bad); }
.note { color:var(--warn); font-size:11px; }
.keys { color:var(--dim); font-size:11px; }
#unknown-panel { margin-top:18px; border-top:1px solid var(--line); padding-top:10px; }
#unknown-panel h2 { font-size:12px; text-transform:uppercase; color:var(--dim); margin:0 0 4px; }
#unknown-list, #watch-list { list-style:none; margin:8px 0 0; padding:0; display:grid; gap:6px; }
#unknown-list li, #watch-list li { display:flex; gap:6px; align-items:center;
                                   font-size:12px; justify-content:space-between; }
#unknown-list input { width:90px; background:#0d1117; color:var(--fg);
                      border:1px solid var(--line); border-radius:4px; padding:4px; }
#unknown-list button, #watch-list button { padding:4px 8px; font-size:11px; }
#watch-form { display:grid; gap:6px; }
#watch-form label { display:grid; gap:2px; font-size:12px; color:var(--dim); }
#watch-form input { background:#0d1117; color:var(--fg); border:1px solid var(--line);
                    border-radius:4px; padding:5px; }
footer { grid-area:footer; padding:10px 16px; border-top:1px solid var(--line);
         color:var(--dim); font-size:11px; }
footer a { color:var(--accent); }
```

- [ ] **Step 3: Create `web/app.js`**

```js
const $ = (sel) => document.querySelector(sel);
const fmt = (n) => Number(n).toLocaleString('en-US');

let deals = [];
let unknownItems = [];
let watchlist = [];
let selected = 0;

async function api(path, body) {
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json();
}

function ageClass(min) {
  return min < 15 ? 'age-green' : min < 60 ? 'age-amber' : 'age-red';
}

function routeText(l) {
  return [l.world, l.channel ? `Ch ${l.channel}` : null, l.fmRoom, l.shopName, l.seller]
    .filter(Boolean).join(' · ') || 'no location given';
}

function refText(deal) {
  const r = deal.reference;
  if (r.kind === 'npc') {
    return `NPC ${fmt(r.npcSell ?? 0)}${r.npcBuy ? ` / buys ${fmt(r.npcBuy)}` : ''}`;
  }
  if (r.kind === 'market') return `typical ${fmt(r.marketTypical)} (n=${r.n})`;
  return 'unknown';
}

function render(newFingerprints = new Set()) {
  const tbody = $('#deal-rows');
  tbody.innerHTML = '';
  $('#empty').hidden = deals.length > 0;

  deals.forEach((deal, i) => {
    const l = deal.listing;
    const tr = document.createElement('tr');
    tr.className = [
      i === selected ? 'sel' : '',
      deal.stale ? 'stale' : '',
      newFingerprints.has(l.fingerprint) ? 'flash' : '',
    ].filter(Boolean).join(' ');

    const upside = deal.upside
      ? ` <span class="note">(+${fmt(deal.upside.unitMargin)} if resold)</span>`
      : '';
    const qty = deal.qtyAffordable < l.quantity
      ? `${fmt(deal.qtyAffordable)} / ${fmt(l.quantity)}`
      : fmt(deal.qtyAffordable);

    tr.innerHTML = `
      <td>${l.itemName}</td>
      <td><span class="badge ${deal.type}">${deal.type.replace('_', '-')}</span></td>
      <td>${fmt(l.price)}</td>
      <td>${refText(deal)}</td>
      <td>${fmt(deal.unitMargin)}${upside}</td>
      <td>${qty}</td>
      <td class="trip">${fmt(deal.tripProfit)}</td>
      <td class="${ageClass(deal.ageMin)}">${deal.ageMin}m</td>
      <td class="route" data-i="${i}">${routeText(l)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderUnknown() {
  const panel = $('#unknown-panel');
  const list = $('#unknown-list');
  panel.hidden = unknownItems.length === 0;
  list.innerHTML = '';

  for (const name of unknownItems) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${name}</span>
      <span>
        <input type="number" min="1" placeholder="NPC price" data-name="${name}">
        <button data-name="${name}">Save</button>
      </span>
    `;
    list.appendChild(li);
  }
}

function renderWatchlist() {
  const list = $('#watch-list');
  list.innerHTML = '';

  for (const entry of watchlist) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${entry.itemName} &le; ${fmt(entry.maxBuyPrice)}</span>
      <button data-remove="${entry.itemName}">Remove</button>
    `;
    list.appendChild(li);
  }
}

async function chase(index, outcome) {
  const deal = deals[index];
  if (!deal) return;
  const result = await api('/api/chase', {
    fingerprint: deal.listing.fingerprint,
    outcome,
    boughtPrice: outcome === 'bought' ? deal.listing.price : null,
    qty: outcome === 'bought' ? deal.qtyAffordable : null,
  });
  deals = result.deals;
  selected = Math.min(selected, Math.max(deals.length - 1, 0));
  render();
}

function copyRoute(index) {
  const deal = deals[index];
  if (deal) navigator.clipboard.writeText(routeText(deal.listing)).catch(() => {});
}

function notify(alerts) {
  if (!alerts.length) return;

  if (Notification.permission === 'granted') {
    for (const a of alerts.slice(0, 3)) {
      new Notification(`${a.listing.itemName} — ${fmt(a.tripProfit)} profit`, {
        body: `${fmt(a.listing.price)} each · ${routeText(a.listing)}`,
      });
    }
  }

  // Short beep, generated so there is no audio file to ship.
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch { /* audio is a nicety, never a failure */ }
}

function fillSettings(settings) {
  for (const input of $('#settings').elements) {
    if (input.name && settings[input.name] !== undefined) input.value = settings[input.name];
  }
}

async function refresh() {
  const state = await api('/api/state');
  deals = state.deals;
  watchlist = state.watchlist;
  fillSettings(state.settings);
  $('#realized').textContent = `${fmt(state.realizedToday)} mesos realized`;
  $('#status').textContent = `${deals.length} deals · ${state.settings.world}`;
  render();
  renderWatchlist();
  renderUnknown();
}

// Give an unmatched item its NPC price inline, then re-rank immediately.
$('#unknown-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-name]');
  if (!button) return;

  const name = button.dataset.name;
  const input = $(`#unknown-list input[data-name="${name}"]`);
  const price = Number(input.value);
  if (!price || price < 1) return;

  const result = await api('/api/item', {
    name, npcSellPrice: price, npcBuyPrice: null,
    sourceUrl: 'entered by hand',
  });

  deals = result.deals;
  unknownItems = unknownItems.filter((n) => n !== name);
  render();
  renderUnknown();
});

$('#watch-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const result = await api('/api/watch', {
    itemName: form.itemName.value.trim(),
    maxBuyPrice: Number(form.maxBuyPrice.value),
    alertOn: 1,
  });
  watchlist = result.watchlist;
  form.reset();
  renderWatchlist();
});

$('#watch-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-remove]');
  if (!button) return;
  const result = await api('/api/watch', { itemName: button.dataset.remove, remove: true });
  watchlist = result.watchlist;
  renderWatchlist();
});

$('#import-btn').addEventListener('click', async () => {
  const text = $('#paste').value;
  if (!text.trim()) return;

  const report = $('#import-report');
  const result = await api('/api/import', { text });

  if (!result.ok) {
    report.className = 'error';
    report.textContent = `Could not read that. ${result.error} Saw: "${result.preview.slice(0, 80)}…"`;
    return;
  }

  const before = new Set(deals.map((d) => d.listing.fingerprint));
  deals = result.deals;
  unknownItems = result.unknownItems;

  report.className = '';
  report.textContent = [
    `parsed ${result.rowsParsed}`,
    `${result.deals.length} deals`,
    result.rowsFailed ? `${result.rowsFailed} lines unreadable` : null,
    result.unknownItems.length ? `${result.unknownItems.length} without a reference price` : null,
  ].filter(Boolean).join(' · ');

  $('#paste').value = '';
  selected = 0;
  render(new Set(deals.map((d) => d.listing.fingerprint).filter((fp) => !before.has(fp))));
  renderUnknown();
  notify(result.alerts);
  $('#status').textContent = `${deals.length} deals`;
});

$('#settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  const patch = {};
  for (const input of event.target.elements) {
    if (input.name) patch[input.name] = Number(input.value);
  }
  const result = await api('/api/settings', patch);
  deals = result.deals;
  render();
});

$('#deal-rows').addEventListener('click', (event) => {
  const cell = event.target.closest('.route');
  if (!cell) return;
  const i = Number(cell.dataset.i);
  selected = i;
  copyRoute(i);
  chase(i, 'bought');
});

document.addEventListener('keydown', (event) => {
  if (event.target.matches('input, textarea')) return;
  if (event.key === 'j') { selected = Math.min(selected + 1, deals.length - 1); render(); }
  else if (event.key === 'k') { selected = Math.max(selected - 1, 0); render(); }
  else if (event.key === 'Enter') { copyRoute(selected); chase(selected, 'bought'); }
  else if (event.key === 'x') { chase(selected, 'ignored'); }
});

if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission();
}

refresh().catch((err) => { $('#status').textContent = `error: ${err.message}`; });
```

- [ ] **Step 4: Check it by hand**

Run: `npm start`, then open <http://127.0.0.1:5173>.

Allow notifications when the browser asks. Paste this into the box (a real tab character between each field) and press Import:

```
Item	Price	Qty	Channel	Shop
Blue Potion	180	100	Ch 12	Cheap Pots
```

Expected: the report reads `parsed 1 · 1 deals`. One row appears with an `UNDERCUT` badge, a trip profit of `2,900`, and a route of `Windia · Ch 12 · Cheap Pots`. A desktop notification fires if the trip profit clears the alert floor. Pressing Import again on the same text produces no new alert.

Then check the two side panels:

1. Paste a line for an item with no NPC price, for example `Mystery Item	400	2`. It should
   appear under "No reference price" rather than in the table. Type `1000` into its box and
   press Save; it should move into the table as an `UNDERCUT` deal and leave the panel.
2. In the watchlist, add `Blue Potion` with a maximum of `200` and confirm it appears in the
   list, then remove it and confirm it disappears.

- [ ] **Step 5: Commit**

```bash
git add web/index.html web/style.css web/app.js
git commit -m "feat: add the deal desk page"
```

---

## Task 13: README, full test run, and publish

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create `README.md`**

````markdown
# Maple Market

A personal Free Market deal finder for one player on **Windia** in MapleStory Classic World.
It takes market data pasted in by hand, compares each listing against NPC shop prices or the
item's own observed price history, and ranks what is worth buying by how much profit is
actually available on one trip.

Runs locally. One user. Nothing is published, resold or redistributed.

## Data and attribution

Item and NPC shop prices come from **[NiaDB](https://meowdb.com/msclassic)**, used under
their [content reuse policy](https://meowdb.com/reuse). NiaDB is credited in the footer of
the application and in `data/npc-prices.json`, where every price carries the URL of the page
it was read from.

This tool makes **no automated requests** to any third-party site. All data enters by manual
paste. If automated polling is ever added, it will run only with NiaDB's written permission
and will follow their four rules: one serial request every 10 seconds, a `User-Agent` naming
the tool and a contact address, stable URLs with no cache-busting, and an immediate stop on
429 or 403.

meso.watch is not accessed by this tool. Their terms prohibit automated access and
product-building from their data, so the tool does not read them.

MapleStory is a trademark of NEXON. This is an unaffiliated fan tool.

## Run it

```bash
npm install
npm start
```

Then open <http://127.0.0.1:5173> and allow notifications.

To import: open NiaDB's Free Market deals page in a browser, select the table, copy, and
paste into the box at the top of the page.

## Test it

```bash
npm test
```

## How a deal is judged

- **RISK-FREE** — the asking price is below what the NPC pays for the item. Profit is
  guaranteed and needs no buyer.
- **UNDERCUT** — the asking price is below the NPC's own selling price, so it can be resold
  to players just under what the NPC charges.
- **MARKET** — no NPC reference exists, so the price is judged against the median of what
  this tool has actually seen the item sell for.

Deals are ranked by **trip profit** — unit margin times the quantity the budget can afford —
not by discount percentage. A 15%-off stack of 100 potions beats a 40%-off single item.

Completed sales feed the price history but never appear as buyable deals.
````

- [ ] **Step 2: Run the whole suite**

Run: `npm test`

Expected: all 11 test files pass (meso, fingerprint, parse-table, parse-detect, valuation, profit, rank, alerts, db, seed, pipeline), roughly 95 tests in total. Fix any failure before continuing — a red suite must not be published.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: add README with NiaDB attribution and compliance notes"
```

- [ ] **Step 4: Create the public repo and push**

The Live URL in the permission email names `nizantei/maple-market`, so the repo name must match exactly.

```bash
gh repo create maple-market --public --source=. --remote=origin --push
```

Expected: the repo is created and the branch pushed. Confirm with:

```bash
gh repo view nizantei/maple-market --json url,visibility
```

Expected: `"visibility": "PUBLIC"` and a URL matching the one in the email.

- [ ] **Step 5: Verify the live URL shows the NiaDB credit**

Open `https://github.com/nizantei/maple-market`.

Expected: the README renders and the "Data and attribution" section is visible. NiaDB checks the project before answering, so this credit has to be visible on the page they land on.

- [ ] **Step 6: Hand back to the user**

Report that the repo is live and the email is now accurate. The remaining step is theirs: replace `YOUR_EMAIL_HERE` in `docs/niadb-permission-email.md` with the contact address they want in the User-Agent, then send the four lines to contact@meowdb.com.

- [ ] **Step 7: Push any final commits**

```bash
git push
```

---

## Deferred to v2 — only after written permission

Do not implement any of this until NiaDB replies in writing. Their terms state that "a program that says it has permission does not have it for that reason."

When permission arrives, the polling source plugs in behind the existing seam: a fetch loop with a 10-second serial delay, a `User-Agent` of `MapleMarket/1.0 (<approved address>)`, no cache-busting parameters, and a hard stop that disables polling on any 429 or 403 response. It hands the fetched text to the existing `importPaste`, so no parsing, ranking, alerting or UI code changes.
