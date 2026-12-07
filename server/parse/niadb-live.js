import { parseMeso } from '../lib/meso.js';
import { fingerprint } from '../lib/fingerprint.js';

// Parser for a whole-page copy of NiaDB's live Free Market prices page.
//
// Richer than the deals page: it carries the seller, the room, a SOLD marker
// that makes a row a completed sale rather than an asking price, and sometimes
// an "N% under" note that reveals what the item usually goes for.
//
// A browser copy of this page is LINE based, not tab based. Each listing is a
// little block of lines, and only the quantity/location line carries tabs:
//
//   ""                          <- blank line between listings
//   "Processed Wood"            <- item name
//   "Crafting Material"         <- descriptor (zero or more lines)
//   "250"                       <- price each
//   "each"                      <- noise
//   "16% under"                 <- how far under the usual price
//   "x99\tCh 5 · Room 20"       <- quantity and location: the anchor
//   "Juccool"                   <- seller
//   "just now"                  <- when
//   "Price dropped"             <- optional trailer
//
// An earlier version of this parser split the whole page on tabs and read six
// fields per row. That shape does not survive a real Ctrl+A / Ctrl+C: without
// tab-only lines to separate them the fields run together, and the parser read
// zero rows out of every genuine paste. So the anchor is the one line whose
// shape is unmistakable - a quantity and a channel, tab separated - and the
// item is recovered by reading backwards from it and the seller forwards.

// The page styles this row uppercase in CSS, so a screen reading says
// "ITEM  PRICE EACH" while the clipboard carries "Item\tPrice each". Matching
// case-sensitively meant no real paste was ever recognised as this page.
const HEADER = /^item\tprice each/im;

const QTY = /^x\s*([\d,]+)$/i;
const QTY_SET = /^([\d,]+)\s*sets?$/i;
// Shared-shop records know the location but not how many were on offer.
const QTY_UNKNOWN = /^unknown$/i;
// "Direct" is a trade arranged outside a shop; both unknowns still name a row.
const WHERE = /^(?:ch\.?\s*\d+|direct|location unknown|not given)/i;

// Lines that sit inside a block but are not the item, its price, the seller or
// the time. Exact matches only, so an item genuinely called "Each" survives.
const NOISE = /^(each|a set|sold|asking|new|new listing|price dropped|price raised|actions|item|qty|where|when|price each|live|selling|buying)$/i;
// "Added 10m ago" and "Sold 12h ago" trail a row and would otherwise be read
// as the name of the row below.
const TRAILER = /^(added|sold|listed|updated)\b.*\bago$/i;
const UNDER = /^(\d+(?:\.\d+)?)\s*%\s*under$/i;
const OVER = /^(\d+(?:\.\d+)?)\s*%\s*over$/i;
// "about usual" says the asking price is roughly the going rate, which is a
// reference price in its own right - and one that correctly yields no margin.
const ABOUT_USUAL = /^about usual$/i;

// "just now", "Sold just now", "5m ago", "2h ago", "Added 10m ago".
// A row with no seller puts its time where the seller would be, so failing to
// recognise one of these costs two rows: this one gets a timestamp for a
// seller, and the next loses its name to the time slot.
const LOOKS_LIKE_TIME = /^(?:(?:sold|added|listed|updated)\s+)?(?:just now|\d+(?:\.\d+)?\s*[smhd]\b)/i;

// The anchor line: a quantity and a location, in that order, separated by
// tabs, optionally preceded by a SOLD marker. Requiring both parts is what
// keeps a stray tab elsewhere in the page from being mistaken for a row.
function readAnchor(line) {
  const parts = String(line ?? '').split('\t').map((p) => p.trim());
  let quantity = null;
  let where = null;
  let sold = false;

  for (const part of parts) {
    if (!part) continue;
    if (/^sold$/i.test(part)) { sold = true; continue; }
    if (/^asking$/i.test(part)) continue;

    const q = QTY.exec(part) ?? QTY_SET.exec(part);
    if (q && quantity === null) {
      quantity = Number(q[1].replace(/,/g, ''));
      continue;
    }
    // A shared-shop record names the room but not the stock. Treat the count
    // as one rather than dropping an otherwise perfectly good row.
    if (quantity === null && QTY_UNKNOWN.test(part)) { quantity = 1; continue; }

    // Only after a quantity, so "Ch 5" alone is not a row.
    if (quantity !== null && where === null && WHERE.test(part)) where = part;
  }

  return quantity === null || where === null ? null : { quantity, where, sold };
}

// Read an item out of the lines above its anchor. The price is found by
// elimination: it is the last line that reads as money, which works because
// the name and descriptor never do ("100% success" and "CLEAN 7 slots" are
// not money) and nothing but noise follows it.
function readBlock(block) {
  let underPct = null;
  let overPct = null;
  let aboutUsual = false;
  const kept = [];

  for (const line of block) {
    const under = UNDER.exec(line);
    if (under) { underPct = Number(under[1]) / 100; continue; }

    const over = OVER.exec(line);
    if (over) { overPct = Number(over[1]) / 100; continue; }

    if (ABOUT_USUAL.test(line)) { aboutUsual = true; continue; }
    if (NOISE.test(line) || TRAILER.test(line)) continue;
    kept.push(line);
  }

  const trade = kept.some((l) => /^trade$/i.test(l));

  let priceIndex = -1;
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    if (parseMeso(kept[i]) !== null) { priceIndex = i; break; }
  }

  if (priceIndex <= 0) {
    // No money line, or the very first line is the money line and so there is
    // no name above it.
    return { itemName: kept[0] ?? null, price: null, descriptor: null, typicalHint: null, trade };
  }

  const price = parseMeso(kept[priceIndex]);

  // The page often prints how this price compares with the going rate. That
  // is a stated reference price, far better than one inferred from sightings.
  let typicalHint = null;
  if (underPct !== null && underPct < 1) typicalHint = Math.round(price / (1 - underPct));
  else if (overPct !== null) typicalHint = Math.round(price / (1 + overPct));
  else if (aboutUsual) typicalHint = price;

  return {
    itemName: kept[0],
    price,
    descriptor: kept.slice(1, priceIndex).join(' · ') || null,
    typicalHint,
    trade,
  };
}

// "Ch 8 · Room 8" -> channel 8, room "Room 8".
function parseWhere(text) {
  const t = String(text ?? '').trim();
  if (!t || /not given|location unknown/i.test(t)) return { channel: null, fmRoom: null };
  // Not a shop you walk to, but worth saying so rather than showing nothing.
  if (/^direct$/i.test(t)) return { channel: null, fmRoom: 'Direct trade' };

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
  return HEADER.test(String(raw ?? ''));
}

export function parseNiaDbLive(raw, { now, world = null } = {}) {
  const text = String(raw ?? '');
  const found = HEADER.exec(text);

  if (!found) {
    const err = new Error('This does not look like the NiaDB live Free Market page.');
    err.code = 'NOT_NIADB_LIVE';
    throw err;
  }

  const all = text.slice(found.index).split('\n');
  const listings = [];
  const failed = [];

  let i = 1; // line 0 is the header itself
  let blockStart = 1;

  while (i < all.length) {
    const anchor = readAnchor(all[i]);
    if (!anchor) { i += 1; continue; }

    const block = all.slice(blockStart, i).map((l) => l.trim()).filter(Boolean);
    const { itemName, price, descriptor, typicalHint, trade } = readBlock(block);

    // The seller and the time sit on the next two non-empty lines. Consuming
    // them here is what stops them leaking into the following block.
    let j = i + 1;
    const nextLine = () => {
      while (j < all.length && !all[j].trim()) j += 1;
      return j < all.length ? all[j++].trim() : null;
    };

    let seller = nextLine();
    let when = seller;

    // A row with no seller puts the time where the seller would be.
    if (seller !== null && LOOKS_LIKE_TIME.test(seller)) {
      seller = null;
    } else {
      when = nextLine();
    }

    i = j;
    blockStart = j;

    if (!itemName) continue;

    if (price === null) {
      // "Trade" means the seller wants goods, not mesos. Not a failure.
      if (!trade) {
        failed.push({ line: i, text: `${itemName} / ${block.join(' | ')}`, reason: 'unreadable price' });
      }
      continue;
    }

    const { channel, fmRoom } = parseWhere(anchor.where);
    const sold = anchor.sold || /^sold/i.test(String(when ?? ''));

    const listing = {
      itemName,
      price,
      quantity: anchor.quantity,
      world,
      channel,
      fmRoom,
      shopName: null,
      seller,
      // A SOLD row is a completed sale. It feeds price history and is never
      // offered as something to buy.
      kind: sold ? 'sold' : 'asking',
      seenAt: parseWhen(when, now),
      typicalHint,
      // The grey line under the name: "Potion", "Monster Drop", "60% success".
      descriptor,
    };
    listing.fingerprint = fingerprint(listing);
    listings.push(listing);
  }

  return { listings, npcPrices: [], failed };
}
