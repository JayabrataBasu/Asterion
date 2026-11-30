import { describe, expect, it } from 'vitest';
import { Rng } from '../../../src/core/util';
import { type Vec3, add, addScaled, cross, dot, len, norm, sub, v3 } from '../math';
import { Mat, groundWater, layoutOf, makePlanet, rawSurfaceRadius, surfaceRadius } from '../planet';
import { SPAN_K, TILE_N, type TileId, type TileMesh, buildTile, selectTiles, tileIndices } from '../tiles';
import { startPlaces } from './layout';
import { faceDir, faceOf, faceUV, finestDepth } from './cube';
import { MAX_SLOPE } from './sample';
import { SURFACE_SLOPE, surfaceAt } from './surface';

const p = makePlanet(1), FINE = finestDepth(p), SIDE = 2 ** FINE, ROW = TILE_N + 1;
const world = (m: TileMesh, k: number): Vec3 => add(v3(), m.center, v3(m.pos[3 * k], m.pos[3 * k + 1], m.pos[3 * k + 2]));
const SURF = (() => {
  const ix = tileIndices(), out: number[][] = [];
  for (let k = 0; k < ix.length; k += 3) if (ix[k] < ROW * ROW && ix[k + 1] < ROW * ROW && ix[k + 2] < ROW * ROW) out.push([ix[k], ix[k + 1], ix[k + 2]]);
  return out;
})();
/** The finest tile holding a direction. */
function tileOf(d: Vec3): TileId {
  const face = faceOf(d), uv = faceUV({ x: 0, y: 0 }, face, d);
  const at = (c: number): number => Math.min(SIDE - 1, Math.floor((c + 1) / 2 * SIDE));
  return { face, depth: FINE, ix: at(uv.x), iy: at(uv.y) };
}
function randomTile(r: Rng): TileId {
  const edge = r.next() < 0.3, c = (): number => edge ? (r.next() < 0.5 ? 0 : SIDE - 1) : Math.floor(r.range(0, SIDE));
  return { face: Math.floor(r.range(0, 6)), depth: FINE, ix: c(), iy: c() };
}
/** Land tiles: those with a vertex above 30, from a list of random directions. */
function landTiles(r: Rng, n: number): TileId[] {
  const out: TileId[] = [];
  while (out.length < n) {
    const y = r.range(-1, 1), a = r.range(0, 2 * Math.PI), s = Math.sqrt(1 - y * y), d = v3(s * Math.cos(a), y, s * Math.sin(a));
    if (rawSurfaceRadius(p, d) > p.radius + 30) out.push(tileOf(d));
  }
  return out;
}

describe('one surface for mesh and collision', () => {
  it('collision equals the finest tile triangles (random points, all faces, cube edges; error < 0.01)', () => {
    const r = new Rng(3), nrm = v3();
    let worst = 0, worstN = 0, n = 0;
    for (const id of [...Array.from({ length: 60 }, () => randomTile(r)), ...landTiles(r, 60)]) {
      const m = buildTile(p, id);
      for (let k = 0; k < 40; k++) {
        const [a, b, c] = SURF[Math.floor(r.range(0, SURF.length))];
        let s = r.next(), t = r.next();
        if (k < 6) { s = k / 6; t = 0; } // on triangle edges too
        if (s + t > 1) { s = 1 - s; t = 1 - t; }
        const A = world(m, a), B = world(m, b), C = world(m, c);
        const at = v3(A.x + (B.x - A.x) * s + (C.x - A.x) * t, A.y + (B.y - A.y) * s + (C.y - A.y) * t, A.z + (B.z - A.z) * s + (C.z - A.z) * t);
        const d = norm(v3(), at);
        worst = Math.max(worst, Math.abs(surfaceAt(p, d, nrm) - len(at)));
        const tn = norm(v3(), cross(v3(), sub(v3(), B, A), sub(v3(), C, A)));
        if (s > 0.01 && t > 0.01 && s + t < 0.99) worstN = Math.max(worstN, 1 - dot(tn, nrm)); // inside: one triangle
        n++;
      }
    }
    expect(n).toBe(4800);
    expect(worst).toBeLessThan(0.01);
    expect(worstN).toBeLessThan(1e-6);
  });

  it('surfaceRadius of the default planet is surfaceAt; other bodies keep their own surface', () => {
    const d = norm(v3(), v3(0.3, 0.5, -0.8));
    expect(surfaceRadius(p, d)).toBe(surfaceAt(p, d));
    const moon = { ...makePlanet(1), kind: 'moon' as const };
    expect(surfaceAt(moon, d)).toBe(rawSurfaceRadius(moon, d));
  });

  it('seams closed: no step across cells, tile edges, depths or cube edges (points 1e-7 apart)', () => {
    const r = new Rng(9), a = v3(), b = v3();
    let worst = 0;
    for (let k = 0; k < 3000; k++) {
      const face = Math.floor(r.range(0, 6)), n = TILE_N * SIDE;
      // on a grid line (cell, tile and coarser tile edges are all grid lines) or on the face edge
      const line = k % 3 === 0 ? (r.next() < 0.5 ? 0 : n) : Math.floor(r.range(0, n + 1));
      // beyond u = +-1 faceDir runs on into the next face, so the pair straddles a cube edge there
      const u = -1 + 2 * line / n, v = r.range(-1, 1), e = 1e-7;
      faceDir(a, face, u - e, v); faceDir(b, face, u + e, v);
      worst = Math.max(worst, Math.abs(surfaceAt(p, a) - surfaceAt(p, b)));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it('is never steeper than SURFACE_SLOPE (MAX_SLOPE * sqrt 2) between points 5 apart', () => {
    const r = new Rng(5), a = v3(), b = v3();
    let worst = 0;
    for (let k = 0; k < 20000; k++) {
      const y = r.range(-1, 1), t = r.range(0, 2 * Math.PI), s = Math.sqrt(1 - y * y);
      a.x = s * Math.cos(t); a.y = y; a.z = s * Math.sin(t);
      const q = r.range(0, 2 * Math.PI), side = norm(v3(), cross(v3(), a, v3(0, 1, 0)));
      const up = cross(v3(), side, a), step = 5 / p.radius;
      b.x = a.x + (side.x * Math.cos(q) + up.x * Math.sin(q)) * step;
      b.y = a.y + (side.y * Math.cos(q) + up.y * Math.sin(q)) * step;
      b.z = a.z + (side.z * Math.cos(q) + up.z * Math.sin(q)) * step;
      norm(b, b);
      worst = Math.max(worst, Math.abs(surfaceAt(p, a) - surfaceAt(p, b)) / 5);
    }
    expect(worst).toBeLessThan(SURFACE_SLOPE);
    expect(SURFACE_SLOPE).toBeCloseTo(MAX_SLOPE * Math.SQRT2, 9);
  });

  it('water vertices carry Mat.Water at their level; banks at or above the level do not', () => {
    const l = layoutOf(p), g = { ground: 0, water: 0 }, d = v3();
    const lake = l.lakes[0], river = l.rivers[0];
    const places = [lake.centre, v3(river.pts[30], river.pts[31], river.pts[32])];
    let wet = 0, banks = 0;
    for (const at of places) {
      const id = tileOf(norm(v3(), at)), m = buildTile(p, id);
      for (let k = 0; k < ROW * ROW; k++) {
        norm(d, world(m, k));
        groundWater(p, d, g);
        const r = len(world(m, k));
        if (g.water > 0 && g.ground < g.water) {
          wet++;
          expect(m.mat[k] & 7).toBe(Mat.Water);
          expect(r - p.radius).toBeCloseTo(g.water, 2);
        } else if (g.ground > 0) {
          banks++;
          expect(m.mat[k] & 7).not.toBe(Mat.Water);
          expect(r - p.radius).toBeCloseTo(g.ground, 2);
        }
      }
    }
    expect(wet).toBeGreaterThan(10);
    expect(banks).toBeGreaterThan(10);
  });
});

describe('valley fly-through (T 9.2)', () => {
  it('a bot flies every valley trunk at 118 u/s, 60 above the floor, wingtips 12 out, without contact (seeds 1..5)', () => {
    const SPEED = 118, DT = 1 / 60, at = v3(), a = v3(), b = v3(), side = v3(), tip = v3();
    let trunks = 0, steps = 0, least = Infinity;
    for (let seed = 1; seed <= 5; seed++) {
      const pl = makePlanet(seed), l = layoutOf(pl);
      for (const v of l.valleys) {
        if (v.trunk[1] <= v.trunk[0]) continue;
        trunks++;
        for (let i = v.trunk[0]; i + 1 < v.trunk[1]; i++) {
          a.x = v.pts[3 * i]; a.y = v.pts[3 * i + 1]; a.z = v.pts[3 * i + 2];
          b.x = v.pts[3 * i + 3]; b.y = v.pts[3 * i + 4]; b.z = v.pts[3 * i + 5];
          const seg = Math.acos(Math.min(1, dot(a, b))) * pl.radius, n = Math.max(1, Math.round(seg / (SPEED * DT)));
          norm(side, cross(side, a, sub(v3(), b, a)));
          for (let k = 0; k < n; k++) {
            const f = k / n, floor = v.level[i] + (v.level[i + 1] - v.level[i]) * f;
            norm(at, v3(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f));
            const r = pl.radius + floor + 60;
            for (const off of [0, 12, -12]) {
              norm(tip, v3(at.x * r + side.x * off, at.y * r + side.y * off, at.z * r + side.z * off));
              const h = Math.hypot(at.x * r + side.x * off, at.y * r + side.y * off, at.z * r + side.z * off) - surfaceAt(pl, tip);
              least = Math.min(least, h);
            }
            steps++;
          }
        }
      }
    }
    expect(trunks).toBeGreaterThanOrEqual(20);
    expect(steps).toBeGreaterThan(5000);
    expect(least).toBeGreaterThan(5); // SHIP_R: contact begins below it
  }, 60000);
});

describe('tile selection keeps far mountains', () => {
  it('splits tiles that hold height farther out, at no more than today\'s tile count + 25% (seeds 1..3, three starts)', () => {
    let more = 0;
    for (const seed of [1, 2, 3]) {
      const pl = makePlanet(seed), st = startPlaces(layoutOf(pl));
      for (const d of [st.chain.dir, st.valley.dir, st.coast.dir]) for (const alt of [60, 400, 1500, 6000]) {
        const cam = addScaled(v3(), pl.center, d, surfaceRadius(pl, d) + alt);
        const today = selectTiles(pl, cam, 2.2, 0).length, now = selectTiles(pl, cam).length;
        expect(now, `${seed} ${alt}`).toBeLessThanOrEqual(1.25 * today);
        expect(now).toBeGreaterThanOrEqual(today);
        if (now > today) more++;
      }
    }
    expect(SPAN_K).toBe(1);
    expect(more).toBeGreaterThan(20);
  });
});

const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
describe.skipIf(!ENV.DOG_PERF)('surface timing', () => {
  it('surfaceAt along a flight (2 units a call) under 1 us mean; at random directions under 6 us', () => {
    const d = v3(), nrm = v3(), N = 200000;
    for (let i = 0; i < 20000; i++) { d.x = Math.cos(i * 1e-4); d.y = 0.3; d.z = Math.sin(i * 1e-4); surfaceAt(p, norm(d, d), nrm); }
    let t = performance.now();
    for (let i = 0; i < N; i++) { const a = 0.5 + i * 2 / p.radius; d.x = Math.cos(a); d.y = 0.2; d.z = Math.sin(a); surfaceAt(p, norm(d, d), nrm); }
    const along = (performance.now() - t) * 1000 / N;
    t = performance.now();
    for (let i = 0; i < N / 10; i++) {
      const y = 1 - 2 * (i + 0.5) / (N / 10), q = Math.sqrt(1 - y * y), k = i * 2.39996;
      d.x = q * Math.cos(k); d.y = y; d.z = q * Math.sin(k); surfaceAt(p, d, nrm);
    }
    const random = (performance.now() - t) * 1000 / (N / 10);
    console.log(`surfaceAt us: along ${along.toFixed(3)}, random ${random.toFixed(3)}`);
    expect(along).toBeLessThan(1);
    expect(random).toBeLessThan(6);
  });
});
