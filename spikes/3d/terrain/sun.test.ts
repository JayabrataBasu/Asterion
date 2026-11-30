/** Sun visibility (terrain/sun.ts) and what the worker bakes into tiles: sun bytes and morph deltas. */
import { describe, expect, it } from 'vitest';
import { Rng } from '../../../src/core/util';
import { type Vec3, add, len, norm, sub, v3 } from '../math';
import { makeMoonBody } from '../moon';
import { type Planet, groundWater, layoutOf, makePlanet, material, rawSurfaceRadius } from '../planet';
import { MORPH_EXACT, SUN_MAX, SUN_SHIFT, TILE_N, type TileId, type TileMesh, buildTile, morphRange, selectTiles, tileIndices, tileKey } from '../tiles';
import { faceDir, faceOf, faceUV, finestDepth } from './cube';
import { startPlaces, sunBearingCos, sunUp } from './layout';
import { PENUMBRA, SUN_DIR, makeSunField, sunLevel, sunVisibility } from './sun';

/** The environment without node's types. */
const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const p = makePlanet(1), FINE = finestDepth(p), ROW = TILE_N + 1, GRID = ROW * ROW;
const l = layoutOf(p);
const pt = (q: Float32Array, i: number): Vec3 => v3(q[3 * i], q[3 * i + 1], q[3 * i + 2]);
const dirAt = (m: TileMesh, k: number): Vec3 => norm(v3(), sub(v3(), add(v3(), m.center, v3(m.pos[3 * k], m.pos[3 * k + 1], m.pos[3 * k + 2])), p.center));
/** `d` moved `a` units along the unit tangent `e`. */
const move = (d: Vec3, e: Vec3, a: number): Vec3 => norm(v3(), v3(d.x + e.x * a / p.radius, d.y + e.y * a / p.radius, d.z + e.z * a / p.radius));
/** Unit tangent at d toward the sun. */
function sunward(d: Vec3): Vec3 {
  const u = d.x * SUN_DIR.x + d.y * SUN_DIR.y + d.z * SUN_DIR.z;
  return norm(v3(), v3(SUN_DIR.x - d.x * u, SUN_DIR.y - d.y * u, SUN_DIR.z - d.z * u));
}
function tileOf(d: Vec3, depth: number): TileId {
  const face = faceOf(d), uv = faceUV({ x: 0, y: 0 }, face, d), s = 2 ** depth;
  return { face, depth, ix: Math.min(s - 1, Math.floor((uv.x + 1) / 2 * s)), iy: Math.min(s - 1, Math.floor((uv.y + 1) / 2 * s)) };
}

/** The same march against the true surface every 5 units (the reference the lattice is held to). */
function reference(pl: Planet, d: Vec3): number {
  const su = d.x * SUN_DIR.x + d.y * SUN_DIR.y + d.z * SUN_DIR.z, ce = Math.sqrt(1 - su * su), tanS = su / ce;
  if (tanS <= -PENUMBRA) return 0;
  const t = sunward(d), R = pl.radius, r0 = rawSurfaceRadius(pl, d), q = v3();
  let hor = 0;
  for (let x = 5; x < 4000; x += 5) {
    if (r0 - R + x * tanS + x * x / (2 * R) > pl.relief) break;
    const c = Math.cos(x / R), s = Math.sin(x / R);
    q.x = d.x * c + t.x * s; q.y = d.y * c + t.y * s; q.z = d.z * c + t.z * s;
    const r = rawSurfaceRadius(pl, q);
    hor = Math.max(hor, (r * c - r0) / (r * s));
  }
  const k = Math.min(1, Math.max(0, (tanS - hor + PENUMBRA) / (2 * PENUMBRA)));
  return k * k * (3 - 2 * k);
}

describe('sun visibility', () => {
  const f = makeSunField(p);

  it('is 1 on sunward crests, under 0.3 on the floor below the wall facing away from the sun, 0 at night', () => {
    // the highest lit crest point of each chain
    let crests = 0;
    for (const c of l.chains) {
      let best = -1;
      for (let i = 1; i + 1 < c.level.length; i++) {
        const u = sunUp(pt(c.pts, i));
        if (u >= 0.3 && u <= 0.8 && (best < 0 || c.level[i] > c.level[best])) best = i;
      }
      if (best < 0) continue;
      crests++;
      expect(sunVisibility(f, pt(c.pts, best), 0), `chain ${l.chains.indexOf(c)}`).toBeGreaterThan(0.97);
    }
    expect(crests).toBeGreaterThanOrEqual(2);
    // valley 59 at point 5 runs across the sun, 106 deep: walking across its floor away from the sun, the floor right
    // under the sunward wall is in that wall's shadow
    const v = l.valleys[59], d = pt(v.pts, 5), away = sunward(d);
    let low = 1, lowRef = 1;
    for (let a = -150; a <= 150; a += 10) {
      const q = move(d, away, -a);
      low = Math.min(low, sunVisibility(f, q, 0));
      lowRef = Math.min(lowRef, reference(p, q));
    }
    expect(low).toBeLessThan(0.3);
    expect(lowRef).toBeLessThan(0.3);
    // night
    const r = new Rng(3);
    for (let i = 0; i < 300; i++) {
      const q = norm(v3(), v3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)));
      if (sunUp(q) < -0.1) expect(sunVisibility(f, q, 0)).toBe(0);
    }
  });

  it('on its lattice, is within 0.05 mean and 0.15 p95 of a 5-unit march (2,000 points near chains)', () => {
    const r = new Rng(11), errs: number[] = [];
    const lit = l.chains.flatMap(c => Array.from({ length: c.level.length }, (_, i) => pt(c.pts, i))).filter(d => sunUp(d) > 0.15);
    while (errs.length < 2000) {
      const c = lit[Math.floor(r.range(0, lit.length))];
      const q = norm(v3(), v3(c.x + r.range(-1, 1) * 1500 / p.radius, c.y + r.range(-1, 1) * 1500 / p.radius, c.z + r.range(-1, 1) * 1500 / p.radius));
      errs.push(Math.abs(sunVisibility(f, q, 0) - reference(p, q)));
    }
    errs.sort((a, b) => a - b);
    const mean = errs.reduce((s, e) => s + e, 0) / errs.length;
    if (ENV.DOG_PERF) (globalThis as unknown as { process: { stderr: { write(s: string): void } } }).process.stderr.write(`lattice error: mean ${mean.toFixed(3)}, p95 ${errs[Math.floor(0.95 * errs.length)].toFixed(3)}\n`);
    expect(mean).toBeLessThanOrEqual(0.05);
    expect(errs[Math.floor(0.95 * errs.length)]).toBeLessThanOrEqual(0.15);
  });

  it('gives the same value for the same direction, whatever the cache held before', () => {
    const r = new Rng(4), dirs: Vec3[] = [];
    const c = pt(l.chains[0].pts, 10);
    for (let i = 0; i < 300; i++) dirs.push(norm(v3(), v3(c.x + r.range(-1, 1) * 0.3, c.y + r.range(-1, 1) * 0.3, c.z + r.range(-1, 1) * 0.3)));
    for (const level of [0, 1]) {
      const a = makeSunField(p), b = makeSunField(p);
      const va = dirs.map(d => sunVisibility(a, d, level));
      for (let i = 0; i < 200; i++) sunVisibility(b, norm(v3(), v3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1))), level);
      const vb = dirs.slice().reverse().map(d => sunVisibility(b, d, level)).reverse();
      expect(vb).toEqual(va);
    }
  });
});

describe('sun bytes and morph in tiles', () => {
  /** Grid vertices of two tiles at the same direction (1e-7 apart), as [k in a, k in b]. */
  function shared(a: TileMesh, b: TileMesh): [number, number][] {
    const out: [number, number][] = [], db = Array.from({ length: GRID }, (_, k) => dirAt(b, k));
    for (let k = 0; k < GRID; k++) {
      const d = dirAt(a, k), j = db.findIndex(e => len(sub(v3(), e, d)) < 1e-7);
      if (j >= 0) out.push([k, j]);
    }
    return out;
  }
  /** A tile and its neighbours across each edge, at its depth and one deeper (they may lie on other faces). */
  function pairs(t: TileId): [TileId, TileId][] {
    const out: [TileId, TileId][] = [], du = 2 / 2 ** t.depth, x0 = -1 + t.ix * du, y0 = -1 + t.iy * du;
    const ctr = faceDir(v3(), t.face, x0 + du / 2, y0 + du / 2), e = v3(), c = v3();
    for (const [i, j] of [[1, 0.5], [0, 0.5], [0.5, 1], [0.5, 0]]) {
      faceDir(e, t.face, x0 + i * du, y0 + j * du);
      norm(c, add(c, e, v3((e.x - ctr.x) * 0.02, (e.y - ctr.y) * 0.02, (e.z - ctr.z) * 0.02)));
      out.push([t, tileOf(c, t.depth)], [t, tileOf(c, t.depth + 1)]);
    }
    return out;
  }

  it('shared border vertices carry equal sun bytes and morphs (same depth, depth +-1 within a level, all 12 cube edges)', () => {
    const r = new Rng(8), tiles: TileId[] = [];
    // near the lit chains, at the finest depth and at level 1's depths
    const c = pt(l.chains[0].pts, 20);
    for (const depth of [FINE, FINE - 1, FINE - 3]) for (let i = 0; i < 4; i++)
      tiles.push(tileOf(norm(v3(), v3(c.x + r.range(-1, 1) * 0.05, c.y + r.range(-1, 1) * 0.05, c.z + r.range(-1, 1) * 0.05)), depth));
    // on every cube edge: the corner tiles of each face, at a lit or night place alike
    for (let face = 0; face < 6; face++) {
      const s = 2 ** (FINE - 1);
      tiles.push({ face, depth: FINE - 1, ix: 0, iy: s >> 1 }, { face, depth: FINE - 1, ix: s - 1, iy: s >> 1 },
        { face, depth: FINE - 1, ix: s >> 1, iy: 0 }, { face, depth: FINE - 1, ix: s >> 1, iy: s - 1 });
    }
    let checked = 0, morphs = 0, faceCross = 0;
    const built = new Map<number, TileMesh>(), get = (t: TileId): TileMesh => {
      let m = built.get(tileKey(t));
      if (!m) { m = buildTile(p, t); built.set(tileKey(t), m); }
      return m;
    };
    for (const t of tiles) for (const [a, b] of pairs(t)) {
      if (sunLevel(p, a.depth) !== sunLevel(p, b.depth)) continue;
      const ma = get(a), mb = get(b), sh = shared(ma, mb);
      expect(sh.length, JSON.stringify([a, b])).toBeGreaterThanOrEqual(a.depth === b.depth ? ROW : ROW >> 1);
      if (a.face !== b.face) faceCross++;
      for (const [ka, kb] of sh) {
        expect(ma.mat[ka]).toBe(mb.mat[kb]);
        checked++;
        if (a.depth === b.depth) { expect(Math.abs(ma.morph[ka] - mb.morph[kb])).toBeLessThan(1e-3); morphs++; }
      }
    }
    expect(faceCross).toBeGreaterThanOrEqual(24);
    expect(checked).toBeGreaterThan(1000);
    expect(morphs).toBeGreaterThan(500);
  });

  it('keeps the material in the low 3 bits; moon, gas and the coarsest tiles are lit', () => {
    const m = buildTile(p, tileOf(pt(l.chains[0].pts, 20), FINE)), g = { ground: 0, water: 0 };
    for (let k = 0; k < GRID; k++) {
      const d = dirAt(m, k);
      groundWater(p, d, g);
      if (Math.abs(g.ground) < 0.01 || Math.abs(g.ground - g.water) < 0.01) continue; // where rounding decides
      expect(m.mat[k] & 7).toBe(material(p, d, g.ground, g.water));
    }
    const moon = makeMoonBody(1);
    for (const mesh of [buildTile(moon, { face: 4, depth: 2, ix: 1, iy: 1 }), buildTile(p, { face: 4, depth: 0, ix: 0, iy: 0 })]) {
      for (let k = 0; k < mesh.mat.length; k++) expect(mesh.mat[k] >> SUN_SHIFT).toBe(SUN_MAX);
    }
    expect([0, 1, 2, 3, 4, 5].map(k => sunLevel(p, FINE - k))).toEqual([0, 0, 0, 1, 1, -1]);
  });

  it('morph is 0 on the parent\'s vertices, and position less morph lies on the parent\'s triangles (< 0.01)', () => {
    const tris = (() => {
      const ix = tileIndices(), out: number[][] = [];
      for (let k = 0; k < ix.length; k += 3) if (ix[k] < GRID && ix[k + 1] < GRID && ix[k + 2] < GRID) out.push([ix[k], ix[k + 1], ix[k + 2]]);
      return out;
    })();
    const world = (m: TileMesh, k: number): Vec3 => add(v3(), m.center, v3(m.pos[3 * k], m.pos[3 * k + 1], m.pos[3 * k + 2]));
    /** Radius of the parent mesh along d (the triangle the ray crosses). */
    function onParent(par: TileMesh, d: Vec3): number {
      let best = Infinity, bestOut = Infinity;
      for (const [a, b, c] of tris) {
        const A = world(par, a), B = world(par, b), C = world(par, c);
        const e1 = sub(v3(), B, A), e2 = sub(v3(), C, A);
        const pv = v3(d.y * e2.z - d.z * e2.y, d.z * e2.x - d.x * e2.z, d.x * e2.y - d.y * e2.x);
        const det = e1.x * pv.x + e1.y * pv.y + e1.z * pv.z, tv = v3(-A.x, -A.y, -A.z);
        const u = (tv.x * pv.x + tv.y * pv.y + tv.z * pv.z) / det;
        const qv = v3(tv.y * e1.z - tv.z * e1.y, tv.z * e1.x - tv.x * e1.z, tv.x * e1.y - tv.y * e1.x);
        const w = (d.x * qv.x + d.y * qv.y + d.z * qv.z) / det;
        const t = (e2.x * qv.x + e2.y * qv.y + e2.z * qv.z) / det;
        const outside = Math.max(0, -u, -w, u + w - 1);
        if (outside < bestOut) { bestOut = outside; best = t; }
      }
      return best;
    }
    const r = new Rng(9);
    const c = pt(l.chains[1].pts, 15);
    let odd = 0;
    for (const depth of [FINE, FINE - 2]) for (let i = 0; i < 3; i++) {
      const id = tileOf(norm(v3(), v3(c.x + r.range(-1, 1) * 0.04, c.y + r.range(-1, 1) * 0.04, c.z + r.range(-1, 1) * 0.04)), depth);
      const m = buildTile(p, id), par = buildTile(p, { face: id.face, depth: depth - 1, ix: id.ix >> 1, iy: id.iy >> 1 });
      for (let j = 0; j <= TILE_N; j++) for (let k = 0; k <= TILE_N; k++) {
        const v = j * ROW + k, d = dirAt(m, v);
        if (!((j | k) & 1)) { expect(m.morph[v]).toBe(0); continue; }
        odd++;
        expect(Math.abs(len(world(m, v)) - m.morph[v] - onParent(par, d))).toBeLessThan(0.01);
      }
      for (let k = GRID; k < m.morph.length; k++) expect(Number.isFinite(m.morph[k])).toBe(true);
    }
    expect(odd).toBeGreaterThan(1000);
  });

  it('morphRange: start < end; a child of a tile left whole is fully morphed (end is where it appears)', () => {
    const r = new Rng(12), m = v3();
    /** The tile's centre, as buildTile's. */
    const centre = (t: TileId): Vec3 => {
      const s = TILE_N * 2 ** t.depth;
      faceDir(m, t.face, -1 + 2 * (t.ix * TILE_N + TILE_N / 2) / s, -1 + 2 * (t.iy * TILE_N + TILE_N / 2) / s);
      const k = rawSurfaceRadius(p, m);
      return v3(m.x * k, m.y * k, m.z * k);
    };
    let checked = 0;
    for (let n = 0; n < 12; n++) {
      const c = pt(l.chains[n % l.chains.length].pts, 12), alt = r.range(30, 3000);
      const d = norm(v3(), v3(c.x + r.range(-1, 1) * 0.05, c.y + r.range(-1, 1) * 0.05, c.z + r.range(-1, 1) * 0.05));
      const cam = v3(d.x * (rawSurfaceRadius(p, d) + alt), d.y * (rawSurfaceRadius(p, d) + alt), d.z * (rawSurfaceRadius(p, d) + alt));
      for (const t of selectTiles(p, cam)) {
        if (t.depth > 0) {
          const [start, end] = morphRange(p, t);
          expect(start).toBeLessThan(end);
          expect(start).toBeGreaterThanOrEqual(MORPH_EXACT);
        }
        if (t.depth >= FINE || n % 3) continue;
        for (let k = 0; k < 4; k++) {
          const ch: TileId = { face: t.face, depth: t.depth + 1, ix: 2 * t.ix + (k & 1), iy: 2 * t.iy + (k >> 1) };
          expect(len(sub(v3(), centre(ch), cam))).toBeGreaterThanOrEqual(morphRange(p, ch)[1] - 1e-6);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });
});

describe('starts', () => {
  it('are in daylight, sin(sun elevation) 0.3..0.8; the valley start runs across the sun where a valley allows', () => {
    for (const seed of [1, 2, 3, 4]) {
      const s = startPlaces(layoutOf(makePlanet(seed)));
      for (const k of ['chain', 'valley', 'coast'] as const) {
        expect(sunUp(s[k].dir), `${seed} ${k}`).toBeGreaterThanOrEqual(0.3);
        expect(sunUp(s[k].dir), `${seed} ${k}`).toBeLessThanOrEqual(0.8);
      }
      expect(Math.abs(sunBearingCos(s.valley.dir, s.valley.heading)), `seed ${seed}`).toBeLessThanOrEqual(0.5);
    }
  });
});

describe.skipIf(!ENV.DOG_PERF)('sun and morph timing', () => {
  it('200 tiles near a chain: sun and morph add a mean <= 1.5 ms, worst cold tile <= 4 ms', () => {
    const d = startPlaces(l).chain.dir, cam = v3(d.x * (p.radius + 600), d.y * (p.radius + 600), d.z * (p.radius + 600));
    const ids = selectTiles(p, cam).filter(t => sunLevel(p, t.depth) >= 0)
      .sort((a, b) => b.depth - a.depth).slice(0, 200);
    expect(ids.length).toBeGreaterThanOrEqual(150);
    const f = makeSunField(p), dir = v3(), ms: number[] = [];
    for (const id of ids) {
      const level = sunLevel(p, id.depth), t = performance.now();
      for (let j = 0; j <= TILE_N; j++) for (let i = 0; i <= TILE_N; i++) {
        faceDir(dir, id.face, -1 + 2 * (id.ix * TILE_N + i) / (TILE_N * 2 ** id.depth), -1 + 2 * (id.iy * TILE_N + j) / (TILE_N * 2 ** id.depth));
        sunVisibility(f, dir, level);
      }
      ms.push(performance.now() - t);
    }
    const mean = ms.reduce((s, x) => s + x, 0) / ms.length;
    const w = ms.indexOf(Math.max(...ms));
    (globalThis as unknown as { process: { stderr: { write(s: string): void } } }).process.stderr.write(`sun per tile: mean ${mean.toFixed(2)} ms, worst ${ms[w].toFixed(2)} ms (tile ${w}, depth ${ids[w].depth}; ${ids.length} tiles), first five ${ms.slice(0, 5).map(x => x.toFixed(1)).join(' ')}\n`);
    expect(mean).toBeLessThanOrEqual(1.5);
    expect(Math.max(...ms)).toBeLessThanOrEqual(4);
  });
});
