/** The sampler: pure, deterministic, slope-bounded, and fast enough. */
import { describe, expect, it } from 'vitest';
import { type Vec3, v3 } from '../math';
import { makeLayout } from './layout';
import { G_CHAIN, G_CONT, G_FOOT, MAX_SLOPE, RS, STRIDE, bodySeg, cellOf, contRaw, contSeg, footSeg, sampleTerrain, warpOf } from './sample';

const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const l1 = makeLayout(1, RS);
/** A seeded stream of numbers in [0, 1) (no Math.random in terrain code or its tests). */
function stream(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const unit = (d: Vec3): Vec3 => { const n = Math.hypot(d.x, d.y, d.z); d.x /= n; d.y /= n; d.z /= n; return d; };
const randomDir = (r: () => number, o = v3()): Vec3 => {
  const y = 2 * r() - 1, q = Math.sqrt(1 - y * y), a = 2 * Math.PI * r();
  o.x = q * Math.cos(a); o.y = y; o.z = q * Math.sin(a); return o;
};

describe('sampleTerrain', () => {
  it('gives the same values for the same seed, writes into `out`, and never NaN', () => {
    const r = stream(5), other = makeLayout(1, RS), a = { ground: 0, water: 0 }, b = { ground: 0, water: 0 }, d = v3();
    for (let i = 0; i < 5000; i++) {
      randomDir(r, d);
      expect(sampleTerrain(l1, d, a)).toBe(a);
      sampleTerrain(other, d, b);
      expect(a).toEqual(b);
      expect(Number.isFinite(a.ground)).toBe(true);
      expect(a.water).toBeGreaterThanOrEqual(0);
    }
  });

  it('differs between seeds', () => {
    const l2 = makeLayout(2, RS), r = stream(9), d = v3(), a = { ground: 0, water: 0 }, b = { ground: 0, water: 0 };
    let same = 0;
    for (let i = 0; i < 500; i++) { randomDir(r, d); if (sampleTerrain(l1, d, a).ground === sampleTerrain(l2, d, b).ground) same++; }
    expect(same).toBeLessThan(250); // the abyss is the same everywhere
  });

  it(`slope is never above MAX_SLOPE (${MAX_SLOPE.toFixed(2)}): 1e5 pairs 5 apart, on land and in the mountains`, () => {
    expect(MAX_SLOPE).toBeGreaterThan(1);
    const r = stream(77), d = v3(), q = v3(), a = { ground: 0, water: 0 }, b = { ground: 0, water: 0 };
    // points near the chains, valleys and coasts as well as anywhere
    const lines = [...l1.chains, ...l1.valleys, ...l1.rivers, ...l1.continents];
    let worst = 0, n = 0;
    while (n < 100000) {
      if (r() < 0.8) {
        const ln = lines[Math.floor(r() * lines.length)], k = Math.floor(r() * ln.pts.length / 3);
        d.x = ln.pts[3 * k] + (r() - 0.5) * 1200 / RS; d.y = ln.pts[3 * k + 1] + (r() - 0.5) * 1200 / RS; d.z = ln.pts[3 * k + 2] + (r() - 0.5) * 1200 / RS;
        unit(d);
      } else randomDir(r, d);
      // a point 5 away in a random direction along the ground
      const t = randomDir(r, q), k = t.x * d.x + t.y * d.y + t.z * d.z;
      t.x -= d.x * k; t.y -= d.y * k; t.z -= d.z * k; unit(t);
      t.x = d.x + t.x * 5 / RS; t.y = d.y + t.y * 5 / RS; t.z = d.z + t.z * 5 / RS; unit(t);
      sampleTerrain(l1, d, a); sampleTerrain(l1, t, b);
      worst = Math.max(worst, Math.abs(a.ground - b.ground) / 5);
      n++;
    }
    expect(worst).toBeGreaterThan(0.5);
    expect(worst).toBeLessThanOrEqual(MAX_SLOPE);
  });
});

describe('the index', () => {
  it('its pruned continent and foot lists and the early stop on the chain body give the same values as every segment', () => {
    const ix = l1.index, all = (g: number): number[] => [...new Set(ix.items[g])];
    const cont = all(G_CONT), foot = all(G_FOOT), body = all(G_CHAIN), r = stream(21), d = v3();
    const lines = [...l1.chains, ...l1.continents];
    let checked = 0;
    for (let n = 0; n < 4000; n++) {
      const ln = lines[Math.floor(r() * lines.length)], k = Math.floor(r() * ln.pts.length / 3), s = 3000 / RS;
      d.x = ln.pts[3 * k] + (r() - 0.5) * s; d.y = ln.pts[3 * k + 1] + (r() - 0.5) * s; d.z = ln.pts[3 * k + 2] + (r() - 0.5) * s; unit(d);
      const cell = cellOf(d.x, d.y, d.z);
      // continent field: the index's against the largest over all
      const got = contRaw(l1, d.x, d.y, d.z, cell);
      warpOf(l1.seed, d.x, d.y, d.z);
      let want = -l1.contFloor;
      for (const q of cont) want = Math.max(want, contSeg(l1.seg, q * STRIDE));
      expect(got).toBeCloseTo(want, 9);
      // foot and body: the index's lists (body with its early stop, as the sampler runs it) against all
      let fi = 0, fa = 0, bi = 0, ba = 0;
      for (let q = ix.start[G_FOOT][cell]; q < ix.start[G_FOOT][cell + 1]; q++) fi = Math.max(fi, footSeg(l1.seg, ix.items[G_FOOT][q] * STRIDE, d.x, d.y, d.z));
      for (const q of foot) fa = Math.max(fa, footSeg(l1.seg, q * STRIDE, d.x, d.y, d.z));
      for (let q = ix.start[G_CHAIN][cell]; q < ix.start[G_CHAIN][cell + 1]; q++) {
        if (ix.ub[G_CHAIN][q] <= bi) break;
        bi = Math.max(bi, bodySeg(l1.seg, ix.items[G_CHAIN][q] * STRIDE, d.x, d.y, d.z));
      }
      for (const q of body) ba = Math.max(ba, bodySeg(l1.seg, q * STRIDE, d.x, d.y, d.z));
      expect(fi).toBeCloseTo(fa, 9); expect(bi).toBeCloseTo(ba, 9);
      if (ba > 0) checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });
});

describe.skipIf(!ENV.DOG_PERF)('sampleTerrain timing', () => {
  it('samples under 4 us mean', () => {
    const r = stream(3), N = 200000, dirs = Array.from({ length: N }, () => randomDir(r)), g = { ground: 0, water: 0 };
    for (let i = 0; i < 20000; i++) sampleTerrain(l1, dirs[i], g); // warm
    const t = performance.now();
    for (const d of dirs) sampleTerrain(l1, d, g);
    expect((performance.now() - t) * 1000 / N).toBeLessThan(4);
  });
});
