import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { CellCanvas } from './dogCells';
import { qFromBasis, v3 } from './math';
import { makeSystem } from './system';
import { SystemFlight } from './systemFlight';
import { type Chart, MAP, chartOf, clickMap, layoutMap, type MapLayout, pressMap } from './systemMap';
import { STYLE, UI, paintPanel } from './uiPanel';

const system = makeSystem();
const HOME = system.index('home'), RINGED = system.index('ringed'), GAS = system.index('gas');
const ICE = system.index('ice'), DESERT = system.index('desert'), LAVA = system.index('lava');

/** The system as it is, with the ship where asked (system coordinates, x and z). */
function chart(you: Partial<Chart['you']> = {}, course = -1, here = -1): Chart {
  return {
    system: system.name, star: system.starName,
    bodies: system.bodies.map((b, i) => ({
      name: b.name, label: b.label, kind: b.kind, ring: b.ring, x: b.pos.x, z: b.pos.z, distance: 1000 * (i + 1),
      here: i === here,
    })),
    moon: { of: HOME, x: 0, z: -9000 },
    you: { x: 90_000, z: 100_000, hx: 1, hz: 0, at: HOME, ...you },
    course,
  };
}
/** The smallest window the panels support (640x360) first, then larger ones up to 4K. */
const SIZES: readonly (readonly [number, number])[] = [[80, 22], [80, 25], [100, 37], [160, 45], [240, 67], [384, 108]];

function painted(l: MapLayout): CellCanvas {
  const c = new CellCanvas();
  c.begin(l.cols, l.rows); paintPanel(c, l);
  return c;
}
const glyph = (c: CellCanvas, x: number, y: number): string => c.at(x, c.rows - 1 - y)?.glyph ?? '.';
const text = (l: MapLayout): string => {
  const c = painted(l);
  return Array.from({ length: l.box.h }, (_, j) =>
    Array.from({ length: l.box.w }, (_, i) => glyph(c, l.box.x + i, l.box.y + j)).join('')).join('\n');
};
const colourAt = (l: MapLayout, x: number, y: number) =>
  l.runs.find(r => r.y === y && x >= r.x && x < r.x + r.text.length)?.rgb;

/** The box is on the grid, every run inside it, and no two runs share a cell (spaces aside). */
function sound(l: MapLayout, where = ''): void {
  const { box, cols, rows } = l;
  expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= cols && box.y + box.h <= rows, where).toBe(true);
  expect(box.w * box.h, where).toBeLessThanOrEqual(UI.maxCells);
  const taken = new Set<number>();
  for (const r of l.runs) {
    expect(r.x >= box.x && r.x + r.text.length <= box.x + box.w && r.y >= box.y && r.y < box.y + box.h,
      `${where} "${r.text}" at ${r.x},${r.y}`).toBe(true);
    for (let i = 0; i < r.text.length; i++) {
      expect(CHARSET.includes(r.text[i]), `${where} "${r.text[i]}"`).toBe(true);
      if (r.text[i] === ' ') continue;
      const k = (r.y * cols) + r.x + i;
      expect(taken.has(k), `${where} "${r.text}" over another at ${r.x + i},${r.y}`).toBe(false);
      taken.add(k);
    }
  }
}
/** Every body's whole name and kind show, the star, the moon and the ship. */
function complete(l: MapLayout, where = ''): void {
  const t = text(l);
  for (const b of l.chart.bodies) expect(t, `${where} ${b.label}`).toContain(`${b.name} ${b.label}`);
  for (const g of ['★', '○', '@', '(●)']) expect(t, `${where} ${g}`).toContain(g);
  expect(glyph(painted(l), l.you.x, l.you.y), where).toBe('@');
}

describe('the chart of a flight', () => {
  const flight = new SystemFlight(makeSystem(), 'home', 'space');

  it('has every body where the system has it, with its name, kind and distance from the ship to the datum', () => {
    const c = chartOf(flight, GAS), s = flight.session.ship;
    expect(c.bodies.map(b => b.label)).toEqual(['TERRAN', 'RINGED', 'GAS GIANT', 'ICE', 'DESERT', 'LAVA']);
    expect(c.bodies.map(b => b.ring)).toEqual([false, true, false, false, false, false]);
    flight.system.bodies.forEach((b, i) => {
      expect([c.bodies[i].x, c.bodies[i].z]).toEqual([b.pos.x, b.pos.z]);
      const r = flight.rel[i];
      expect(c.bodies[i].distance).toBe(Math.max(0, Math.round(
        Math.hypot(r.x - s.pos.x, r.y - s.pos.y, r.z - s.pos.z) - b.radius)));
    });
    expect(c.course).toBe(GAS);
    expect(c.system).toBe('HELIX');
  });

  it('has the ship in the system with its heading, and the home moon by its planet', () => {
    const s = flight.session.ship, home = flight.system.bodies[HOME].pos;
    // the nose along +x
    Object.assign(s.q, qFromBasis(v3(0, 0, 1), v3(0, 1, 0), v3(-1, 0, 0)));
    const c = chartOf(flight, -1);
    expect(c.you.x).toBeCloseTo(home.x + s.pos.x, 6);
    expect(c.you.z).toBeCloseTo(home.z + s.pos.z, 6);
    expect(c.you.hx).toBeCloseTo(1, 6);
    expect(c.you.hz).toBeCloseTo(0, 6);
    expect(c.you.at).toBe(HOME);
    const moon = flight.system.world(HOME).moon!;
    expect(c.moon).toEqual({ of: HOME, x: moon.body.center.x, z: moon.body.center.z });
  });

  it('says "here" only of the active body once it is reached', () => {
    const s = flight.session.ship, was = { ...s.pos };
    Object.assign(s.pos, { x: 0, y: 0, z: flight.body.radius * 1.2 });
    expect(chartOf(flight, -1).bodies.map(b => b.here)).toEqual([true, false, false, false, false, false]);
    Object.assign(s.pos, { x: 0, y: 0, z: flight.body.radius * 3 });
    expect(chartOf(flight, -1).bodies.some(b => b.here)).toBe(false);
    Object.assign(s.pos, was);
  });
});

describe('the map on screen', () => {
  for (const [cols, rows] of SIZES) {
    it(`fits ${cols}x${rows} whole, with nothing over anything`, () => {
      for (const sel of system.bodies.keys()) {
        const l = layoutMap(chart({}, GAS), sel, cols, rows);
        sound(l, `sel ${sel}`); complete(l, `sel ${sel}`);
        expect(text(l)).toContain('SYSTEM MAP: HELIX');
        expect(text(l)).toContain('Esc');
      }
    });
  }

  it('stays whole wherever the ship is and however it is turned', () => {
    for (const [cols, rows] of [[80, 22], [160, 45]]) {
      for (let x = -500_000; x <= 500_000; x += 62_500) {
        for (let z = -450_000; z <= 450_000; z += 75_000) {
          const a = (x + z) / 70_000, l = layoutMap(chart({ x, z, hx: Math.cos(a), hz: Math.sin(a) }, LAVA), 0, cols, rows);
          sound(l, `${x},${z}`); complete(l, `${x},${z}`);
        }
      }
    }
  }, 30_000);   // 442 layouts, about 4 s alone and more under a loaded full run: the sweep is the point, so it gets the time

  it('looks down on the system: the star in the middle, +x right, +z down', () => {
    const l = layoutMap(chart(), 0, 80, 22), at = l.bodies;
    expect(Math.abs(l.star.x - (l.box.x + (l.box.w - 1) / 2))).toBeLessThanOrEqual(1);
    expect(glyph(painted(l), l.star.x, l.star.y)).toBe('★');
    system.bodies.forEach((b, i) => {
      expect(Math.sign(at[i].x - l.star.x) * Math.sign(b.pos.x)).toBeGreaterThanOrEqual(0);
      if (Math.abs(b.pos.z) > 100_000) expect(Math.sign(at[i].y - l.star.y)).toBe(Math.sign(b.pos.z));
    });
    expect(at[ICE].x).toBeLessThan(at[DESERT].x);
    expect(at[DESERT].y).toBeLessThan(at[ICE].y);
    expect(at[RINGED].y).toBeGreaterThan(at[HOME].y);
  });

  it('draws the ringed body ringed, the gas giant apart, and the moon next to home on its side', () => {
    const l = layoutMap(chart(), HOME, 80, 22), c = painted(l);
    const at = (i: number) => [-1, 0, 1].map(d => glyph(c, l.bodies[i].x + d, l.bodies[i].y)).join('');
    expect(at(RINGED)).toBe('(●)');
    expect(glyph(c, l.bodies[GAS].x, l.bodies[GAS].y)).toBe('◉');
    expect(glyph(c, l.bodies[ICE].x, l.bodies[ICE].y)).toBe('●');
    // the moon is north of its planet in this chart
    expect([l.moon!.x - l.bodies[HOME].x, l.moon!.y - l.bodies[HOME].y]).toEqual([0, -1]);
    expect(glyph(c, l.moon!.x, l.moon!.y)).toBe('○');
  });

  it('puts the ship where it is, with its heading beside it', () => {
    const cases: [number, number, number, number, string][] = [
      [1, 0, 1, 0, '▶'], [-1, 0, -1, 0, '◀'], [0, -1, 0, -1, '▲'], [0, 1, 0, 1, '▼'],
      [0.7, 0.7, 1, 1, '╲'], [-0.7, -0.7, -1, -1, '╲'], [0.7, -0.7, 1, -1, '╱'], [-0.7, 0.7, -1, 1, '╱'],
    ];
    for (const [hx, hz, dx, dy, mark] of cases) {
      const l = layoutMap(chart({ x: 0, z: 150_000, hx, hz }), 0, 80, 22), c = painted(l);
      expect(l.you.x).toBe(l.star.x);
      expect(l.you.y).toBeGreaterThan(l.star.y);
      expect(glyph(c, l.you.x + dx, l.you.y + dy), mark).toBe(mark);
    }
    // nose straight up or down: no heading to draw
    const l = layoutMap(chart({ x: 0, z: 150_000, hx: 0.01, hz: 0 }), 0, 80, 22);
    expect(text(l).split('\n').slice(0, -5).join('')).not.toMatch(/[▶◀▲▼╱╲]/);
  });

  it('keeps a ship at a body beside it, on the side it is on', () => {
    const b = system.bodies[RINGED].pos;
    for (const [ux, uz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const l = layoutMap(chart({ x: b.x + ux * 2000, z: b.z + uz * 2000, at: RINGED }), 0, 160, 45);
      const dx = l.you.x - l.bodies[RINGED].x, dy = l.you.y - l.bodies[RINGED].y;
      expect(Math.abs(dx)).toBeLessThanOrEqual(6);
      expect(Math.abs(dy)).toBeLessThanOrEqual(3);
      expect(dx * ux + dy * uz, `${ux},${uz}: ${dx},${dy}`).toBeGreaterThan(0);
    }
  });

  it('says what Tab and Esc do, on a wide grid and a narrow one', () => {
    expect(text(layoutMap(chart(), 0, 160, 45))).toContain('Tab close   Esc pause');
    expect(text(layoutMap(chart(), 0, 40, 22))).toContain('Esc pause menu');
  });

  it('holds a ship far outside the system at the edge of the map', () => {
    const l = layoutMap(chart({ x: -5_000_000, z: 3_000_000 }), 0, 80, 22);
    sound(l); complete(l);
    expect(l.you.x).toBeLessThan(l.box.x + 6);
  });

  it('shows the selected body in amber between brackets, with its name, kind and distance', () => {
    const l = layoutMap(chart(), ICE, 80, 22), c = painted(l), { x, y } = l.bodies[ICE];
    expect([glyph(c, x - 1, y), glyph(c, x + 1, y)]).toEqual(['[', ']']);
    expect(colourAt(l, x, y)).toEqual(STYLE.sel);
    expect(text(l)).toMatch(/HELIX IV {2,}ICE {2,}4\.0k {1,2}~/);
    expect(text(l)).toContain('[ set course ]');
    const r = layoutMap(chart(), RINGED, 80, 22), p = painted(r), at = r.bodies[RINGED];
    expect([-2, -1, 0, 1, 2].map(d => glyph(p, at.x + d, at.y)).join('')).toBe('[(●)]');
  });

  it('draws the course: dots from the ship to the body, which takes the course colour', () => {
    const none = layoutMap(chart(), HOME, 160, 45);
    const dots = (l: MapLayout) => l.runs.filter(r => r.text === '·' && r.rgb === MAP.course);
    expect(dots(none)).toHaveLength(0);
    const l = layoutMap(chart({}, ICE), HOME, 160, 45), line = dots(l);
    expect(line.length).toBeGreaterThan(4);
    const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot((a.x - b.x) / 2, a.y - b.y);
    for (const d of line) {
      // on the way: no further from the straight line than a cell
      expect(far(l.you, d) + far(d, l.bodies[ICE]) - far(l.you, l.bodies[ICE])).toBeLessThan(1);
    }
    expect(colourAt(l, l.bodies[ICE].x, l.bodies[ICE].y)).toEqual(MAP.course);
    expect(text(layoutMap(chart({}, ICE), ICE, 160, 45))).toContain('[ course set ]');
    expect(text(layoutMap(chart({}, -1, HOME), HOME, 160, 45))).toContain('[ you are here ]');
  });

  it('a screen of any size, even tiny or none, neither throws nor spills', () => {
    for (const [cols, rows] of [[60, 18], [40, 15], [20, 8], [8, 4], [1, 1], [0, 0]]) {
      const l = layoutMap(chart({}, GAS), 0, cols, rows);
      sound(l, `${cols}x${rows}`);
      painted(l); pressMap(l, 'left'); clickMap(l, 0, 0);
    }
  });

  it('paints without making anything new', () => {
    const l = layoutMap(chart({}, GAS), 0, 160, 45), c = painted(l), runs = l.runs, first = runs[0];
    c.begin(160, 45); paintPanel(c, l);
    expect(l.runs).toBe(runs);
    expect(l.runs[0]).toBe(first);
  });
});

describe('choosing on the map', () => {
  const at = (sel: number, c = chart()) => layoutMap(c, sel, 80, 22);
  const KEYS = ['left', 'right', 'up', 'down'] as const;

  it('arrows move to the body that way', () => {
    expect(pressMap(at(HOME), 'left')).toEqual({ selected: ICE, event: null });
    expect(pressMap(at(HOME), 'up').selected).toBe(LAVA);
    expect(pressMap(at(HOME), 'down').selected).toBe(RINGED);
    expect(pressMap(at(ICE), 'right').selected).toBe(HOME);
    expect(pressMap(at(LAVA), 'left').selected).toBe(DESERT);
    expect(pressMap(at(GAS), 'right').selected).toBe(RINGED);
    // nothing that way: stays
    expect(pressMap(at(HOME), 'right').selected).toBe(HOME);
  });

  it('every body can be reached from every other', () => {
    for (const from of system.bodies.keys()) {
      const seen = new Set<number>([from]);
      for (const i of seen) for (const k of KEYS) seen.add(pressMap(at(i), k).selected);
      expect(seen.size, `from ${from}`).toBe(6);
    }
  });

  it('Enter sets the course to the selection, unless it is where the ship is; Esc closes', () => {
    expect(pressMap(at(GAS), 'enter')).toEqual({ selected: GAS, event: 'course' });
    expect(pressMap(at(HOME, chart({}, -1, HOME)), 'enter')).toEqual({ selected: HOME, event: null });
    expect(pressMap(at(GAS), 'back')).toEqual({ selected: GAS, event: 'back' });
  });

  it('a click selects a body by its mark or its name; again, or on the set course row, sets the course', () => {
    const l = at(HOME), { x, y } = l.bodies[GAS];
    expect(clickMap(l, x, y)).toEqual({ selected: GAS, event: null });
    expect(clickMap(at(GAS), x, y)).toEqual({ selected: GAS, event: 'course' });
    const name = l.runs.find(r => r.text === 'HELIX III GAS GIANT')!;
    expect(clickMap(l, name.x + 8, name.y)).toEqual({ selected: GAS, event: null });
    const row = at(GAS).runs.find(r => r.text === '[ set course ]')!;
    expect(clickMap(at(GAS), row.x + 2, row.y)).toEqual({ selected: GAS, event: 'course' });
    const here = at(HOME, chart({}, -1, HOME));
    expect(clickMap(here, here.bodies[HOME].x, here.bodies[HOME].y).event).toBeNull();
    expect(clickMap(here, row.x + 2, row.y).event).toBeNull();
    // beside everything: nothing
    expect(clickMap(l, l.box.x, l.box.y)).toEqual({ selected: HOME, event: null });
  });
});

// ------------------------------------------------------------------ M5b F6: the upgraded map

import { uiGrid, levelFor, UI_LEVELS, NEED } from './uiSize';
import { VIEW0, cruiseEta, fmtDist, fmtTime } from './mapView';
import { BODY_RGB, HAZARD_ZONE, ZONE } from './systemMap';
import { lookOf } from './stationLook';
import { Poi } from '../src/sim/galaxy';

const rich = (extra: Partial<Chart> = {}): Chart => ({
  ...chart({ x: 40_000, z: -90_000, hx: 0, hz: -1 }, ICE),
  sites: [
    { index: 0, kind: Poi.Pulsar, x: 250_000, z: 60_000, glyph: '✦', dim: false },
    { index: 1, kind: Poi.IonStorm, x: -100_000, z: -200_000, glyph: '≈', dim: false },
    { index: 2, kind: Poi.Beacon, x: 120_000, z: 220_000, glyph: '!', dim: true },
  ],
  station: { name: 'LANTERN DEPOT', x: 300_000, z: -120_000, type: 1 },
  traffic: [{ x: 10_000, z: 20_000 }, { x: -150_000, z: 100_000 }, { x: 200_000, z: -40_000 }],
  ...extra,
});

describe('the upgraded map (F6)', () => {
  const t = (l: MapLayout) => text(l);
  it('shows the list of bodies with distance and cruise time, and the selected one in detail', () => {
    const l = layoutMap(rich(), GAS, 160, 45), s = t(l);
    expect(l.list).toBe(true);
    for (const b of l.chart.bodies) expect(s).toContain(b.name);
    expect(s).toContain(fmtDist(3000)); expect(s).toContain(fmtTime(cruiseEta(3000)));
    for (const w of ['BODIES', 'DISTANCE', 'CRUISE', 'FLYING', '[ set course ]']) expect(s, w).toContain(w);
    expect(s).toContain('LANTERN DEPOT'); expect(s).toContain('3 SITES KNOWN'); expect(s).toContain('3 SHIPS IN RANGE');
  });
  it('a list row is a hit; up and down walk the list in order, wrapping; left and right are by place', () => {
    const l = layoutMap(rich(), HOME, 160, 45);
    expect(l.hits.filter(h => h.body === GAS).length).toBeGreaterThanOrEqual(2); // its mark or name, and its row
    const n = system.bodies.length;
    expect(pressMap(l, 'down').selected).toBe((HOME + 1) % n);
    expect(pressMap(layoutMap(rich(), 0, 160, 45), 'up').selected).toBe(n - 1);
    expect(pressMap(l, 'left').selected).toBe(ICE);
    const row = l.hits.filter(h => h.body === DESERT).sort((a, b) => b.x - a.x)[0];
    expect(clickMap(l, row.x + 2, row.y)).toEqual({ selected: DESERT, event: null });
  });
  it('without the room for a list (narrow), the arrows keep to the map', () => {
    const l = layoutMap(rich(), HOME, 80, 22);
    expect(l.list).toBe(false);
    expect(pressMap(l, 'up').selected).toBe(LAVA);
  });
  it('draws the body glyph in its kind colour, the target marker over the course body, and a legend', () => {
    const l = layoutMap(rich(), HOME, 160, 45), c = painted(l);
    const col = (i: number) => colourAt(l, l.bodies[i].x, l.bodies[i].y);
    expect(col(LAVA)).toEqual(BODY_RGB.lava); expect(col(DESERT)).toEqual(BODY_RGB.desert); expect(col(GAS)).toEqual(BODY_RGB.gas);
    expect(glyph(c, l.bodies[ICE].x, l.bodies[ICE].y - 1)).toBe('▼');
    const s = t(l);
    for (const w of ['terran', 'lava', 'moon', 'target', 'orbit', 'hazard']) expect(s, w).toContain(w);
  });
  it('draws orbit rings round the star on free cells', () => {
    const l = layoutMap(rich(), HOME, 160, 45);
    expect(l.runs.filter(r => r.text === '·' && r.rgb === MAP.ring).length).toBeGreaterThan(60);
  });
  it('shades hazard zones, draws the station by its type and neutral grey ship dots', () => {
    const l = layoutMap(rich(), HOME, 160, 45), s = t(l);
    expect(s).toContain(ZONE);
    expect(HAZARD_ZONE[Poi.Pulsar]).toBeGreaterThan(0);
    expect(s).toContain(lookOf(1).glyph);
    const dots = l.runs.filter(r => r.text === '∙');
    expect(dots.length).toBeGreaterThanOrEqual(2);
    for (const d of dots) { expect(d.rgb[0]).toBe(d.rgb[1]); expect(d.rgb[2]).toBeGreaterThanOrEqual(d.rgb[0]); expect(d.rgb[0]).toBeLessThan(1); }
    expect(t(layoutMap(rich({ traffic: [] }), HOME, 160, 45))).not.toContain('∙ ship'.slice(0, 0) + '3 SHIPS');
  });
  it('has the ship with its heading and a ruler line with distance and time to the selected body', () => {
    const l = layoutMap(rich({ course: -1 }), LAVA, 160, 45);
    expect(l.runs.some(r => r.text === '·' && r.rgb === MAP.ruler)).toBe(true);
    const d = fmtDist(l.chart.bodies[LAVA].distance), eta = fmtTime(cruiseEta(l.chart.bodies[LAVA].distance));
    expect(t(l).replace(/\n/g, ' ')).toContain(`${d} ~${eta}`);
    expect(glyph(painted(l), l.you.x, l.you.y)).toBe('@');
    // none to the body the ship is at
    const here = layoutMap(rich({ course: -1, bodies: rich().bodies.map((b, i) => ({ ...b, here: i === LAVA })) }), LAVA, 160, 45);
    expect(here.runs.some(r => r.rgb === MAP.ruler)).toBe(false);
  });
  it('draws a scale bar of a nice length with its figure', () => {
    const l = layoutMap(rich(), HOME, 160, 45), s = t(l);
    expect(s).toMatch(/├─+┤ (1|2|5)(0+k| ?\d{0,3}k|M)/);
  });
  it('zooms: a column spans fewer units, bodies off the view are not drawn, the view follows the focus', () => {
    const whole = layoutMap(rich(), HOME, 160, 45);
    const z = layoutMap(rich(), HOME, 160, 45, { zoom: 3, fx: system.bodies[HOME].pos.x, fz: system.bodies[HOME].pos.z });
    expect(z.colUnits).toBeLessThan(whole.colUnits / 3);
    sound(z); expect(z.bodies[HOME].x).toBeCloseTo((z.box.x + 1 + (z.box.w - 1 - 34 - 1) / 2), -0.5);
    const hidden = system.bodies.map((_, i) => i).filter(i => i !== HOME && !z.hits.some(h => h.body === i && h.w > 0 && h.x < z.box.x + z.box.w - 35 && h.x >= z.box.x));
    expect(hidden.length).toBeGreaterThan(0);
    const moved = layoutMap(rich(), HOME, 160, 45, { zoom: 3, fx: system.bodies[ICE].pos.x, fz: system.bodies[ICE].pos.z });
    expect(moved.bodies[ICE].x).toBeLessThan(moved.bodies[HOME].x);
    sound(moved);
  });
  it('never spills at any zoom or focus, on any grid', () => {
    for (const zoom of [0, 1, 4, 8]) for (const [fx, fz] of [[0, 0], [370_000, 0], [-390_000, 400_000], [5e6, -5e6]]) {
      for (const [cols, rows] of [[80, 22], [160, 45], [100, 30]]) sound(layoutMap(rich(), 2, cols, rows, { zoom, fx, fz }), `z${zoom} ${fx},${fz} ${cols}x${rows}`);
    }
  });
  it('is the same as before at zoom 0 with the whole view', () => {
    expect(layoutMap(rich(), 0, 160, 45).view).toBe(VIEW0);
  });
});

describe('the map at the three UI sizes with the longest names (F6)', () => {
  const longNames = (c: Chart): Chart => ({
    ...c, system: 'WWWWWWWWWWWWWWWWWWWW',
    bodies: c.bodies.map((b, i) => ({ ...b, name: 'WWWWWWWWWWWWWWWWWWWW', label: 'GAS GIANT OF THE FAR REACHES', ...(i % 2 ? { given: 'THE PILOTS OWN VERY LONG NAME' } : {}) })),
    station: { name: 'WWWWWWWWWWWWWWWW ARMORY', x: 300_000, z: -120_000, type: 1 },
  });
  const c = longNames(rich());
  for (const [W, H] of [[1280, 720], [1920, 1080], [2560, 1440]]) for (const chosen of UI_LEVELS) {
    it(`${W}x${H} ${chosen}`, () => {
      const level = levelFor(chosen, W, H, 8, NEED.map), g = uiGrid(W, H, 8, level);
      for (const sel of [0, 3, 5]) for (const view of [VIEW0, { zoom: 2, fx: 0, fz: 0 }]) sound(layoutMap(c, sel, g.cols, g.rows, view), `${W}x${H} ${chosen} sel ${sel}`);
    });
  }
});

describe('label placement (F6)', () => {
  it('names never overlap each other or anything, even for bodies on top of each other', () => {
    const base = chart({}, -1);
    const crowd: Chart = { ...base, bodies: base.bodies.map((b, i) => ({ ...b, x: 100_000 + (i % 2) * 3000, z: 50_000 + i * 2500 })) };
    for (const [cols, rows] of [[100, 30], [160, 45], [80, 22]]) {
      const l = layoutMap(crowd, 0, cols, rows);
      sound(l, `crowd ${cols}x${rows}`);
      const names = l.runs.filter(r => /HELIX/.test(r.text) && r.y > l.box.y && r.x < l.box.x + l.box.w - 36);
      for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) {
        if (names[a].y !== names[b].y) continue;
        expect(names[a].x + names[a].text.length <= names[b].x || names[b].x + names[b].text.length <= names[a].x).toBe(true);
      }
    }
  });
  it('a name is dropped rather than put over a mark', () => {
    const base = chart({}, -1);
    const tight: Chart = { ...base, bodies: base.bodies.map(b => ({ ...b, x: 5000, z: 5000 })) };
    sound(layoutMap(tight, 0, 100, 30), 'tight');
  });
});
