import { describe, expect, it } from 'vitest';
import { CHARSET } from '../../../src/gfx/atlas';
import { Rng } from '../../../src/core/util';
import { RESERVED } from '../dogCells';
import { type Vec3, add, len, norm, scale, sub, v3 } from '../math';
import { layoutOf, makePlanet, rawSurfaceRadius, surfaceRadius } from '../planet';
import { FS_RESOLVE_T, GLYPHS3 } from '../shaders';
import { MORPH_EXACT, TILE_N, type TileId, type TileMesh, buildTile, faceDir, finestDepth, morphRange, selectTiles, splitReach, tileKey } from '../tiles';
import { startPlaces } from './layout';
import { AO_K, AO_STEP, FAMILIES, INK, SKY_TOP, TIER_FOG, familyChars, morphK, reliefGain, skyAir } from './look';

describe('reliefGain', () => {
  it('is 1.5 below 150 up, 6 above 1200, and never falls with height', () => {
    expect(reliefGain(0)).toBe(1.5);
    expect(reliefGain(150)).toBe(1.5);
    expect(reliefGain(1200)).toBe(6);
    expect(reliefGain(20000)).toBe(6);
    let last = 0;
    for (let a = 0; a <= 2000; a += 5) { expect(reliefGain(a)).toBeGreaterThanOrEqual(last); last = reliefGain(a); }
  });
});

describe('the sky\'s air', () => {
  /** Sky density straight up from height h0 (atmosphere heights): 1 - exp(-14 x sunlit optical depth), all lit. */
  const zenith = (h0: number): number => {
    let opt = 0;
    for (let h = h0; h < SKY_TOP; h += 0.001) opt += skyAir(h) * 0.001 / 2.5;
    return 1 - Math.exp(-14 * opt);
  };
  it('thins with height, is the old air near the ground plus under 10%, and is gone at SKY_TOP', () => {
    let last = Infinity;
    for (let h = 0; h <= SKY_TOP; h += 0.05) { expect(skyAir(h)).toBeLessThanOrEqual(last + 1e-12); last = skyAir(h); }
    expect(skyAir(0)).toBeLessThan(1.1);
    expect(skyAir(SKY_TOP)).toBe(0);
  });
  it('keeps a blue sky overhead well above the peaks (650 up) and fades it out smoothly by about 2,500 up', () => {
    const at = (units: number): number => zenith(units / makePlanet(1).atmo);
    expect(at(650)).toBeGreaterThan(0.3);
    expect(at(1500)).toBeGreaterThan(0.08);
    expect(at(2500)).toBeLessThan(0.03);
    for (let u = 0; u < 3000; u += 250) expect(at(u + 250)).toBeLessThan(at(u));
  });
});

describe('character families', () => {
  it('have five characters a band, printable ASCII in the atlas, no edge characters, no dogfight marks', () => {
    for (const [name, f] of Object.entries(FAMILIES)) {
      for (const s of [f.near, f.far]) {
        expect([...s].length, name).toBe(5);
        for (const c of s) {
          expect(c.charCodeAt(0) > 32 && c.charCodeAt(0) < 127, `${name} ${c}`).toBe(true);
          expect(CHARSET.includes(c), c).toBe(true);
          expect('-/|\\'.includes(c), `${name} uses edge ${c}`).toBe(false);
          expect(RESERVED.includes(c), `${name} uses mark ${c}`).toBe(false);
        }
      }
    }
  });
  it('run sparse to dense by a fixed ink order, and the far family is never denser than the near one', () => {
    for (const [name, f] of Object.entries(FAMILIES)) {
      for (const s of [f.near, f.far]) {
        const ink = [...s].map(c => INK.indexOf(c));
        expect(ink.every(i => i >= 0), name).toBe(true);
        for (let i = 1; i < 5; i++) expect(ink[i], `${name} ${s}`).toBeGreaterThanOrEqual(ink[i - 1]);
      }
      for (let b = 0; b < 5; b++) expect(INK.indexOf(f.far[b])).toBeLessThanOrEqual(INK.indexOf(f.near[b]));
    }
  });
  it('each have a slot in the resolve glyph table, which uG holds', () => {
    for (const c of familyChars()) expect(GLYPHS3.includes(c), c).toBe(true);
    expect(GLYPHS3.length).toBeLessThanOrEqual(32);
    expect(FS_RESOLVE_T).toContain('uniform float uG[32];');
    expect(TIER_FOG[0]).toBeLessThan(TIER_FOG[1]);
  });
  it('slope characters: the resolve picks - / | \\ (gullies) and = (strata) by uG slot 0..3 and 5', () => {
    expect([0, 1, 2, 3, 5].map(i => GLYPHS3[i]).join('')).toBe('-/|\\=');
    expect(FS_RESOLVE_T).toContain('glyph = uG[s]; oState.a = float(s + 1) / 255.0;');
  });
  it('crevice darkening leaves at least 45% of a cell\'s colour, and reaches the shader', () => {
    expect(AO_K).toBeGreaterThan(0); expect(AO_K).toBeLessThanOrEqual(0.55);
    expect(AO_STEP).toBeGreaterThan(0); expect(AO_STEP).toBeLessThan(0.5);
    expect(FS_RESOLVE_T).toContain(`const float AO_K = ${AO_K.toFixed(4)}`);
  });
  it('leave index 255 free for the explicit blank', () => {
    expect(CHARSET.length).toBeLessThan(255);
  });
});

describe('morph factor', () => {
  const p = makePlanet(1), mid = v3(), FIN = finestDepth(p);
  it('starts at MORPH_EXACT or later on every depth, so drawn equals hit around the ship', () => {
    for (let d = 1; d <= FIN; d++) {
      const [start, end] = morphRange(p, d);
      expect(start).toBeGreaterThanOrEqual(MORPH_EXACT);
      expect(end).toBeGreaterThan(start);
    }
  });
  it('is 0 for every drawn tile within MORPH_EXACT (650) of the camera, at 20 low poses near the starts', () => {
    const st = startPlaces(layoutOf(p)), rng = new Rng(7);
    let near = 0;
    for (let i = 0; i < 20; i++) {
      const base = [st.chain, st.valley, st.coast][i % 3].dir;
      const dir = norm(v3(), v3(base.x + (rng.next() - 0.5) * 0.03, base.y + (rng.next() - 0.5) * 0.03, base.z + (rng.next() - 0.5) * 0.03));
      const cam = add(v3(), p.center, scale(v3(), dir, surfaceRadius(p, dir) + 20 + rng.next() * 280));
      for (const t of selectTiles(p, cam)) {
        const n = 2 ** t.depth, c = (k: number): number => -1 + 2 * (k + 0.5) / n;
        faceDir(mid, t.face, c(t.ix), c(t.iy));
        scale(mid, mid, rawSurfaceRadius(p, mid)); add(mid, mid, p.center); // as buildTile's centre
        const d = len(sub(mid, mid, cam));
        if (d >= MORPH_EXACT) continue;
        near++;
        expect(morphK(morphRange(p, t.depth), d), `tile ${t.face}/${t.depth}/${t.ix}/${t.iy} at ${d.toFixed(0)}`).toBe(0);
      }
    }
    expect(near).toBeGreaterThan(20);
  });
  it('rises from 0 at the range start to 1 at its end', () => {
    expect(morphK([600, 900], 0)).toBe(0);
    expect(morphK([600, 900], 600)).toBe(0);
    expect(morphK([600, 900], 750)).toBeCloseTo(0.5, 6);
    expect(morphK([600, 900], 900)).toBe(1);
    expect(morphK([600, 900], 5000)).toBe(1);
  });
  it('leaves a parent whole (0 at its centre) at its own split distance, for the tiles held at 12 poses', () => {
    const l = layoutOf(p);
    let n = 0;
    for (let i = 0; i < 12; i++) {
      const c = l.chains[i % l.chains.length], k = Math.floor(c.level.length / 2);
      const dir = norm(v3(), v3(c.pts[3 * k], c.pts[3 * k + 1], c.pts[3 * k + 2]));
      const cam = add(v3(), p.center, scale(v3(), dir, surfaceRadius(p, dir) + [60, 300, 900][i % 3]));
      for (const t of selectTiles(p, cam)) {
        if (t.depth === 0) continue;
        const par: TileId = { face: t.face, depth: t.depth - 1, ix: t.ix >> 1, iy: t.iy >> 1 };
        if (par.depth === 0) continue;
        expect(morphK(morphRange(p, par.depth), splitReach(p, par)), `${par.face}/${par.depth}/${par.ix}/${par.iy}`).toBe(0);
        n++;
      }
    }
    expect(n).toBeGreaterThan(1000);
  });

  /** Drawn radius of a mesh vertex as VS_TERRAIN draws it from `cam`. */
  const drawn = (m: TileMesh, depth: number, k: number, cam: Vec3): { dir: Vec3; r: number; m: number; drop: number } => {
    const v = add(v3(), m.center, v3(m.pos[3 * k], m.pos[3 * k + 1], m.pos[3 * k + 2]));
    const K = morphK(morphRange(p, depth), len(sub(v3(), v, cam)));
    const q = sub(v3(), v, p.center), r = len(q);
    return { dir: scale(q, q, 1 / r), r: r - m.morph[k] * K, m: m.morph[k], drop: m.morph[k] * K };
  };
  it('draws a shared border at one height for neighbours of one depth, and within 1 unit across depths (99%)', () => {
    const l = layoutOf(p), ROW = TILE_N + 1, cache = new Map<number, TileMesh>();
    let same = 0, across = 0, off = 0, worst = 0;
    for (let i = 0; i < 6; i++) {
      const c = l.chains[(i * 3) % l.chains.length], k = Math.floor(c.level.length / 3);
      const dir = norm(v3(), v3(c.pts[3 * k], c.pts[3 * k + 1], c.pts[3 * k + 2]));
      const cam = add(v3(), p.center, scale(v3(), dir, surfaceRadius(p, dir) + [60, 300][i % 2]));
      const at = new Map<string, { d: number; r: number; m: number; drop: number }[]>(), edges: { d: number; ks: string[] }[] = [];
      for (const t of selectTiles(p, cam)) {
        if (t.depth < 3) continue;
        let m = cache.get(tileKey(t));
        if (!m) { m = buildTile(p, t); cache.set(tileKey(t), m); }
        const ks: string[][] = [[], [], [], []];
        for (let j = 0; j <= TILE_N; j++) for (let x = 0; x <= TILE_N; x++) {
          if (x > 0 && x < TILE_N && j > 0 && j < TILE_N) continue;
          const e = drawn(m, t.depth, j * ROW + x, cam);
          const key = `${e.dir.x.toFixed(7)},${e.dir.y.toFixed(7)},${e.dir.z.toFixed(7)}`;
          if (!at.has(key)) at.set(key, []);
          at.get(key)!.push({ d: t.depth, r: e.r, m: e.m, drop: e.drop });
          if (j === 0) ks[0][x] = key; if (j === TILE_N) ks[1][x] = key; if (x === 0) ks[2][j] = key; if (x === TILE_N) ks[3][j] = key;
        }
        for (const e of ks) edges.push({ d: t.depth, ks: e });
      }
      for (const list of at.values()) for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const step = Math.abs(list[a].r - list[b].r);
        if (list[a].d === list[b].d) { same++; expect(step).toBeLessThan(1e-3); } else { across++; if (step > 1) off++; worst = Math.max(worst, step); }
      }
      // a finer tile's own border points between the coarser neighbour's vertices
      for (const { d, ks } of edges) for (let x = 1; x < TILE_N; x += 2) {
        if (at.get(ks[x])!.length > 1) continue;
        const lo = at.get(ks[x - 1])!.find(e => e.d === d - 1), hi = at.get(ks[x + 1])!.find(e => e.d === d - 1);
        if (!lo || !hi) continue;
        const f = at.get(ks[x])![0], step = Math.abs(f.m - f.drop + (lo.drop + hi.drop) / 2);
        across++; if (step > 1) off++; worst = Math.max(worst, step);
      }
    }
    expect(same).toBeGreaterThan(5000);
    expect(across).toBeGreaterThan(1000);
    expect(off / across, `worst ${worst.toFixed(1)}`).toBeLessThan(0.01);
  }, 60000);
});
