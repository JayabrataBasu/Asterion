import { hash2 } from '../src/core/util';
import { describe, expect, it } from 'vitest';
import { Galaxy, N_SYS, Poi } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { STATION_NAMES as NAMES2D } from '../src/sim/world';
import { stationName } from '../src/game/contracts';
import { qRotate, v3 } from './math';
import { keepOut, placeSites } from './sites';
import {
  ARRIVE_SPEED, CRUISE_BASE, CRUISE_DROP, DOCK_RANGE, DOCK_SIT, DOCK_SPEED, KEEP_OUT, LAUNCH_OUT, LAUNCH_SPEED, PROMPT_RANGE, STATION_BODY_CLEAR, STATION_HAZARD_CLEAR,
  STATION_SITE_CLEAR, Station, StationType, canDockAt, cruiseCap, dockedPose, firstWealth, hasStation, launchPose, poseQ, stationOf,
  stationTable, stationTypeOf,
} from './stations';
import { makeSystem } from './system';

const systemsOf = (seed: number) => { const g = new Galaxy(seed); return { g, systems: g.systems.map(s => (s.id === 0 && seed === 1 ? makeSystem() : makeSystem(s, seed))) }; };
const { g, systems } = systemsOf(1);

describe('which systems have a station', () => {
  it('reads the galaxy\'s first wealth exactly', () => {
    for (const seed of [1, 7, 12345]) {
      const fresh = new Galaxy(seed).state().sys;
      for (let i = 0; i < N_SYS; i++) expect(firstWealth(seed, i)).toBeCloseTo(fresh[i].wealth, 12);
    }
  });
  it('HELIX always; about half of the 40 in each galaxy; one in range of HELIX', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 99, 4242]) {
      const t = stationTable(seed), gal = new Galaxy(seed);
      expect(t.length).toBe(N_SYS);
      expect(t[0]).toBe(true);
      const n = t.filter(Boolean).length;
      expect(n).toBeGreaterThanOrEqual(12); expect(n).toBeLessThanOrEqual(28);
      const others = gal.systems.filter(s => s.id !== 0), inRange = others.filter(s => gal.dist(0, s.id) <= WREN.jumpRange);
      if (inRange.length) expect(inRange.some(s => t[s.id])).toBe(true);
      else expect(t[others.sort((a, b) => gal.dist(0, a.id) - gal.dist(0, b.id))[0].id]).toBe(true);   // galaxy 5: none in range
    }
  });
  it('richer and larger systems have them more', () => {
    const t = stationTable(1), rich = g.systems.filter(s => s.id && firstWealth(1, s.id) > 0.7), poor = g.systems.filter(s => s.id && firstWealth(1, s.id) < 0.4);
    const share = (l: typeof rich) => l.filter(s => t[s.id]).length / Math.max(1, l.length);
    expect(share(rich)).toBeGreaterThan(share(poor));
  });
  it('is deterministic', () => {
    expect(stationTable(3)).toEqual([...stationTable(3)]);
    expect(hasStation(1, 0)).toBe(true);
  });
});

describe('type and name', () => {
  it('HELIX has a depot; the others in the 2D shares, the black market third split in two (M5d H1)', () => {
    expect(stationTypeOf(1, 0)).toBe(StationType.Depot);
    const n = [0, 0];
    for (let seed = 1; seed <= 25; seed++) for (let i = 1; i < N_SYS; i++) { const t = stationTypeOf(seed, i); expect(t === 0 || t === 1).toBe(true); n[t]++; }
    const all = n[0] + n[1];
    expect(n[0] / all).toBeGreaterThan(0.46); expect(n[0] / all).toBeLessThan(0.6);
    expect(n[1] / all).toBeGreaterThan(0.4); expect(n[1] / all).toBeLessThan(0.54);
  });
  it('a system the 2D game gives a black market gets a Depot or an Armory, the same each time, and the first 75% are as before', () => {
    let moved = 0;
    for (let seed = 1; seed <= 25; seed++) for (let i = 1; i < N_SYS; i++) {
      const h = hash2(i * 7 + 3, (seed & 0xffff) + 11), t = stationTypeOf(seed, i);
      expect(stationTypeOf(seed, i)).toBe(t);
      if (h < 0.4) expect(t).toBe(StationType.Depot); else if (h < 0.75) expect(t).toBe(StationType.Armory); else moved++;
      expect(NAMES2D[t]).not.toBe('BLACK MARKET');
    }
    expect(moved).toBeGreaterThan(50);
  });
  it('is named by the 2D stationName with the 2D type names', () => {
    const d = stationOf(systems[0])!;
    expect(d.name).toBe(stationName(0, 0, 0, 0, 'DEPOT'));
    expect(d.name.endsWith(' DEPOT')).toBe(true);
    for (const sys of systems) {
      const s = stationOf(sys);
      if (!s) continue;
      const gs = g.systems[sys.id];
      expect(s.name).toBe(stationName(gs.saltX, gs.saltY, 0, 0, NAMES2D[s.type]));
    }
  });
});

describe('placement over all 40 systems', () => {
  for (const seed of [1, 2, 3]) it(`galaxy ${seed}: every station placed clear of bodies, rings, moons and sites`, () => {
    const { systems: list } = seed === 1 ? { systems } : systemsOf(seed);
    let n = 0;
    for (const sys of list) {
      const s = stationOf(sys);
      expect(!!s).toBe(hasStation(seed, sys.id));
      if (!s) continue;
      n++;
      for (const b of sys.bodies) expect(Math.hypot(s.pos.x - b.pos.x, s.pos.y - b.pos.y, s.pos.z - b.pos.z)).toBeGreaterThanOrEqual(keepOut(b) + STATION_BODY_CLEAR - 1);
      for (const t of placeSites(sys)) {
        const hz = t.kind === Poi.Pulsar || t.kind === Poi.IonStorm || t.kind === Poi.Comet || t.kind === Poi.OreBelt;
        expect(Math.hypot(s.pos.x - t.pos.x, s.pos.y - t.pos.y, s.pos.z - t.pos.z)).toBeGreaterThanOrEqual((hz ? STATION_HAZARD_CLEAR : STATION_SITE_CLEAR) - 1);
      }
      // near its anchor body: within a short cruise
      const a = sys.bodies[s.anchor];
      expect(Math.hypot(s.pos.x - a.pos.x, s.pos.y - a.pos.y, s.pos.z - a.pos.z)).toBeLessThan(keepOut(a) + 40_000);
      expect(Math.hypot(s.axis.x, s.axis.y, s.axis.z)).toBeCloseTo(1, 6);
      expect(Math.abs(s.axis.x * s.up.x + s.axis.y * s.up.y + s.axis.z * s.up.z)).toBeLessThan(1e-6);
    }
    expect(n).toBeGreaterThan(10);
  });
  it('HELIX\'s stands by the home world', () => {
    expect(stationOf(systems[0])!.anchor).toBe(0);
  });
  it('is the same for a new galaxy of the same seed', () => {
    const g2 = new Galaxy(1);
    for (const s of g2.systems) expect(stationOf(s.id === 0 ? makeSystem() : makeSystem(s, 1))).toEqual(stationOf(systems[s.id]));
  });
});

describe('poses', () => {
  const d = stationOf(systems[0])!, origin = v3(10, 20, 30);
  it('docked: out along the bay facing in; launched: farther out facing away with a short speed', () => {
    const p = dockedPose(d, origin), l = launchPose(d, origin);
    const c = v3(d.pos.x - origin.x, d.pos.y - origin.y, d.pos.z - origin.z);
    expect(Math.hypot(p.pos.x - c.x, p.pos.y - c.y, p.pos.z - c.z)).toBeCloseTo(DOCK_SIT, 3);
    expect(Math.hypot(l.pos.x - c.x, l.pos.y - c.y, l.pos.z - c.z)).toBeCloseTo(LAUNCH_OUT, 3);
    expect(LAUNCH_OUT).toBeGreaterThan(KEEP_OUT); expect(DOCK_SIT).toBeGreaterThan(KEEP_OUT);
    expect(p.fwd.x * d.axis.x + p.fwd.y * d.axis.y + p.fwd.z * d.axis.z).toBeCloseTo(-1, 6);
    expect(l.fwd.x * d.axis.x + l.fwd.y * d.axis.y + l.fwd.z * d.axis.z).toBeCloseTo(1, 6);
    expect(l.speed).toBe(LAUNCH_SPEED); expect(p.speed).toBe(0);
    const q = poseQ(l, { x: 0, y: 0, z: 0, w: 1 }), nose = qRotate(v3(), q, v3(0, 0, -1));
    expect(nose.x).toBeCloseTo(l.fwd.x, 5); expect(nose.y).toBeCloseTo(l.fwd.y, 5); expect(nose.z).toBeCloseTo(l.fwd.z, 5);
  });
  it('the launch pose can dock again at once (slow, in range)', () => {
    expect(canDockAt(LAUNCH_OUT, LAUNCH_SPEED, false)).toBe(true);
    expect(canDockAt(DOCK_RANGE + 1, 0, false)).toBe(false);
    expect(canDockAt(100, DOCK_SPEED + 1, false)).toBe(false);
    expect(canDockAt(100, 0, true)).toBe(false);
  });
});

describe('the approach', () => {
  const d = stationOf(systems[0])!;
  const ship = () => ({ pos: v3(), prevPos: v3(), vel: v3(), cruising: false });
  function station() { const s = new Station(d); s.enabled = true; s.look(v3()); return s; }
  it('prompts: slow down, then E to dock; nothing far, in a fight or when off', () => {
    const s = station(), r = s.rel;
    s.update(v3(r.x + 3000, r.y, r.z), v3(400, 0, 0), false, false);
    expect(s.canDock).toBe(false); expect(s.prompt).toContain('SLOW');
    s.update(v3(r.x + 3000, r.y, r.z), v3(40, 0, 0), false, false);
    expect(s.canDock).toBe(true); expect(s.prompt).toBe(`${d.name} - E TO DOCK`);
    s.update(v3(r.x + PROMPT_RANGE + 10, r.y, r.z), v3(), false, false);
    expect(s.prompt).toBe('');
    s.update(v3(r.x + 3000, r.y, r.z), v3(), false, true);
    expect(s.canDock).toBe(false); expect(s.prompt).toBe('');
    s.enabled = false; s.update(v3(r.x + 3000, r.y, r.z), v3(), false, false);
    expect(s.canDock).toBe(false); expect(s.prompt).toBe('');
    const none = new Station(null); none.enabled = true; none.update(v3(), v3(), false, false);
    expect(none.shown).toBe(false); expect(none.prompt).toBe('');
  });
  it('a cruise heading for it slows with the gap and ends by it; one passing by is left alone', () => {
    const s = station(), r = s.rel, sh = ship();
    // cruise straight at it from 70 000 out, at the cruise top speed
    sh.pos.x = r.x + 70_000; sh.pos.y = r.y; sh.pos.z = r.z; sh.cruising = true;
    let t = 0;
    while (sh.cruising && t < 60) {
      Object.assign(sh.prevPos, sh.pos);
      sh.vel.x = -20_000; sh.vel.y = 0; sh.vel.z = 0;
      sh.pos.x += sh.vel.x / 60;
      s.afterStep(sh);
      t += 1 / 60;
    }
    expect(sh.cruising).toBe(false);
    const d1 = sh.pos.x - r.x;
    expect(d1).toBeGreaterThan(KEEP_OUT); expect(d1).toBeLessThanOrEqual(CRUISE_DROP);
    expect(Math.hypot(sh.vel.x, sh.vel.y, sh.vel.z)).toBeLessThanOrEqual(ARRIVE_SPEED + 1e-6);
    expect(t).toBeLessThan(20);   // a short approach, not a crawl
    expect(cruiseCap(CRUISE_BASE)).toBe(ARRIVE_SPEED);
    expect(d1).toBeLessThan(KEEP_OUT + 800);   // a few hundred units off the keep-out, not thousands
    expect(ARRIVE_SPEED).toBeLessThan(DOCK_SPEED);   // the prompt is open where cruise ends
    expect(CRUISE_DROP).toBeLessThan(DOCK_RANGE);
    // passing across it: untouched
    const p = ship(); p.pos.x = r.x + 30_000; p.pos.y = r.y; p.pos.z = r.z + 10_000; p.cruising = true;
    Object.assign(p.prevPos, p.pos); p.vel.z = -20_000; p.pos.z += p.vel.z / 60;
    s.afterStep(p);
    expect(p.cruising).toBe(true); expect(p.vel.z).toBe(-20_000);
  });
  it('the cruise brake ramp never overshoots: the pace falls with the gap and never carries a step past the base', () => {
    let prev = Infinity;
    for (let d = 80_000; d >= CRUISE_DROP; d -= 500) {
      const c = cruiseCap(d);
      expect(c).toBeLessThanOrEqual(prev + 1e-9); prev = c;
      expect(d - c / 60).toBeGreaterThan(CRUISE_BASE);   // one 60 Hz step at the cap leaves the ramp's base behind
    }
    expect(cruiseCap(CRUISE_DROP)).toBeLessThanOrEqual(ARRIVE_SPEED * 1.0001);
  });
  it('the keep-out pushes the ship to its surface and takes the speed going in, no more', () => {
    const s = station(), r = s.rel, sh = ship();
    sh.pos.x = r.x + 500; sh.pos.y = r.y; sh.pos.z = r.z; sh.vel.x = -50; sh.vel.y = 30;
    s.afterStep(sh);
    expect(Math.hypot(sh.pos.x - r.x, sh.pos.y - r.y, sh.pos.z - r.z)).toBeCloseTo(KEEP_OUT, 3);
    expect(sh.vel.x).toBeCloseTo(0, 9); expect(sh.vel.y).toBe(30);
  });
});

describe('on the maps', () => {
  it('the system map shows the station by its glyph and in its legend; the galaxy chart marks visited systems with one', async () => {
    const { SystemFlight } = await import('./systemFlight');
    const { chartOf, layoutMap } = await import('./systemMap');
    const { galaxyChartOf, layoutChart } = await import('./chart');
    const { newVoyage } = await import('./voyage');
    const { STATION_GLYPH } = await import('./stations');
    const flight = new SystemFlight(makeSystem(), 'home', 'space'), st = new Station(stationOf(systems[0])); st.enabled = true;
    const c = chartOf(flight, -1, [], null, st);
    expect(c.station?.name).toBe(st.name);
    const text = layoutMap(c, 0, 120, 40).runs.map(r => r.text).join('');
    expect(text).toContain(STATION_GLYPH); expect(text).toContain('dock');
    expect(chartOf(flight, -1).station).toBeUndefined();
    const v = newVoyage(1), gc = galaxyChartOf(v);
    expect(gc.systems[0].station).toBe(st.name);
    expect(gc.systems.filter(s => s.fog !== 2).every(s => s.station === '')).toBe(true);
    const runs = layoutChart(gc, 0, 120, 45).runs.map(r => r.text).join('\n');
    expect(runs).toContain(STATION_GLYPH); expect(runs).toContain(st.name); expect(runs).toContain("STATIONS ");
  });
});

describe('the radar', () => {
  it('a target after the bodies and the sites is the station, while it shows', async () => {
    const { newNavView, targetAt } = await import('./navHud');
    const { Sites } = await import('./sites');
    const sys = makeSystem(), sites = new Sites(sys), st = new Station(stationOf(sys)); st.look(v3());
    const v = newNavView([], sys.bodies.map(b => b.radius), 'HELIX', 'STAR', sys.bodies.map(b => b.pos));
    v.sites = sites; v.station = st; v.target = sys.bodies.length + sites.count;
    expect(targetAt(v)).toBeNull();
    st.enabled = true;
    expect(targetAt(v)).toBe(st.rel);
  });
});
