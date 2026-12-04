import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import {
  ARROWS, GLYPH, GROUP_RGB, LEGENDS, LEGEND_RUNS, NEUTRAL_CAP, Neutrals, SITE_GROUP, arrowOf, bearingOf, coneCells, compactText, labelAt, legendFor, legendShown,
  legendText, legendWidth, parseLegend, rimPoint, sectorOf, siteGlyph, siteGroup, siteRgb, stepZoom, zoomed,
} from './radarKinds';
import { SITE_GLYPH } from './sites';

describe('glyph per kind', () => {
  it('gives each of the 11 site kinds its own glyph, none a radar mark, all in the atlas', () => {
    const all = [...SITE_GLYPH.map((_, i) => siteGlyph(i)), GLYPH.world, GLYPH.moon, GLYPH.star, GLYPH.station, GLYPH.neutral, GLYPH.target, GLYPH.ship, GLYPH.far];
    expect(new Set(all).size).toBe(all.length);
    for (const g of all) expect(CHARSET.includes(g), g).toBe(true);
    for (const g of ARROWS) expect(CHARSET.includes(g), g).toBe(true);
  });
  it('groups the kinds by danger and colours the groups apart', () => {
    expect(SITE_GROUP.length).toBe(11);
    expect(siteGroup(2)).toBe('danger'); expect(siteGroup(8)).toBe('danger');       // pulsar, nomads: red
    expect(siteGroup(5)).toBe('hazard'); expect(siteGroup(7)).toBe('hazard');       // ion storm, comet: orange
    expect(siteGroup(0)).toBe('salvage'); expect(siteGroup(1)).toBe('salvage'); expect(siteGroup(6)).toBe('salvage');
    expect(siteGroup(9)).toBe('lore'); expect(siteGroup(10)).toBe('lore'); expect(siteGroup(3)).toBe('lore');
    expect(siteGroup(4)).toBe('gate');
    const [r, g, b] = siteRgb(2); expect(r).toBeGreaterThan(g * 3);                   // red
    const o = siteRgb(5); expect(o[0]).toBeGreaterThan(o[1]); expect(o[1]).toBeGreaterThan(o[2]);   // orange
    const sg = siteRgb(0); expect(sg[1]).toBeGreaterThan(sg[0] * 2); expect(b).toBeGreaterThan(0);  // green
    expect(siteRgb(9)[2]).toBeGreaterThan(siteRgb(9)[1] * 2);                         // violet
    expect(siteRgb(4)[2]).toBeGreaterThan(siteRgb(4)[0] * 3);                         // blue
    const t = GROUP_RGB.traffic; expect(Math.max(...t)).toBeGreaterThan(1.2); expect(t[2]).toBeGreaterThan(t[0]);     // a pale cyan that glows (M5d: grey was lost on the radar)
  });
});

describe('legend', () => {
  it('reads glyph = meaning in one line, the long one first', () => {
    expect(legendText(LEGENDS[0])).toBe('●world ○moon ╬dock ✦risk □loot ◇lore @gate');
    expect(legendWidth(LEGENDS[0])).toBe(42);
  });
  it('shortens to the room it has, down to the glyphs alone, and never overruns', () => {
    expect(legendFor(42)).toBe(LEGENDS[0]);
    expect(legendText(legendFor(34))).toBe('●wld ╬dk ✦rk □lt ◇lr @gt');
    for (let n = 0; n <= 60; n++) expect(legendWidth(legendFor(n))).toBeLessThanOrEqual(n);
    expect(legendText(legendFor(10))).toBe('● ╬ ✦ □ ◇');
    expect(legendFor(0).length).toBe(0);
  });
  it('shows for the first sessions, then only as the player has chosen', () => {
    expect(legendShown('auto', 1)).toBe(true); expect(legendShown('auto', LEGEND_RUNS)).toBe(true);
    expect(legendShown('auto', LEGEND_RUNS + 1)).toBe(false);
    expect(legendShown('on', 50)).toBe(true); expect(legendShown('off', 1)).toBe(false);
    expect(parseLegend('on')).toBe('on'); expect(parseLegend('0')).toBe('off'); expect(parseLegend('x')).toBe('auto'); expect(parseLegend(undefined)).toBe('auto');
  });
});

describe('scale', () => {
  const nice = (x: number) => Math.round(x);
  it('steps the manual zoom within bounds and doubles or halves the range', () => {
    expect(stepZoom(0, 1)).toBe(1); expect(stepZoom(3, 1)).toBe(3); expect(stepZoom(-3, -1)).toBe(-3);
    expect(zoomed(1000, 0, nice)).toBe(1000); expect(zoomed(1000, 2, nice)).toBe(4000); expect(zoomed(1000, -1, nice)).toBe(500);
  });
  it('writes distances compactly', () => {
    expect([0, 7, 999, 1000, 1234, 9950, 9999, 25000, 250000, 999999, 1000000, 1500000, 12000000, 2.4e9].map(compactText))
      .toEqual(['0', '7', '999', '1k', '1.2k', '10k', '10k', '25k', '250k', '1M', '1M', '1.5M', '12M', '2.4G']);
    expect(compactText(-450)).toBe('450'); expect(compactText(NaN)).toBe('0'); expect(compactText(999.7)).toBe('1k');
  });
});

describe('directions', () => {
  it('has the eight sectors clockwise from ahead', () => {
    expect([[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]].map(([x, y]) => sectorOf(x, y))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(arrowOf(0, 5)).toBe('▲'); expect(arrowOf(5, 0)).toBe('▶'); expect(arrowOf(0, -5)).toBe('▼'); expect(arrowOf(-5, 0)).toBe('◀'); expect(arrowOf(0, 0)).toBe('▲');
  });
  it('reads a bearing: the angle off the nose and above or below', () => {
    const b = { sector: 0, deg: 0, vert: 0 };
    expect(bearingOf(b, 0, 10, 0)).toEqual({ sector: 0, deg: 0, vert: 0 });
    expect(bearingOf(b, 10, 0, 0)).toEqual({ sector: 2, deg: 90, vert: 0 });
    expect(bearingOf(b, 0, -10, 0)).toMatchObject({ sector: 4, deg: 180 });
    expect(bearingOf(b, 0, 10, 10)).toMatchObject({ deg: 45, vert: 1 });
    expect(bearingOf(b, 0, 10, -10).vert).toBe(-1);
    expect(bearingOf(b, 0, 10, 1).vert).toBe(0);
  });
  it('puts the rim arrow on the ellipse in the target\'s direction', () => {
    const o = { x: 0, y: 0 };
    expect({ ...rimPoint(o, 0, 5, 12, 6) }).toEqual({ x: 0, y: 6 });
    expect({ ...rimPoint(o, -9, 0, 12, 6) }).toEqual({ x: -12, y: 0 });
    expect({ ...rimPoint(o, 3, -3, 12, 6) }).toEqual({ x: 8, y: -4 });
    expect({ ...rimPoint(o, 0, 0, 12, 6) }).toEqual({ x: 0, y: 6 });
  });
  it('puts a rim label on the side toward the centre', () => {
    expect(labelAt(20, 10, 4)).toBe(15); expect(labelAt(0, 10, 4)).toBe(2); expect(labelAt(10, 10, 4)).toBe(12);
  });
});

describe('forward cone', () => {
  it('is two mirrored edges inside the disc, ahead of the ship, each cell once', () => {
    const c = coneCells(12, 6, 28), seen = new Set<number>();
    expect(c.dx.length).toBeGreaterThan(6);
    for (let i = 0; i < c.dx.length; i++) {
      expect(c.dy[i]).toBeGreaterThanOrEqual(2); expect(c.dy[i]).toBeLessThan(6);
      const k = c.dx[i] * 1000 + c.dy[i]; expect(seen.has(k)).toBe(false); seen.add(k);
      expect(c.left[i] === 1).toBe(c.dx[i] < 0);
    }
    for (let i = 0; i < c.dx.length; i++) expect(seen.has(-c.dx[i] * 1000 + c.dy[i])).toBe(true);
  });
});

describe('neutral blips', () => {
  it('holds at most the cap and clears', () => {
    const n = new Neutrals();
    n.set(0, 1, 2, 3); n.set(2, 4, 5, 6); n.set(99, 0, 0, 0); n.set(-1, 0, 0, 0);
    expect(n.count).toBe(3); expect(n.rel[2]).toMatchObject({ x: 4, y: 5, z: 6 }); expect(n.rel.length).toBe(NEUTRAL_CAP);
    n.clear(); expect(n.count).toBe(0);
  });
});
