import { describe, expect, it } from 'vitest';
import { Galaxy, N_SYS, Poi } from '../src/sim/galaxy';
import { v3 } from './math';
import {
  FAR_SHARE, LISTEN_RANGE, LISTEN_TIME, SITE_APART, SITE_CLEAR, SITE_GLYPH, SITE_HEIGHT, Sites, VISIT_RANGE, extentOf, keepOut,
  placeSites, resolveSite, resolvedKey, salvagedKey, siteKey, siteOfKey, stateFrom,
} from './sites';
import { makeSystem } from './system';
import { SystemFlight } from './systemFlight';
import { newVoyage, parseVoyage, serialiseVoyage } from './voyage';

const g = new Galaxy(1);
const systems = g.systems.map(s => (s.id === 0 ? makeSystem() : makeSystem(s, g.seed)));

describe('placement', () => {
  it('places every POI of all 40 systems, within the extent and clear of bodies and of one another', () => {
    expect(systems.length).toBe(N_SYS);
    let n = 0;
    for (const sys of systems) {
      const sites = placeSites(sys), ext = extentOf(sys);
      expect(sites.length).toBe(sys.pois.length);
      sites.forEach((s, i) => {
        n++;
        expect(s.index).toBe(i); expect(s.kind).toBe(sys.pois[i].kind); expect(s.seed).toBe(sys.pois[i].seed); expect(s.link).toBe(sys.pois[i].link);
        expect(Math.hypot(s.pos.x, s.pos.z)).toBeLessThanOrEqual(ext * FAR_SHARE + 1);
        expect(Math.abs(s.pos.y)).toBeLessThanOrEqual(SITE_HEIGHT + 1);
        for (const b of sys.bodies) if (b.rogue === undefined) expect(Math.hypot(s.pos.x - b.pos.x, s.pos.y - b.pos.y, s.pos.z - b.pos.z)).toBeGreaterThanOrEqual(keepOut(b) + SITE_CLEAR - 1);
        for (let j = 0; j < i; j++) expect(Math.hypot(s.pos.x - sites[j].pos.x, s.pos.y - sites[j].pos.y, s.pos.z - sites[j].pos.z)).toBeGreaterThanOrEqual(SITE_APART - 1);
      });
    }
    expect(n).toBeGreaterThan(80);
  });
  it('is deterministic: the same for a new galaxy of the same seed', () => {
    const g2 = new Galaxy(1);
    for (const s of g2.systems) {
      const a = placeSites(s.id === 0 ? makeSystem() : makeSystem(s, g2.seed)), b = placeSites(systems[s.id]);
      expect(a.map(x => x.pos)).toEqual(b.map(x => x.pos));
    }
  });
  it('keeps a ring and a moon orbit out', () => {
    const home = systems[0].bodies[0], ringed = systems[0].bodies[1];
    expect(keepOut(home)).toBeGreaterThan(3 * home.radius);
    expect(keepOut(ringed)).toBeCloseTo(2.2 * ringed.radius);
  });
  it('HELIX has its beacon known and its quiet signal hidden', () => {
    const s = placeSites(systems[0]);
    expect(s.map(x => x.kind)).toEqual([Poi.Beacon, Poi.Signal]);
    expect(s.map(x => x.state)).toEqual(['known', 'hidden']);
  });
  it('has a distinct glyph per kind', () => {
    expect(SITE_GLYPH.length).toBe(11);
    expect(new Set(SITE_GLYPH).size).toBe(11);
    for (const c of '●○◉◆▪▲') expect(SITE_GLYPH).not.toContain(c);
  });
});

describe('keys and states', () => {
  it('uses 2D keys: -1 - i scanned, -1000 - i resolved', () => {
    expect(siteKey(0)).toBe(-1); expect(resolvedKey(2)).toBe(-1002);
    expect(siteOfKey(-3)).toBe(2); expect(siteOfKey(-1002)).toBe(-1); expect(siteOfKey(5)).toBe(-1);
    expect(stateFrom(Poi.Signal, 1, [], false)).toBe('hidden');
    expect(stateFrom(Poi.Signal, 1, [], true)).toBe('known');
    expect(stateFrom(Poi.Beacon, 0, [-1], false)).toBe('scanned');
    expect(stateFrom(Poi.Signal, 1, [-1001], false)).toBe('resolved');
  });
  it('a save keeps sites scanned and resolved (round trip)', () => {
    const v = newVoyage();
    v.galaxy.recordScan(siteKey(0)); v.galaxy.recordScan(resolvedKey(1));
    const back = parseVoyage(serialiseVoyage(v));
    expect(back.kind).toBe('ok');
    if (back.kind !== 'ok') return;
    const s = new Sites(systems[0]);
    s.sync(back.voyage.galaxy.scannedIn(0));
    expect(s.list.map(x => x.state)).toEqual(['scanned', 'resolved']);
  });
});

describe('a finished distress beacon is gone', () => {
  const mk = (kinds: number[]) => new Sites(makeSystem(), kinds.map((k, i) => ({ index: i, kind: k, pos: v3(i * 90_000, 0, -50_000), seed: 0.3, link: -1, state: 'known' as const })));
  it('is shown while open or only scanned, hidden once resolved or salvaged, in every list that asks shown()', () => {
    const s = mk([Poi.Beacon, Poi.Beacon, Poi.Beacon, Poi.Derelict]); s.enabled = true;
    s.sync([siteKey(0)]); expect(s.shown(0)).toBe(true);   // scanned only: its scrap is still there
    s.sync([resolvedKey(1)]); expect(s.shown(1)).toBe(false); expect(s.list[1].state).toBe('resolved');
    s.sync([salvagedKey(2)]); expect(s.shown(2)).toBe(false);   // salvaged, a fight or a jump before it was settled
    s.sync([resolvedKey(3)]); expect(s.shown(3)).toBe(true);   // derelicts and the like stay, dimmed
  });
  it('stays gone after a save, a reload and a new visit of the system, the same every time', () => {
    const v = newVoyage();
    v.galaxy.recordScan(resolvedKey(0)); v.galaxy.recordScan(salvagedKey(1));
    const back = parseVoyage(serialiseVoyage(v));
    expect(back.kind).toBe('ok');
    if (back.kind !== 'ok') return;
    for (let visit = 0; visit < 2; visit++) {
      const s = mk([Poi.Beacon, Poi.Beacon, Poi.Beacon]); s.enabled = true;
      s.sync(back.voyage.galaxy.scannedIn(0));
      expect([0, 1, 2].map(i => s.shown(i))).toEqual([false, false, true]);
    }
  });
  it('a resolved beacon is not reached again and the target cycle skips it (usable: shown)', () => {
    const s = mk([Poi.Beacon]); s.enabled = true; s.look(v3()); s.sync([resolvedKey(0)]);
    expect(s.reached(s.rel[0])).toBe(-1);
  });
});

describe('in a flight', () => {
  it('stays in the right place across a change of body', () => {
    const sys = systems[0], s = new Sites(sys);
    const flight = new SystemFlight(sys, 0);
    s.look(flight.origin);
    const a = s.list[0].pos, o = flight.origin;
    expect(s.rel[0].x).toBe(a.x - o.x);
    // a ship at the site, seen from body 0 and from body 3: the same distance both ways
    const ship0 = v3(s.rel[0].x, s.rel[0].y, s.rel[0].z);
    expect(s.distance(0, ship0)).toBe(0);
    const o3 = sys.bodies[3].pos;
    s.look(o3);
    const ship3 = v3(ship0.x + o.x - o3.x, ship0.y + o.y - o3.y, ship0.z + o.z - o3.z);
    expect(s.distance(0, ship3)).toBeCloseTo(0, 6);
  });
  it('hears a quiet signal only with the key held near it, then shows it', () => {
    const s = new Sites(systems[0]);
    s.enabled = true; s.look(v3());
    const at = s.rel[1], near = v3(at.x + LISTEN_RANGE * 0.5, at.y, at.z), far = v3(at.x + LISTEN_RANGE * 2, at.y, at.z);
    expect(s.shown(1)).toBe(false);
    for (let t = 0; t < LISTEN_TIME * 2; t += 0.1) expect(s.listen(0.1, true, far)).toBe(-1);
    for (let t = 0; t < LISTEN_TIME * 2; t += 0.1) expect(s.listen(0.1, false, near)).toBe(-1);
    let heard = -1;
    for (let t = 0; t < LISTEN_TIME + 0.2 && heard < 0; t += 0.1) heard = s.listen(0.1, true, near);
    expect(heard).toBe(1);
    expect(s.shown(1)).toBe(true);
    s.sync([]);   // heard this visit: stays known
    expect(s.list[1].state).toBe('known');
  });
  it('is off in Free flight', () => {
    const s = new Sites(systems[0]);
    s.look(v3());
    expect(s.shown(0)).toBe(false);
    expect(s.reached(s.rel[0])).toBe(-1);
    expect(s.listen(10, true, s.rel[1])).toBe(-1);
  });
  it('is reached within VISIT_RANGE when known, not when hidden or resolved', () => {
    const s = new Sites(systems[0]);
    s.enabled = true; s.look(v3());
    const p = v3(s.rel[0].x + VISIT_RANGE * 0.5, s.rel[0].y, s.rel[0].z);
    expect(s.reached(p)).toBe(0);
    expect(s.reached(s.rel[1])).toBe(-1);   // hidden
    s.sync([resolvedKey(0)]);
    expect(s.reached(p)).toBe(-1);
  });
});

describe('reaching a site', () => {
  it('records it resolved once, and a quiet signal gives a fragment the save keeps', () => {
    const v = newVoyage();
    const r = resolveSite(v.galaxy, systems[0], 1)!;
    expect(r.frag).toBeGreaterThanOrEqual(0); expect(r.text).toBe('FRAGMENT RECOVERED 1 OF 8');
    expect(v.galaxy.scannedIn(0)).toContain(resolvedKey(1));
    expect(resolveSite(v.galaxy, systems[0], 1)).toBeNull();
    const b = resolveSite(v.galaxy, systems[0], 0)!;
    expect(b.frag).toBe(-1); expect(b.text).toBe('DISTRESS BEACON REACHED');
    const back = parseVoyage(serialiseVoyage(v));
    expect(back.kind === 'ok' && back.voyage.galaxy.st.frags).toEqual([r.frag]);
  });
  it('does nothing for another system than the galaxy\'s', () => {
    const v = newVoyage();
    expect(resolveSite(v.galaxy, systems[3], 0)).toBeNull();
  });
  it('gives a derelict\'s log', () => {
    const v = newVoyage();
    for (const sys of systems) {
      const i = sys.pois.findIndex(p => p.kind === Poi.Derelict);
      if (i < 0) continue;
      v.galaxy.st.current = sys.id;
      const r = resolveSite(v.galaxy, sys, i)!;
      expect(r.log.startsWith('LOG ')).toBe(true);
      expect(v.galaxy.st.logs).toContain(r.log);
      return;
    }
    throw new Error('no derelict in the galaxy');
  });
});
