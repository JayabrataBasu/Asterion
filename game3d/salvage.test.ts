import { describe, expect, it } from 'vitest';
import { FRAGMENTS, Galaxy, N_SYS, POI_VALUE, Poi } from '../src/sim/galaxy';
import { v3 } from './math';
import {
  ALERT, AMBUSH_FOES, DERELICT_REPAIR, BEACON_SCRAP, CACHE_CHANCE, CACHE_HEAL, CACHE_MAGNET, CACHE_SCRAP, CACHE_SLOTS, CONVOY_GAP, CONVOY_R, CONVOY_SHIPS, CONVOY_SPEED,
  DERELICT_PIECES, DERELICT_SCRAP, HULL_LEN, HULL_NEAR, MEET_RANGE, PIECE_SECONDS, Salvage, ambushAt, cacheKey, convoyOffset, hullDistance, placeCaches,
  salvagedKey, tradeStub,
} from './salvage';
import { BeaconKind, type Site, Sites, beaconKindOf, keepOut, placeSites, resolveSite, resolvedKey } from './sites';
import { makeSystem } from './system';
import { newVoyage, parseVoyage, serialiseVoyage } from './voyage';
import { codexOf } from './codex';

const site = (index: number, kind: number, x = 0, y = 0, z = 0, seed = 0.37): Site => ({ index, kind, pos: v3(x, y, z), seed, link: -1, state: 'known' });
function world(caches: ReturnType<typeof placeCaches> = [], ...list: Site[]): { sites: Sites; sv: Salvage } {
  const sites = new Sites(makeSystem(), list);
  sites.enabled = true; sites.look(v3());
  const sv = new Salvage(sites, caches); sv.look(v3());
  return { sites, sv };
}
const seedOf = (k: BeaconKind): number => { for (let i = 1; i < 999; i++) if (beaconKindOf(i / 1000) === k) return i / 1000; throw new Error('no seed'); };
const g = new Galaxy(1);
const systems = g.systems.map(s => (s.id === 0 ? makeSystem() : makeSystem(s, g.seed)));

describe('pinned to the 2D rules', () => {
  it('beacon scrap is four pieces of 8 and derelict scrap eight of 10, both POI_VALUE x 1.6 and x 2', () => {
    expect(BEACON_SCRAP).toBe(32); expect(BEACON_SCRAP).toBe(POI_VALUE[Poi.Beacon] * 1.6);
    expect(DERELICT_SCRAP).toBe(80); expect(DERELICT_SCRAP).toBe(POI_VALUE[Poi.Derelict] * 2);
    expect(DERELICT_PIECES).toBe(8); expect(AMBUSH_FOES).toBe(3);
  });
  it('a cache is 32 scrap and a repair of 2, one a sector with chance 1 - 0.72', () => {
    expect(CACHE_SCRAP).toBe(32); expect(CACHE_HEAL).toBe(2); expect(CACHE_CHANCE).toBeCloseTo(0.28, 12);
  });
});

describe('ambush by seed', () => {
  it('happens when the seed is under one half, as 2D does, and is a pure function', () => {
    expect(ambushAt(0)).toBe(true); expect(ambushAt(0.4999)).toBe(true); expect(ambushAt(0.5)).toBe(false); expect(ambushAt(0.99)).toBe(false);
    expect(ambushAt(0.3)).toBe(ambushAt(0.3));
  });
  it('about half of all the beacons of the galaxy', () => {
    let n = 0, a = 0;
    for (const s of g.systems) for (const p of s.pois) if (p.kind === Poi.Beacon) { n++; if (ambushAt(p.seed)) a++; }
    expect(n).toBeGreaterThan(8); expect(a).toBeGreaterThan(0); expect(a).toBeLessThan(n);
  });
});

describe('beacon', () => {
  it('is reached once within the visit range, then not again', () => {
    const { sv } = world([], site(0, Poi.Beacon, 0, 0, -10000, seedOf(BeaconKind.Salvage)));
    sv.step(1, 0.016, v3()); expect(sv.beacon).toBe(-1);
    sv.step(1.016, 0.016, v3(0, 0, -8000)); expect(sv.beacon).toBe(0);
    sv.step(1.032, 0.016, v3(0, 0, -8000)); expect(sv.beacon).toBe(-1);
  });
  it('a resolved beacon does nothing', () => {
    const s = site(0, Poi.Beacon, 0, 0, -1000); s.state = 'resolved';
    const { sv } = world([], s); sv.step(1, 0.016, v3()); expect(sv.beacon).toBe(-1);
  });
  it('cues the approach in text', () => {
    const { sv } = world([], site(0, Poi.Beacon, 0, 0, -30000, seedOf(BeaconKind.Salvage))); sv.step(1, 0.016, v3());
    expect(sv.alert).toBe(ALERT.beacon);
  });
  it('a SIGNAL-only beacon cannot be salvaged: flying in does nothing, the cue says to scan (M5d H1)', () => {
    const { sv } = world([], site(0, Poi.Beacon, 0, 0, -10000, seedOf(BeaconKind.Signal)));
    sv.step(1, 0.016, v3(0, 0, -9000)); expect(sv.beacon).toBe(-1); expect(sv.alert).toBe(ALERT.beaconSignal);
    sv.step(1.016, 0.016, v3(0, 0, -9990)); expect(sv.beacon).toBe(-1);
  });
  it('a SIGNAL+SALVAGE beacon is salvaged only once scanned', () => {
    const s = site(0, Poi.Beacon, 0, 0, -10000, seedOf(BeaconKind.Both)), { sv } = world([], s);
    sv.step(1, 0.016, v3(0, 0, -9990)); expect(sv.beacon).toBe(-1); expect(sv.alert).toBe(ALERT.beaconScanFirst);
    s.state = 'scanned';
    sv.step(1.016, 0.016, v3(0, 0, -9990)); expect(sv.beacon).toBe(0);
  });
  it('a finished derelict is gone: not live, not offered', () => {
    const s = site(0, Poi.Derelict, 0, 0, -2000); s.state = 'resolved';
    const { sv } = world([], s); sv.step(1, 0.016, v3()); expect(sv.live[0]).toBe(0); expect(sv.alert).toBe('');
  });
});

describe('derelict pickups', () => {
  it('says where the pieces are (between the hull and the ship) and gives its one repair at the fourth piece, once', () => {
    const { sv } = world([], site(0, Poi.Derelict, 0, 0, -3000));
    let heal = 0, scrap = 0, at = 0;
    for (let t = 0; t < 10; t += 0.016) {
      sv.step(t, 0.016, v3(0, 0, -3000 + 200)); heal += sv.heal; scrap += sv.scrap;
      if (sv.scrap > 0) { at++; expect(Math.hypot(sv.scrapAt.x, sv.scrapAt.y, sv.scrapAt.z + 3000)).toBeLessThan(HULL_LEN); }
    }
    expect(at).toBe(8); expect(scrap).toBe(DERELICT_SCRAP); expect(heal).toBe(DERELICT_REPAIR);
  });
});

describe('derelict', () => {
  it('gives its 80 scrap in eight pieces, a piece each half second near the hull, then reports done', () => {
    const { sv } = world([], site(0, Poi.Derelict, 0, 0, -3000));
    let scrap = 0, done = -1, t = 0;
    for (; t < 10 && done < 0; t += 0.016) { sv.step(t, 0.016, v3(0, 0, -3000 + 200)); scrap += sv.scrap; if (sv.derelict >= 0) done = sv.derelict; }
    expect(done).toBe(0); expect(scrap).toBe(DERELICT_SCRAP);
    expect(t).toBeGreaterThan(DERELICT_PIECES * PIECE_SECONDS - 0.1); expect(t).toBeLessThan(DERELICT_PIECES * PIECE_SECONDS + 0.2);
    for (let k = 0; k < 100; k++) { sv.step(20 + k * 0.016, 0.016, v3(0, 0, -3000)); scrap += sv.scrap; expect(sv.derelict).toBe(-1); }
    expect(scrap).toBe(DERELICT_SCRAP);
  });
  it('keeps pieces taken for good: a return, a reload or a jump does not start the hull again', () => {
    const saved = new Map<number, number>();
    let scrap = 0;
    for (let visit = 0; visit < 4; visit++) {
      const { sv } = world([], site(0, Poi.Derelict, 0, 0, -3000));   // a new Game each visit
      sv.loadPieces(i => saved.get(i) ?? 0);
      for (let t = 0; t < 2; t += 0.016) {   // 2 s along the hull: 4 pieces a visit
        sv.step(t, 0.016, v3(0, 0, -3000 + 200)); scrap += sv.scrap;
        saved.set(0, Math.max(saved.get(0) ?? 0, sv.pieces[0]));
      }
    }
    expect(scrap).toBe(DERELICT_SCRAP);
    // the reset of a new voyage in the same Game loads again
    const { sv } = world([], site(0, Poi.Derelict, 0, 0, -3000));
    sv.loadPieces(() => 5); sv.reset(); expect(sv.pieces[0]).toBe(0); sv.loadPieces(() => 5); expect(sv.pieces[0]).toBe(5);
  });
  it('gives nothing away from the hull, and the hull is a long segment', () => {
    const c = v3(0, 0, -3000), s = 0.37;
    expect(hullDistance(s, c, c)).toBeLessThan(1);
    expect(hullDistance(s, c, v3(0, 0, -3000 + HULL_LEN * 3))).toBeGreaterThan(HULL_NEAR);
    const { sv } = world([], site(0, Poi.Derelict, 0, 0, -3000));
    sv.step(1, 0.5, v3(0, 0, -3000 + HULL_LEN * 3)); expect(sv.scrap).toBe(0);
    sv.step(2, 0.016, v3(0, 0, -3000)); expect(sv.alert).toBe(ALERT.salvaging);
  });
});

describe('cargo caches', () => {
  it('seeds some in every system, clear of bodies and sites, the same for the same seed', () => {
    let n = 0;
    systems.forEach((sys, id) => {
      const sites = placeSites(sys), a = placeCaches(sys, sites), b = placeCaches(systems[id], placeSites(systems[id]));
      expect(a).toEqual(b); expect(new Set(a.map(c => c.n)).size).toBe(a.length);
      for (const c of a) {
        n++; expect(c.n).toBeLessThan(CACHE_SLOTS);
        for (const bo of sys.bodies) expect(Math.hypot(c.pos.x - bo.pos.x, c.pos.y - bo.pos.y, c.pos.z - bo.pos.z)).toBeGreaterThanOrEqual(keepOut(bo) + 1_500 - 1);
        for (const s of sites) expect(Math.hypot(c.pos.x - s.pos.x, c.pos.y - s.pos.y, c.pos.z - s.pos.z)).toBeGreaterThanOrEqual(6_000 - 1);
      }
    });
    expect(n).toBeGreaterThan(N_SYS * CACHE_SLOTS * CACHE_CHANCE * 0.5);
  });
  it('is taken by flying through its magnet range, even in one fast step, once', () => {
    const { sv } = world([{ n: 3, pos: v3(0, 0, -5000) }]);
    sv.step(1, 0.016, v3(0, 0, 0)); expect(sv.cache).toBe(-1);
    sv.step(1.5, 0.5, v3(0, 0, -9000));   // a long step that passes straight through
    expect(sv.cache).toBe(3); expect(sv.scrap).toBe(CACHE_SCRAP); expect(sv.heal).toBe(CACHE_HEAL);
    sv.step(1.032, 0.016, v3(0, 0, -5000)); expect(sv.cache).toBe(-1); expect(sv.scrap).toBe(0);
  });
  it('passes by outside the magnet leaves it', () => {
    const { sv } = world([{ n: 0, pos: v3(CACHE_MAGNET * 2, 0, -5000) }]);
    sv.step(1, 0.016, v3(0, 0, 0)); sv.step(1.5, 0.5, v3(0, 0, -9000)); expect(sv.cache).toBe(-1);
  });
  it('a taken cache stays taken from the Voyage record', () => {
    const { sv } = world([{ n: 2, pos: v3(0, 0, -300) }]);
    sv.sync([cacheKey(2)]); sv.step(1, 0.016, v3()); sv.step(1.016, 0.016, v3(0, 0, -400));
    expect(sv.cache).toBe(-1);
  });
});

describe('nomad convoy', () => {
  it('moves slowly: a function of the clock and the seed alone', () => {
    const a = v3(), b = v3(), c = v3();
    convoyOffset(0.4, 10, 0, a); convoyOffset(0.4, 10, 0, c);
    expect(a).toEqual(c);
    convoyOffset(0.4, 11, 0, b);
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeCloseTo(CONVOY_SPEED, 0);
    convoyOffset(0.9, 10, 0, b); expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(1);
  });
  it('keeps to its circle, ships a gap apart, and comes round', () => {
    const a = v3(), b = v3();
    for (let k = 0; k < CONVOY_SHIPS; k++) { convoyOffset(0.4, 5, k, a); expect(Math.hypot(a.x, a.y, a.z)).toBeGreaterThan(CONVOY_R - 100); expect(Math.hypot(a.x, a.y, a.z)).toBeLessThan(CONVOY_R + 100); }
    convoyOffset(0.4, 5, 0, a); convoyOffset(0.4, 5, 1, b);
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(CONVOY_GAP * 0.9);
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(CONVOY_GAP * 1.6);
    const period = 2 * Math.PI * CONVOY_R / CONVOY_SPEED;
    convoyOffset(0.4, 5 + period, 0, b); expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-6 * CONVOY_R + 1e-3);
  });
  it('is met within range of a ship of it, once; from the Voyage clock the same on any run', () => {
    const o = v3(); convoyOffset(0.37, 50, 0, o);
    const { sv } = world([], site(0, Poi.Nomads, 0, 0, -20000));
    sv.step(50, 0.016, v3(0, 0, 0)); expect(sv.nomad).toBe(-1);
    sv.step(50.016, 0.016, v3(o.x, o.y, o.z - 20000 + MEET_RANGE * 0.5)); expect(sv.nomad).toBe(0);
    sv.step(50.032, 0.016, v3(o.x, o.y, o.z - 20000)); expect(sv.nomad).toBe(-1);
  });
  it('says a trade stub that names a commodity, by seed', () => {
    expect(tradeStub(0.2)).toMatch(/^NOMADS WANT [A-Z ]+$/);
    expect(tradeStub(0.2)).toBe(tradeStub(0.2));
  });
});

describe('no per-frame allocation and range', () => {
  it('lets go of a fleet beyond 1.25 times its range, and everything when sites are off', () => {
    const { sites, sv } = world([], site(0, Poi.Nomads, 0, 0, -20000));
    sv.step(1, 0.016, v3()); expect(sv.ships[0]).not.toBeNull(); expect(sv.live[0]).toBe(1);
    sv.step(2, 0.016, v3(0, 0, 200_000)); expect(sv.ships[0]).toBeNull();
    sv.step(3, 0.016, v3()); expect(sv.ships[0]).not.toBeNull();
    sites.enabled = false; sv.step(4, 0.016, v3()); expect(sv.ships[0]).toBeNull();
  });
});

describe('the fragments of the Quiet Lanes', () => {
  it('eight can be found in any order, each once, announced as n of 8', () => {
    const gal = new Galaxy(1), texts: string[] = [], seen = new Set<number>();
    // every signal and every low-seed derelict of the galaxy, in a shuffled order
    const found: { sys: number; i: number }[] = [];
    gal.systems.forEach(s => s.pois.forEach((p, i) => { if (p.kind === Poi.Signal || (p.kind === Poi.Derelict && p.seed < 0.5)) found.push({ sys: s.id, i }); }));
    expect(found.length).toBeGreaterThanOrEqual(FRAGMENTS.length);
    found.reverse();
    for (const f of found) {
      gal.st.current = f.sys;
      const r = resolveSite(gal, systems[f.sys], f.i);
      expect(r).not.toBeNull();
      if (r!.frag >= 0) { expect(seen.has(r!.frag)).toBe(false); seen.add(r!.frag); texts.push(r!.text); }
      expect(resolveSite(gal, systems[f.sys], f.i)).toBeNull();   // a second visit gives nothing
    }
    expect(seen.size).toBe(FRAGMENTS.length);
    expect(texts[0]).toBe('FRAGMENT RECOVERED 1 OF 8'); expect(texts[7]).toBe('FRAGMENT RECOVERED 8 OF 8');
    expect(new Set(gal.st.frags).size).toBe(8);
  });
  it('are each shown once in the codex, in the order found, and survive a save', () => {
    const v = newVoyage();
    v.galaxy.st.current = 0; v.recent.push(0);
    const sys = systems[0], sig = sys.pois.findIndex(p => p.kind === Poi.Signal);
    const r = resolveSite(v.galaxy, sys, sig);
    expect(r!.frag).toBeGreaterThanOrEqual(0);
    const back = parseVoyage(serialiseVoyage(v));
    expect(back.kind).toBe('ok');
    const cx = codexOf((back as { voyage: typeof v }).voyage);
    expect(cx.frags).toEqual([FRAGMENTS[r!.frag]]);
    expect(resolveSite((back as { voyage: typeof v }).voyage.galaxy, sys, sig)).toBeNull();
  });
  it('a derelict gives a ship log into the codex', () => {
    const v = newVoyage(), sys = systems.find(s => s.pois.some(p => p.kind === Poi.Derelict))!, i = sys.pois.findIndex(p => p.kind === Poi.Derelict);
    v.galaxy.st.current = sys.id;
    const r = resolveSite(v.galaxy, sys, i);
    expect(r!.log).toMatch(/^LOG [A-Z ]+-\d+: /);
    expect(v.galaxy.st.logs).toContain(r!.log);
  });
});

describe('the record', () => {
  it('keeps caches taken and beacons salvaged in the scan list without touching the survey', () => {
    const v = newVoyage();
    expect(v.galaxy.recordScan(cacheKey(1))).toBe(true); expect(v.galaxy.recordScan(salvagedKey(0))).toBe(true);
    expect(v.galaxy.survey(0, 0)).toBe(0);
    const back = parseVoyage(serialiseVoyage(v));
    expect(back.kind).toBe('ok');
    const { voyage } = back as { voyage: typeof v };
    expect(voyage.galaxy.scannedIn(0)).toEqual([cacheKey(1), salvagedKey(0)]);
    const { sv } = world([{ n: 1, pos: v3() }], site(0, Poi.Beacon, 0, 0, -50000));
    sv.sync(voyage.galaxy.scannedIn(0)); expect(sv.cacheTaken[1]).toBe(1); expect(sv.salvaged[0]).toBe(1);
    expect(resolvedKey(0)).toBe(-1000);
  });
});

describe('arrival does not resolve what has its own staging', () => {
  it('reached() skips the manual kinds (beacon, derelict, nomads) and still finds the rest', () => {
    const sites = new Sites(makeSystem(), [site(0, Poi.Beacon, 0, 0, -100), site(1, Poi.Derelict, 0, 0, -100), site(2, Poi.Comet, 0, 0, -100, 0.9)]);
    sites.enabled = true; sites.look(v3());
    expect(sites.reached(v3())).toBe(0);
    for (const k of [Poi.Beacon, Poi.Derelict, Poi.Nomads]) sites.manual.add(k);
    expect(sites.reached(v3())).toBe(2);
  });
});
