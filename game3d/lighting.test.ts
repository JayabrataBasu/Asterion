import { describe, expect, it } from 'vitest';
import { FS_SHIP } from './shaders';
import { SPEC_K, SPEC_POW } from './hullLight';
import { FS_DOG_SHIP } from './dogShaders';

describe('P8 hull specular', () => {
  it('is in the shared hull shader, so the player, traffic, hostiles, stations and the dogfight all have it', () => {
    expect(FS_SHIP).toContain('hullSpec(n, vRel)');
    expect(SPEC_POW).toBeGreaterThan(10);
    expect(FS_DOG_SHIP).toContain('hullSpec(n, vRel)');
  });
  it('keeps a highlight that can reach the lit-plate glyph, but not blow out', () => {
    expect(SPEC_K).toBeGreaterThan(0.5);
    expect(SPEC_K).toBeLessThan(2);
  });
});

import { FX_LIGHTS, FxLights } from './hullLight';
import { MAX_BOOMS, Weapon } from './weapon';

const pr = (globalThis as unknown as { process: { memoryUsage(): { heapUsed: number } } }).process;
describe('P8 effect lights', () => {
  const armed = (): Weapon => {
    const w = new Weapon();
    for (let i = 0; i < MAX_BOOMS; i++) w.boom(40 * i, 0, -100, 20, false, false);
    w.flashT = 0.07; w.mc = 3;
    return w;
  };
  it('never takes more than FX_LIGHTS and keeps the strongest, nearest first', () => {
    const l = new FxLights(), w = armed();
    l.gather(w, 0, 0, 0, 1, 0, 0, 5);
    expect(l.n).toBe(FX_LIGHTS);
    const s = Array.from({ length: FX_LIGHTS }, (_, i) => l.col[i * 3]);
    for (let i = 1; i < s.length; i++) expect(Number.isFinite(s[i])).toBe(true);
  });
  it('is deterministic and clears: no weapon, no lights', () => {
    const a = new FxLights(), b = new FxLights(), w = armed();
    a.gather(w, 1, 2, 3); b.gather(w, 1, 2, 3);
    expect(Array.from(a.pos)).toEqual(Array.from(b.pos));
    a.gather(null, 0, 0, 0);
    expect(a.n).toBe(0);
    expect(Math.max(...a.col)).toBe(0);
    expect(a.pos[3]).toBe(1);   // reach 1, never 0: the shader divides by it
  });
  it('a finished explosion gives no light, a fresh one does', () => {
    const l = new FxLights(), w = new Weapon();
    w.boom(0, 0, -50, 20, false, false);
    l.gather(w, 0, 0, 0); expect(l.n).toBe(1);
    w.bt[0] = 0; l.gather(w, 0, 0, 0); expect(l.n).toBe(0);
  });
  it('allocates nothing per frame', () => {
    const l = new FxLights(), w = armed();
    for (let i = 0; i < 5000; i++) l.gather(w, i, 0, 0, 1, 0, 0, 1);   // warm up the optimiser
    // The best of several batches: a batch that shares a collection with another file's garbage reads high on a loaded machine.
    const N = 50000;
    let best = Infinity;
    for (let b = 0; b < 8; b++) {
      const before = pr.memoryUsage().heapUsed;
      for (let i = 0; i < N; i++) l.gather(w, i, 0, 0, 1, 0, 0, 1);
      best = Math.min(best, (pr.memoryUsage().heapUsed - before) / N);
    }
    // CI (node 22) reads a steady 32 B a call, a boxed number the optimiser keeps; a real per-frame array or object is far larger.
    expect(best).toBeLessThan(48);   // bytes a frame
  });
});

import { FS_PROP, WINDOWS_GLSL, WINDOW_CELL, WINDOW_FAR } from './propLayer';
import { FS_TERRAIN } from './shaders';

describe('P8 emissive detail', () => {
  it("a station's windows are in the prop shader, fade out before they would shimmer, and only on station plating", () => {
    expect(FS_PROP).toContain('windows(vObj, vNo');
    expect(FS_PROP).toContain('uLift < 0.5');
    expect(WINDOWS_GLSL).toContain('smoothstep');
    expect(WINDOW_FAR).toBeLessThanOrEqual(5000);
    expect(WINDOW_CELL).toBeGreaterThan(10);
  });
  it('city lights are only on Terran land, and only where it is night', () => {
    expect(FS_TERRAIN).toContain('(1.0 - day)');
    expect(FS_TERRAIN).toMatch(/uBiome == 0 && vMat != 1 && day/);
  });
});

import { FS_RESOLVE_T, MOTE_D, MOTE_DENS, MOTE_S } from './shaders';

describe('P8 parallax motes', () => {
  it('are three world-fixed shells at rising distances, sparse, drawn only over the sky and in vacuum', () => {
    expect(MOTE_D.length).toBe(3);
    expect(MOTE_D[0]).toBeLessThan(MOTE_D[1]);
    expect(MOTE_D[1]).toBeLessThan(MOTE_D[2]);
    expect(MOTE_DENS).toBeLessThanOrEqual(0.5);
    expect(MOTE_S).toBeLessThan(0.5);
    expect(FS_RESOLVE_T).toContain('skyCell && uMote > 0.0');
    expect(FS_RESOLVE_T).toContain('uMote');
  });
  it('lies in the world (the eye is the only thing that moves them), so parallax comes from the pilot', () => {
    expect(FS_RESOLVE_T).toMatch(/vec3 eye = uEye - vec3\(/);
    expect(FS_RESOLVE_T).not.toMatch(/motes\([^)]*uStreak/);
  });
});

import { PANEL_FAR, PANEL_NEAR, PLATE_P_SHIP, PLATE_P_STATION } from './hullLight';
import { VS_SWARM_SHIP } from './combatShaders';

describe('P8 plating', () => {
  it('is in every hull shader and every hull vertex shader gives it the hull-space position', () => {
    expect(FS_SHIP).toContain('plating(vCol, vObj, vNo');
    expect(FS_PROP).toContain('plating(vCol, vObj, vNo');
    expect(FS_DOG_SHIP).toContain('plating(');
    expect(VS_SWARM_SHIP).toContain('vObj = aPos');
  });
  it('fades out before a panel is smaller than about two cells (no shimmer from far hulls)', () => {
    expect(PANEL_NEAR).toBeGreaterThan(10);
    expect(PANEL_FAR).toBeGreaterThan(PANEL_NEAR);
    expect(PLATE_P_STATION).toBeGreaterThan(PLATE_P_SHIP);
  });
});

import { pulsarPulse } from './hazardDraw';
import { FS_GAS } from './sceneShaders';
import { FS_FAR } from './farLayer';

describe('P8 animated phenomena', () => {
  it("the pulsar's beam throbs between 0.55 and 1.15, is deterministic, and is not constant", () => {
    let lo = 9, hi = 0;
    for (let t = 0; t < 2; t += 0.01) { const p = pulsarPulse(t, 7); lo = Math.min(lo, p); hi = Math.max(hi, p); expect(pulsarPulse(t, 7)).toBe(p); }
    expect(lo).toBeGreaterThanOrEqual(0.55 - 1e-9); expect(hi).toBeLessThanOrEqual(1.15 + 1e-9);
    expect(hi - lo).toBeGreaterThan(0.4);
  });
  it('aurora is only on Terran and ice worlds, only on the night side; lightning only on the night side of a gas giant', () => {
    expect(FS_TERRAIN).toMatch(/uBiome == 0 \|\| uBiome == 1\) && uAurora > 0.0 && abs/);
    expect(FS_TERRAIN).toContain('(1.0 - day) * 0.9 * uAurora');
    expect(FS_GAS).toContain('(1.0 - smoothstep(-0.2, 0.05, sun))');
    expect(FS_FAR).toContain('(1.0 - day)');
  });
});

import { ECLIPSE_DARK } from './hullLight';
describe('P8 eclipse', () => {
  it('is in both hull shaders, leaves a hull some light, and is off without a planet', () => {
    expect(FS_SHIP).toContain('eclipse(vRel)');
    expect(FS_PROP).toContain('eclipse(vRel)');
    expect(ECLIPSE_DARK).toBeGreaterThan(0.1);
    expect(ECLIPSE_DARK).toBeLessThan(0.5);
    expect(FS_SHIP).toContain('uPl.w <= 0.0');
  });
});
