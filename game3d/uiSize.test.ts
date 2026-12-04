import { describe, expect, it } from 'vitest';
import { DEFAULT_UI, UI_LEVELS, fontPx, levelFor, parseUi, shrunkNote, stepsFrom, uiCell, uiGrid } from './uiSize';

describe('UI SIZE', () => {
  it('reads values, and an old or odd one is Large', () => {
    expect(parseUi('normal')).toBe('normal'); expect(parseUi('xl')).toBe('xl'); expect(parseUi('LARGE')).toBe('large');
    for (const v of [undefined, null, '', '2', 'huge', 'undefined']) expect(parseUi(v)).toBe('large');
    expect(DEFAULT_UI).toBe('large');
  });
  it('cells are twice as tall as wide and grow with the level', () => {
    for (const cw of [6, 8, 10]) {
      let last = 0;
      for (const l of UI_LEVELS) { const c = uiCell(cw, l); expect(c.ch).toBe(2 * c.cw); expect(c.cw).toBeGreaterThanOrEqual(last); expect(c.cw).toBeGreaterThanOrEqual(cw); last = c.cw; }
    }
    expect(uiCell(8, 'normal').cw).toBe(8); expect(uiCell(8, 'large').cw).toBe(12); expect(uiCell(8, 'xl').cw).toBe(16);
  });
  it('the smallest text is the font of one cell: at least 14 px at Large at 1280x720 and 1920x1080', () => {
    const px = (cw: number, l: 'normal' | 'large' | 'xl') => fontPx(uiCell(cw, l).ch);
    expect([px(8, 'normal'), px(8, 'large'), px(8, 'xl')]).toEqual([12, 19, 25]);
    for (const [W, H] of [[1280, 720], [1920, 1080]]) {
      const cw = H >= 1300 ? 10 : 8;   // render.ts: the scene's cell at 1x
      expect(W).toBeGreaterThan(0);
      expect(px(cw, 'large')).toBeGreaterThanOrEqual(14);
    }
  });
  it('grids at the two screens', () => {
    expect(uiGrid(1280, 720, 8, 'normal')).toMatchObject({ cols: 160, rows: 45 });
    expect(uiGrid(1280, 720, 8, 'large')).toMatchObject({ cols: 106, rows: 30 });
    expect(uiGrid(1280, 720, 8, 'xl')).toMatchObject({ cols: 80, rows: 22 });
    expect(uiGrid(1920, 1080, 8, 'large')).toMatchObject({ cols: 160, rows: 45 });
    expect(uiGrid(1920, 1080, 8, 'xl')).toMatchObject({ cols: 120, rows: 33 });
  });
  it('shrinks one step at a time to what fits, and says so', () => {
    expect(levelFor('xl', 1920, 1080, 8, { cols: 100, rows: 30 })).toBe('xl');
    expect(levelFor('xl', 1280, 720, 8, { cols: 76, rows: 26 })).toBe('large');   // xl is 80 x 22
    expect(levelFor('large', 800, 400, 8, { cols: 76, rows: 26 })).toBe('normal');
    expect(levelFor('normal', 300, 200, 8, { cols: 76, rows: 26 })).toBe('normal');
    expect(stepsFrom('xl')).toEqual(['xl', 'large', 'normal']);
    expect(shrunkNote('xl', 'large')).toMatch(/EXTRA LARGE.*LARGE/);
  });
});
