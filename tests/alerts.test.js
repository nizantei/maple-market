import { describe, it, expect } from 'vitest';
import { selectAlerts } from '../server/alerts.js';

const SETTINGS = { alertTripProfit: 5_000 };

const ranked = (over = {}) => ({
  type: 'UNDERCUT',
  confidence: 'high',
  stale: false,
  tripProfit: 10_000,
  unitMargin: 29,
  reference: { kind: 'npc' },
  ...over,
  listing: {
    fingerprint: 'fp1', itemName: 'Blue Potion', price: 180, ...over.listing,
  },
});

const ctx = (over = {}) => ({ alreadyAlerted: new Set(), watchlist: new Map(), ...over });

describe('selectAlerts', () => {
  it('alerts on a big fresh high-confidence deal', () => {
    expect(selectAlerts([ranked()], SETTINGS, ctx())).toHaveLength(1);
  });

  it('does not alert below the trip profit floor', () => {
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx())).toEqual([]);
  });

  it('alerts on a watchlisted item at or below its max buy price, whatever the size', () => {
    const watchlist = new Map([['blue potion', { maxBuyPrice: 200, alertOn: 1 }]]);
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx({ watchlist }))).toHaveLength(1);
  });

  it('does not alert on a watchlisted item above its max buy price', () => {
    const watchlist = new Map([['blue potion', { maxBuyPrice: 150, alertOn: 1 }]]);
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx({ watchlist }))).toEqual([]);
  });

  it('respects a watchlist entry with alerts switched off', () => {
    const watchlist = new Map([['blue potion', { maxBuyPrice: 200, alertOn: 0 }]]);
    expect(selectAlerts([ranked({ tripProfit: 100 })], SETTINGS, ctx({ watchlist }))).toEqual([]);
  });

  it('never alerts on low confidence', () => {
    expect(selectAlerts([ranked({ confidence: 'low' })], SETTINGS, ctx())).toEqual([]);
  });

  it('never alerts on an unknown reference', () => {
    expect(selectAlerts([ranked({ reference: { kind: 'unknown' } })], SETTINGS, ctx())).toEqual([]);
  });

  it('never alerts on a stale row', () => {
    expect(selectAlerts([ranked({ stale: true })], SETTINGS, ctx())).toEqual([]);
  });

  it('does not re-alert a fingerprint already alerted, so re-pasting is quiet', () => {
    const alreadyAlerted = new Set(['fp1']);
    expect(selectAlerts([ranked()], SETTINGS, ctx({ alreadyAlerted }))).toEqual([]);
  });

  it('deduplicates within a single batch', () => {
    expect(selectAlerts([ranked(), ranked()], SETTINGS, ctx())).toHaveLength(1);
  });
});
