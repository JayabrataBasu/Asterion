import { describe, expect, it } from 'vitest';
import { RESERVED } from './dogCells';
import { FS_RESOLVE_DOG } from './dogShaders';
import { FS_RESOLVE, GLYPHS3, SKY_CHARS } from './shaders';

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
    expect(FS_RESOLVE_DOG).not.toContain('else if (armG > 0.0');
    expect(FS_RESOLVE_DOG).toContain('s.rgb * 0.35');
    expect(FS_RESOLVE_DOG).toContain('skyFeat = 0.0;');
  });
});
