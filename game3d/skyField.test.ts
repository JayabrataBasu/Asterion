import { describe, expect, it } from 'vitest';
import { FEATURE_W, MAX_BIG, MAX_CLU, SKY_FEATURES, SKY_MOODS, skySpec } from './skyField';
import { FS_RESOLVE, FS_RESOLVE_T, FS_SKY_BAKE, SKY_CHARS, skyBakeFor } from './shaders';
import { FS_RESOLVE_RING } from './sceneShaders';
import { SKY_GLSL } from './skyShaders';

const N = 1500;
const specs = (star: number) => Array.from({ length: N }, (_, i) => skySpec(i + 1, star));
const len = (v: number[]) => Math.hypot(...v), dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('P9 sky field: the backdrop of a system', () => {
  it('is deterministic by sky seed and star type', () => {
    for (const s of [1, 2, 77, 123456]) for (const st of [0, 3]) expect(skySpec(s, st)).toEqual(skySpec(s, st));
  });
  it('varies across seeds: every mood, every feature, every Milky Way pole', () => {
    const all = specs(0);
    expect(new Set(all.map(s => s.mood)).size).toBe(SKY_MOODS.length);
    expect(new Set(all.map(s => s.feature)).size).toBe(SKY_FEATURES.length);
    expect(new Set(all.map(s => s.galN.map(x => x.toFixed(2)).join())).size).toBeGreaterThan(N * 0.95);
    expect(new Set(all.map(s => s.big.length)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(all.filter(s => s.big.length).map(s => s.big[0].kind)).size).toBe(4);
  });
  it('gives a huge feature to about one system in seven, a black hole to a few percent', () => {
    const all = specs(0), share = (f: string) => all.filter(s => s.feature === f).length / N;
    expect(1 - share('none')).toBeGreaterThan(0.09);
    expect(1 - share('none')).toBeLessThan(0.2);
    expect(share('blackhole')).toBeGreaterThan(0.008);
    expect(share('blackhole')).toBeLessThan(0.045);
    expect(FEATURE_W.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });
  it('picks the mood by the star: red dwarfs and orange giants hazier, blue giants more clustered', () => {
    const share = (star: number, m: string) => specs(star).filter(s => s.mood === m).length / N;
    expect(share(1, 'haze')).toBeGreaterThan(share(2, 'haze') + 0.15);
    expect(share(4, 'haze')).toBeGreaterThan(share(0, 'haze') + 0.1);
    expect(share(2, 'cluster')).toBeGreaterThan(share(1, 'cluster') + 0.15);
  });
  it('keeps its geometry sane: unit directions, a perpendicular Milky Way, counts within the bake\'s arrays', () => {
    for (const s of specs(2)) {
      expect(len(s.galN)).toBeCloseTo(1, 5); expect(len(s.galC)).toBeCloseTo(1, 5); expect(dot(s.galN, s.galC)).toBeCloseTo(0, 5);
      expect(len(s.fDir)).toBeCloseTo(1, 5); expect(len(s.fLight)).toBeCloseTo(1, 5);
      expect(s.big.length).toBeLessThanOrEqual(MAX_BIG); expect(s.clusters.length).toBeLessThanOrEqual(MAX_CLU);
      for (const g of s.big) { expect(len(g.dir)).toBeCloseTo(1, 5); expect(g.size).toBeGreaterThan(0.05); expect(g.size).toBeLessThan(0.14); }
      for (const c of s.clusters) expect(len(c.dir)).toBeCloseTo(1, 5);
      expect(s.starDens).toBeGreaterThan(0); expect(s.light).toBeGreaterThan(0.5); expect(s.light).toBeLessThanOrEqual(1);
      if (s.feature !== 'none') expect(s.fSize).toBeGreaterThan(0.015);
      expect(s.featureId).toBe(SKY_FEATURES.indexOf(s.feature));
    }
  });
  it('a void sky is dim and sparse, a cluster sky has clusters', () => {
    const all = specs(0), voids = all.filter(s => s.mood === 'void'), clus = all.filter(s => s.mood === 'cluster');
    expect(voids.length).toBeGreaterThan(50);
    for (const s of voids) { expect(s.starDens).toBeLessThan(0.5); expect(s.band).toBeLessThan(0.4); expect(s.clusters.length).toBe(0); }
    for (const s of clus) expect(s.clusters.length).toBeGreaterThanOrEqual(3);
  });
  it('the huge feature does not depend on the star, so a jump can warm the right program from the seed alone', () => {
    for (let s = 1; s < 300; s++) expect(skySpec(s, 0).featureId).toBe(skySpec(s, 3).featureId);
  });
});

describe('P9 sky bake: light only, behind the action', () => {
  it('draws the backdrop in the bake and a program per feature (the other branches are dead code)', () => {
    for (const f of [0, 3, 5]) expect(skyBakeFor(1, f)).toContain(`#define SKY_FT ${f}`);
    for (const t of ['galaxies(d, gk)', 'milkyWay(d, rift, prof)', 'feature(dF, focc, ff)', 'lensBG(d)']) expect(FS_SKY_BAKE).toContain(t);
    for (const fn of ['vec3 galaxy(', 'vec3 galaxies(', 'vec3 milkyWay(', 'vec3 feature(', 'vec3 lensBG(']) expect(SKY_GLSL).toContain(fn);
  });
  it('has the bake write only light, scaled down (NEB_K) in the resolve; the stars it hides and the density it sets travel in the star texture', () => {
    expect(FS_SKY_BAKE).toContain('res *= uSkyS.z;');
    expect(FS_SKY_BAKE).toContain('o = vec4(res * 0.5, feat * 0.5 + 0.5);');
    expect(FS_SKY_BAKE).toContain('clamp(sdn / 1.5, 0.0, 1.0)');
    for (const t of [FS_RESOLVE, FS_RESOLVE_T, FS_RESOLVE_RING]) {
      expect(t).toContain('const float NEB_K = 0.7;');
      expect(t).toContain('kk.a * 1.5');   // the star density from the bake, not a fixed galaxy
      expect(t).not.toContain('galBand');
    }
  });
  it('turns it into light marks only (. ~ ≈ : ;), no # % = @ & inside the backdrop', () => {
    const t = FS_RESOLVE, a = t.indexOf('float nebGlyph('), b = t.indexOf('float skyGlow;');
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a);
    const body = t.slice(a, b);
    for (const heavy of ['G_HASH', 'G_PCT', 'G_AMP', 'G_RIM', 'G_KNOT', 'G_EQ', 'G_BAR', 'G_STAR']) expect(body, heavy).not.toContain(heavy);
    expect(SKY_CHARS.filter(c => '#%='.includes(c))).toEqual([]);
  });
});
