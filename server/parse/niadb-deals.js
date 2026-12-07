import { parseMeso } from '../lib/meso.js';
import { fingerprint } from '../lib/fingerprint.js';

// Parser for a whole-page copy of NiaDB's Free Market deals page.
//
// The page is not a plain table. Copying it yields an item name on its own
// line, then that item's figures on the next line, tab separated:
//
//   Shield DEF Scroll: Greater
//   4,000 <TAB> 13,000 <TAB> 69% <TAB> Ch 34 · FM 7 <TAB> 13h ago
//
// It also carries three different sections with different columns, and some
// cells have two values run together with no separator, because the copy drops
// the markup that kept them apart. See splitRunTogether below.

const SECTIONS = [
  // Item | Price each | Usual | Under | Where | Priced/Seen
  { kind: 'listing', match: /price\s*each[	 ]+usual/i },
  // Item | NPC Sell-back | Usual | NPC pays
  { kind: 'npcBuyback', match: /npc\s*sell-?back/i },
];

const num = (text) => {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/[,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : null;
};

const percent = (text) => {
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(text ?? '');
  return m ? Number(m[1]) : null;
};

// The lookback windows NiaDB actually uses. Restricting to these, and
// refusing a leading zero, is what makes a run-together split unambiguous:
// "7007d" can only be 700 + 7d, because 70 + "07d" and 7 + "007d" are not
// windows the site prints.
const DAY_WINDOWS = new Set([1, 2, 3, 7, 14, 30, 60, 90]);

// A day window stuck to the end of a number, as in "99914d" (999 and 14d).
const dayWindow = (text) => {
  const m = /^([1-9]\d*)\s*d$/.exec(String(text ?? '').trim());
  const value = m ? Number(m[1]) : null;
  return value !== null && DAY_WINDOWS.has(value) ? value : null;
};

// A quantity must be at least one. Allowing zero would let a split such as
// "35" + "0" win on arithmetic alone and silently mangle the price.
const quantity = (text) => {
  const v = num(text);
  return v !== null && v >= 1 ? v : null;
};

// "2403% more", or "the same" when the NPC pays exactly the usual price.
const morePercent = (text) => {
  const p = percent(text);
  if (p !== null) return p;
  return /the same/i.test(String(text ?? '')) ? 0 : null;
};

// Every value the usual-price cell could be hiding: the clean number, or a
// number with a day window run together with it.
function usualCandidates(cell) {
  const s = String(cell ?? '').trim();
  const out = [];

  const clean = num(s);
  if (clean !== null) out.push(clean);

  for (let i = 1; i < s.length; i += 1) {
    const left = num(s.slice(0, i));
    if (left !== null && dayWindow(s.slice(i)) !== null) out.push(left);
  }

  return out;
}

// Both the price cell and the usual cell can hide a second value, so neither
// can be trusted to decode the other on its own. Try every reading of the
// usual price, decode the price cell against each, and keep the pairing where
// the price lands closest to what the discount says it should be.
function readFigures(priceCell, usualCell, underPct) {
  const ratio = 1 - underPct / 100;
  let best = null;

  for (const usual of usualCandidates(usualCell)) {
    const expected = usual * ratio;
    const { left: price, right: qty } = splitRunTogether(priceCell, expected, quantity);
    if (price === null || price <= 0) continue;

    // Relative, so a 4-meso item and a 40,000-meso item compare fairly.
    const error = Math.abs(price - expected) / Math.max(expected, 1);
    if (!best || error < best.error) best = { usual, price, qty, error };
  }

  return best;
}

// Two values printed side by side with nothing between them, e.g. "6,9992"
// (6,999 and 2) or "0.38,000" (0.3 and 8,000). Nothing in the text says where
// the boundary is, so the caller supplies an expected left-hand value derived
// from the percentage column, and the split closest to it wins.
function splitRunTogether(text, expectedLeft, parseRight = num) {
  // "8,000 for sale" is a quantity with a label; the label is not part of it.
  const s = String(text ?? '').replace(/\s*for sale\s*$/i, '').trim();
  const whole = num(s);

  let best = whole === null
    ? null
    : { left: whole, right: null, error: Math.abs(whole - expectedLeft) };

  for (let i = 1; i < s.length; i += 1) {
    const left = num(s.slice(0, i));
    const right = parseRight(s.slice(i));
    if (left === null || right === null) continue;

    const error = Math.abs(left - expectedLeft);
    if (!best || error < best.error) best = { left, right, error };
  }

  return best ?? { left: null, right: null, error: Infinity };
}

// "Ch 34 · FM 7" -> channel 34, room "FM 7". "not given" -> nothing.
function parseWhere(text) {
  const t = String(text ?? '').trim();
  if (!t || /not given/i.test(t)) return { channel: null, fmRoom: null };

  const channel = /ch\.?\s*(\d+)/i.exec(t);
  const room = /(FM\s*(?:Entrance|\d+))/i.exec(t);

  return {
    channel: channel ? Number(channel[1]) : null,
    fmRoom: room ? room[1].replace(/\s+/g, ' ') : null,
  };
}

function parseAge(text, now) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return now;
  if (/just now|^now/.test(t)) return now;

  const m = /(\d+(?:\.\d+)?)\s*([smhd])/.exec(t);
  if (!m) return now;

  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
  return now - Math.round(Number(m[1]) * unit);
}

export function looksLikeNiaDbDeals(raw) {
  return SECTIONS.some((s) => s.match.test(String(raw ?? '')));
}

export function parseNiaDbDeals(raw, { now, world = null } = {}) {
  const lines = String(raw ?? '').split(/\r?\n/);

  if (!looksLikeNiaDbDeals(raw)) {
    const err = new Error('This does not look like the NiaDB deals page.');
    err.code = 'NOT_NIADB';
    throw err;
  }

  const listings = [];
  const npcPrices = [];
  const failed = [];

  let section = null;
  let pendingName = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;

    const cells = line.split('\t').map((c) => c.trim());

    // A header line switches sections and never carries data.
    if (cells.length > 1) {
      const header = SECTIONS.find((s) => s.match.test(line));
      if (header) {
        section = header.kind;
        pendingName = null;
        continue;
      }
    }

    // Outside a known section everything is page furniture.
    if (!section) continue;

    // A line with no tabs is an item name waiting for its figures.
    if (cells.length === 1) {
      pendingName = line.trim();
      continue;
    }

    if (!pendingName) continue;

    const itemName = pendingName;
    pendingName = null;

    if (section === 'listing') {
      // price each | usual | under% | where | age
      const under = percent(cells[2]);

      if (under === null) {
        failed.push({ line: i, text: `${itemName} / ${line}`, reason: 'no discount percentage' });
        continue;
      }

      const figures = readFigures(cells[0], cells[1], under);

      if (!figures) {
        failed.push({ line: i, text: `${itemName} / ${line}`, reason: 'unreadable price or usual price' });
        continue;
      }

      const { usual, price, qty } = figures;

      const { channel, fmRoom } = parseWhere(cells[3]);
      const listing = {
        itemName,
        // Not rounded. Stacked goods are priced in fractions of a meso, and
        // rounding an arrow at 0.3 down to 0 would throw the margin away.
        price,
        quantity: qty !== null && qty >= 1 ? Math.round(qty) : 1,
        world,
        channel,
        fmRoom,
        shopName: null,
        seller: null,
        kind: 'asking',
        seenAt: parseAge(cells[4], now),
        // NiaDB's own usual price. Far better than anything this tool could
        // work out from a handful of its own sightings.
        typicalHint: Math.round(usual),
      };
      listing.fingerprint = fingerprint(listing);
      listings.push(listing);
      continue;
    }

    if (section === 'npcBuyback') {
      // npc sell-back | usual (run together with a day window) | % more
      const sellBack = num(cells[0]);
      const morePct = morePercent(cells[2]);

      if (sellBack === null || morePct === null) {
        failed.push({ line: i, text: `${itemName} / ${line}`, reason: 'unreadable NPC sell-back' });
        continue;
      }

      const { left: usual } = splitRunTogether(
        cells[1], sellBack / (1 + morePct / 100), dayWindow
      );

      npcPrices.push({
        name: itemName,
        npcBuyPrice: Math.round(sellBack),
        marketUsual: usual === null ? null : Math.round(usual),
      });
    }
  }

  return { listings, npcPrices, failed };
}
