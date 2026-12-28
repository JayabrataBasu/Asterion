import { describe, expect, it } from 'vitest';
import { CONVOY_GAP, DOCK_GAP, MAX_BOOST, MIN_ROWS, TRAIL_DT, TRAIL_N, Trails, convoyForm, escortForm, placeDocks, sizeBoost, tugForm, wingForm } from './trafficLife';

describe('size on screen', () => {
  const rows = 60, tan = 0.6, px = (len: number, d: number): number => len * rows / (d * 2 * tan);
  it('a ship already big enough is left alone', () => { expect(sizeBoost(1600, 4000, rows, tan)).toBe(1); });
  it('a far ship is enlarged to the minimum, capped', () => {
    const d = 40_000, b = sizeBoost(1600, d, rows, tan);
    expect(b).toBeGreaterThan(1);
    expect(px(1600, d) * b).toBeGreaterThanOrEqual(MIN_ROWS - 1e-9);
    expect(sizeBoost(1600, 1e7, rows, tan)).toBe(MAX_BOOST);
  });
  it('never below 1, nearer is never bigger a boost', () => {
    for (const d of [1, 100, 3000, 9000, 30_000, 90_000]) expect(sizeBoost(520, d, rows, tan)).toBeGreaterThanOrEqual(1);
    expect(sizeBoost(520, 10_000, rows, tan)).toBeLessThanOrEqual(sizeBoost(520, 40_000, rows, tan));
  });
});

describe('formations', () => {
  it('a convoy: nose to tail, one gap apart; the escort behind and wide; the wingman and the tug close', () => {
    const f = { lag: 0, side: 0, lift: 0 };
    expect(convoyForm(0, f)).toEqual({ lag: 0, side: 0, lift: 0 });
    expect(convoyForm(1, f)).toEqual({ lag: CONVOY_GAP, side: 0, lift: 0 }); expect(convoyForm(2, f)).toEqual({ lag: 2 * CONVOY_GAP, side: 0, lift: 0 });
    const e = escortForm(f); expect(e.lag).toBe(3 * CONVOY_GAP); expect(Math.abs(e.side)).toBeGreaterThan(300);
    const g = tugForm(f); expect(g.lag).toBeLessThan(2); expect(Math.abs(g.side)).toBeLessThan(300);
    const w = wingForm(f); expect(w.lag).toBeGreaterThan(0); expect(w.lag).toBeLessThan(9);
  });
});

describe('the trail ring', () => {
  it('keeps the newest TRAIL_N places, newest first, and spaces them in time', () => {
    const tr = new Trails(2);
    expect(tr.push(0, 0, 1, 2, 3)).toBe(true);
    expect(tr.push(0, TRAIL_DT / 2, 9, 9, 9)).toBe(false);
    for (let i = 1; i < TRAIL_N + 5; i++) tr.push(0, i * TRAIL_DT, i, 0, 0);
    expect(tr.count(0)).toBe(TRAIL_N);
    expect(tr.pts[tr.at(0, 0)]).toBe(TRAIL_N + 4);
    expect(tr.pts[tr.at(0, TRAIL_N - 1)]).toBe(5);
    expect(tr.at(0, TRAIL_N)).toBe(-1);
    expect(tr.count(1)).toBe(0); expect(tr.at(1, 0)).toBe(-1);
  });
  it('reset clears one slot; a clock gone back starts again; the arrays do not grow', () => {
    const tr = new Trails(2), buf = tr.pts;
    tr.push(0, 10, 1, 1, 1); tr.push(1, 10, 2, 2, 2); tr.reset(0);
    expect(tr.count(0)).toBe(0); expect(tr.count(1)).toBe(1);
    tr.push(1, 12, 3, 3, 3); tr.push(1, 5, 4, 4, 4);
    expect(tr.count(1)).toBe(1); expect(tr.pts[tr.at(1, 0)]).toBe(4);
    expect(tr.pts).toBe(buf); expect(buf.length).toBe(2 * TRAIL_N * 3);
  });
});

describe('the dock timetable', () => {
  const sep = (P: number, times: number[]): number => { let m = 1e9; for (let i = 0; i < times.length; i++) for (let j = i + 1; j < times.length; j++) { const d = (((times[i] - times[j]) % P) + P) % P; m = Math.min(m, d, P - d); } return m; };
  it('no two events are nearer than the gap, convoys one after another, shuttles twice a period; the same each time', () => {
    const P = 900, items = [
      { pref: 75, offsets: [-12, 0, 24, 48], times: 1 }, { pref: 90, offsets: [0], times: 1 }, { pref: 60, offsets: [0], times: 2 }, { pref: 70, offsets: [0], times: 3 },
    ];
    const a = placeDocks(P, items), b = placeDocks(P, items);
    expect(a).toEqual(b);
    const ev: number[] = [];
    items.forEach((it, i) => { for (let j = 0; j < it.times; j++) for (const o of it.offsets) ev.push(a[i] + o + j * P / it.times); });
    expect(ev.length).toBe(4 + 1 + 2 + 3);
    expect(sep(P, ev)).toBeGreaterThanOrEqual(DOCK_GAP * 0.45 - 1e-9);
    // the singles keep the full gap from each other and from the convoy's ends
    expect(sep(P, [a[1], a[2], a[2] + P / 2, a[3], a[3] + P / 3, a[3] + 2 * P / 3])).toBeGreaterThanOrEqual(DOCK_GAP * 0.9 - 1e-9);
  });
  it('keeps the preferred time when it is free', () => { expect(placeDocks(600, [{ pref: 75, offsets: [0], times: 1 }])).toEqual([75]); });
});
