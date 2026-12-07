import { parsePaste } from './parse/detect.js';
import { valuate } from './rank/valuation.js';
import { classify } from './rank/profit.js';
import { rankDeals } from './rank/rank.js';
import { selectAlerts } from './alerts.js';

function buildDeals(db, listings, settings, now, excludeBatchId = null) {
  const deals = [];
  const unknownItems = new Set();

  for (const listing of listings) {
    const reference = valuate({
      item: db.findItem(listing.itemName),
      history: db.historyFor(listing.itemName, { excludeBatchId }),
      typicalHint: listing.typicalHint ?? null,
      descriptor: listing.descriptor ?? null,
      now,
    });

    if (reference.kind === 'unknown') unknownItems.add(listing.itemName);

    const deal = classify(listing, reference, settings);
    if (deal) deals.push(deal);
  }

  return { deals, unknownItems: [...unknownItems] };
}

// Account for every row in a paste: why each one is, or is not, something to
// walk to. Three cards out of fifty rows is the ordinary outcome, and without
// this the other forty-seven look like the tool lost them.
//
// The order of the tests is the order a person would ask the questions: can I
// buy it at all, is it still there, do I know what it is worth, is it cheap,
// is it worth the trip.
function explain(db, listings, settings, now, excludeBatchId = null) {
  const tally = {
    read: listings.length,
    sold: 0,
    tooOld: 0,
    noReference: 0,
    notCheaper: 0,
    tooSmall: 0,
    worthWalking: 0,
  };

  for (const listing of listings) {
    if (listing.kind === 'sold') { tally.sold += 1; continue; }

    const ageMin = Math.max(0, Math.round((now - listing.seenAt) / 60_000));
    if (ageMin > settings.maxListingAgeMin) { tally.tooOld += 1; continue; }

    const reference = valuate({
      item: db.findItem(listing.itemName),
      history: db.historyFor(listing.itemName, { excludeBatchId }),
      typicalHint: listing.typicalHint ?? null,
      descriptor: listing.descriptor ?? null,
      now,
    });
    if (reference.kind === 'unknown') { tally.noReference += 1; continue; }

    const deal = classify(listing, reference, settings);
    if (!deal) { tally.notCheaper += 1; continue; }

    const qtyAffordable = Math.min(
      listing.quantity ?? 1,
      Math.floor(settings.budget / listing.price),
    );
    const tripProfit = Math.round(deal.unitMargin * qtyAffordable);

    if (deal.unitMargin < settings.minProfitPerUnit || tripProfit < settings.minTripProfit) {
      tally.tooSmall += 1;
      continue;
    }

    tally.worthWalking += 1;
  }

  return tally;
}

// Rank everything currently stored, without importing anything new.
export function currentDeals(db, { now }) {
  const settings = db.getSettings();
  const { deals } = buildDeals(db, db.openListings(), settings, now);
  return rankDeals(deals, settings, { now, chased: db.chasedFingerprints() });
}

// Items currently stored that still have no reference price. Needed so a page
// reload still shows them, not only the import that first saw them.
export function currentUnknownItems(db, { now }) {
  const settings = db.getSettings();
  return buildDeals(db, db.openListings(), settings, now).unknownItems;
}

// Import a pasted blob, then rank and decide alerts in one pass.
export function importPaste(db, rawText, { now }) {
  const settings = db.getSettings();
  const parsed = parsePaste(rawText, { now, world: settings.world });

  // The batch is always recorded, successful or not, so an unreadable paste can
  // be diagnosed later from its raw text.
  const batchId = db.createBatch({
    pastedAt: now,
    format: parsed.format,
    rowsParsed: parsed.listings.length,
    rowsFailed: parsed.failed.length,
    rawText,
  });

  if (!parsed.ok) {
    return {
      ok: false, format: parsed.format, error: parsed.error, preview: parsed.preview,
      rowsParsed: 0, rowsFailed: 0, failed: [],
      deals: [], alerts: [], unknownItems: [],
    };
  }

  // The NPC sell-back section tells us what an NPC pays. Recording it is what
  // lets a RISK-FREE deal fire later, when some other section lists that same
  // item below that price with a channel and room attached.
  for (const p of parsed.npcPrices ?? []) {
    db.setNpcBuyPrice(p.name, p.npcBuyPrice, 'https://meowdb.com/msclassic/free-market/deals');
  }

  // Remember every usual price the deals page printed, so live listings of
  // the same item can be judged later even though the live feed omits it.
  for (const l of parsed.listings) {
    if (l.typicalHint) db.setMarketUsual(l.itemName, l.typicalHint);
    l.source = parsed.format;
  }

  db.insertListings(parsed.listings, batchId);

  // Value every listing against what was known before this paste, so a brand
  // new item is reported as unknown rather than compared against itself.
  const { deals, unknownItems } = buildDeals(db, db.openListings(), settings, now, batchId);
  const ranked = rankDeals(deals, settings, { now, chased: db.chasedFingerprints() });

  const alerts = selectAlerts(ranked, settings, {
    alreadyAlerted: db.alertedFingerprints(),
    watchlist: db.watchlistMap(),
  });
  if (alerts.length) db.markAlerted(alerts.map((a) => a.listing.fingerprint));

  return {
    ok: true, format: parsed.format, error: null, preview: parsed.preview,
    rowsParsed: parsed.listings.length, rowsFailed: parsed.failed.length,
    npcPricesLearned: (parsed.npcPrices ?? []).length,
    failed: parsed.failed, deals: ranked, alerts, unknownItems,
    funnel: explain(db, parsed.listings, settings, now, batchId),
  };
}
