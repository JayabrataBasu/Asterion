import { describe, expect, it } from 'vitest';
import { galaxyChartOf, layoutChart } from './chart';
import { STARTER_KEY, acceptJob, starterJob } from './jobs';
import { BUTTONS, drawerItems, newTouchState, visibleButtons } from './mobile';
import { Guide, Step, newGuideCtx } from './onboard';
import { starterSeed } from './starter';
import { newVoyage } from './voyage';
import { Travel } from './travel';
import type { Input } from './flight';
import { v3 } from './math';

const rnd = (): (() => number) => { let k = 7; return () => { k = (k * 16807) % 2147483647; return k / 2147483647; }; };
const fresh = () => newVoyage(starterSeed(rnd()));
void STARTER_KEY;

/** A voyage with the starter contract accepted, in flight. */
function flying() {
  const v = fresh(); const j = starterJob(v)!; expect(acceptJob(v, j.key)).toBe('');
  v.docked = false;
  const c = newGuideCtx(); c.flying = true; c.docked = false;
  c.jobKind = 0; c.jobSystem = j.to; c.jobSystemName = v.galaxy.systems[j.to].name; c.jobText = `DELIVER ${j.units} FOOD`; c.here = 0;
  return { v, j, c };
}

describe('the guide follows the active contract', () => {
  it('in flight it says where to go, then the autopilot, then dock; not "scan a planet"', () => {
    const { v, j, c } = flying(), g = new Guide();
    g.save.steps = (1 << Step.Job) | (1 << Step.Fit) | (1 << Step.Launch);   // the next step would be SCAN
    g.refresh(v, c);
    expect(g.line).toMatch(/DELIVER 6 FOOD: JUMP TO .*THEN DOCK/); expect(g.line).not.toMatch(/SCAN A PLANET/);
    expect(g.line).toContain(c.jobSystemName);
    c.here = j.to;
    g.refresh(v, c); expect(g.line).toMatch(/TARGET THE STATION/);
    c.targetSet = true; g.refresh(v, c); expect(g.line).toMatch(/PRESS I FOR THE AUTOPILOT, THEN DOCK \(E\)/);
    c.travelOn = true; g.refresh(v, c); expect(g.line).toMatch(/FLYING TO THE STATION/);
    c.travelOn = false; c.stationDist = 5200; g.refresh(v, c); expect(g.line).toMatch(/HOLD X TO AUTO-APPROACH, THEN DOCK/);
    c.docked = true; c.stationDist = Infinity; g.refresh(v, c); expect(g.line).not.toMatch(/PRESS I/);
  });
  it('says the phone\'s words on a phone', () => {
    const { v, j, c } = flying(), g = new Guide();
    g.save.steps = 7; c.touch = true; c.here = j.to; c.targetSet = true;
    g.refresh(v, c);
    expect(g.line).toMatch(/TAP GO TO FOR THE AUTOPILOT, THEN TAP DOCK/); expect(g.line).not.toMatch(/PRESS|MOUSE|\(E\)/);
  });
  it('a hunt counts kills; with no job the steps go on as before', () => {
    const { v, c } = flying(), g = new Guide();
    g.save.steps = 7; c.jobKind = 1; c.jobDone = 1; c.jobNeed = 3; g.refresh(v, c); expect(g.line).toMatch(/HUNT: 1 OF 3/);
    c.jobKind = -1; g.refresh(v, c); expect(g.line).toMatch(/SCAN/);
  });
  it('phone tips talk of touch, and wait (clock stopped) while other lines are up', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    c.flying = true; c.docked = false; c.flown = 5; c.touch = true;
    g.hold = true; g.refresh(v, c); expect(g.tip).toBe('');
    g.hold = false; g.refresh(v, c);
    expect(g.tip).toMatch(/DRAG ON THE LEFT/); expect(g.tip).not.toMatch(/MOUSE|W \/ S/);
    g.update(1); const k = g.tipK; g.hold = true; g.update(30); expect(g.tipK).toBe(0);
    g.hold = false; g.update(0.5); expect(g.tipK).toBeGreaterThan(0); expect(g.tip).not.toBe(''); void k;
    const d = new Guide(); c.touch = false; d.refresh(v, c); expect(d.tip).toMatch(/MOUSE STEERS/);
  });
});

describe('the contract destination on the chart', () => {
  it('names an unvisited destination and marks it; without a contract it stays an unknown signal', () => {
    const v = fresh(); const j = starterJob(v)!;
    const before = galaxyChartOf(v).systems[j.to];
    acceptJob(v, j.key);
    const after = galaxyChartOf(v).systems[j.to];
    expect(after.contract).toMatch(/DELIVER 6/); expect(after.name).toBe(v.galaxy.systems[j.to].name);
    if (before.fog !== 2) expect(before.name).toBe('');
    const chart = galaxyChartOf(v), l = layoutChart(chart, j.to, 120, 40);
    const text = l.runs.map(r => r.text).join('\n');
    expect(text).toContain('CONTRACT'); expect(text).not.toMatch(/UNKNOWN SIGNAL/);
  });
});

describe('the phone\'s GO button and the drawer', () => {
  it('GO TO shows when a target is set, never in a fight or a sortie; the drawer has the entry', () => {
    const s = newTouchState(); s.view = 'flight'; s.voyage = true;
    expect(visibleButtons(s)).not.toContain('travel');
    s.travel = true; expect(visibleButtons(s)).toContain('travel');
    s.fight = true; expect(visibleButtons(s)).not.toContain('travel'); s.fight = false;
    s.sortie = true; expect(visibleButtons(s)).not.toContain('travel');
    expect(drawerItems({ fight: false, sortie: false, voyage: true, tilt: false }).some(i => i.code === 'KeyI')).toBe(true);
    expect(drawerItems({ fight: true, sortie: false, voyage: true, tilt: false }).some(i => i.code === 'KeyI')).toBe(false);
    expect(BUTTONS.travel.code).toBe('KeyI');
  });
});

describe('travel control rules', () => {
  const idle = (): Input => ({ mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false });
  it('any control counts; the phone\'s automatic throttle does not, a stick off centre does', () => {
    expect(Travel.manual(idle(), 0, 0, false, false)).toBe(false);
    for (const k of ['brake', 'boost', 'cruise'] as const) { const i = idle(); i[k] = true; expect(Travel.manual(i, 0, 0, false, false), k).toBe(true); }
    const i = idle(); i.roll = 1; expect(Travel.manual(i, 0, 0, false, false)).toBe(true);
    const t = idle(); t.thrust = true; expect(Travel.manual(t, 0, 0, false, false)).toBe(true); expect(Travel.manual(t, 0, 0, false, true)).toBe(false);
    expect(Travel.manual(idle(), 30, 0, false, false)).toBe(true); expect(Travel.manual(idle(), 3, 2, false, false)).toBe(false);
    expect(Travel.manual(idle(), 0, 0, true, false)).toBe(true);
  });
  it('arrives and holds still for a phone (keep), until a control is used', () => {
    const t = new Travel(); t.engage(0, 'X', true);
    const w = { rel: [v3()], clear: [0], sun: v3(1e9, 0, 0), station: v3(), stationShown: false, to: v3(0, 0, -5000), stop: 4800, body: 0, isStation: false };
    const ship = { pos: v3(), vel: v3(), q: { x: 0, y: 0, z: 0, w: 1 }, cruising: false };
    const i = idle();
    expect(t.step(w, ship, i, 1 / 60, false, '')).toBe(true); expect(t.state).toBe('hold'); expect(t.note).toMatch(/ARRIVED/);
    expect(t.on).toBe(true);
    expect(t.step(w, ship, i, 1 / 60, true, '')).toBe(false); expect(t.state).toBe('arrived'); expect(t.on).toBe(false);
  });
});

import { type Chart, layoutMap } from './systemMap';
describe('the contract station on the system map', () => {
  it('is marked and listed when the active contract ends there', () => {
    const base = { system: 'X', star: 'Y', bodies: [{ name: 'A', label: 'ICE', kind: 'ice', ring: false, x: 0, z: 0, distance: 0, here: true }], moon: null, you: { x: 10_000, z: 0, hx: 1, hz: 0, at: 0 }, course: -1, sites: [] } as unknown as Chart;
    const plain = layoutMap({ ...base, station: { name: 'LANTERN DEPOT', x: 50_000, z: 20_000, type: 1 } }, 0, 100, 32);
    const job = layoutMap({ ...base, station: { name: 'LANTERN DEPOT', x: 50_000, z: 20_000, type: 1, job: 'DELIVER 6 FOOD' } }, 0, 100, 32);
    const text = (l: typeof job): string => l.runs.map(r => r.text).join('\n');
    expect(text(plain)).not.toContain('CONTRACT'); expect(text(job)).toContain('CONTRACT: DELIVER 6 FOOD'); expect(text(job)).toContain('◆');
  });
});
