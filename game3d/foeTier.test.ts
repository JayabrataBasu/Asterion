import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { dangerTier, LAWLESS_AT, newPack, packAt } from './foeTable';

describe('danger tiers over 200 galaxies (B2)', () => {
  it('lawless systems exist (2-8%), so the dreadnought tier can appear', () => {
    let n = 0, lawless = 0, max = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const g = new Galaxy(seed);
      for (const q of g.st.sys) { n++; max = Math.max(max, q.piracy); if (dangerTier(q.piracy) === 3) lawless++; }
    }
    const share = lawless / n;
    expect(max).toBeGreaterThanOrEqual(LAWLESS_AT);
    expect(share).toBeGreaterThan(0.02); expect(share).toBeLessThan(0.08);
  });
  it('a lawless pack can hold a dreadnought', () => {
    let dread = 0; const p = newPack();
    for (let s = 1; s < 400; s++) for (let e = 0; e < 5; e++) if (packAt(s, 4, e, 3, p) && p.dread) dread++;
    expect(dread).toBeGreaterThan(0);
  });
  it('tiers rise with piracy', () => { expect(dangerTier(0)).toBe(0); expect(dangerTier(0.3)).toBe(1); expect(dangerTier(0.5)).toBe(2); expect(dangerTier(0.59)).toBe(3); });
});
