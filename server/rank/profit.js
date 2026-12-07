// Classify one listing against its reference prices.
// Returns a Deal, or null when the listing is not a deal.
// `discountThresholdPct` and `resaleTargetPct` are the only tunables; no ratio
// is hardcoded here.
export function classify(listing, reference, settings) {
  // A sold row records a completed sale. It cannot be purchased, so it is never
  // a deal; it only ever feeds price history.
  if (listing.kind === 'sold') return null;

  const { discountThresholdPct, resaleTargetPct } = settings;
  const price = listing.price;

  const deal = (type, target, confidence) => {
    const unitMargin = target - price;
    return unitMargin > 0
      ? { listing, reference, type, target, unitMargin, confidence, upside: null }
      : null;
  };

  // The resale ceiling is the LOWER of what the NPC charges and what the item
  // actually goes for between players. An NPC price of 50 does not mean a
  // buyer exists at 47 when the going rate is 35: players simply pay 35.
  const ceilings = [reference.npcSell, reference.marketTypical]
    .filter((v) => v !== null && v !== undefined && v > 0);
  const ceiling = ceilings.length ? Math.min(...ceilings) : null;

  if (reference.kind === 'npc') {
    const riskFree = reference.npcBuy !== null && price < reference.npcBuy
      ? deal('RISK_FREE', reference.npcBuy, 'high')
      : null;

    const undercut = ceiling !== null && price < ceiling * (1 - discountThresholdPct)
      ? deal('UNDERCUT', Math.round(ceiling * resaleTargetPct), 'high')
      : null;

    // Guaranteed profit beats probable profit, so RISK_FREE is reported as the
    // deal. The larger UNDERCUT margin rides along as upside if the user is
    // willing to wait for a buyer.
    if (riskFree) {
      if (undercut) {
        riskFree.upside = {
          type: undercut.type, target: undercut.target, unitMargin: undercut.unitMargin,
        };
      }
      return riskFree;
    }
    return undercut;
  }

  if (reference.kind === 'market' && ceiling !== null
      && price < ceiling * (1 - discountThresholdPct)) {
    return deal('MARKET', Math.round(ceiling * resaleTargetPct), reference.confidence);
  }

  return null;
}
