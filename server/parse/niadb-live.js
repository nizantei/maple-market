import { parseMeso } from '../lib/meso.js';
import { fingerprint } from '../lib/fingerprint.js';

// Parser for a whole-page copy of NiaDB's live Free Market prices page.
//
// Richer than the deals page: it carries the seller, the room, and a SOLD
// marker that makes a row a completed sale rather than an asking price.
//
// Copying the page yields six tab separated fields per row, but several of
// those fields hold more than one line, so the rows do not line up with the
// lines of text. Splitting the whole block on tabs and taking six fields at a
// time is what recovers them:
//
//   "Leather\nMonster Drop\n" | "\n75\nSOLD" | "x57"
//   | "Ch 8 · Room 8\nNemodol\n" | "Sold just now" | "\n\n\n"

const HEADER = 'ITEM\tPRICE EACH';
// The location field is the one landmark every row has in the same place, so
// it is what the reader steers by.
const WHERE_ANCHOR = /ch\.?\s*\d+\s*(?:·|\||-)?\s*room/i;

const lines = (field) =>
  String(field ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

function parseQuantity(field) {
  const t = String(field ?? '').trim();
  const m = /x\s*([\d,]+)/i.exec(t) || /^([\d,]+)\s*set/i.exec(t);
  return m ? Number(m[1].replace(/,/g, '')) : 1;
}

// "Ch 8 · Room 8" -> channel 8, room "Room 8".
function parseWhere(text) {
  const t = String(text ?? '').trim();
  if (!t || /not given/i.test(t)) return { channel: null, fmRoom: null };

  const channel = /ch\.?\s*(\d+)/i.exec(t);
  const room = /room\s*(\w+)/i.exec(t);

  return {
    channel: channel ? Number(channel[1]) : null,
    fmRoom: room ? `Room ${room[1]}` : null,
  };
}

function parseWhen(text, now) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t || /just now/.test(t)) return now;

  const m = /(\d+(?:\.\d+)?)\s*([smhd])/.exec(t);
  if (!m) return now;

  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
  return now - Math.round(Number(m[1]) * unit);
}

export function looksLikeNiaDbLive(raw) {
  return String(raw ?? '').includes(HEADER);
}

export function parseNiaDbLive(raw, { now, world = null } = {}) {
  const text = String(raw ?? '');
  const start = text.indexOf(HEADER);

  if (start === -1) {
    const err = new Error('This does not look like the NiaDB live Free Market page.');
    err.code = 'NOT_NIADB_LIVE';
    throw err;
  }

  const fields = text.slice(start).split('\t');
  const listings = [];
  const failed = [];

  // Rows are nominally six fields, but a stray tab in any of them shifts
  // everything after it. Anchoring on the location field instead, and reading
  // backwards from it, resynchronises on every row rather than drifting.
  for (let w = 3; w + 1 < fields.length; w += 1) {
    if (!WHERE_ANCHOR.test(fields[w])) continue;

    const itemField = fields[w - 3];
    const priceField = fields[w - 2];
    const qtyField = fields[w - 1];
    const whereField = fields[w];
    const whenField = fields[w + 1];

    const itemLines = lines(itemField);

    // The header's last cell ("ACTIONS") shares a field with the first item,
    // so the first row would otherwise be called ACTIONS.
    while (itemLines.length && /^(ACTIONS|ITEM|QTY|WHERE|WHEN|PRICE EACH)$/i.test(itemLines[0])) {
      itemLines.shift();
    }

    const itemName = itemLines[0];
    if (!itemName) continue;

    const priceLines = lines(priceField);
    const price = parseMeso(priceLines[0] ?? '');

    if (price === null) {
      // "Trade" means the seller wants goods, not mesos. Not a failure.
      if (!/^trade$/i.test(priceLines[0] ?? '')) {
        failed.push({ line: w, text: `${itemName} / ${priceLines.join(' ')}`, reason: 'unreadable price' });
      }
      continue;
    }

    const whereLines = lines(whereField);
    const { channel, fmRoom } = parseWhere(whereLines[0]);
    const sold = /sold/i.test(priceField) || /sold/i.test(whenField ?? '');

    const listing = {
      itemName,
      price,
      quantity: parseQuantity(qtyField),
      world,
      channel,
      fmRoom,
      shopName: null,
      seller: whereLines[1] ?? null,
      // A SOLD row is a completed sale. It feeds price history and is never
      // offered as something to buy.
      kind: sold ? 'sold' : 'asking',
      seenAt: parseWhen(whenField, now),
      typicalHint: null,
      // The grey line under the name: "Potion", "Monster Drop", "60% success".
      descriptor: itemLines[1] ?? null,
    };
    listing.fingerprint = fingerprint(listing);
    listings.push(listing);
  }

  return { listings, npcPrices: [], failed };
}
