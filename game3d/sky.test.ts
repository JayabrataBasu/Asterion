import { describe, expect, it } from 'vitest';
import { RESERVED } from './dogCells';
import { FS_RESOLVE_RING } from './sceneShaders';
import { FS_ASCII3, FS_RESOLVE, FS_RESOLVE_T, GLYPHS3, SKY_CHARS } from './shaders';
import { HULL_G } from './render';

describe('the 2D game\'s sky', () => {
  it('draws nebulae in characters of their own, none of them a dogfight mark', () => {
    for (const ch of SKY_CHARS) {
      const i = GLYPHS3.indexOf(ch);
      expect(i, ch).toBeGreaterThanOrEqual(0);
      expect(i, ch).toBeLessThan(32);   // uG[32]
      expect(RESERVED.includes(ch), ch).toBe(false);
    }
    expect(new Set(GLYPHS3).size).toBe(GLYPHS3.length);
  });
  it('looks at no more than 5 x 5 star candidates a cell, and draws no star shapes or arms in the dogfight', () => {
    expect(FS_RESOLVE).toContain('ivec2(-2)');
    expect(FS_RESOLVE).toContain('ivec2(2)');
    // in a dogfight frame (uFight 1) every world's resolve: no * star shape, no arms, nebulae dimmed without knots or rims
    for (const t of [FS_RESOLVE, FS_RESOLVE_T, FS_RESOLVE_RING]) {
      expect(t).toContain('uniform float uFight;');
      expect(t).toContain('sl < 0.9 || uFight > 0.5 ? G_SEMI : G_STAR');
      expect(t).toContain('if (uFight > 0.5) armG = 0.0;');
      expect(t).toContain('s.rgb * NEB_K * (1.0 - FIGHT_DIM * uFight)');
      expect(t).toContain('skyFeat = uFight > 0.5 ? 0.0 :');
    }
  });
});

describe('P4 hierarchy', () => {
  it('keeps the sky quiet: fewer stars in three classes, nebulae at 70%', () => {
    for (const t of [FS_RESOLVE, FS_RESOLVE_T, FS_RESOLVE_RING]) {
      expect(t).toContain('const float STAR_KEEP = 0.7;');
      expect(t).toContain('const float NEB_K = 0.7;');
      expect(t).toContain('b < 0.66 ?');   // P11: about 66% faint, 30% medium, the rest bright
    }
  });
  it('gives a hull material families in the ascii pass (# % = : o) and a rim light on its strokes', () => {
    expect(FS_ASCII3).toContain('uniform int uHG[5]');
    expect(FS_ASCII3).toContain('g = uHG[4]');
    expect(FS_ASCII3).toContain('uHG[3]');
    expect(Array.from(HULL_G)).toHaveLength(5);
    expect(new Set(HULL_G).size).toBe(5);
    for (const i of HULL_G) expect(i).toBeGreaterThan(0);
  });
});
