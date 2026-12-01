/** Terran worlds stay identical while ice, desert and lava get looks of their own (T9): the home and ringed planets'
 *  heights, water, surface and tile meshes (positions, normals, materials with sun, morph) are pinned by hashes taken
 *  before the biomes were added. */
import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/util';
import { norm, v3 } from './math';
import { groundWater, layoutOf, makePlanet, material, surfaceRadius } from './planet';
import { startPlaces } from './terrain/layout';
import { buildTile, finestDepth, selectTiles, tileKey } from './tiles';
import { makeDestWorld } from './gameDest';

function fnv(h: number, x: number): number {
  return Math.imul(h ^ x, 16777619) >>> 0;
}
function hashNums(a: ArrayLike<number>, h = 2166136261): number {
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < a.length; i++) { f[0] = a[i]; h = fnv(h, u[0]); }
  return h;
}

function samples(seed: number): string {
  const p = makePlanet(seed), r = new Rng(77 + seed), g = { ground: 0, water: 0 }, out: number[] = [];
  for (let i = 0; i < 400; i++) {
    const d = norm(v3(), v3(r.next() * 2 - 1, r.next() * 2 - 1, r.next() * 2 - 1));
    groundWater(p, d, g);
    out.push(g.ground, g.water, surfaceRadius(p, d) - p.radius, material(p, d, g.ground, g.water));
  }
  return hashNums(out).toString(16);
}

/** Tiles: the six roots, the tiles wanted over the valley start at 300 up (every depth down to the finest). */
function tiles(seed: number): string {
  const p = makePlanet(seed), st = startPlaces(layoutOf(p)).valley;
  const cam = v3(st.dir.x * (p.radius + 300), st.dir.y * (p.radius + 300), st.dir.z * (p.radius + 300));
  const want = selectTiles(p, cam);
  const fine = finestDepth(p);
  const pick = want.filter(t => t.depth >= fine - 1).slice(0, 6);
  for (let face = 0; face < 6; face++) pick.push({ face, depth: 0, ix: 0, iy: 0 });
  pick.push(want.reduce((a, t) => (t.depth === 3 ? t : a), pick[0]));
  let h = hashNums([want.length, ...want.map(tileKey)]);
  for (const t of pick) {
    const m = buildTile(p, t);
    h = hashNums(m.pos, h); h = hashNums(m.nrm, h); h = hashNums(m.mat, h); h = hashNums(m.morph, h);
    h = hashNums([m.center.x, m.center.y, m.center.z], h);
  }
  return h.toString(16);
}

describe('Terran worlds stay as they were', () => {
  it('home: heights, water, surface and materials at 400 directions', () => {
    expect(samples(1)).toBe('cf70e44b');
  });
  it('ringed: heights, water, surface and materials at 400 directions', () => {
    expect(samples(2)).toBe('388122c9');
  });
  it('home: tile meshes round the valley start and the roots', () => {
    expect(tiles(1)).toBe('e147521a');
  });
  it('ringed: tile meshes round the valley start and the roots', () => {
    expect(tiles(2)).toBe('9d37c617');
  });
  it('home and ringed planets carry no biome', () => {
    expect(makeDestWorld('home').planet).toEqual(makePlanet(1));
    expect(makeDestWorld('ringed').planet).toEqual(makePlanet(2));
    expect('biome' in makeDestWorld('home').planet).toBe(false);
  });
});
