import { describe, expect, it } from 'vitest';
import { LOGO_W, logoCells, logoHeight, logoRows } from './logo';

describe('the title logo', () => {
  it('is about 40% of a 1920 px screen at 10 px cells (192 columns): 33-42%', () => {
    expect(LOGO_W / 192).toBeGreaterThan(0.33); expect(LOGO_W / 192).toBeLessThan(0.42);
  });
  it('draws every letter inside its box, twice as tall when there is room, and not at all on a tiny grid', () => {
    for (const h of [5, 10]) for (const [x, y] of logoCells(h)) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(LOGO_W); expect(y).toBeLessThan(h); }
    expect(logoCells(10).length).toBe(logoCells(5).length * 2);
    expect(logoHeight(54)).toBe(10); expect(logoHeight(20)).toBe(0); expect(logoRows(60, 54)).toBe(0); expect(logoRows(192, 54)).toBe(13);
  });
});
