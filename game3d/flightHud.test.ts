import { describe, expect, it } from 'vitest';
import { CellCanvas, type Rgb, SOLID } from './dogCells';
import { ROOM } from './dogTypes';
import { FlightHud, HUD_RGB, MARGIN, filled, levelOf, linesOf, newFlightHudInput } from './flightHud';
import { STYLE } from './uiPanel';
import { touch } from './mobile';
import { afterEach } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';

const full = () => {
  const i = newFlightHudInput();
  Object.assign(i, { hull: 100, hullMax: 100, shield: 20, shieldMax: 20, boost: 100, boostMax: 100, fuel: 100, fuelMax: 100, speed: 312, alt: 4821 });
  return i;
};
const texts = (i = full()) => linesOf(i).map(l => `${l.label} ${l.value} ${l.note}`.trim());

describe('the status block model', () => {
  it('has the rows that exist, in order, with SPEED and ALTITUDE under the bars', () => {
    expect(linesOf(full()).map(l => l.label)).toEqual(['HULL', 'SHIELD', 'BOOST', 'FUEL', '', 'DATA', 'SCRAP', 'RELICS', 'SPEED', 'ALTITUDE']);
    const i = full(); i.hullMax = 0; i.shieldMax = 0; i.fuelMax = 0;       // free flight: boost only
    expect(linesOf(i).map(l => l.label)).toEqual(['BOOST', 'SPEED', 'ALTITUDE']);
    i.fuelMax = 100;                                                         // a Voyage's flight
    expect(linesOf(i).map(l => l.label)).toEqual(['BOOST', 'FUEL', '', 'DATA', 'SCRAP', 'RELICS', 'SPEED', 'ALTITUDE']);   // a Voyage shows the stocks, even at 0
    i.fuelMax = 0; i.scrap = 5;
    expect(linesOf(i).map(l => l.label)).toEqual(['BOOST', 'SCRAP', 'SPEED', 'ALTITUDE']); // free flight: only when above 0
    i.scrap = 0; expect(linesOf(i).map(l => l.label)).not.toContain('RELICS');
    i.parts = 3; expect(texts(i)).toContain('RELICS 3');
    expect(linesOf(i).map(l => l.label)).not.toContain('CARGO');   // free flight has no hold
    i.cargoCap = 20; i.cargo = 7; expect(texts(i)).toContain('CARGO 7/20');
  });
  it('bars are 10 cells; never full while any is missing, never empty while any is left', () => {
    expect(filled(100, 100)).toBe(10); expect(filled(0, 100)).toBe(0);
    expect(filled(99.6, 100)).toBe(10); expect(filled(99.4, 100)).toBe(9);
    expect(filled(99, 100)).toBe(9); expect(filled(1, 100)).toBe(1); expect(filled(50, 100)).toBe(5);
    expect(filled(5, 0)).toBe(0); expect(filled(NaN, 100)).toBe(0);
  });
  it('amber when low, red when critical, and the words say so too', () => {
    expect(levelOf(0.6, 0.5, 0.3)).toBe('ok'); expect(levelOf(0.5, 0.5, 0.3)).toBe('low'); expect(levelOf(0.3, 0.5, 0.3)).toBe('critical');
    const i = full(); i.hull = 40; i.fuel = 10;
    const [hull, , , fuel] = linesOf(i);
    expect(hull.level).toBe('low'); expect(hull.value).toBe('40/100 LOW');
    expect(fuel.level).toBe('critical'); expect(fuel.value).toBe('10/100 CRITICAL');
    expect(HUD_RGB.low).toBe(STYLE.sel);
    expect(HUD_RGB.critical[0]).toBeGreaterThan(HUD_RGB.critical[1] * 4);   // red
  });
  it('FUEL shows the jump cost, the scoop gain and the charge', () => {
    const i = full();
    expect(texts(i)[4]).toBe('JUMP COST --');
    i.jump = 4; expect(texts(i)[4]).toBe('JUMP COST 4');
    i.scoop = 9; expect(texts(i)[4]).toBe('JUMP COST 4  SCOOP +9/s');
    i.charge = 2.2; expect(texts(i)[4]).toBe('JUMP COST 4  SCOOP +9/s  CHARGING 3s  J cancels');
    i.reserve = true; i.scoop = 0; expect(texts(i)[4]).toBe('JUMP COST 4  RESERVE CHARGING 3s  J cancels');
  });
  it('speed and altitude are plain whole numbers; values never go negative', () => {
    const t = texts(full()); expect(t).toContain('SPEED 312'); expect(t).toContain('ALTITUDE 4821');
    const i = full(); i.boost = -3; expect(linesOf(i)[2].value).toBe('0/100 CRITICAL');
  });
});

describe('painting', () => {
  const paint = (i = full(), cols = 120, rows = 40) => {
    const c = new CellCanvas(), h = new FlightHud(); Object.assign(h.input, i);
    c.begin(cols, rows); h.paint(c);
    return { c, h };
  };
  const row = (c: CellCanvas, h: FlightHud, y: number): string => {
    let s = ''; for (let x = MARGIN; x < h.cols; x++) s += c.at(x, y)?.glyph ?? '?'; return s;
  };
  it('every cell of the box, the border and the empty ones too, is painted solid, and the shader caps what shows through', async () => {
    const { c, h } = paint();
    for (let y = 0; y < h.rows; y++) for (let x = MARGIN; x < h.cols; x++) {
      const e = c.at(x, y);
      expect(e, `cell ${x},${y}`).not.toBeNull();
      expect(e!.flags & SOLID, `cell ${x},${y}`).toBe(SOLID);
    }
    const { FS_DOG_GLYPH, SOLID_MAX } = await import('./dogShaders');
    expect(SOLID_MAX).toBeLessThan(0.03);
    expect(FS_DOG_GLYPH).toContain(`min(under * uBgK * 0.04, vec3(${SOLID_MAX.toFixed(3)}))`);
  });
  it('writes a double-line box at the bottom left holding the lines', () => {
    const { c, h } = paint();
    expect(h.rows).toBe(12);
    expect(row(c, h, 0)[0]).toBe('╚'); expect(row(c, h, h.rows - 1)[0]).toBe('╔');
    expect(row(c, h, 10)).toContain('HULL'); expect(row(c, h, 10)).toContain('▐██▓██▓█▓██▌100/100');   // end caps, ticks at 25, 50, 75 %
    expect(row(c, h, 1)).toContain('ALTITUDE 4821');
    expect(row(c, h, 6)).toContain('JUMP COST --'); expect(row(c, h, 5)).toMatch(/DATA +0/); expect(row(c, h, 4)).toMatch(/SCRAP +0/); expect(row(c, h, 3)).toMatch(/RELICS +0/);
  });
  it('costs few cells, so the menu panel (UI.maxCells) fits beside it, and fits a tiny screen by not painting', () => {
    const { c } = paint(); expect(c.used).toBeLessThan(520);
    expect(c.used + ROOM.cells / 2).toBeLessThan(ROOM.cells);
    expect(paint(full(), 20, 5).c.used).toBe(0);
  });
  it('uses only characters the game has: box-drawing, blocks, letters, digits', () => {
    const { c, h } = paint(); const bad: string[] = [];
    for (let y = 0; y < h.rows; y++) for (const ch of row(c, h, y)) if (!CHARSET.includes(ch)) bad.push(ch);
    expect(bad).toEqual([]);
  });
  it('rebuilds only when a rounded figure changes (no work or garbage in between)', () => {
    const h = new FlightHud(); Object.assign(h.input, full());
    expect(h.update()).toBe(true); expect(h.update()).toBe(false);
    h.input.speed += 0.2; expect(h.update()).toBe(false);
    h.input.speed += 1; expect(h.update()).toBe(true);
  });
  it('colour: normal mint, low amber, critical red on the bar cells', () => {
    const rgbAt = (i: ReturnType<typeof full>): Rgb => { const h = new FlightHud(); Object.assign(h.input, i); return HUD_RGB[linesOf(h.input)[0].level]; };
    const i = full(); expect(rgbAt(i)).toBe(HUD_RGB.ok); i.hull = 45; expect(rgbAt(i)).toBe(HUD_RGB.low); i.hull = 10; expect(rgbAt(i)).toBe(HUD_RGB.critical);
  });
  it('is quick: 2000 frames of paint take well under 0.5 ms each', () => {
    const c = new CellCanvas(), h = new FlightHud(); Object.assign(h.input, full());
    const t0 = performance.now();
    for (let k = 0; k < 2000; k++) { c.begin(160, 50); h.input.speed = k % 300; h.paint(c); }
    expect((performance.now() - t0) / 2000).toBeLessThan(0.5);
  });
});

describe('speed and altitude change in place', () => {
  it('keep the rows when only they move, and rebuild when a bar does', () => {
    const h = new FlightHud(); Object.assign(h.input, full());
    h.update();
    const rows = h.text, speed = rows[rows.length - 2], first = rows[0];
    h.input.speed += 7; h.input.alt += 3;
    expect(h.update()).toBe(true);
    expect(h.text).toBe(rows); expect(h.text[rows.length - 2]).toBe(speed);
    expect(speed.value).toBe(String(Math.round(h.input.speed))); expect(h.text[rows.length - 1].value).toBe(String(Math.round(h.input.alt)));
    h.input.hull -= 20; h.update();
    expect(h.text[0]).not.toBe(first);
  });
});

describe('the phone\'s block (P13b)', () => {
  afterEach(() => { touch.on = false; });
  const paintOn = (i = full(), cols = 120, rows = 40) => {
    const c = new CellCanvas(), h = new FlightHud(); Object.assign(h.input, i);
    c.begin(cols, rows); h.paint(c);
    return { c, h };
  };
  it('is less than half the desktop block\'s area in cells, with no box', () => {
    const d = paintOn().h; const dArea = d.cols * d.rows;
    touch.on = true;
    const { h } = paintOn();
    expect(h.cols * h.rows).toBeLessThan(dArea / 2);
    expect(h.rows).toBeLessThanOrEqual(7); expect(h.cols).toBeLessThanOrEqual(18);
  });
  it('draws thin bars with icons, no frame glyphs, and a word only for a bar that is not fine', () => {
    touch.on = true;
    const calm = paintOn();
    const glyphs = (c: CellCanvas, h: FlightHud): string => { let g = ''; for (let y = 0; y < h.rows; y++) for (let x = 0; x < h.cols; x++) g += c.at(x, y)?.glyph ?? ''; return g; };
    expect(glyphs(calm.c, calm.h)).not.toMatch(/[╔╗╚╝║]/); expect(glyphs(calm.c, calm.h)).toContain('═');
    expect(glyphs(calm.c, calm.h)).not.toMatch(/LOW|CRIT/);
    const i = full(); i.hull = 5;
    const hurt = paintOn(i);
    expect(glyphs(hurt.c, hurt.h)).toContain('CRIT');
  });
  it('the desktop is unchanged when touch is off', () => {
    const { h } = paintOn();
    expect(h.cols).toBeGreaterThan(30);
  });
});
