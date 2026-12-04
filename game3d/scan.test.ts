import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { ARRIVE_RADII } from './hyperspace';
import { v3 } from './math';
import { newNavView, type NavView } from './navHud';
import {
  MOON, PROMPT_MAX, SITE, SITES_SCANNABLE, SCAN_COOLDOWN, SCAN_DECAY, SCAN_TIME, Scanner, bodiesIn, bodyKey, bodyValue, factsOf, finishScan, moonKey,
  sensorRange, surveyOf,
} from './scan';
import { SCALE } from './scale';
import { BeaconKind, SITE_SCAN_RANGE, Sites, beaconKindOf, siteKey } from './sites';
const seedOfBeacon = (k: BeaconKind): number => { for (let i = 1; i < 999; i++) if (beaconKindOf(i / 1000) === k) return i / 1000; throw new Error('no seed'); };
import { makeSystem } from './system';
import { newVoyage, parseVoyage, serialiseVoyage } from './voyage';

const DT = 1 / 60;
const sys = makeSystem();   // HELIX
const RANGE = sensorRange();

/** The flight's view of `sys` with body `active` the one flown and the ship `up` above the surface of it, on +z. */
function viewAt(active: number, up: number): NavView {
  const b = sys.bodies, a = b[active];
  const rel = b.map(x => v3(x.pos.x - a.pos.x, x.pos.y - a.pos.y, x.pos.z - a.pos.z));
  const view = newNavView(b.map(x => x.name), b.map(x => x.radius), sys.name, sys.starName, rel);
  Object.assign(view, { pos: v3(0, 0, a.radius + up), active });
  return view;
}
/** Steps the scanner `seconds` holding the key; returns [the id finished, the seconds it took]. */
function hold(sc: Scanner, v: NavView, seconds: number, done: number[] = []): [number, number] {
  for (let t = 0; t < seconds; t += DT) { const id = sc.step(DT, true, v, done); if (id >= 0) return [id, t + DT]; }
  return [-1, seconds];
}

describe('the numbers of 2D', () => {
  it('has the Wren\'s sensor range and scan rate and the 2D scan times', () => {
    expect(WREN.sensorRange).toBe(600); expect(WREN.scanRate).toBe(1);
    expect(SCAN_TIME).toBe(2.5); expect(SCAN_DECAY).toBe(2); expect(SCAN_COOLDOWN).toBe(0.8);
  });
  it('values a body at 15 + 0.8 x radius, 20 more for a gas giant', () => {
    expect(bodyValue(38, false)).toBe(45); expect(bodyValue(52, false)).toBe(57); expect(bodyValue(90, true)).toBe(107);
    expect(bodyValue(0, false)).toBe(15);
  });
  it('gives temperature, composition and radius as 2D does', () => {
    expect(factsOf('terran', 32, 38)).toEqual({ temp: 288, comp: 'N2 78% O2 21% AR 1%  OCEANS', km: 4940 });
    expect(factsOf('gas', 0, 90)).toMatchObject({ temp: 140 - 32, km: 11700 });
    expect(factsOf('lava', 63, 40).temp).toBe(900 + 31);
    expect(factsOf('ice', 0, 40).comp).toBe('H2O ICE 90% CO2 8%');
    expect(factsOf('desert', 32, 40).comp).toBe('FE2O3 41% SIO2 38%  DUST');
  });
});

describe('the range', () => {
  it('is the 2D range in 3D units: 600 x 150 from the surface', () => {
    expect(RANGE).toBe(90000);
    expect(sensorRange(100, 600)).toBe(60000);
  });
  it('reaches a body from deep-space arrival, from orbit and from a cruise\'s drop-out, in every system', () => {
    const g = new Galaxy(1);
    for (let id = 0; id < 40; id++) {
      const s = makeSystem(g.systems[id], 1);
      for (const b of s.bodies) {
        expect((ARRIVE_RADII - 1) * b.radius, `${s.name} ${b.name} arrival`).toBeLessThan(RANGE);
        expect(3 * b.radius, `${b.name} orbit`).toBeLessThan(RANGE);
      }
    }
  });
  it('does not reach one body from another\'s side of the system', () => {
    const bodies = sys.bodies;
    for (const a of bodies) for (const b of bodies) {
      if (a === b) continue;
      const d = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z) - b.radius;
      expect(d - a.radius, `${a.name} to ${b.name}`).toBeGreaterThan(RANGE);
    }
  });
  it('takes the nearest unscanned body in range, from its surface', () => {
    const sc = new Scanner(sys);
    sc.step(DT, false, viewAt(0, RANGE - 100), []);
    expect(sc.near).toBe(0);
    sc.step(DT, false, viewAt(0, RANGE + 100), []);
    expect(sc.near).toBe(-1); expect(sc.prompt).toBe('');
    sc.step(DT, false, viewAt(0, 1000), [bodyKey(sys.bodies[0].seed, sc.radius2d(0))]);
    expect(sc.near).toBe(-1);   // already recorded: not a candidate
  });
});

describe('scanning', () => {
  it('takes 2.5 s at scan rate 1', () => {
    const sc = new Scanner(sys), v = viewAt(0, 5000);
    const [id, t] = hold(sc, v, 5);
    expect(id).toBe(0); expect(t).toBeGreaterThanOrEqual(2.5 - 1e-9); expect(t).toBeLessThan(2.5 + DT * 1.5);
  });
  it('divides the time by the scan rate', () => {
    for (const rate of [0.7, 1, 2.2]) {
      const [id, t] = hold(new Scanner(sys, rate), viewAt(0, 5000), 10);
      expect(id).toBe(0); expect(Math.abs(t - 2.5 / rate)).toBeLessThan(DT * 1.5);
    }
  });
  it('takes twice as long when slowed (the hook for nebulae and ion storms)', () => {
    const sc = new Scanner(sys); sc.slowed = true;
    const [id, t] = hold(sc, viewAt(0, 5000), 10);
    expect(id).toBe(0); expect(Math.abs(t - 5)).toBeLessThan(DT * 1.5);
  });
  it('does not scan unless the key is held, and lets progress fall at 2 a second when it is let go', () => {
    const sc = new Scanner(sys), v = viewAt(0, 5000);
    for (let i = 0; i < 30; i++) expect(sc.step(DT, false, v, [])).toBe(-1);
    expect(sc.progress).toBe(0);
    hold(sc, v, 1);
    expect(sc.progress).toBeCloseTo(0.4, 1);
    for (let i = 0; i < 12; i++) sc.step(DT, false, v, []);   // 0.2 s
    expect(sc.progress).toBeCloseTo(0.4 - 0.2 * SCAN_DECAY, 1);
    for (let i = 0; i < 60; i++) sc.step(DT, false, v, []);
    expect(sc.progress).toBe(0); expect(sc.scanning).toBe(-1);
  });
  it('starts again when the candidate changes, and waits 0.8 s after a scan', () => {
    const sc = new Scanner(sys), v = viewAt(0, 5000);
    hold(sc, v, 1);
    expect(sc.progress).toBeGreaterThan(0.3);
    // the ship is now nearer body 1: the progress is not carried over
    const w = viewAt(1, 5000);
    sc.step(DT, true, w, []);
    expect(sc.scanning).toBe(1); expect(sc.progress).toBeLessThan(0.02);
    const sc2 = new Scanner(sys);
    const [id] = hold(sc2, v, 5);
    expect(id).toBe(0);
    const done = [sc2.keyOf(0)];
    const [id2, t2] = hold(sc2, w, 10, done);   // body 1 right after: 0.8 s wait, then 2.5 s
    expect(id2).toBe(1); expect(Math.abs(t2 - (SCAN_COOLDOWN + 2.5))).toBeLessThan(DT * 2);
  });
  it('scans the moon of the body flown', () => {
    const home = sys.bodies.findIndex(b => b.moon), sc = new Scanner(sys), v = viewAt(home, 100000);
    v.moon = { center: v3(0, 0, sys.bodies[home].radius + 100000 - 3000), radius: 1700 };
    expect(sc.step(DT, false, v, [])).toBe(-1);
    expect(sc.near).toBe(MOON + home);
    expect(sc.prompt).toContain('MOON');
    const [id] = hold(sc, v, 5);
    expect(id).toBe(MOON + home);
    expect(sc.kindOf(id)).toBe('moon'); expect(sc.keyOf(id)).toBe(moonKey(sys.bodies[home].seed));
    expect(sc.keyOf(id)).not.toBe(sc.keyOf(home));
  });
  it('keeps its prompts as strings made once, short enough for the cluster', () => {
    const sc = new Scanner(sys), v = viewAt(0, 5000);
    sc.step(DT, false, v, []); const p = sc.prompt;
    expect(p).toBe('Q SCAN HELIX I TERRAN');
    for (let i = 0; i < 10; i++) { sc.step(DT, false, v, []); expect(sc.prompt).toBe(p); }
    sc.step(DT, true, v, []);
    expect(sc.prompt).toBe('SCANNING HELIX I TERRAN');
    const g = new Galaxy(1);
    for (let id = 0; id < 40; id++) {
      const s = makeSystem(g.systems[id], 1), c = new Scanner(s);
      for (let i = 0; i < s.bodies.length; i++) {
        const vv = newNavView([], s.bodies.map(b => b.radius), s.name, s.starName, s.bodies.map(b => v3(b.pos.x - s.bodies[i].pos.x, b.pos.y - s.bodies[i].pos.y, b.pos.z - s.bodies[i].pos.z)));
        vv.pos = v3(0, 0, s.bodies[i].radius + 1000); vv.active = i;
        c.step(DT, false, vv, []); expect(c.prompt.length).toBeLessThanOrEqual(PROMPT_MAX);
      }
    }
  });
  it('reset forgets the scan', () => {
    const sc = new Scanner(sys); hold(sc, viewAt(0, 5000), 1);
    sc.reset(); expect(sc.progress).toBe(0); expect(sc.prompt).toBe('');
  });
});

describe('keys and survey', () => {
  it('keys are positive, differ across the bodies of every system, and follow the 2D formula before the mask', () => {
    const g = new Galaxy(1);
    for (let id = 0; id < 40; id++) {
      const s = makeSystem(g.systems[id], 1), sc = new Scanner(s), keys = new Set<number>();
      for (let i = 0; i < s.bodies.length; i++) {
        if (s.bodies[i].rogue !== undefined) continue;   // scanned as its site (largeSites.test.ts)
        keys.add(sc.keyOf(i)); if (s.bodies[i].moon) keys.add(moonKey(s.bodies[i].seed));
        expect(sc.keyOf(i)).toBeGreaterThan(-1000);
      }
      expect(keys.size, s.name).toBe(bodiesIn(s));
    }
    expect(bodyKey(5, 38)).toBe(((Math.round(5 * 9973) * 131 + Math.round(38 * 3)) & 0x3fffffff));
  });
  it('counts planets and moons', () => {
    expect(bodiesIn(sys)).toBe(sys.bodies.length + sys.bodies.filter(b => b.moon).length);
  });
  it('is Galaxy.survey now that sites can be scanned (bodies and sites), and bodies only when asked', () => {
    const g = new Galaxy(1), n = bodiesIn(sys), all = n + g.systems[0].pois.length;
    expect(SITES_SCANNABLE).toBe(true);
    expect(surveyOf(g, 0, n)).toBe(0);
    g.recordScan(123); g.recordScan(456);
    expect(surveyOf(g, 0, n)).toBeCloseTo(2 / all, 12);
    expect(surveyOf(g, 0, n)).toBe(g.survey(0, n));
    expect(surveyOf(g, 0, n, false)).toBeCloseTo(2 / n, 12);
    g.recordScan(-1000);   // a resolved site is no scan
    expect(surveyOf(g, 0, n)).toBeCloseTo(2 / all, 12);
    g.recordScan(-1);      // a scanned site is
    expect(surveyOf(g, 0, n)).toBeCloseTo(3 / all, 12);
  });
  it('does not make the scanned list of a system it only reads', () => {
    const g = new Galaxy(1);
    surveyOf(g, 7, 4);
    expect(g.st.scanned[7]).toBeUndefined();
  });
});

describe('a finished scan', () => {
  it('records it, adds its value, names it with the pilot tag and reports the survey', () => {
    const v = newVoyage(1), sc = new Scanner(sys), n = bodiesIn(sys);
    const r = finishScan(v, sc, 0)!;
    expect(r).not.toBeNull();
    expect(v.data).toBe(bodyValue(sc.radius2d(0), false)); expect(r.value).toBe(v.data);
    expect(r.name).toBe(v.galaxy.discoveryName(0, sc.keyOf(0)));
    expect(r.name).toContain(`[${v.galaxy.pilot}]`); expect(r.name.startsWith('HELIX-')).toBe(true);
    expect(v.galaxy.scannedIn(0)).toEqual([sc.keyOf(0)]);
    expect(r.survey).toBeCloseTo(1 / (n + v.galaxy.systems[0].pois.length), 12); expect(r.fully).toBe(false);
    expect(r.body).toBe('HELIX I TERRAN'); expect(r.kind).toBe('terran');
    expect(finishScan(v, sc, 0)).toBeNull();           // twice: nothing
    expect(v.data).toBe(r.value);
  });
  it('values a gas giant 20 more and a moon by its own radius', () => {
    const v = newVoyage(1), sc = new Scanner(sys), gas = sys.bodies.findIndex(b => b.kind === 'gas'), home = sys.bodies.findIndex(b => b.moon);
    const r = finishScan(v, sc, gas)!;
    expect(r.value).toBe(Math.round(15 + 90 * 0.8 + 20)); expect(r.value).toBe(107);
    const m = finishScan(v, sc, MOON + home, 150 * 10)!;
    expect(m.kind).toBe('moon'); expect(m.value).toBe(15 + 8); expect(m.body).toBe(sys.bodies[home].name + ' MOON');
    expect(m.ring).toBe(false);
  });
  it('announces 100% once, in the galaxy\'s news, the sites counted', () => {
    const v = newVoyage(1), sc = new Scanner(sys, undefined, undefined, new Sites(sys));
    const ids: number[] = [];
    sys.bodies.forEach((b, i) => { ids.push(i); if (b.moon) ids.push(MOON + i); });
    sys.pois.forEach((_, i) => ids.push(SITE + i));
    const out = ids.map(id => finishScan(v, sc, id, 1500)!);
    expect(out.every(r => r !== null)).toBe(true);
    expect(out.filter(r => r.fully).length).toBe(1); expect(out.at(-1)!.fully).toBe(true); expect(out.at(-1)!.survey).toBe(1);
    expect(v.galaxy.st.news.filter(m => m === 'SURVEY OF HELIX COMPLETE').length).toBe(1);
    expect(v.data).toBeGreaterThan(150);
  });
  it('is for the system the galaxy is in only', () => {
    const v = newVoyage(1), other = new Scanner(makeSystem(v.galaxy.systems[3], 1));
    expect(finishScan(v, other, 0)).toBeNull(); expect(v.data).toBe(0);
  });
  it('survives a save: data, the scanned list, the survey, and the name it had', () => {
    const v = newVoyage(1), sc = new Scanner(sys);
    const a = finishScan(v, sc, 1)!, b = finishScan(v, sc, 2)!;
    const back = parseVoyage(serialiseVoyage(v));
    expect(back.kind).toBe('ok');
    if (back.kind !== 'ok') return;
    const w = back.voyage;
    expect(w.data).toBe(a.value + b.value);
    expect(w.galaxy.scannedIn(0)).toEqual([sc.keyOf(1), sc.keyOf(2)]);
    expect(surveyOf(w.galaxy, 0, bodiesIn(sys))).toBe(b.survey);
    expect(w.galaxy.discoveryName(0, sc.keyOf(1))).toBe(a.name);
    expect(finishScan(w, sc, 1)).toBeNull();            // still scanned after loading
  });
  it('sets no scan of Free flight in motion: a Scanner makes none by itself', () => {
    const sc = new Scanner(sys);
    expect(sc.progress).toBe(0); expect(sc.prompt).toBe(''); expect(sc.near).toBe(-1);
    expect(SCALE.radiusK).toBe(150);
  });
});

describe('scanning a site', () => {
  const sites = new Sites(sys);
  sites.enabled = true;
  (sites.list[0] as { seed: number }).seed = seedOfBeacon(BeaconKind.Both);
  const near = (i: number, by: number): NavView => {
    const v = viewAt(0, 0);
    sites.look(sys.bodies[0].pos);
    const r = sites.rel[i];
    Object.assign(v, { pos: v3(r.x + by, r.y, r.z), sites });
    return v;
  };
  it('scans a known site from nearer than SITE_SCAN_RANGE only, and reports its name and value', () => {
    expect(SITE_SCAN_RANGE).toBeLessThan(RANGE);
    const sc = new Scanner(sys, undefined, undefined, sites);
    expect(hold(sc, near(0, SITE_SCAN_RANGE * 1.2), 5)[0]).toBe(-1);
    const [id] = hold(sc, near(0, SITE_SCAN_RANGE * 0.5), 5);
    expect(id).toBe(SITE + 0);
    expect(sc.keyOf(id)).toBe(siteKey(0));
    const v = newVoyage(1), r = finishScan(v, sc, id)!;
    expect(r.kind).toBe('site'); expect(r.site).toBe(0); expect(r.body).toBe('BEACON ! SIGNAL+SALVAGE'); expect(r.value).toBe(20);
    expect(v.data).toBe(20); expect(v.galaxy.scannedIn(0)).toEqual([-1]);
  });
  it('offers no scan of a SALVAGE-only beacon, and a SIGNAL-only one is scanned like any (M5d H1)', () => {
    const was = sites.list[0].seed;
    (sites.list[0] as { seed: number }).seed = seedOfBeacon(BeaconKind.Salvage);
    expect(sites.scannable(0)).toBe(false);
    expect(hold(new Scanner(sys, undefined, undefined, sites), near(0, SITE_SCAN_RANGE * 0.3), 5)[0]).not.toBe(SITE + 0);
    (sites.list[0] as { seed: number }).seed = seedOfBeacon(BeaconKind.Signal);
    expect(sites.scannable(0)).toBe(true);
    const sc = new Scanner(sys, undefined, undefined, sites), [id] = hold(sc, near(0, SITE_SCAN_RANGE * 0.3), 5);
    expect(id).toBe(SITE + 0);
    expect(finishScan(newVoyage(1), sc, id)!.body).toBe('BEACON ! SIGNAL');
    (sites.list[0] as { seed: number }).seed = was;
  });
  it('does not scan a hidden quiet signal', () => {
    const sc = new Scanner(sys, undefined, undefined, sites);
    sites.sync([]);
    expect(hold(sc, near(1, 100), 5)[0]).toBe(-1);
  });
});
