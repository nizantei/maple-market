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
