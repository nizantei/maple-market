import { describe, it, expect } from 'vitest';
import { parsePaste } from '../server/parse/detect.js';

const NOW = 1_764_800_000_000;

describe('parsePaste', () => {
  it('parses a recognisable table', () => {
    const pasted = ['Item\tPrice', 'Arrow\t10'].join('\n');
    const result = parsePaste(pasted, { now: NOW, world: 'Windia' });

    expect(result.ok).toBe(true);
    expect(result.format).toBe('table');
    expect(result.listings).toHaveLength(1);
  });

  it('reports failure with a preview instead of throwing', () => {
    const result = parsePaste('some prose with no columns at all', { now: NOW });

    expect(result.ok).toBe(false);
    expect(result.format).toBe('unknown');
    expect(result.listings).toEqual([]);
    expect(result.preview).toBe('some prose with no columns at all');
    expect(result.error).toMatch(/no header row/i);
  });

  it('truncates the preview to 200 characters', () => {
    const result = parsePaste('x'.repeat(500), { now: NOW });
    expect(result.preview).toHaveLength(200);
  });

  it('rejects empty pastes', () => {
    const result = parsePaste('   ', { now: NOW });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/empty/i);
  });
});
