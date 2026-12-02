import { describe, expect, it } from 'vitest';
import { AIR_BODIES, AIR_STYLE, BODY_AIR, FAR_LOOK, GAS_MAT, airOf, putAir } from './bodyLook';
import { TMAT } from './terrain/look';
import { FS_RESOLVE_T } from './shaders';
import { FS_GAS } from './sceneShaders';
import { FS_FAR } from './farLayer';
import { makeSystem } from './system';

describe('one look for a body near and far', () => {
  const sys = makeSystem();
  it('gives every land body land air and the gas giant gas air, from the same table near and far', () => {
    for (const [i, b] of sys.bodies.entries()) {
      const p = sys.world(i).planet, air = airOf(p, b.kind);
      if (!(p.atmo > 0)) { expect(air).toBeNull(); continue; }
      expect(air).toBe(BODY_AIR[b.kind]);
      expect(air!.style).toBe(b.kind === 'gas' ? AIR_STYLE.gas : AIR_STYLE.land);
    }
    expect(sys.bodies.length).toBeLessThanOrEqual(AIR_BODIES);
  });
  it('keeps the land air colours the terrain resolve had', () => {
    expect(BODY_AIR.terran.zen).toEqual([0.12, 0.30, 0.80]);
    expect(BODY_AIR.terran.hor).toEqual([0.62, 0.76, 1.0]);
    expect(BODY_AIR.terran.haze).toEqual([0.60, 0.70, 0.88]);
    expect(BODY_AIR.gas.zen).toEqual([0.92, 0.66, 0.42]);
  });
  it('fills a slot without touching the others', () => {
    const e = new Float32Array(AIR_BODIES * 4), a = new Float32Array(AIR_BODIES * 4);
    const z = new Float32Array(AIR_BODIES * 3), h = new Float32Array(AIR_BODIES * 3), f = new Float32Array(AIR_BODIES * 3);
    const p = sys.world(0).planet;
    putAir(2, 1, 2, 3, p, BODY_AIR.terran, 0, e, a, z, h, f);
    expect([...e.slice(8, 12)]).toEqual([1, 2, 3, Math.fround(p.radius)]);
    expect(a[9]).toBe(AIR_STYLE.land); expect(a[8]).toBeCloseTo(p.atmo, 3);
    expect([...z.slice(6, 9)].map(x => +x.toFixed(2))).toEqual([0.12, 0.3, 0.8]);
    expect(e.slice(0, 8).every(x => x === 0)).toBe(true);
  });
  it('gives the gas giant materials of its own, apart from the terrain\'s, in its decks and its far marker', () => {
    const terrain = Object.values(TMAT);
    for (const m of Object.values(GAS_MAT)) expect(terrain).not.toContain(m);
    expect(FAR_LOOK.gas.mat).toBe(GAS_MAT.zone);
    for (const t of [FS_GAS, FS_FAR]) { expect(t).toContain(GAS_MAT.zone.toFixed(1)); expect(t).toContain(GAS_MAT.belt.toFixed(1)); }
    expect(FS_RESOLVE_T).toContain('mcount[8] + mcount[9]');
  });
  it('draws air and the ring in the resolve for every body of the list, the active one only the first', () => {
    expect(FS_RESOLVE_T).toContain(`#define NB ${AIR_BODIES}`);
    expect(FS_RESOLVE_T).toContain('for (int i = 0; i < uBN; i++)');
    expect(FS_RESOLVE_T).not.toContain('scatterSky(uEye');
    expect(FS_RESOLVE_T).toContain('if (uRingOn == 1) overRing(');
  });
});

describe('a rogue planet\'s light (D7)', () => {
  it('L = L0 + uSunD is ROGUE_LIGHT long, pointing away from the camera; its air is dark', async () => {
    const { darkSunD, ROGUE_LIGHT, DARK_AIR, airOf: air } = await import('./bodyLook');
    const { SUN } = await import('./terrain/sun');
    const { makePlanet } = await import('./planet');
    const o = darkSunD(0, 0, -50_000, new Float32Array(3)), L = [SUN[0] + o[0], SUN[1] + o[1], SUN[2] + o[2]];
    expect(L[0]).toBeCloseTo(0, 6); expect(L[1]).toBeCloseTo(0, 6); expect(L[2]).toBeCloseTo(-ROGUE_LIGHT, 6);
    const p = makePlanet(5, 50, 'ice'); p.dark = true;
    expect(air(p, 'ice')).toBe(DARK_AIR);
    expect(Math.max(...DARK_AIR.zen, ...DARK_AIR.hor, ...DARK_AIR.haze)).toBeLessThan(0.1);
  });
});
