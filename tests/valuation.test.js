import { describe, it, expect } from 'vitest';
import { valuate, median } from '../server/rank/valuation.js';

const NOW = 1_764_800_000_000;
const DAY = 86_400_000;
const hist = (price, source, daysAgo = 0) => ({ price, source, seenAt: NOW - daysAgo * DAY });

describe('median', () => {
  it('handles odd and even counts', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('returns null for an empty list', () => {
    expect(median([])).toBeNull();
  });
});

describe('valuate', () => {
  it('prefers NPC data over history', () => {
    const ref = valuate({
      item: { npcSellPrice: 220, npcBuyPrice: 44 },
      history: [hist(500, 'sale'), hist(520, 'sale')],
      now: NOW,
    });

    expect(ref).toMatchObject({ kind: 'npc', npcSell: 220, npcBuy: 44, confidence: 'high' });
  });

  it('treats a missing buy-back price as absent, not zero', () => {
    const ref = valuate({ item: { npcSellPrice: 220, npcBuyPrice: null }, history: [], now: NOW });
    expect(ref.kind).toBe('npc');
    expect(ref.npcBuy).toBeNull();
  });

  it('uses the median of completed sales when there is no NPC data', () => {
    const history = [hist(100, 'sale'), hist(120, 'sale'), hist(140, 'sale'),
                     hist(160, 'sale'), hist(180, 'sale')];
    const ref = valuate({ item: null, history, now: NOW });

    expect(ref).toMatchObject({ kind: 'market', marketTypical: 140, n: 5, confidence: 'high' });
  });

  it('falls back to asking prices but marks them low confidence', () => {
    const history = [hist(100, 'asking'), hist(200, 'asking'), hist(300, 'asking'),
                     hist(400, 'asking'), hist(500, 'asking'), hist(600, 'asking')];
    const ref = valuate({ item: null, history, now: NOW });

    expect(ref.kind).toBe('market');
    expect(ref.marketTypical).toBe(350);
    expect(ref.confidence).toBe('low');
  });

  it('is low confidence with fewer than five sales', () => {
    const ref = valuate({ item: null, history: [hist(100, 'sale'), hist(200, 'sale')], now: NOW });
    expect(ref.confidence).toBe('low');
    expect(ref.n).toBe(2);
  });

  it('ignores history outside the window', () => {
    const history = [hist(100, 'sale', 1), hist(120, 'sale', 2), hist(9_000, 'sale', 30)];
    const ref = valuate({ item: null, history, now: NOW, windowDays: 7 });

    // The 30-day-old outlier must not drag the estimate up.
    expect(ref.n).toBe(2);
    expect(ref.marketTypical).toBe(110);
  });

  it('prefers the usual price printed beside the listing over its own history', () => {
    const ref = valuate({
      item: null,
      history: [hist(100, 'sale'), hist(120, 'sale'), hist(140, 'sale'),
                hist(160, 'sale'), hist(180, 'sale')],
      typicalHint: 500,
      now: NOW,
    });

    expect(ref).toMatchObject({ kind: 'market', marketTypical: 500, confidence: 'high' });
  });

  it('keeps the NPC prices alongside the usual price when both are known', () => {
    const ref = valuate({
      item: { npcSellPrice: 50, npcBuyPrice: 7 }, typicalHint: 35, now: NOW,
    });

    expect(ref).toMatchObject({
      kind: 'npc', npcSell: 50, npcBuy: 7, marketTypical: 35, confidence: 'high',
    });
  });

  it('returns unknown for a single observation, which is usually the listing itself', () => {
    const ref = valuate({ item: null, history: [hist(999, 'asking')], now: NOW });
    expect(ref.kind).toBe('unknown');
  });

  it('accepts two observations as a thin market estimate', () => {
    const ref = valuate({ item: null, history: [hist(100, 'asking'), hist(200, 'asking')], now: NOW });
    expect(ref).toMatchObject({ kind: 'market', marketTypical: 150, n: 2, confidence: 'low' });
  });

  it('returns unknown when there is neither NPC data nor history', () => {
    const ref = valuate({ item: null, history: [], now: NOW });
    expect(ref).toMatchObject({ kind: 'unknown', confidence: 'low', n: 0 });
  });
});
