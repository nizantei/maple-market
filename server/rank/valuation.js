const DAY = 86_400_000;
const MIN_SALES_FOR_CONFIDENCE = 5;

// Two sightings 43x apart are not one price with noise, they are two different
// things wearing the same name. A median across them is worse than no number
// at all, because it looks authoritative.
const MAX_SPREAD_RATIO = 3;

// Equipment rolls its own stats, so two pieces with the same name are not the
// same product and cannot be priced against each other. NiaDB leaves weapons
// and armour out of its own deals for exactly this reason. The descriptor is
// what gives it away: "CLEAN Average (6) · 7 slots", "W. ATK 77 (+2)".
const VARIABLE_STATS = /\bslots?\b|\bclean\b|\(\s*[+]?\d+\s*\)/i;

export const hasVariableStats = (descriptor) => VARIABLE_STATS.test(String(descriptor ?? ''));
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
export function valuate({
  item, history = [], typicalHint = null, descriptor = null, now, windowDays = 7,
}) {
  const npcSell = item?.npcSellPrice ?? null;
  const npcBuy = item?.npcBuyPrice ?? null;
  const hasNpc = npcSell !== null || npcBuy !== null;

  // The listing's own usual price if it carried one, else the one learned for
  // this item from a deals-page import. That is what lets the deals page teach
  // prices the live feed can then be judged against.
  const usual = typicalHint ?? item?.marketUsual ?? null;

  if (usual !== null && usual > 0) {
    return {
      kind: hasNpc ? 'npc' : 'market',
      npcSell,
      npcBuy,
      marketTypical: usual,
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

  const unknown = {
    kind: 'unknown', npcSell: null, npcBuy: null,
    marketTypical: null, n: 0, source: null, confidence: 'low',
  };

  // Equipment cannot be priced from other listings of the same name, so this
  // tool refuses to guess rather than inventing a number from scattered rolls.
  if (hasVariableStats(descriptor)) return unknown;

  const cutoff = now - windowDays * DAY;
  const inWindow = history.filter((h) => h.seenAt >= cutoff);
  const sales = inWindow.filter((h) => h.source === 'sale');
  const usingSales = sales.length >= MIN_SALES_FOR_CONFIDENCE;
  const sample = usingSales ? sales : inWindow;

  if (sample.length < MIN_SAMPLE_FOR_MARKET) return unknown;

  const prices = sample.map((h) => h.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  if (low <= 0 || high / low > MAX_SPREAD_RATIO) return unknown;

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
