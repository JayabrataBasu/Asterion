import { describe, expect, it } from 'vitest';
import { bracketK, frameK } from './holo';

describe('hologram touches', () => {
  it('the frame band is subtle, moves, and never dims', () => {
    let max = 0, moved = false;
    for (let t = 0; t < 3.2; t += 0.1) for (let y = 0; y < 12; y++) { const k = frameK(y, 12, t, false); expect(k).toBeGreaterThanOrEqual(1); max = Math.max(max, k); if (frameK(y, 12, 0, false) !== k) moved = true; }
    expect(max).toBeLessThanOrEqual(1.26); expect(max).toBeGreaterThan(1.1); expect(moved).toBe(true);
  });
  it('the bracket dips briefly, rarely (under 3 Hz) and is steady for reduced motion', () => {
    let dips = 0, n = 0;
    for (let t = 0; t < 17; t += 0.01) { n++; if (bracketK(t, false) < 1) dips++; expect(bracketK(t, true)).toBe(1); expect(bracketK(t, false)).toBeGreaterThanOrEqual(0.8); }
    expect(dips / n).toBeLessThan(0.05); expect(dips).toBeGreaterThan(0);
    expect(frameK(3, 12, 1.7, true)).toBe(1);
  });
});
