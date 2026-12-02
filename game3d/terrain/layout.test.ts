/** The planned geography against the design's numbers (T 5, T 9.1), seeds 1..5 at the default radius. */
import { describe, expect, it } from 'vitest';
import { type Vec3, v3 } from '../math';
import { type Layout, makeLayout, startPlaces, sunUp } from './layout';
import { FLOOR_GRADE, RIVER_GRADE, RS, sampleTerrain } from './sample';

/** The environment without node's types. */
const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const SEEDS = [1, 2, 3, 4, 5];
const layouts = new Map<number, Layout>();
const lay = (seed: number): Layout => {
  let l = layouts.get(seed);
  if (!l) { l = makeLayout(seed, RS); layouts.set(seed, l); }
  return l;
};
const g = { ground: 0, water: 0 };
const at = (l: Layout, d: Vec3): { ground: number; water: number } => { sampleTerrain(l, d, g); return g; };
const unit = (d: Vec3): Vec3 => { const n = Math.hypot(d.x, d.y, d.z); d.x /= n; d.y /= n; d.z /= n; return d; };
const pt = (q: Float32Array, i: number): Vec3 => v3(q[3 * i], q[3 * i + 1], q[3 * i + 2]);
/** p moved by `a` along unit tangent e1 and `b` along e2 (units). */
const off = (p: Vec3, e1: Vec3, a: number, e2: Vec3, b: number, o = v3()): Vec3 =>
  unit(Object.assign(o, { x: p.x + (e1.x * a + e2.x * b) / RS, y: p.y + (e1.y * a + e2.y * b) / RS, z: p.z + (e1.z * a + e2.z * b) / RS }));
const cross = (a: Vec3, b: Vec3): Vec3 => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
/** Unit tangent along a line at point i and the unit side vector. */
function frame(q: Float32Array, i: number): { p: Vec3; t: Vec3; n: Vec3 } {
  const n = q.length / 3, a = pt(q, Math.max(0, i - 1)), b = pt(q, Math.min(n - 1, i + 1)), p = pt(q, i);
  const t = v3(b.x - a.x, b.y - a.y, b.z - a.z), k = t.x * p.x + t.y * p.y + t.z * p.z;
  t.x -= p.x * k; t.y -= p.y * k; t.z -= p.z * k; unit(t);
  return { p, t, n: unit(cross(p, t)) };
}
const lineLen = (q: Float32Array): number => {
  let s = 0;
  for (let i = 3; i < q.length; i += 3) s += Math.hypot(q[i] - q[i - 3], q[i + 1] - q[i - 2], q[i + 2] - q[i - 1]) * RS;
  return s;
};
/** Evenly spread unit directions. */
const fib = (n: number): Vec3[] => Array.from({ length: n }, (_, i) => {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
  return v3(r * Math.cos(a), y, r * Math.sin(a));
});
const DIRS = fib(20000);

/** Whether a valley other than `self` (and not one joining it or joined by it near here) passes within `r`. */
function others(l: Layout, self: number, p: Vec3, r: number): boolean {
  return l.valleys.some((v, vi) => {
    if (vi === self) return false;
    for (let i = 0; i < v.level.length; i++) {
      if (Math.hypot(v.pts[3 * i] - p.x, v.pts[3 * i + 1] - p.y, v.pts[3 * i + 2] - p.z) * RS < r) return true;
    }
    return false;
  });
}

describe.each(SEEDS)('seed %i', seed => {
  const l = (): Layout => lay(seed);

  it('land share 0.3..0.5', () => {
    const land = DIRS.filter(d => at(l(), d).ground > 0).length / DIRS.length;
    expect(land).toBeGreaterThanOrEqual(0.3);
    expect(land).toBeLessThanOrEqual(0.5);
  });

  it('every continent has a chain, every chain 3000..9000 long, crest 300..480', () => {
    expect(l().chains.length).toBeGreaterThanOrEqual(4);
    for (const c of l().chains) {
      const len = lineLen(c.pts), top = Math.max(...c.level);
      expect(len).toBeGreaterThanOrEqual(3000); expect(len).toBeLessThanOrEqual(9000);
      expect(top).toBeGreaterThanOrEqual(300); expect(top).toBeLessThanOrEqual(480);
    }
  });

  it('nothing above 500', () => {
    let top = -Infinity;
    for (const d of DIRS) top = Math.max(top, at(l(), d).ground);
    for (const c of l().chains) for (let i = 0; i < c.level.length; i++) {
      const f = frame(c.pts, i);
      for (let a = -300; a <= 300; a += 20) top = Math.max(top, at(l(), off(f.p, f.n, a, f.t, 0)).ground);
    }
    expect(top).toBeLessThanOrEqual(500);
    expect(top).toBeGreaterThan(400);
  });

  it('every valley trunk: floor 90..250, rim to rim 250..700, depth 100..350, >= 120 wide at 60 up', () => {
    let trunks = 0;
    const bad: string[] = [];
    l().valleys.forEach((v, vi) => {
      const [a, b] = v.trunk;
      if (b <= a) return;
      trunks++;
      for (let i = a; i < b; i++) {
        if (v.width[i] < 90 || v.width[i] > 250) bad.push(`v${vi}@${i} floor ${v.width[i].toFixed(0)}`);
      }
      for (let i = a + 1; i < b; i += 3) {
        const f = frame(v.pts, i), fl = v.level[i], prof: number[] = [];
        // where another valley comes within 300, one wall is open by design (a junction): not a trunk section
        if (others(l(), vi, f.p, v.width[i] / 2 + 300)) continue;
        // nor where it widens into its lake
        if (l().lakes.some(k => Math.hypot(k.centre.x - f.p.x, k.centre.y - f.p.y, k.centre.z - f.p.z) * RS < k.a * 1.3)) continue;
        for (let x = -450; x <= 450; x += 5) prof.push(at(l(), off(f.p, f.n, x, f.t, 0)).ground);
        const c = 90; // index of the axis
        let lo = c, hi = c;
        while (lo > 0 && prof[lo - 1] <= fl + 60) lo--;
        while (hi < prof.length - 1 && prof[hi + 1] <= fl + 60) hi++;
        const w60 = (hi - lo) * 5;
        // rims: on each side, the highest ground within 350 of the floor's edge; the rim is where the wall first comes
        // within 10 of it
        const edge = Math.round(v.width[i] / 2 / 5);
        const rim = (dir: number): number => {
          let top = c + dir * edge;
          for (let k = c + dir * edge; k >= 0 && k < prof.length && Math.abs(k - c) <= edge + 70; k += dir) if (prof[k] > prof[top]) top = k;
          let k = c + dir * edge;
          while (prof[k] < prof[top] - 10) k += dir;
          return k;
        };
        const rl = rim(-1), rr = rim(1), r2r = (rr - rl) * 5, depth = Math.min(prof[rl], prof[rr]) - fl;
        if (w60 < 120) bad.push(`v${vi}@${i} w60 ${w60}`);
        if (r2r < 250 || r2r > 700) bad.push(`v${vi}@${i} r2r ${r2r}`);
        if (depth < 100 || depth > 350) bad.push(`v${vi}@${i} depth ${depth.toFixed(0)}`);
      }
    });
    expect(trunks).toBeGreaterThanOrEqual(4);
    expect(bad.slice(0, 40)).toEqual([]);
  });

  it('every valley ends in the sea, or joins a valley that does', () => {
    const v = l().valleys;
    v.forEach((x, i) => {
      let k = i, hops = 0;
      while (v[k].end === 'join') { expect(v[k].into).toBeLessThan(k); k = v[k].into; hops++; }
      const last = v[k].level.length - 1;
      expect(at(l(), pt(v[k].pts, last)).ground).toBeLessThan(0);
      expect(hops).toBeLessThan(v.length);
      // it meets the host's floor just upstream of the junction (its own floor reaches that far): at or above the
      // junction's floor, by no more than the steepest floor over that distance
      if (x.end === 'join') {
        const end = x.level[x.level.length - 1], hf = v[x.into].level[x.at];
        expect(end).toBeGreaterThanOrEqual(hf - 1e-3);
        expect(end - hf).toBeLessThanOrEqual(FLOOR_GRADE * (x.width[x.width.length - 2] / 2 + 60));
      }
    });
  });

  it('valley floors and river levels never rise downstream, and the ground on a floor is the floor', () => {
    let off_ = 0, n = 0;
    for (const v of l().valleys) {
      for (let i = 1; i < v.level.length; i++) expect(v.level[i]).toBeLessThanOrEqual(v.level[i - 1] + 1e-3);
      for (let i = 0; i < v.level.length; i += 5) {
        if (v.level[i] <= 0) continue;
        // between any river's bank and the floor's edge; lower ground there is another carve (a junction), not a fault
        const f = frame(v.pts, i), side = v.width[i] / 2 - 8;
        if (side < 45 + 12 + 4) continue;
        const d = at(l(), off(f.p, f.n, side, f.t, 0)).ground - v.level[i];
        n++; if (d > 1) off_++;
      }
    }
    for (const r of l().rivers) for (let i = 1; i < r.level.length; i++) expect(r.level[i]).toBeLessThanOrEqual(r.level[i - 1] + 1e-3);
    expect(off_ / n).toBeLessThan(0.02);
  });

  it('rivers 40..90 wide', () => {
    expect(l().rivers.length).toBeGreaterThan(0);
    for (const r of l().rivers) for (const w of r.width) { expect(w).toBeGreaterThanOrEqual(40); expect(w).toBeLessThanOrEqual(90); }
  });

  it('a lake 200..900 across in each large chain, flat', () => {
    for (let ci = 0; ci < l().chains.length; ci++) {
      if (lineLen(l().chains[ci].pts) < 4500) continue;
      const lk = l().lakes.find(x => x.chain === ci);
      expect(lk, `chain ${ci}`).toBeDefined();
      if (!lk) continue;
      const c = v3(lk.centre.x, lk.centre.y, lk.centre.z);
      const e1 = unit(cross(c, Math.abs(c.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0))), e2 = cross(c, e1);
      let minW = Infinity, maxW = 0;
      for (let k = 0; k < 12; k++) {
        const a = k / 12 * Math.PI, u = v3(Math.cos(a) * e1.x + Math.sin(a) * e2.x, Math.cos(a) * e1.y + Math.sin(a) * e2.y, Math.cos(a) * e1.z + Math.sin(a) * e2.z);
        let w = 0;
        for (let x = -600; x <= 600; x += 5) {
          const s = at(l(), off(c, u, x, e2, 0));
          // this lake's water (rivers may cross the line); within half its short axis it is all lake, and flat
          if (s.water > s.ground && Math.abs(s.water - lk.level) < 1e-6) w += 5;
          if (Math.abs(x) < lk.b / 2) expect(s.water).toBeCloseTo(lk.level, 6);
        }
        minW = Math.min(minW, w); maxW = Math.max(maxW, w);
      }
      expect(minW).toBeGreaterThanOrEqual(200);
      expect(maxW).toBeLessThanOrEqual(900);
    }
  });

  it('no water point has a neighbour 40 away lower in ground with less water (allowing the river grade)', () => {
    const tol = RIVER_GRADE * 40, e = v3(), bad: string[] = [];
    const check = (p: Vec3, t: Vec3, n: Vec3): void => {
      const s = at(l(), p), w = s.water, gr = s.ground;
      if (!(w > gr) || w <= 0) return;
      for (let k = 0; k < 8; k++) {
        const a = k / 8 * Math.PI * 2, q = at(l(), off(p, t, 40 * Math.cos(a), n, 40 * Math.sin(a), e));
        if (q.ground < gr && q.water < w - tol && q.ground < w - tol) bad.push(`${w.toFixed(1)} vs g ${q.ground.toFixed(1)} w ${q.water.toFixed(1)} at ${p.x.toFixed(5)},${p.y.toFixed(5)},${p.z.toFixed(5)} dir ${k}`);
      }
    };
    for (const r of l().rivers) for (let i = 0; i < r.level.length; i += 2) {
      const f = frame(r.pts, i);
      for (const x of [-0.95, -0.5, 0, 0.5, 0.95]) check(off(f.p, f.n, x * r.width[i] / 2, f.t, 0), f.t, f.n);
    }
    for (const lk of l().lakes) {
      const c = v3(lk.centre.x, lk.centre.y, lk.centre.z), e1 = unit(cross(c, v3(0, 1, 0))), e2 = cross(c, e1);
      for (let x = -500; x <= 500; x += 20) for (let y = -500; y <= 500; y += 20) check(off(c, e1, x, e2, y), e1, e2);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('share of land steeper than 20 degrees is 0.08..0.30, and plains exist (over 12% of land under 3 degrees)', () => {
    const e1 = v3(), e2 = v3(), q = v3();
    let land = 0, steep = 0, flat = 0;
    for (const d of DIRS) {
      const h = at(l(), d).ground;
      if (h <= 0) continue;
      Object.assign(e1, unit(cross(d, Math.abs(d.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0)))); Object.assign(e2, cross(d, e1));
      const hx = at(l(), off(d, e1, 5, e2, 0, q)).ground, hy = at(l(), off(d, e1, 0, e2, 5, q)).ground;
      const s = Math.hypot(hx - h, hy - h) / 5;
      land++;
      if (s > Math.tan(20 * Math.PI / 180)) steep++;
      if (s < 0.0524) flat++;
    }
    expect(steep / land).toBeGreaterThanOrEqual(0.08);
    expect(steep / land).toBeLessThanOrEqual(0.30);
    expect(flat / land).toBeGreaterThan(0.12);
  });

  it('starts lie above the ground with level headings', () => {
    const s = startPlaces(l());
    for (const k of ['chain', 'valley', 'coast'] as const) {
      const st = s[k], here = at(l(), st.dir);
      expect(st.alt).toBeGreaterThan(Math.max(here.ground, here.water) + 20);
      expect(Math.abs(st.heading.x * st.dir.x + st.heading.y * st.dir.y + st.heading.z * st.dir.z)).toBeLessThan(1e-6);
    }
  });

  it('every start is in daylight: the sun 0.3..0.8 up (sine of its elevation)', () => {
    const s = startPlaces(l());
    for (const k of ['chain', 'valley', 'coast'] as const) {
      expect(sunUp(s[k].dir), k).toBeGreaterThanOrEqual(0.3);
      expect(sunUp(s[k].dir), k).toBeLessThanOrEqual(0.8);
    }
  });
});

describe('layout', () => {
  it('is the same for the same seed', () => {
    const a = makeLayout(3, RS), b = lay(3);
    expect(a.valleys.length).toBe(b.valleys.length);
    for (const d of DIRS.slice(0, 2000)) {
      const x = at(a, d), gx = x.ground, wx = x.water, y = at(b, d);
      expect(gx).toBe(y.ground); expect(wx).toBe(y.water);
    }
  });

  it('builds for small and large planets without NaN, under the ceiling', () => {
    for (const r of [RS * 0.4, RS * 2.2]) {
      const l = makeLayout(7, r);
      expect(l.chains.length).toBeGreaterThan(0);
      for (const d of DIRS.slice(0, 4000)) {
        const s = at(l, d);
        expect(Number.isFinite(s.ground) && Number.isFinite(s.water)).toBe(true);
        expect(s.ground).toBeLessThanOrEqual(500);
        expect(s.water).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe.skipIf(!ENV.DOG_PERF)('layout timing', () => {
  it('builds under 150 ms', () => {
    makeLayout(9, RS); // warm the code
    const ms: number[] = [];
    for (const s of SEEDS) { const t = performance.now(); makeLayout(s, RS); ms.push(performance.now() - t); }
    expect(Math.max(...ms)).toBeLessThan(150);
  });
});
