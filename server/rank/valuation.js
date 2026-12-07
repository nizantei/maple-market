const DAY = 86_400_000;
const MIN_SALES_FOR_CONFIDENCE = 5;
// One sighting is not a market. A lone observation is usually the very listing
// being judged, and valuing a listing against itself is circular: it yields a
// negative margin, so the item would be quietly ignored instead of flagged as
// needing a reference price.
const MIN_SAMPLE_FOR_MARKET = 2;

export function median(numbers) {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Reference prices for one item. Pure: `now`, `history` and `typicalHint` are
// supplied. `typicalHint` is the usual price NiaDB printed next to the
// listing, which beats anything this tool could work out from its own handful
// of sightings.
export function valuate({ item, history = [], typicalHint = null, now, windowDays = 7 }) {
  const npcSell = item?.npcSellPrice ?? null;
  const npcBuy = item?.npcBuyPrice ?? null;
  const hasNpc = npcSell !== null || npcBuy !== null;

  if (typicalHint !== null && typicalHint > 0) {
    return {
      kind: hasNpc ? 'npc' : 'market',
      npcSell,
      npcBuy,
      marketTypical: typicalHint,
      n: 0,
      source: 'niadb',
      confidence: 'high',
    };
  }

  if (hasNpc) {
    return {
      kind: 'npc', npcSell, npcBuy, marketTypical: null,
      n: 0, source: 'npc', confidence: 'high',
    };
  }

  const cutoff = now - windowDays * DAY;
  const inWindow = history.filter((h) => h.seenAt >= cutoff);
  const sales = inWindow.filter((h) => h.source === 'sale');
  const usingSales = sales.length >= MIN_SALES_FOR_CONFIDENCE;
  const sample = usingSales ? sales : inWindow;

  if (sample.length < MIN_SAMPLE_FOR_MARKET) {
    return {
      kind: 'unknown', npcSell: null, npcBuy: null,
      marketTypical: null, n: 0, source: null, confidence: 'low',
    };
  }

  return {
    kind: 'market',
    npcSell: null,
    npcBuy: null,
    marketTypical: median(sample.map((h) => h.price)),
    n: sample.length,
    source: 'history',
    // High only when the estimate rests on enough completed sales. An asking
    // price is what a seller hoped for, not what the item fetched.
    confidence: usingSales ? 'high' : 'low',
  };
}
