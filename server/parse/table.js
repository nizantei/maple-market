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

// How many unreadable lines in a row mean the table has ended rather than that
// the data is broken. Three tolerates a couple of genuinely malformed rows
// mid-table while still stopping at a page footer.
const TABLE_ENDS_AFTER_JUNK_RUN = 3;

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
  let consecutiveJunk = 0;

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const text = lines[i];
    if (!text.trim()) continue;

    const cells = splitRow(text).map((c) => c.trim());
    const at = (field) =>
      header[field] === undefined ? null : (cells[header[field]] ?? null);

    const itemName = at('itemName');
    const price = parseMeso(at('price') ?? '');

    if (!itemName || price === null) {
      failed.push({
        line: i, text,
        reason: itemName ? 'unreadable price' : 'no item name',
      });
      consecutiveJunk += 1;

      // A copied table is contiguous, so a run of unreadable lines means the
      // table ended and the page's own footer has begun. Those lines are not
      // broken data and must not be reported as such: on a whole-page paste
      // they would cry wolf every single time.
      if (consecutiveJunk >= TABLE_ENDS_AFTER_JUNK_RUN) {
        failed.splice(failed.length - consecutiveJunk, consecutiveJunk);
        break;
      }
      continue;
    }

    consecutiveJunk = 0;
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
