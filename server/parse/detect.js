import { parseTable } from './table.js';
import { parseNiaDbDeals, looksLikeNiaDbDeals } from './niadb-deals.js';
import { parseNiaDbLive, looksLikeNiaDbLive } from './niadb-live.js';

// Single entry point for a pasted blob. Never throws: an unreadable paste is a
// result, not an exception, because the UI has to show the user what it saw.
//
// Order matters. The live page and the deals page both print a "price each"
// column, so the live page is matched first on its exact header, and the
// deals page on the "usual" column only it has. Anything else falls back to a
// plain one-row-per-line table.
const FORMATS = [
  { name: 'niadb-live', matches: looksLikeNiaDbLive, parse: parseNiaDbLive },
  { name: 'niadb-deals', matches: looksLikeNiaDbDeals, parse: parseNiaDbDeals },
];

export function parsePaste(raw, { now, world = null } = {}) {
  const text = String(raw ?? '');
  const preview = text.slice(0, 200);
  const empty = {
    ok: false, format: 'unknown', listings: [], npcPrices: [], failed: [], preview,
  };

  if (!text.trim()) return { ...empty, error: 'Paste was empty.' };

  for (const format of FORMATS) {
    if (!format.matches(text)) continue;
    try {
      const { listings, npcPrices = [], failed } = format.parse(text, { now, world });
      return {
        ok: true, format: format.name, listings, npcPrices, failed, preview, error: null,
      };
    } catch (err) {
      return { ...empty, error: err.message };
    }
  }

  try {
    const { listings, failed } = parseTable(text, { now, world });
    return {
      ok: true, format: 'table', listings, npcPrices: [], failed, preview, error: null,
    };
  } catch (err) {
    return { ...empty, error: err.message };
  }
}
