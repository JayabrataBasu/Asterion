import { describe, expect, it } from 'vitest';
import { NEBULA_TYPES, nebulaSpec } from './nebula';
import { NEBULA_GLSL } from './nebulaShaders';
import { FS_RESOLVE, FS_RESOLVE_T, FS_SKY_BAKE, SKY_CHARS } from './shaders';
import { FS_RESOLVE_RING } from './sceneShaders';

describe('P6 nebulae', () => {
  it('are deterministic by sky seed', () => {
    for (const s of [1, 2, 77, 123456]) expect(nebulaSpec(s)).toEqual(nebulaSpec(s));
  });
  it('vary across seeds: every type, palettes, places', () => {
    const specs = Array.from({ length: 400 }, (_, i) => nebulaSpec(i + 1));
    expect(new Set(specs.map(s => s.type)).size).toBe(NEBULA_TYPES.length);
    expect(new Set(specs.map(s => s.palette)).size).toBeGreaterThanOrEqual(7);
    expect(new Set(specs.map(s => s.c.map(x => x.toFixed(2)).join())).size).toBeGreaterThan(380);
    for (const s of specs) {
      expect(Math.hypot(...s.c)).toBeCloseTo(1, 5);
      expect(Math.hypot(...s.u)).toBeCloseTo(1, 5);
      expect(s.c[0] * s.u[0] + s.c[1] * s.u[1] + s.c[2] * s.u[2]).toBeCloseTo(0, 5);
      expect(s.type).toBe(NEBULA_TYPES[s.typeId]);
    }
  });
  it('has the Hand of God rarely (a few percent) with the X-ray palette mostly', () => {
    const specs = Array.from({ length: 2000 }, (_, i) => nebulaSpec(i + 1)), hands = specs.filter(s => s.type === 'hand');
    expect(hands.length / specs.length).toBeGreaterThan(0.02); expect(hands.length / specs.length).toBeLessThan(0.07);
    expect(hands.filter(s => s.palette === 6).length).toBeGreaterThan(hands.length * 0.6);
    expect(hands.every(s => s.palette >= 6)).toBe(true);
  });
  it('reflection nebulae are blue', () => {
    for (let i = 1; i < 200; i++) { const s = nebulaSpec(i); if (s.type === 'reflection') expect(s.palette).toBe(3); }
  });
  it('is baked once, never per frame, and never draws heavy glyphs behind the action', () => {
    expect(FS_SKY_BAKE).toContain(NEBULA_GLSL);
    for (const t of [FS_RESOLVE, FS_RESOLVE_T, FS_RESOLVE_RING]) {
      expect(t).not.toContain('nebula(');   // the resolve only reads the cube map
      expect(t).toContain('light marks only (P1)');
      expect(t).toContain('br *= kk.b * kk.b;');   // dark clouds hide the stars behind them
    }
    for (const ch of SKY_CHARS.slice(1)) expect(['≡', '@']).toContain(ch);   // the ramp itself is unchanged; the class function emits only . : ~ ; marks
    expect(FS_RESOLVE).toContain('return fc == 3 ? G_SEMI : fc == 2 ? G_COLON : G_VEIL;');
  });
});
