import { describe, expect, it } from 'vitest';
import { CHARSET } from '../../../src/gfx/atlas';
import { Rng } from '../../../src/core/util';
import { RESERVED } from '../dogCells';
import { add, len, norm, scale, sub, v3 } from '../math';
import { layoutOf, makePlanet, rawSurfaceRadius, surfaceRadius } from '../planet';
import { FS_RESOLVE_T, GLYPHS3 } from '../shaders';
import { MORPH_EXACT, faceDir, morphRange, selectTiles } from '../tiles';
import { startPlaces } from './layout';
import { FAMILIES, INK, TIER_FOG, familyChars, morphK, reliefGain } from './look';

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
  it('leave index 255 free for the explicit blank', () => {
    expect(CHARSET.length).toBeLessThan(255);
  });
});

describe('morph factor', () => {
  const p = makePlanet(1), mid = v3();
  it('is 0 for every drawn tile within MORPH_EXACT (600) of the camera, at 20 low poses near the starts', () => {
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
        expect(morphK(morphRange(p, t), d), `tile ${t.face}/${t.depth}/${t.ix}/${t.iy} at ${d.toFixed(0)}`).toBe(0);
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
});
