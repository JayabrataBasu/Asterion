import { describe, expect, it } from 'vitest';
import { BLASTS, DEATH_S, dueBlasts } from './deathSeq';

describe('the death sequence', () => {
  it('fires every blast once over any split of the 1.8 s, the first at once and the last before the end', () => {
    const seen: number[] = [], out: number[] = [];
    for (let t = 0; t < DEATH_S + 0.1; t += 1 / 60) { const n = dueBlasts(t, t + 1 / 60, out); for (let k = 0; k < n; k++) seen.push(out[k]); }
    expect(seen).toEqual(BLASTS.map((_, i) => i));
    expect(BLASTS[0].at).toBe(0); expect(BLASTS[BLASTS.length - 1].at).toBeLessThan(DEATH_S);
  });
  it('is staged: a series, not one flash', () => { expect(BLASTS.length).toBeGreaterThanOrEqual(4); });
});
