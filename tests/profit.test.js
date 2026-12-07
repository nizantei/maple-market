import { describe, it, expect } from 'vitest';
import { classify } from '../server/rank/profit.js';

const SETTINGS = { discountThresholdPct: 0.1, resaleTargetPct: 0.95 };
const npc = (sell, buy) => ({
  kind: 'npc', npcSell: sell, npcBuy: buy,
  marketTypical: null, n: 0, confidence: 'high',
});
const market = (typical, confidence = 'high', n = 10) => ({
  kind: 'market', npcSell: null, npcBuy: null,
  marketTypical: typical, n, confidence,
});
const listing = (over = {}) => ({
  itemName: 'Blue Potion', price: 180, quantity: 100, kind: 'asking', ...over,
});

describe('classify', () => {
  it('finds a RISK_FREE deal when the NPC pays more than the asking price', () => {
    const deal = classify(listing({ price: 30 }), npc(220, 44), SETTINGS);

    expect(deal).toMatchObject({
      type: 'RISK_FREE', unitMargin: 14, target: 44, confidence: 'high',
    });
  });

  it('reports the undercut upside alongside a RISK_FREE deal', () => {
    const deal = classify(listing({ price: 30 }), npc(220, 44), SETTINGS);
    // Resale target is 220 * 0.95 = 209, so the upside margin is 209 - 30.
    expect(deal.upside).toMatchObject({ type: 'UNDERCUT', unitMargin: 179 });
  });

  it('finds an UNDERCUT deal below the discounted NPC price', () => {
    // Threshold price is 220 * 0.9 = 198; target is 220 * 0.95 = 209.
    const deal = classify(listing({ price: 180 }), npc(220, 44), SETTINGS);

    expect(deal).toMatchObject({
      type: 'UNDERCUT', unitMargin: 29, target: 209, confidence: 'high',
    });
    expect(deal.upside).toBeNull();
  });

  it('rejects a price at the UNDERCUT boundary', () => {
    expect(classify(listing({ price: 198 }), npc(220, 44), SETTINGS)).toBeNull();
  });

  it('accepts a price one meso inside the UNDERCUT boundary', () => {
    expect(classify(listing({ price: 197 }), npc(220, 44), SETTINGS).type).toBe('UNDERCUT');
  });

  it('rejects a price at the RISK_FREE boundary but allows UNDERCUT to apply', () => {
    const deal = classify(listing({ price: 44 }), npc(220, 44), SETTINGS);
    expect(deal.type).toBe('UNDERCUT');
  });

  it('finds a MARKET deal below the discounted typical price', () => {
    // Threshold is 1000 * 0.9 = 900; target is 1000 * 0.95 = 950.
    const deal = classify(listing({ price: 800 }), market(1000), SETTINGS);

    expect(deal).toMatchObject({
      type: 'MARKET', unitMargin: 150, target: 950, confidence: 'high',
    });
  });

  it('carries low confidence through from a thin market estimate', () => {
    const deal = classify(listing({ price: 800 }), market(1000, 'low', 2), SETTINGS);
    expect(deal.confidence).toBe('low');
  });

  it('never classifies a sold row, because it cannot be bought', () => {
    expect(classify(listing({ price: 30, kind: 'sold' }), npc(220, 44), SETTINGS)).toBeNull();
  });

  it('returns null for an unknown reference', () => {
    const unknown = {
      kind: 'unknown', npcSell: null, npcBuy: null,
      marketTypical: null, n: 0, confidence: 'low',
    };
    expect(classify(listing(), unknown, SETTINGS)).toBeNull();
  });

  it('handles an NPC item with no buy-back price', () => {
    const deal = classify(listing({ price: 180 }), npc(220, null), SETTINGS);
    expect(deal.type).toBe('UNDERCUT');
  });

  it('resells against the market price when it is below the NPC price', () => {
    // The NPC charges 50 but players actually pay 35. Targeting 47 would be a
    // fiction: nobody buys at 47 when the going rate is 35.
    const ref = { ...npc(50, null), marketTypical: 35 };
    const deal = classify(listing({ price: 20 }), ref, SETTINGS);

    expect(deal.target).toBe(33);
    expect(deal.unitMargin).toBe(13);
  });

  it('resells against the NPC price when it is below the market price', () => {
    // Players will not pay 700 for something an NPC sells at 540.
    const ref = { ...npc(540, null), marketTypical: 700 };
    const deal = classify(listing({ price: 300 }), ref, SETTINGS);

    expect(deal.target).toBe(513);
  });

  it('still fires RISK_FREE even when the resale ceiling is the market price', () => {
    const ref = { ...npc(50, 40), marketTypical: 35 };
    const deal = classify(listing({ price: 30 }), ref, SETTINGS);

    expect(deal.type).toBe('RISK_FREE');
    expect(deal.unitMargin).toBe(10);
  });

  it('returns null for a price above the discount threshold', () => {
    expect(classify(listing({ price: 950 }), market(1000), SETTINGS)).toBeNull();
  });

  it('returns null when the target leaves no positive margin', () => {
    // Threshold 0 lets any price through, so only the margin check can reject it.
    const wideOpen = { discountThresholdPct: 0, resaleTargetPct: 0.95 };
    expect(classify(listing({ price: 1000 }), market(1000), wideOpen)).toBeNull();
  });
});
