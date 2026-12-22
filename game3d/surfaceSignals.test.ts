import { beforeAll, describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { isDry, surfaceRadius } from './planet';
import { v3 } from './math';
import { SAVE_VERSION, newVoyage, parseVoyage, serialiseVoyage } from './voyage';
import {
  COLLECT_RANGE, DETECT_RANGE, DETECT_TIME, COLLECT_TIME, LOG_SHIP, LOW_SHARE, SIGNALS_PER_WORLD, SHORE_CLEAR, SPREAD, SignalKind, Signals,
  carriesSignals, describeSignal, isLow, placeSignals, signalKey,
} from './surfaceSignals';
import { makeSystem } from './system';
import { codexOf, worldFindsLabel, worldFindsLines } from './codex';
import { ScanDisplay } from './scanCard';

/** node:fs without node's types (the spike compiles with none). */
const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(n: string): { readFileSync(p: URL, e: 'utf8'): string } } }).process.getBuiltinModule('node:fs');
const g = new Galaxy(1);
const systems = [0, 3, 7, 12, 24].map(id => (id === 0 ? makeSystem() : makeSystem(g.systems[id], g.seed)));
const land = (sys: ReturnType<typeof makeSystem>): number[] => sys.bodies.map((b, i) => (carriesSignals(b) ? i : -1)).filter(i => i >= 0);
// The worlds are made lazily and making all of them takes about 4 s (more under a loaded full run): done once here, with
// its own allowance, so no single test pays for it against the 5 s default.
beforeAll(() => { for (const sys of systems) sys.bodies.forEach((_, i) => sys.world(i)); }, 60_000);

describe('placement', () => {
  it('is deterministic and the same in a new galaxy of the same seed', () => {
    const sys = systems[1], b = land(sys)[0], a = placeSignals(sys, b, sys.world(b).planet);
    const g2 = new Galaxy(1), sys2 = makeSystem(g2.systems[3], g2.seed);
    const c = placeSignals(sys2, b, sys2.world(b).planet);
    expect(a.length).toBeGreaterThan(0);
    expect(c.map(s => [s.pos, s.kind, s.line, s.log])).toEqual(a.map(s => [s.pos, s.kind, s.line, s.log]));
  });
  it('gives land worlds a handful, gas giants and rogue planets none', () => {
    let worlds = 0;
    for (const sys of systems) sys.bodies.forEach((b, i) => {
      const l = placeSignals(sys, i, sys.world(i).planet);
      if (!carriesSignals(b)) { expect(l.length).toBe(0); return; }
      worlds++;
      expect(l.length).toBeGreaterThanOrEqual(3); expect(l.length).toBeLessThanOrEqual(SIGNALS_PER_WORLD);
      expect(l.some(s => s.kind === SignalKind.Wreck)).toBe(true);
    });
    expect(worlds).toBeGreaterThan(5);
  }, 30_000);   // places the finds on every world of five systems: about 4 s alone, more than 5 under a loaded run
  it('puts each on the true ground, off the water, in the lower land, spread apart', () => {
    for (const sys of systems) for (const i of land(sys)) {
      const p = sys.world(i).planet, l = placeSignals(sys, i, p);
      for (const s of l) {
        const rad = Math.hypot(s.pos.x - p.center.x, s.pos.y - p.center.y, s.pos.z - p.center.z);
        expect(Math.abs(rad - surfaceRadius(p, s.up))).toBeLessThan(0.01);
        if (!isDry(p)) expect(s.height).toBeGreaterThan(-SHORE_CLEAR); else expect(s.height).toBeGreaterThan(-p.relief);
        expect(s.height).toBeLessThan(p.relief * 0.8);
      }
      for (let a = 0; a < l.length; a++) for (let b = 0; b < a; b++) {
        expect(Math.hypot(l[a].pos.x - l[b].pos.x, l[a].pos.y - l[b].pos.y, l[a].pos.z - l[b].pos.z)).toBeGreaterThanOrEqual(SPREAD * 0.95);
      }
    }
  });
  it('names ships from the log list of the 2D galaxy', () => {
    const src = readFileSync(new URL('../src/sim/galaxy.ts', import.meta.url), 'utf8');
    for (const n of LOG_SHIP) expect(src).toContain(`'${n}'`);
    const sys = systems[0], l = placeSignals(sys, land(sys)[0], sys.world(land(sys)[0]).planet);
    for (const s of l.filter(x => x.kind === SignalKind.Wreck)) expect(LOG_SHIP.some(n => s.line.includes(n))).toBe(true);
  });
});

/** A planet's one wreck and marker, the ship stepped by hand. */
function flown(): { sg: Signals; planet: ReturnType<ReturnType<typeof makeSystem>['world']>['planet']; b: number } {
  const sys = systems[0], b = land(sys)[0], planet = sys.world(b).planet, sg = new Signals(sys);
  sg.enter(b, planet); sg.enabled = true; sg.sync([]);
  return { sg, planet, b };
}
const above = (s: { pos: { x: number; y: number; z: number }; up: { x: number; y: number; z: number } }, h: number) =>
  v3(s.pos.x + s.up.x * h, s.pos.y + s.up.y * h, s.pos.z + s.up.z * h);

describe('finding', () => {
  it('detects a hidden marker only low and near, with the key held, not in cruise', () => {
    const { sg } = flown();
    const m = sg.list.findIndex(s => s.kind === SignalKind.Marker), s = sg.list[m];
    const low = above(s, 200), high = above(s, 2_500), far = above(s, DETECT_RANGE + 100);
    sg.step(DETECT_TIME * 2, true, high, false); expect(sg.detected[m]).toBe(0);      // too high (not low), though in range
    sg.step(DETECT_TIME * 2, true, far, false); expect(sg.detected[m]).toBe(0);
    sg.step(DETECT_TIME * 2, true, low, true); expect(sg.detected[m]).toBe(0);        // cruise
    sg.step(DETECT_TIME * 2, false, low, false); expect(sg.detected[m]).toBe(0);      // key up
    expect(sg.near[m]).toBe(0);                                                     // hidden: not shown
    sg.step(DETECT_TIME * 0.5, true, low, false); expect(sg.detected[m]).toBe(0); expect(sg.progress).toBeGreaterThan(0.3);
    sg.step(DETECT_TIME * 0.6, true, low, false);
    expect(sg.detected[m]).toBe(1); expect(sg.detectedNow).toBe(m); expect(sg.near[m]).toBe(1);
  });
  it('collects from close by holding the key, once, and the record keeps it', () => {
    const { sg, b } = flown();
    const m = sg.list.findIndex(s => s.kind === SignalKind.Marker);
    sg.detected[m] = 1;
    const close = above(sg.list[m], 100), mid = above(sg.list[m], COLLECT_RANGE + 200);
    sg.step(COLLECT_TIME * 2, true, mid, false); expect(sg.collectedNow).toBe(-1);
    sg.step(COLLECT_TIME * 0.5, true, close, false); expect(sg.prompt).toBe('Q COLLECT SIGNAL');
    sg.step(COLLECT_TIME * 0.6, true, close, false);
    expect(sg.collectedNow).toBe(m); expect(sg.found[m]).toBe(1);
    sg.step(COLLECT_TIME * 3, true, close, false); expect(sg.collectedNow).toBe(-1);
    const v = newVoyage(1); v.galaxy.recordScan(signalKey(b, sg.list[m].n));
    sg.sync(v.galaxy.scannedIn(v.galaxy.st.current));
    expect(sg.found[m]).toBe(1); expect(sg.collected()).toBe(1);
  });
  it('shows a wreck in sight without detecting, and needs no sweep', () => {
    const { sg } = flown();
    const w = sg.list.findIndex(s => s.kind === SignalKind.Wreck), s = sg.list[w];
    sg.step(0.1, false, above(s, 5_000), false); expect(sg.near[w]).toBe(1);
    sg.step(0.1, false, above(s, 50_000), false); expect(sg.near[w]).toBe(0);
    sg.step(COLLECT_TIME + 0.1, true, above(s, 150), false); expect(sg.collectedNow).toBe(w);
  });
  it('does nothing when disabled (Free flight) or from orbit', () => {
    const { sg } = flown();
    const m = sg.list.findIndex(s => s.kind === SignalKind.Marker), low = above(sg.list[m], 100);
    sg.enabled = false;
    sg.step(5, true, low, false); expect(sg.detected[m]).toBe(0); expect(sg.engaged).toBe(false);
    sg.enabled = true;
    expect(isLow(6900, v3(), above({ pos: v3(0, 6900, 0), up: v3(0, 1, 0) }, 6900 * LOW_SHARE - 5))).toBe(true);
    expect(isLow(6900, v3(), above({ pos: v3(0, 6900, 0), up: v3(0, 1, 0) }, 6900 * LOW_SHARE + 5))).toBe(false);
    sg.step(5, true, above(sg.list[m], 20_000), false); expect(sg.detected[m]).toBe(0);
  });
  it('leaves collected finds in the voyage save, version safe', () => {
    const v = newVoyage(1);
    v.galaxy.recordScan(signalKey(2, 1)); v.galaxy.recordScan(signalKey(2, 3));
    const text = serialiseVoyage(v), back = parseVoyage(text);
    expect(back.kind).toBe('ok');
    if (back.kind === 'ok') expect(back.voyage.galaxy.scannedIn(0)).toEqual(v.galaxy.scannedIn(0));
    expect(JSON.parse(text).v).toBe(SAVE_VERSION);
    // the 2D survey formula counts only keys above -1000: finds are kept apart from it
    expect(v.galaxy.survey(0, 4)).toBe(0);
  });
  it('costs little to place and to step', () => {
    const sys = systems[0], b = land(sys)[0], planet = sys.world(b).planet;
    placeSignals(sys, b, planet);
    const t0 = performance.now(); placeSignals(sys, b, planet); const place = performance.now() - t0;
    const sg = new Signals(sys); sg.enter(b, planet); sg.enabled = true; sg.sync([]);
    const p = above(sg.list[0], 300), t1 = performance.now();
    for (let i = 0; i < 20000; i++) sg.step(0.016, i % 2 === 0, p, false);
    const per = (performance.now() - t1) / 20000;
    console.log(`place ${place.toFixed(2)} ms, step ${(per * 1000).toFixed(2)} us`);
    expect(place).toBeLessThan(40); expect(per).toBeLessThan(0.05);
  });
});

describe('the codex and the card', () => {
  it('describes a find from the seeds alone, as the placement does', () => {
    for (const sys of systems) for (const i of land(sys)) {
      const l = placeSignals(sys, i, sys.world(i).planet);
      for (const s of l) {
        const d = describeSignal(sys.galaxySeed, sys.id, i, s.n);
        expect([d.kind, d.line, d.log, d.data, d.scrap]).toEqual([s.kind, s.line, s.log, s.data, s.scrap]);
      }
    }
  });
  it('lists the collected finds per world with a count, apart from the survey', () => {
    const v = newVoyage(1), sys = makeSystem(), b = land(sys)[0];
    v.galaxy.recordScan(signalKey(b, 0)); v.galaxy.recordScan(signalKey(b, 2)); v.noteScan(0);
    const before = v.galaxy.survey(0, 4), c = codexOf(v);
    expect(before).toBe(0);
    expect(c.finds?.length).toBe(1);
    expect(c.finds![0].finds.length).toBe(2);
    expect(worldFindsLabel(c.finds![0])).toContain('2 FOUND');
    expect(worldFindsLines(c.finds![0]).join(' ')).toContain('WRECK');
    expect(c.total).toBe(0);
  });
  it('shows a find card in the scan card', () => {
    const d = new ScanDisplay();
    d.showFind('WRECK', 'HELIX I TERRAN', ['WRECK OF THE PELL-12: A LONG LINE OF WORDS THAT WRAPS ROUND', '+20 SCRAP'], '%', [1, 1, 1], 'WRECK COLLECTED');
    expect(d.showing).toBe(true); expect(d.cardText.length).toBeGreaterThan(4); expect(d.toast).toBe('WRECK COLLECTED');
    for (const l of d.cardText) expect(l.length).toBeLessThanOrEqual(26);
  });
});
