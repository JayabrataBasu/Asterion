import { describe, expect, it } from 'vitest';
import { CHARSET } from '../../src/gfx/atlas';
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
  });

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
    expect(text(layoutMap(chart(), 0, 160, 45))).toContain('Tab close   Esc pause menu');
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
    expect(text(l)).toMatch(/HELIX IV {2,}ICE {2,}distance 4000/);
    expect(text(l)).toContain('[ set course ]');
    const r = layoutMap(chart(), RINGED, 80, 22), p = painted(r), at = r.bodies[RINGED];
    expect([-2, -1, 0, 1, 2].map(d => glyph(p, at.x + d, at.y)).join('')).toBe('[(●)]');
  });

  it('draws the course: dots from the ship to the body, which takes the course colour', () => {
    const none = layoutMap(chart(), HOME, 160, 45);
    const dots = (l: MapLayout) => l.runs.filter(r => r.text === '·');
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
