/** Ice, desert and lava worlds (T9): their land, water and look, apart from each other and from the Terran worlds. */
import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/util';
import { BODY_AIR, FAR_LOOK } from './bodyLook';
import { makeDestWorld } from './gameDest';
import { addScaled, norm, v3 } from './math';
import { type Planet, Mat, groundWater, layoutOf, makePlanet, material, surfaceRadius, waterLevel } from './planet';
import { scatterCell, TREE } from './scatter';
import { BIOME_ID, FS_RESOLVE_T, FS_TERRAIN, GLYPHS3 } from './shaders';
import { RELIEF } from './terrain/layout';
import { BIOME_MATS, FAMILIES, TMAT } from './terrain/look';
import { DUNE_L, MAX_SLOPE, duneAt, mesaOf, reliefSlope } from './terrain/sample';
import { buildTile, finestDepth, selectTiles } from './tiles';

const DIRS = (() => {
  const r = new Rng(5), out = [];
  for (let i = 0; i < 600; i++) out.push(norm(v3(), v3(r.next() * 2 - 1, r.next() * 2 - 1, r.next() * 2 - 1)));
  return out;
})();
const world = (id: 'ice' | 'desert' | 'lava'): Planet => makeDestWorld(id).planet;
function shares(p: Planet): { water: number; below: number } {
  const g = { ground: 0, water: 0 };
  let water = 0, below = 0;
  for (const d of DIRS) {
    groundWater(p, d, g);
    if (material(p, d, g.ground, g.water) === Mat.Water) water++;
    if (g.ground < 0) below++;
  }
  return { water: water / DIRS.length, below: below / DIRS.length };
}

describe('relief rows', () => {
  it('Terran is today\'s: a third of land plus a seeded share, no terraces, no dunes, water', () => {
    expect(RELIEF.terran).toEqual({ share: 0.33, spread: 0.08, dry: false, mesa: 0, mesaStep: 1, dune: 0 });
    expect(reliefSlope(RELIEF.terran)).toBe(MAX_SLOPE);
    expect(layoutOf(makePlanet(1)).maxSlope).toBe(MAX_SLOPE);
  });
  it('mesas: monotonic heights, benches at every step and cliffs between, steepening by at most 1 + depth', () => {
    const { mesa, mesaStep } = RELIEF.desert;
    let last = -Infinity, flat = Infinity, steep = 0;
    for (let g = -300; g <= 520; g += 0.25) {
      const h = mesaOf(g, mesa, mesaStep), s = (mesaOf(g + 0.01, mesa, mesaStep) - h) / 0.01;
      expect(h).toBeGreaterThan(last); last = h;
      flat = Math.min(flat, s); steep = Math.max(steep, s);
    }
    expect(flat).toBeCloseTo(1 - mesa, 2);
    expect(steep).toBeCloseTo(1 + mesa, 2);
    expect(mesaOf(mesaStep * 3, mesa, mesaStep)).toBeCloseTo(mesaStep * 3, 9);
  });
  it('dunes: ridges 0..1 about DUNE_L apart', () => {
    let lo = 1, hi = 0;
    for (let i = 0; i < 400; i++) { const v = duneAt(4, DIRS[i].x, DIRS[i].y, DIRS[i].z); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(lo).toBeGreaterThanOrEqual(0); expect(hi).toBeLessThanOrEqual(1); expect(hi - lo).toBeGreaterThan(0.9);
    expect(DUNE_L).toBeGreaterThan(80);   // several finest cells a crest: the mesh shows them
  });
});

describe('the land and water of each kind', () => {
  it('each kind is a planet of its own biome, seed and relief row', () => {
    for (const id of ['ice', 'desert', 'lava'] as const) {
      const p = world(id);
      expect(p.biome).toBe(id);
      expect(layoutOf(p).relief).toBe(RELIEF[id]);
    }
  });
  it('the desert has no water anywhere: its sea floors are dry ground, drawn and hit at their height', () => {
    const p = world('desert');
    const { water, below } = shares(p);
    expect(water).toBe(0);
    expect(below).toBeGreaterThan(0.1);   // dry sea floors
    for (const d of DIRS.slice(0, 200)) {
      expect(waterLevel(p, d)).toBe(-Infinity);
      const g = groundWater(p, d, { ground: 0, water: 0 }).ground;
      expect(Math.abs(surfaceRadius(p, d) - (p.radius + g))).toBeLessThan(25);   // the mesh under it
    }
  });
  it('ice and lava keep their seas (frozen, molten), solid at their level; the desert is mostly land', () => {
    const terran = shares(makePlanet(1)).water;
    const ice = shares(world('ice')).water, lava = shares(world('lava')).water;
    expect(ice).toBeGreaterThan(0.25); expect(ice).toBeLessThan(terran);
    expect(lava).toBeGreaterThan(0.2); expect(lava).toBeLessThan(ice);
    for (const id of ['ice', 'lava'] as const) {
      const p = world(id), g = { ground: 0, water: 0 };
      for (const d of DIRS.slice(0, 200)) {
        groundWater(p, d, g);
        if (g.ground < g.water - 5 || g.ground < -5) expect(surfaceRadius(p, d)).toBeGreaterThan(p.radius + Math.max(0, g.water) - 2);
      }
    }
  });
  it('the desert keeps to its own slope bound: half a unit along the ground rises at most half of it', () => {
    const p = world('desert'), q = v3(), bound = layoutOf(p).maxSlope;
    expect(bound).toBeGreaterThan(MAX_SLOPE);
    let worst = 0;
    for (const d of DIRS) {
      norm(q, addScaled(q, d, norm(v3(), v3(d.y, -d.x, 0)), 0.5 / p.radius));
      const a = groundWater(p, d, { ground: 0, water: 0 }).ground, b = groundWater(p, q, { ground: 0, water: 0 }).ground;
      worst = Math.max(worst, Math.abs(a - b));
    }
    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThanOrEqual(0.5 * bound);
  });
  it('tiles of every kind build under 8 ms (the finest, round the valley start, mean of 12)', () => {
    for (const id of ['ice', 'desert', 'lava'] as const) {
      const p = world(id), fine = finestDepth(p);
      const cam = v3(0, p.radius + 200, 0);
      const ts = selectTiles(p, cam).filter(t => t.depth === fine).slice(0, 12);
      buildTile(p, ts[0]);
      const t0 = performance.now();
      for (const t of ts) buildTile(p, t);
      expect((performance.now() - t0) / ts.length).toBeLessThan(8);
    }
  });
  it('no trees grow on ice, desert or lava', () => {
    for (const id of ['ice', 'desert', 'lava'] as const) {
      const p = world(id), n = Math.round(Math.PI / 2 * p.radius / 24);
      let trees = 0;
      for (let i = 0; i < 3000; i++) if (scatterCell(p, i % 6, n, (i * 37) % n, (i * 91) % n)?.kind === TREE) trees++;
      expect(trees).toBe(0);
    }
  });
});

describe('the look of each kind', () => {
  it('has a biome id in the terrain program, Terran 0, and the resolve knows every material', () => {
    expect(BIOME_ID).toEqual({ terran: 0, ice: 1, desert: 2, lava: 3 });
    expect(FS_TERRAIN).toContain('uniform int uBiome;');
    for (const m of Object.values(TMAT)) expect(m).toBeLessThan(16);
    expect(FS_RESOLVE_T).toContain('int mcount[16]');
  });
  it('gives each kind materials of its own, with families no other kind uses', () => {
    const used = new Set<string>();
    for (const id of ['ice', 'desert', 'lava'] as const) {
      expect(BIOME_MATS[id].length).toBeGreaterThan(0);
      for (const m of BIOME_MATS[id]) {
        const fam = Object.entries(TMAT).find(([, v]) => v === m)![0] as keyof typeof FAMILIES;
        const chars = FAMILIES[fam].near;
        expect(used.has(chars), `${id} ${fam}`).toBe(false);
        used.add(chars);
        for (const c of chars) expect(GLYPHS3).toContain(c);
      }
    }
    expect(GLYPHS3.length).toBeLessThanOrEqual(32);
  });
  it('gives each kind its own air and far colour', () => {
    const keys = ['terran', 'ice', 'desert', 'lava'] as const;
    for (const a of keys) for (const b of keys) {
      if (a >= b) continue;
      expect(BODY_AIR[a].haze, `${a} ${b}`).not.toEqual(BODY_AIR[b].haze);
      expect(FAR_LOOK[a].col, `${a} ${b}`).not.toEqual(FAR_LOOK[b].col);
    }
  });
});
