import { describe, expect, it } from 'vitest';
import { RESERVED } from './dogCells';
import { FS_RESOLVE_GAS, FS_RESOLVE_RING } from './sceneShaders';
import { FS_RESOLVE, FS_RESOLVE_T, GLYPHS3, SKY_CHARS } from './shaders';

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
    for (const t of [FS_RESOLVE, FS_RESOLVE_T, FS_RESOLVE_RING, FS_RESOLVE_GAS]) {
      expect(t).toContain('uniform float uFight;');
      expect(t).toContain('sl < 0.9 || uFight > 0.5 ? G_SEMI : G_STAR');
      expect(t).toContain('if (uFight > 0.5) armG = 0.0;');
      expect(t).toContain('s.rgb * (1.0 - FIGHT_DIM * uFight)');
      expect(t).toContain('skyFeat = uFight > 0.5 ? 0.0 :');
    }
  });
});
