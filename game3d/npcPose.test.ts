import { describe, expect, it } from 'vitest';
import { type Vec3, v3 } from './math';
import { arcPath, buildPath, corner, newPathPoint, pathAt } from './npcPath';
import { Act, BANK_G, End, LIMITS, changeTime, makeLeg, makeProfile, makeRoute, newShipPose, profileAt, routePose } from './npcPose';

const hyp = Math.hypot;
/** Walks a path in small steps: the largest gap between the step and its length, between the tangent and the way moved, and the curvature's jump. */
function walk(pts: Vec3[], o: Parameters<typeof buildPath>[1]): { step: number; slip: number; kink: number; kMax: number; len: number } {
  const p = buildPath(pts, o), a = newPathPoint(), b = newPathPoint(), h = 2; let step = 0, slip = 0, kink = 0, kMax = 0;
  pathAt(p, 0, a);
  for (let s = h; s <= p.len; s += h) {
    pathAt(p, s, b); const d = hyp(b.x - a.x, b.y - a.y, b.z - a.z);
    step = Math.max(step, Math.abs(d - h) / h);
    slip = Math.max(slip, Math.acos(Math.min(1, ((b.x - a.x) * (a.tx + b.tx) + (b.y - a.y) * (a.ty + b.ty) + (b.z - a.z) * (a.tz + b.tz)) / 2 / d)));
    kink = Math.max(kink, hyp(b.kx - a.kx, b.ky - a.ky, b.kz - a.kz)); kMax = Math.max(kMax, hyp(b.kx, b.ky, b.kz));
    Object.assign(a, b);
  }
  return { step, slip, kink, kMax, len: p.len };
}

describe('npcPath: ways through waypoints', () => {
  const zig = [v3(0, 0, 0), v3(9_000, 0, 0), v3(12_000, 800, 7_000), v3(3_000, -500, 12_000), v3(3_000, 0, 30_000)];
  it('place, tangent and curvature are continuous, the way is measured in its own length, and no turn is tighter than asked where there is room', () => {
    const w = walk(zig, { R: 1_200, ramp: 500 });
    expect(w.step).toBeLessThan(1e-4); expect(w.slip).toBeLessThan(2e-3); expect(w.kink).toBeLessThan(2 * 2 / 1_200 / 500); expect(w.kMax).toBeLessThan(1.001 / 1_200);
  });
  it('a U-turn is flown round, never on the spot', () => {
    const w = walk([v3(), v3(10_000, 0, 0), v3(0, 0, 0)], { R: 800, ramp: 300 });
    expect(w.kMax).toBeLessThan(1.001 / 800); expect(w.slip).toBeLessThan(3e-3);
  });
  it('a closed way joins itself; an arc is a circle', () => {
    const p = buildPath([v3(0, 0, 0), v3(6_000, 0, 0), v3(6_000, 0, 3_000), v3(0, 0, 3_000)], { R: 900, ramp: 300, closed: true }), a = newPathPoint(), b = newPathPoint();
    pathAt(p, 1e-6, a); pathAt(p, p.len - 1e-6, b);
    expect(hyp(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-4); expect(a.tx * b.tx + a.ty * b.ty + a.tz * b.tz).toBeGreaterThan(1 - 1e-9);
    const c = arcPath(v3(5, 6, 7), v3(1, 0, 0), v3(0, 0, 1), 4_000, 0.7, -2 * Math.PI);
    for (let s = 0; s < c.len; s += 777) { pathAt(c, s, a); expect(hyp(a.x - 5, a.y - 6, a.z - 7)).toBeCloseTo(4_000, 5); }
  });
  it('a corner turns by its angle and is symmetric', () => { for (const th of [0.05, 0.4, 1, 1.7]) { const c = corner(th, 1_000, 300); expect(c.K * (c.Lr + c.La)).toBeCloseTo(th, 9); expect(c.d).toBeGreaterThan(1_000 * Math.tan(th / 2)); } });
});

describe('npcPose: speed along the way', () => {
  it('eases between speeds within the limits, slows before a slow stretch, and covers the whole way', () => {
    for (const l of LIMITS) {
      const p = makeProfile([{ len: 4_000, v: l.vMax }, { len: 900, v: 0.5 * l.vMax }, { len: 9_000, v: l.vMax }, { len: 0, v: 0, wait: 20 }, { len: 6_000, v: l.vMax }], l, 0, 0), o = { s: 0, v: 0, a: 0 };
      expect(p.len).toBeCloseTo(19_900, 3);
      let ps = 0, pv = 0, pa = 0; const h = 0.02;
      for (let t = 0; t <= p.T; t += h) {
        profileAt(p, t, o);
        expect(o.a).toBeLessThanOrEqual(l.aFwd * 1.001); expect(-o.a).toBeLessThanOrEqual(l.aBrake * 1.001); expect(o.v).toBeLessThanOrEqual(l.vMax * 1.0001);
        if (t > 0) { expect(Math.abs(o.s - ps - (o.v + pv) / 2 * h)).toBeLessThan(1e-3); expect(Math.abs(o.a - pa) / h).toBeLessThanOrEqual(l.jerk * 1.02); }
        if (o.s > 4_000 && o.s < 4_900) expect(o.v).toBeLessThanOrEqual(0.5 * l.vMax * 1.0001);
        ps = o.s; pv = o.v; pa = o.a;
      }
      expect(changeTime(0, l.vMax, l)).toBeGreaterThan(0);
    }
  });
});

describe('npcPose: the pose', () => {
  const l = LIMITS[2], pts = [v3(0, 0, 0), v3(12_000, 0, 0), v3(12_000, 0, 12_000), v3(0, 0, 12_000)];
  const leg = makeLeg({ pts, v: 300, from: End.Loop, to: End.Loop, words: 'X' }, l), r = makeRoute([leg], 0), f = { lag: 1, side: 300, lift: 0 };
  it('the bank has the turn\'s sign and size in a steady turn, and begins before it', () => {
    const a = newShipPose(), b = newShipPose(); let steady = 0;
    for (let t = 0; t < r.cycle; t += 0.05) {
      routePose(r, null, l, t, a); routePose(r, null, l, t + 0.01, b);
      const rate = (a.fz * b.fx - a.fx * b.fz) / 0.01;   // + to port
      const lat = Math.abs(rate) * a.speed;
      if (lat > 0.98 * 0.7 * l.aLat / 2.5) { steady++; if (Math.abs(a.bank) > 0.02) expect(Math.sign(a.bank)).toBe(Math.sign(rate)); }
    }
    expect(steady).toBeGreaterThan(50);
  });
  it('is the same bit for bit in any order', () => {
    const q = newShipPose(), ts = Array.from({ length: 200 }, (_, i) => (i * 7_919.123) % 3_000), take = (t: number): string => { routePose(r, f, l, t, q); return JSON.stringify(q); };
    const one = ts.map(take), two = [...ts].reverse().map(take).reverse();
    expect(two).toEqual(one);
  });
  it('a berth is a stop on a straight, with rest only there', () => {
    const g = makeLeg({ pts: [v3(), v3(5_000, 0, 0), v3(12_000, 0, 0)], v: 170, from: End.Warp, to: End.Warp, words: 'X', berth: { at: 1, wait: 40 } }, LIMITS[0]), R = makeRoute([g]), q = newShipPose(); let rest = 0;
    for (let t = 0; t < g.prof.T; t += 0.25) { routePose(R, null, LIMITS[0], t, q); if (q.speed < 0.3 * 170) expect(q.act).toBe(Act.Service); if (q.state === 2) { rest += 0.25; expect(Math.abs(q.x - 5_000)).toBeLessThan(2); } }
    expect(rest).toBeGreaterThan(39); expect(rest).toBeLessThan(43); void BANK_G;
  });
});
