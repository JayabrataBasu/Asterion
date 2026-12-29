import { describe, expect, it } from 'vitest';
import { COAST_K, flameFlicker, streakStrength } from './speedFx';

describe('speed streaks (P4)', () => {
  it('none at rest, none on a body, faint when coasting, ordered by speed', () => {
    expect(streakStrength(0, false, false, false)).toBe(0);
    expect(streakStrength(20000, true, false, true)).toBe(0);
    const coast = streakStrength(250, false, false, false), boost = streakStrength(414, true, false, false);
    const cruise = streakStrength(7713, false, false, false), fast = streakStrength(20000, false, false, false);
    expect(coast).toBeGreaterThan(0);
    expect(coast).toBeLessThanOrEqual(COAST_K);
    expect(boost).toBeGreaterThan(coast * 2);
    expect(fast).toBeGreaterThan(cruise);
    expect(cruise).toBeGreaterThanOrEqual(1);
    expect(fast).toBeLessThanOrEqual(1.6 + 1e-9);
  });
  it('is calmer in a fight and monotone in speed', () => {
    expect(streakStrength(414, true, true, false)).toBeCloseTo(0.6 * streakStrength(414, true, false, false));
    let prev = 0;
    for (let s = 0; s <= 25000; s += 100) { const k = streakStrength(s, false, false, false); expect(k).toBeGreaterThanOrEqual(prev - 1e-12); prev = k; }
  });
});

describe('flame flicker (P4)', () => {
  it('is deterministic, bounded, and livelier under thrust than at idle', () => {
    expect(flameFlicker(1.234, 0.9)).toBe(flameFlicker(1.234, 0.9));
    let idle = 0, burn = 0;
    for (let t = 0; t < 2; t += 0.003) { idle = Math.max(idle, Math.abs(flameFlicker(t, 0.25) - 1)); burn = Math.max(burn, Math.abs(flameFlicker(t, 1.35) - 1)); }
    expect(idle).toBeLessThan(0.03);
    expect(burn).toBeGreaterThan(idle * 2);
    expect(burn).toBeLessThan(0.09);
  });
});
