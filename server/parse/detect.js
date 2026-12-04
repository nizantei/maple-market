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
