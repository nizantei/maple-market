const CONFIDENCE_ORDER = { high: 0, low: 1 };

// Order deals by how much profit is actually available on one trip.
// Ranking by discount percentage would put a 40%-off single item worth 50
// mesos above a 15%-off stack of 100 potions worth 3,000.
export function rankDeals(deals, settings, { now, chased }) {
  const { budget, minProfitPerUnit, minTripProfit, maxListingAgeMin, world } = settings;

  const scored = [];

  for (const deal of deals) {
    const { listing } = deal;

    if (world && listing.world && listing.world !== world) continue;
    if (chased.has(listing.fingerprint)) continue;
    if (deal.unitMargin < minProfitPerUnit) continue;

    const qtyAffordable = Math.min(listing.quantity, Math.floor(budget / listing.price));
    if (qtyAffordable < 1) continue;

    const tripProfit = deal.unitMargin * qtyAffordable;
    if (tripProfit < minTripProfit) continue;

    const ageMin = Math.floor((now - listing.seenAt) / 60_000);

    scored.push({
      ...deal, qtyAffordable, tripProfit, ageMin, stale: ageMin > maxListingAgeMin,
    });
  }

  // Order: fresh before stale, then trustworthy before shaky, and only then by
  // size. A shaky 199,000 built on two scattered sightings must not sit above a
  // solid 4,700, because the top of this list is what gets acted on.
  scored.sort((a, b) =>
    Number(a.stale) - Number(b.stale)
    || CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence]
    || b.tripProfit - a.tripProfit
    || a.ageMin - b.ageMin
  );

  return scored;
}
