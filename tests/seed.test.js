import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const seed = JSON.parse(readFileSync('data/npc-prices.json', 'utf8'));

describe('npc-prices.json', () => {
  it('credits NiaDB as the source', () => {
    expect(seed.credit).toMatch(/niadb/i);
    expect(seed.creditUrl).toMatch(/meowdb\.com/);
  });

  it('has entries', () => {
    expect(Array.isArray(seed.items)).toBe(true);
    expect(seed.items.length).toBeGreaterThan(0);
  });

  it('gives every entry a name, a sell price and a source URL', () => {
    for (const item of seed.items) {
      expect(typeof item.name).toBe('string');
      expect(item.name.trim()).not.toBe('');
      expect(Number.isInteger(item.npcSellPrice)).toBe(true);
      expect(item.npcSellPrice).toBeGreaterThan(0);
      expect(item.sourceUrl).toMatch(/^https:\/\/meowdb\.com\//);
    }
  });

  it('uses null rather than 0 for an unknown buy-back price', () => {
    for (const item of seed.items) {
      expect(item.npcBuyPrice === null || Number.isInteger(item.npcBuyPrice)).toBe(true);
      expect(item.npcBuyPrice).not.toBe(0);
    }
  });

  it('never sets a buy-back price at or above the sell price', () => {
    for (const item of seed.items) {
      if (item.npcBuyPrice !== null) {
        expect(item.npcBuyPrice).toBeLessThan(item.npcSellPrice);
      }
    }
  });

  it('has no duplicate names', () => {
    const names = seed.items.map((i) => i.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});
