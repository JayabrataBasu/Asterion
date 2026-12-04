import { describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import { FlightHud, border, filled, newFlightHudInput } from './flightHud';
import { AMBER, GAUGE_RGB, GREY, ICON, RED, type Gauge, type MRgb, barGlyph, barK, borderRgb, gaugeRgb, labelOn, tickCells, worse } from './hudLook';
import { CHARSET } from '../src/gfx/atlas';
import { UI_LEVELS, uiCell } from './uiSize';

const m = (o: Partial<Parameters<typeof gaugeRgb>[2]> = {}) => ({ level: 'ok' as const, hit: false, boosting: false, down: false, t: 0, calm: false, ...o });
const rgb = (g: Gauge, o = {}): number[] => { const out: MRgb = [0, 0, 0]; gaugeRgb(out, g, m(o)); return [...out]; };

describe('colours by gauge, level and state', () => {
  it('every gauge has its own colour and icon, all in the atlas', () => {
    const gs = Object.keys(GAUGE_RGB) as Gauge[];
    expect(new Set(gs.map(g => GAUGE_RGB[g].join())).size).toBe(gs.length);
    expect(new Set(gs.map(g => ICON[g])).size).toBe(gs.length);
    for (const g of gs) expect(CHARSET).toContain(ICON[g]);
  });
  it('hull and fuel go green/violet -> amber -> red with level; shield and boost keep their hue', () => {
    for (const g of ['hull', 'fuel'] as const) {
      expect(rgb(g)).toEqual([...GAUGE_RGB[g]]); expect(rgb(g, { level: 'low' })).toEqual([...AMBER]); expect(rgb(g, { level: 'critical' })).toEqual([...RED]);
    }
    expect(rgb('shield', { level: 'low' })).toEqual([...GAUGE_RGB.shield]);
    expect(rgb('boost', { level: 'low' })[0] / GAUGE_RGB.boost[0]).toBeLessThan(1);
  });
  it('shield: brighter when hit, grey when down; boost: pulses while boosting, dim on cooldown; scrap keeps its pickup gold', () => {
    expect(rgb('shield', { hit: true })[2]).toBeGreaterThan(GAUGE_RGB.shield[2]);
    expect(rgb('shield', { down: true })).toEqual([GREY[0] * 0.8, GREY[1] * 0.8, GREY[2] * 0.8]);
    expect(rgb('boost', { boosting: true, t: 0.1 })).not.toEqual(rgb('boost', { boosting: true, t: 0.3 }));
    expect(rgb('boost', { boosting: true, calm: true, t: 0.1 })).toEqual(rgb('boost', { boosting: true, calm: true, t: 0.3 }));   // reduced motion: steady
    expect(rgb('boost', { level: 'critical' })[0]).toBeLessThan(GAUGE_RGB.boost[0]);
    expect([...GAUGE_RGB.scrap]).toEqual([2.0, 1.6, 0.35]);   // siteDraw.ts P_SCRAP
  });
  it('labels blink slowly when low or critical, never when fine or when motion is reduced', () => {
    const on = (l: 'ok' | 'low' | 'critical', calm = false) => { let n = 0; for (let t = 0; t < 10; t += 0.05) if (labelOn(l, t, calm)) n++; return n / 200; };
    expect(on('ok')).toBe(1); expect(on('low', true)).toBe(1); expect(on('critical', true)).toBe(1);
    expect(on('low')).toBeGreaterThan(0.6); expect(on('low')).toBeLessThan(0.8); expect(on('critical')).toBeGreaterThan(0.5); expect(on('critical')).toBeLessThan(0.7);
    // slow: never off for under 0.3 s, never more than 1 change a second each way
    let flips = 0, last = labelOn('critical', 0, false);
    for (let t = 0.01; t < 10; t += 0.01) { const v = labelOn('critical', t, false); if (v !== last) flips++; last = v; }
    expect(flips).toBeLessThanOrEqual(21);
  });
  it('border: teal calm, amber alert, red critical; breathes only when critical and not calm', () => {
    const o: MRgb = [0, 0, 0];
    borderRgb(o, 'ok', 3, false); expect(o[2]).toBeGreaterThan(o[0]);
    borderRgb(o, 'low', 3, false); expect(o[0]).toBeGreaterThan(o[2] * 3);
    borderRgb(o, 'critical', 3, false); expect(o[0]).toBeGreaterThan(o[1] * 4);
    const a: MRgb = [0, 0, 0], b: MRgb = [0, 0, 0]; borderRgb(a, 'critical', 0.1, true); borderRgb(b, 'critical', 0.7, true); expect(a).toEqual(b);
    expect(worse('ok', 'low')).toBe('low'); expect(worse('critical', 'low')).toBe('critical'); expect(worse('ok', 'ok')).toBe('ok');
  });
});

describe('bar fill and ticks', () => {
  const bar = (n: number) => Array.from({ length: 10 }, (_, c) => barGlyph(c, n, 10)).join('');
  it('ticks at 25, 50 and 75 %', () => {
    expect(tickCells(10)).toEqual([2, 5, 7]); expect(tickCells(20)).toEqual([5, 10, 15]);
    expect(bar(10)).toBe('██▓██▓█▓██'); expect(bar(0)).toBe('░░¦░░¦░¦░░'); expect(bar(5)).toBe('██▓██¦░¦░░');
  });
  it('the exact 100/100 rule is kept: full only when the text reads full', () => {
    expect(filled(100, 100)).toBe(10); expect(filled(99.6, 100)).toBe(10); expect(filled(99.4, 100)).toBe(9); expect(filled(0.2, 100)).toBe(1);
    expect(bar(filled(99.4, 100))).toBe('██▓██▓█▓█░');
  });
  it('the filled part brightens toward a bright leading edge; the empty part is faint', () => {
    for (let c = 1; c < 6; c++) expect(barK(c, 6, 10)).toBeGreaterThan(barK(c - 1, 6, 10) - (c === 5 ? 0 : 1e-9));
    expect(barK(5, 6, 10)).toBeGreaterThan(1.2); expect(barK(0, 6, 10)).toBeLessThan(0.7); expect(barK(8, 6, 10)).toBeLessThan(0.5);
  });
});

describe('the block keeps its footprint and reacts', () => {
  const hud = () => { const h = new FlightHud(); Object.assign(h.input, newFlightHudInput(), { hull: 100, hullMax: 100, shield: 20, shieldMax: 20, boost: 100, boostMax: 100, fuel: 100, fuelMax: 100, speed: 50, speedMax: 160, cargoCap: 20, cargo: 5 }); return h; };
  const glyphs = (c: CellCanvas, h: FlightHud, y: number) => { let s = ''; for (let x = 1; x < h.cols; x++) s += c.at(x, y)?.glyph ?? '?'; return s; };
  it('is the same size at the three UI sizes, inside the grid, and leaves the screen-edge columns empty', () => {
    for (const lv of UI_LEVELS) {
      const cell = uiCell(8, lv), cols = Math.floor(1920 / cell.cw), rows = Math.floor(1080 / cell.ch);
      const h = hud(), c = new CellCanvas(); c.begin(cols, rows); h.paint(c, 0);
      expect(h.cols).toBe(43); expect(h.rows).toBe(13);
      for (let y = 0; y < h.rows; y++) { expect(c.at(0, y)).toBeNull(); expect(c.at(h.cols, y)).toBeNull(); }
    }
  });
  it('the header names the ship in the top border; a state word shows at its right', () => {
    const h = hud(), c = new CellCanvas(); c.begin(100, 40); h.paint(c, 0);
    expect(glyphs(c, h, h.rows - 1)).toContain(' WREN - ALL-ROUNDER '); expect(glyphs(c, h, h.rows - 1)).toContain(' SYSTEMS OK ');
    h.input.hull = 20; c.begin(100, 40); h.paint(c, 0);
    expect(glyphs(c, h, h.rows - 1)).toContain('CRITICAL'); expect(h.state).toBe('critical');
    expect(border[0]).toBeGreaterThan(border[2]);   // the boxes' border follows
  });
  it('a shield loss flashes the shield for half a second; the speed bar shows cruise', () => {
    const h = hud(), c = new CellCanvas(), seen = new Map<string, number>(), put = c.put.bind(c);
    c.put = (col, row, g, pri, role, rgb, k, d, f) => { seen.set(`${col},${row}`, rgb[2] * k); put(col, row, g, pri, role, rgb, k, d, f); };
    const frame = (t: number) => { c.begin(100, 40); h.paint(c, t); };
    const at = () => seen.get(`${2 + 1 + 9 + 5},${h.rows - 3}`)!;   // the shield's bar, fifth cell
    frame(0); const calm = at();
    h.input.shield = 15; frame(1); expect(at()).toBeGreaterThan(calm * 1.4);
    h.input.shield = 20; frame(1.7); expect(at()).toBeCloseTo(calm, 5);   // refilled: no flash
    h.input.cruise = true; h.input.speed = 4000; frame(2);
    expect(glyphs(c, h, 2)).toContain('CRUISE'); expect(glyphs(c, h, 2)).toContain('▐██▓██▓█▓██▌');
  });
  it('paints in under 0.5 ms a frame', () => {
    const h = hud(), c = new CellCanvas(); for (let i = 0; i < 300; i++) { c.begin(100, 40); h.paint(c, i / 60); }
    const t0 = performance.now(); for (let i = 0; i < 2000; i++) { h.input.speed = i % 160; c.begin(100, 40); h.paint(c, i / 60); }
    expect((performance.now() - t0) / 2000).toBeLessThan(0.5);
  });
});
