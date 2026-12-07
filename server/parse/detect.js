import { parseTable } from './table.js';
import { parseNiaDbDeals, looksLikeNiaDbDeals } from './niadb-deals.js';

// Single entry point for a pasted blob. Never throws: an unreadable paste is a
// result, not an exception, because the UI has to show the user what it saw.
//
// The NiaDB deals page is tried first and recognised by its own column
// headings. Anything else falls back to a plain one-row-per-line table, which
// is what most copied tables look like.
export function parsePaste(raw, { now, world = null } = {}) {
  const text = String(raw ?? '');
  const preview = text.slice(0, 200);
  const empty = {
    ok: false, format: 'unknown', listings: [], npcPrices: [], failed: [], preview,
  };

  if (!text.trim()) return { ...empty, error: 'Paste was empty.' };

  if (looksLikeNiaDbDeals(text)) {
    try {
      const { listings, npcPrices, failed } = parseNiaDbDeals(text, { now, world });
      return {
        ok: true, format: 'niadb-deals', listings, npcPrices, failed, preview, error: null,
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
