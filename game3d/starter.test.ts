import { describe, expect, it } from 'vitest';
import { starterSeed, starterTarget, starterTargets } from './starter';

describe('starter galaxy (review P3)', () => {
  it('a seed drawn has a station within range at tier 0 or 1', () => {
    let k = 1;
    const rnd = (): number => { k = (k * 16807) % 2147483647; return k / 2147483647; };
    for (let i = 0; i < 12; i++) {
      const s = starterSeed(rnd), t = starterTarget(s);
      expect(t, `seed ${s}`).not.toBeNull();
      expect(t!.tier).toBeLessThanOrEqual(1);
    }
  });
  it('is deterministic for a seed', () => { expect(starterTargets(7)).toEqual(starterTargets(7)); });
  it('how often a random seed needs a retry', () => {
    let ok = 0; for (let s = 1; s <= 200; s++) if (starterTarget(s)) ok++;
    expect(ok).toBeGreaterThan(40);   // else the retry loop gives up too often
  });
});
