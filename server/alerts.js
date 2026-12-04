// Decide which ranked deals deserve to interrupt the user.
// Pure: the set of already-alerted fingerprints and the watchlist are supplied.
export function selectAlerts(rankedDeals, settings, { alreadyAlerted, watchlist }) {
  const seen = new Set();
  const out = [];

  for (const deal of rankedDeals) {
    const fp = deal.listing.fingerprint;

    if (alreadyAlerted.has(fp) || seen.has(fp)) continue;
    if (deal.confidence !== 'high') continue;
    if (deal.reference.kind === 'unknown') continue;
    if (deal.stale) continue;

    const watched = watchlist.get(deal.listing.itemName.trim().toLowerCase());
    const watchHit = Boolean(watched)
      && watched.alertOn
      && deal.listing.price <= watched.maxBuyPrice;

    if (!watchHit && deal.tripProfit < settings.alertTripProfit) continue;

    seen.add(fp);
    out.push(deal);
  }

  return out;
}
