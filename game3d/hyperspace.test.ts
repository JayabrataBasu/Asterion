import { describe, expect, it } from 'vitest';
import { dot, len } from './math';
import {
  ARRIVE_RADII, EXIT_S, FLASH_S, HYPER_IDLE, type Hyper, TUNNEL_MAX_S, TUNNEL_MIN_S, arrivalPose, hyperBusy, hyperCovers,
  staleWorlds, spendsFuel, startHyper, stepHyper, tunnelRows, tunnelColours, warpAt, warpTime,
} from './hyperspace';
import { SUN_DIR } from './terrain/sun';

/** Steps `h` by `dt` until `until` holds or `max` seconds pass; the events seen with their times. */
function run(h: Hyper, dt: number, ready: (t: number) => boolean, max = 30): { h: Hyper; events: [string, number][] } {
  const events: [string, number][] = [];
  let t = 0;
  while (t < max) {
    const r = stepHyper(h, dt, ready(t));
    t += dt; h = r.hyper;
    if (r.event) events.push([r.event, t]);
    if (h.phase === 'idle') break;
  }
  return { h, events };
}

describe('hyperspace phases', () => {
  it('idle stays idle', () => {
    expect(stepHyper(HYPER_IDLE, 1, true)).toEqual({ hyper: HYPER_IDLE, event: null });
    expect(hyperBusy(HYPER_IDLE)).toBe(false);
  });
  it('flash, swap, at least TUNNEL_MIN_S of tunnel, arrive, fade', () => {
    const { h, events } = run(startHyper(7), 1 / 60, () => true);
    expect(h).toEqual(HYPER_IDLE);
    expect(events.map(e => e[0])).toEqual(['swap', 'arrive']);
    expect(events[0][1]).toBeCloseTo(FLASH_S, 1);
    expect(events[1][1] - events[0][1]).toBeGreaterThanOrEqual(TUNNEL_MIN_S - 1e-9);
    expect(events[1][1] - events[0][1]).toBeLessThan(TUNNEL_MIN_S + 0.05);
  });
  it('the tunnel lasts as long as the destination needs, up to TUNNEL_MAX_S', () => {
    const late = run(startHyper(1), 1 / 60, t => t > 6.2);
    expect(late.events[1][1]).toBeGreaterThan(6.2);
    expect(late.events[1][1]).toBeLessThan(6.3);
    const never = run(startHyper(1), 1 / 60, () => false);
    expect(never.events.map(e => e[0])).toEqual(['swap', 'arrive']);
    expect(never.events[1][1] - never.events[0][1]).toBeCloseTo(TUNNEL_MAX_S, 1);
  });
  it('covers from the flash through the tunnel; busy until the fade has gone', () => {
    let h = startHyper(2);
    expect(hyperCovers(h) && hyperBusy(h)).toBe(true);
    h = stepHyper(h, FLASH_S, true).hyper;
    expect(h.phase).toBe('tunnel');
    h = stepHyper(h, TUNNEL_MIN_S, true).hyper;
    expect(h.phase).toBe('exit');
    expect(hyperCovers(h)).toBe(false);
    expect(hyperBusy(h)).toBe(true);
    expect(stepHyper(h, EXIT_S, true).hyper).toEqual(HYPER_IDLE);
  });
  it('a quiet jump (continue) swaps on its first step and arrives once ready, with no least time', () => {
    const { events } = run(startHyper(3, true), 1 / 60, t => t > 0.1);
    expect(events[0]).toEqual(['swap', 1 / 60]);
    expect(events[1][1]).toBeLessThan(0.2);
  });
  it('negative or zero time does not move it', () => {
    const h = startHyper(4);
    expect(stepHyper(h, -1, true).hyper).toEqual(h);
  });
});

describe('releases', () => {
  it('every world layer not of the new system is stale', () => {
    const a = {}, b = {}, c = {};
    expect(staleWorlds([a, b, c], new Set([b]))).toEqual([a, c]);
    expect(staleWorlds([], new Set([a]))).toEqual([]);
  });
});

describe('tunnel cells', () => {
  it('fills the grid, is deterministic and moves with time', () => {
    const a = tunnelRows(120, 40, 1.25, 9), b = tunnelRows(120, 40, 1.25, 9), c = tunnelRows(120, 40, 1.5, 9);
    expect(a).toHaveLength(40);
    for (const r of a) expect(r).toHaveLength(120);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    const marks = a.join('').replace(/ /g, '').length;
    expect(marks).toBeGreaterThan(100);       // lines, not an empty screen
    expect(marks).toBeLessThan(120 * 40 / 2);  // nor a solid one
  });
  it('writes the label across the middle', () => {
    const rows = tunnelRows(80, 30, 0, 1, 'KELARA');
    expect(rows.some(r => r.includes(' KELARA '))).toBe(true);
    for (const r of rows) expect(r).toHaveLength(80);
  });
  it('copes with tiny grids', () => {
    expect(tunnelRows(1, 1, 3, 1, 'X')).toHaveLength(1);
    expect(tunnelRows(0, 0, 3, 1)).toEqual([]);
  });
});

describe('arrival', () => {
  it('deep space, nose to the star, the body beside it in view', () => {
    const r = 50_000, a = arrivalPose(r, SUN_DIR);
    expect(len(a.pos)).toBeCloseTo(r * ARRIVE_RADII, 3);
    expect(dot(a.fwd, SUN_DIR)).toBeCloseTo(1, 6);
    expect(dot(a.up, a.fwd)).toBeCloseTo(0, 6);
    expect(len(a.up)).toBeCloseTo(1, 6);
    // the body: ahead and off to the side by less than the view's half height (about 30 degrees)
    const toBody = { x: -a.pos.x / len(a.pos), y: -a.pos.y / len(a.pos), z: -a.pos.z / len(a.pos) };
    const ang = Math.acos(dot(toBody, a.fwd)) * 180 / Math.PI;
    expect(ang).toBeGreaterThan(10);
    expect(ang).toBeLessThan(30);
  });
  it('works for a star straight up', () => {
    const a = arrivalPose(1000, { x: 0, y: 1, z: 0 });
    expect(a.fwd).toEqual({ x: 0, y: 1, z: 0 });
    expect(Number.isFinite(a.pos.x + a.pos.y + a.pos.z)).toBe(true);
  });
});

describe('a wormhole\'s throw (D7)', () => {
  it('goes the same way as a jump, keeps its kind through the tunnel, and spends no fuel', () => {
    const w = startHyper(9, false, 'wormhole');
    expect(w.phase === 'flash' && w.kind).toBe('wormhole');
    let r = stepHyper(w, FLASH_S + 0.01, false);
    expect(r.event).toBe('swap');
    expect(r.hyper.phase === 'tunnel' && r.hyper.kind).toBe('wormhole');
    expect(spendsFuel(r.hyper)).toBe(false);
    const j = stepHyper(startHyper(9), FLASH_S + 0.01, false).hyper;
    expect(j.phase === 'tunnel' && j.kind).toBe('jump');
    expect(spendsFuel(j)).toBe(true);
    expect(spendsFuel(stepHyper(startHyper(9, true), 0.01, false).hyper)).toBe(false);   // a quiet continue
    const { events } = run(w, 1 / 60, () => true);
    expect(events.map(e => e[0])).toEqual(['swap', 'arrive']);
    r = stepHyper(w, 0, false); expect(r.hyper.phase).toBe('flash');
  });
  it('its tunnel twists: the same rows for the same time, others than a jump\'s', () => {
    const a = tunnelRows(80, 30, 1.5, 4, 'WORMHOLE', 1.4), b = tunnelRows(80, 30, 1.5, 4, 'WORMHOLE', 1.4);
    expect(a).toEqual(b);
    expect(a).not.toEqual(tunnelRows(80, 30, 1.5, 4, 'WORMHOLE', 0));
    expect(a.join('')).toContain('WORMHOLE');
  });
});

describe('P6b tunnel polish', () => {
  it('speeds up smoothly and keeps its colour in range', () => {
    expect(warpAt(0)).toBeCloseTo(0.35); expect(warpAt(5)).toBe(1); expect(warpAt(-3)).toBeCloseTo(0.35);
    let prev = 0;
    for (let t = 0; t < 4; t += 0.05) { const w = warpTime(t); expect(w).toBeGreaterThanOrEqual(prev); prev = w; }
    expect(warpTime(1.2 + 1) - warpTime(1.2)).toBeCloseTo(1, 5);
    for (const tint of [[1, 1, 1], [1.25, 0.62, 0.45], [0.7, 0.95, 1.6], [NaN, 0, 99]]) {
      const c = tunnelColours(tint); expect(c.fg).toMatch(/^rgb\(\d+,\d+,\d+\)$/); expect(c.glow).toMatch(/^rgb\(\d+,\d+,\d+\)$/);
    }
    expect(tunnelColours([1.25, 0.62, 0.45]).fg).not.toEqual(tunnelColours([0.7, 0.95, 1.6]).fg);
  });
  it('draws shorter streaks while the drive spins up', () => {
    const n = (w: number): number => tunnelRows(120, 40, 2, 9, '', 0, w).join('').replace(/ /g, '').length;
    expect(n(0)).toBeLessThan(n(1));
  });
});
