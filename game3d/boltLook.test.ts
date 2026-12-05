import { describe, expect, it } from 'vitest';
import { BOLT_K, FLASH_LIFE, FOE_LOOK, MARK_KILL_RGB, PULSE_LOOK, paintHitMarker, paintMuzzleFlash, sparkBright, sparkGlyph, sparkRgb, tracerGlyph, trailGlyph } from './boltLook';
import { CellCanvas, Pri, Role } from './dogCells';
import { GUN } from './weapon';

describe('the shared bolt look', () => {
  it('the tracer alternates full and shaded blocks and the trail stars and dots', () => {
    expect([0, 1, 2, 3].map(tracerGlyph).join('')).toBe('█▓█▓');
    expect([0, 1, 2, 3].map(trailGlyph).join('')).toBe('*·*·');
    expect(BOLT_K.tracer0).toBeGreaterThan(BOLT_K.tracer1);
    expect(BOLT_K.trail0).toBeGreaterThan(BOLT_K.trail1);
  });

  it('your fire is warm and an enemy bolt is magenta: told by hue', () => {
    const [r, g, b] = PULSE_LOOK.tracer, [fr, fg, fb] = FOE_LOOK.tracer;
    expect(r).toBeGreaterThan(g); expect(g).toBeGreaterThan(b);
    expect(fr).toBeGreaterThan(fg); expect(fb).toBeGreaterThan(fg);
  });

  it('a spark cools from the hot colour (new) to the cool one (gone), * then ·, dimming', () => {
    const o: [number, number, number] = [0, 0, 0];
    sparkRgb(PULSE_LOOK, 1, o); expect(o).toEqual([...PULSE_LOOK.sparkHot]);
    sparkRgb(PULSE_LOOK, 0, o); expect(o).toEqual([...PULSE_LOOK.sparkCool]);
    expect(sparkGlyph(0.9)).toBe('*'); expect(sparkGlyph(0.2)).toBe('·');
    expect(sparkBright(1)).toBeGreaterThan(sparkBright(0.1));
  });

  it('the muzzle flash is five cells, the star in the middle; the Voyage gun lasts as long', () => {
    const c = new CellCanvas(); c.begin(20, 10);
    paintMuzzleFlash(c, 10, 5, 50, 1, PULSE_LOOK, Pri.Blast, Role.Flare, 0);
    expect(c.used).toBe(5);
    expect(c.at(10, 5)?.glyph).toBe('✦');
    expect(GUN.flash).toBe(FLASH_LIFE);
  });

  it('the hit marker is four slashes round the cross, wider for a kill while young', () => {
    const c = new CellCanvas(); c.begin(30, 12);
    paintHitMarker(c, 15, 6, 1, false);
    expect([c.at(13, 7)?.glyph, c.at(17, 7)?.glyph, c.at(13, 5)?.glyph, c.at(17, 5)?.glyph].join('')).toBe('╲╱╱╲');
    c.begin(30, 12);
    paintHitMarker(c, 15, 6, 1, true);
    expect(c.at(11, 8)?.glyph).toBe('╲');
    expect(c.at(13, 7)).toBeNull();
    expect(MARK_KILL_RGB[0]).toBeGreaterThan(MARK_KILL_RGB[1]);
    c.begin(30, 12);
    paintHitMarker(c, 15, 6, 0.3, true);
    expect(c.at(13, 7)?.glyph).toBe('╲');
  });
});
