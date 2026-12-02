import { describe, expect, it } from 'vitest';
import { Galaxy, N_SYS, POI_VALUE, Poi } from '../src/sim/galaxy';
import {
  Large, MEGA_R, MEGA_REACH, WORM_ARRIVE, WORM_EYE, WORM_RADIUS, WORM_SIDE, megaDistance, megaPieces, megaPoint, onPiece, passesWithin,
  rogueRadius2d, swirlPoint, wormArrival, wormLink,
} from './largeSites';
import { v3 } from './math';
import { SCALE } from './scale';
import { bodiesIn } from './scan';
import { type Site, Sites, keepOut, placeSites, siteValue } from './sites';
import { makeSystem } from './system';

const SEEDS = [1, 2, 3, 7, 11, 42, 1234, 99991];
const site = (index: number, kind: number, x: number, y: number, z: number, seed = 0.37, link = -1): Site => ({ index, kind, pos: v3(x, y, z), seed, link, state: 'known' });

describe('wormhole links', () => {
  it('every wormhole of every system leads to another system; a partner, when there is one, leads back', () => {
    let worms = 0, mutual = 0, oneWay = 0;
    for (const seed of SEEDS) {
      const g = new Galaxy(seed);
      expect(g.systems.length).toBe(N_SYS);
      for (const s of g.systems) s.pois.forEach((p, i) => {
        const l = wormLink(g.systems, s.id, i);
        if (p.kind !== Poi.Wormhole) { expect(l).toBeNull(); return; }
        worms++;
        expect(l).not.toBeNull();
        expect(l!.to).not.toBe(s.id);
        expect(l!.to).toBeGreaterThanOrEqual(0); expect(l!.to).toBeLessThan(N_SYS);
        if (l!.mutual) {
          mutual++;
          const back = g.systems[l!.to].pois[l!.partner];
          expect(back.kind).toBe(Poi.Wormhole); expect(back.link).toBe(s.id);
          // and the partner's own link comes back here
          expect(wormLink(g.systems, l!.to, l!.partner)!.to).toBe(s.id);
        } else { oneWay++; expect(l!.partner).toBe(-1); }
      });
    }
    expect(worms).toBeGreaterThan(20);
    expect(oneWay).toBeGreaterThan(0);
    expect(mutual + oneWay).toBe(worms);
  });
  it('the same for a galaxy made again', () => {
    const a = new Galaxy(42), b = new Galaxy(42);
    for (const s of a.systems) s.pois.forEach((_, i) => expect(wormLink(a.systems, s.id, i)).toEqual(wormLink(b.systems, s.id, i)));
  });
  it('no link for a missing site or a wormhole without one', () => {
    const systems = [{ id: 0, pois: [{ kind: Poi.Wormhole, x: 0, y: 0, seed: 0.5, link: -1 }] }, { id: 1, pois: [] }];
    expect(wormLink(systems, 0, 0)).toBeNull(); expect(wormLink(systems, 0, 3)).toBeNull(); expect(wormLink(systems, 7, 0)).toBeNull();
  });
  it('a mutual pair and a one-way link are told apart', () => {
    const systems = [
      { id: 0, pois: [{ kind: Poi.Wormhole, x: 0, y: 0, seed: 0.5, link: 1 }] },
      { id: 1, pois: [{ kind: Poi.Beacon, x: 0, y: 0, seed: 0.1, link: -1 }, { kind: Poi.Wormhole, x: 0, y: 0, seed: 0.2, link: 0 }] },
      { id: 2, pois: [{ kind: Poi.Wormhole, x: 0, y: 0, seed: 0.3, link: 1 }] },
    ];
    expect(wormLink(systems, 0, 0)).toEqual({ to: 1, partner: 1, mutual: true });
    expect(wormLink(systems, 2, 0)).toEqual({ to: 1, partner: -1, mutual: false });
  });
});

describe('the wormhole arrival and swirl', () => {
  it('puts the ship outside the eye, inside the swirl, nose to the sun, the eye beside it and missed flying on', () => {
    const sun = { x: 0.6, y: 0.5, z: 0.6245 };
    for (const c of [v3(300_000, 20_000, -100_000), v3(-50_000, -30_000, 400_000), v3(0, 0, 0)]) {
      for (const seed of [0.2, 0.8]) {
        const a = wormArrival(c, seed, sun), d = Math.hypot(a.pos.x - c.x, a.pos.y - c.y, a.pos.z - c.z);
        expect(d).toBeCloseTo(WORM_ARRIVE * Math.hypot(1, WORM_SIDE), 3);
        expect(d).toBeGreaterThan(WORM_EYE * 2); expect(d).toBeLessThan(WORM_RADIUS);
        const sl = Math.hypot(sun.x, sun.y, sun.z);
        expect(a.fwd.x).toBeCloseTo(sun.x / sl, 6); expect(a.fwd.z).toBeCloseTo(sun.z / sl, 6);
        expect(Math.hypot(a.up.x, a.up.y, a.up.z)).toBeCloseTo(1, 6);
        expect(a.fwd.x * a.up.x + a.fwd.y * a.up.y + a.fwd.z * a.up.z).toBeCloseTo(0, 6);
        // the eye is ahead, off to the side, and flying straight on misses it
        const ex = c.x - a.pos.x, ey = c.y - a.pos.y, ez = c.z - a.pos.z;
        expect(ex * a.fwd.x + ey * a.fwd.y + ez * a.fwd.z).toBeGreaterThan(0);
        const L = 200_000;
        expect(passesWithin(a.pos.x, a.pos.y, a.pos.z, a.pos.x + a.fwd.x * L, a.pos.y + a.fwd.y * L, a.pos.z + a.fwd.z * L, c.x, c.y, c.z, WORM_EYE)).toBe(false);
        expect(wormArrival(c, seed, sun)).toEqual(a);
      }
    }
  });
  it('the arms run from the eye to the rim and turn with the clock', () => {
    const o = v3();
    expect(Math.hypot(...Object.values(swirlPoint(0.4, 0, 0, 0, o)))).toBeCloseTo(WORM_EYE, 3);
    expect(Math.hypot(...Object.values(swirlPoint(0.4, 2, 1, 5, o)))).toBeCloseTo(WORM_RADIUS, 3);
    const a = { ...swirlPoint(0.4, 1, 0.5, 0, o) }, b = { ...swirlPoint(0.4, 1, 0.5, 1, o) };
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(100);
  });
  it('a step through the eye is caught however fast', () => {
    expect(passesWithin(0, 0, -50_000, 0, 0, 50_000, 0, 0, 0, WORM_EYE)).toBe(true);
    expect(passesWithin(0, WORM_EYE * 1.1, -50_000, 0, WORM_EYE * 1.1, 50_000, 0, 0, 0, WORM_EYE)).toBe(false);
    expect(passesWithin(0, 0, 1000, 0, 0, 1000, 0, 0, 0, WORM_EYE)).toBe(true);
    expect(passesWithin(0, 0, 9000, 0, 0, 5000, 0, 0, 0, WORM_EYE)).toBe(false);
  });
});

describe('rogue planets', () => {
  it('each Rogue site of every system is a dark ice body at its site, after the system\'s own bodies', () => {
    let rogues = 0;
    for (const seed of SEEDS.slice(0, 4)) {
      const g = new Galaxy(seed);
      for (const s of g.systems) {
        const sys = makeSystem(s, seed), own = sys.bodies.filter(b => b.rogue === undefined);
        const kinds = s.pois.map(p => p.kind), n = kinds.filter(k => k === Poi.Rogue).length;
        expect(sys.bodies.length - own.length).toBe(s.id === 0 ? 0 : n);
        if (s.id === 0) continue;
        // the sites are placed as without the rogue bodies
        const placed = placeSites(sys);
        expect(placed).toEqual(placeSites({ id: sys.id, bodies: own, pois: s.pois, galaxySeed: seed }));
        sys.bodies.forEach((b, i) => {
          if (b.rogue === undefined) { expect(i).toBeLessThan(own.length); return; }
          rogues++;
          expect(i).toBeGreaterThanOrEqual(own.length);
          expect(b.index).toBe(i);
          const p = s.pois[b.rogue];
          expect(p.kind).toBe(Poi.Rogue);
          expect(b.kind).toBe('ice'); expect(b.biome).toBe('ice'); expect(b.ring).toBe(false); expect(b.moon).toBe(false);
          expect(b.radius).toBe(rogueRadius2d(p.seed) * SCALE.radiusK);
          expect(rogueRadius2d(p.seed)).toBeGreaterThanOrEqual(38); expect(rogueRadius2d(p.seed)).toBeLessThanOrEqual(68);
          expect(b.pos).toEqual(placed[b.rogue].pos);
          expect(sys.world(i).planet.dark).toBe(true);
          expect(b.name).toContain('ROGUE');
          // clear of every other body (the site's clearance holds round the planet's surface too)
          for (const o of own) expect(Math.hypot(o.pos.x - b.pos.x, o.pos.y - b.pos.y, o.pos.z - b.pos.z)).toBeGreaterThan(keepOut(o) + b.radius + 20_000);
        });
        // no other body is dark
        own.forEach((_, i) => expect(sys.world(i).planet.dark).toBeUndefined());
      }
    }
    expect(rogues).toBeGreaterThan(5);
  });
  it('counts once in the survey (as its site, at POI_VALUE), and is scanned from its surface', () => {
    const g = new Galaxy(1);
    const s = g.systems.find(x => x.id > 0 && x.pois.some(p => p.kind === Poi.Rogue))!;
    const sys = makeSystem(s, 1), rogue = sys.bodies.find(b => b.rogue !== undefined)!;
    let n = 0; for (const b of sys.bodies) if (b.rogue === undefined) n += b.moon ? 2 : 1;
    expect(bodiesIn(sys)).toBe(n);
    expect(siteValue(Poi.Rogue)).toBe(POI_VALUE[Poi.Rogue]);
    const sites = new Sites(sys);
    expect(sites.radius[rogue.rogue!]).toBe(rogue.radius);
    sys.bodies.forEach(b => { if (b.rogue === undefined) expect(b.pos).toBeDefined(); });
  });
  it('HELIX has none and is unchanged', () => {
    const h = makeSystem();
    expect(h.bodies.length).toBe(6);
    expect(h.bodies.every(b => b.rogue === undefined)).toBe(true);
  });
});

describe('the megastructure arc', () => {
  it('is broken into 3 to 5 pieces in order round the ring, with gaps and one wide break', () => {
    for (const seed of [0.01, 0.2, 0.5, 0.77, 0.999]) {
      const p = megaPieces(seed), n = p.length / 2;
      expect(n).toBeGreaterThanOrEqual(3); expect(n).toBeLessThanOrEqual(5);
      let covered = 0;
      for (let k = 0; k < n; k++) {
        expect(p[k * 2 + 1]).toBeGreaterThan(p[k * 2]);
        covered += p[k * 2 + 1] - p[k * 2];
        if (k > 0) expect(p[k * 2]).toBeGreaterThan(p[k * 2 - 1] + 0.04);
      }
      expect(covered).toBeGreaterThan(0.5 * 2 * Math.PI); expect(covered).toBeLessThan(0.76 * 2 * Math.PI);
      expect(p[n * 2 - 1] - p[0]).toBeLessThan(2 * Math.PI * 0.76);
      expect(megaPieces(seed)).toBe(p);   // kept
    }
  });
  it('its middle line is MEGA_R from the centre, and its distance is 0 on a piece, larger in a gap', () => {
    const seed = 0.31, p = megaPieces(seed), c = v3(1000, -2000, 3000), o = v3();
    const mid = (p[0] + p[1]) / 2;
    megaPoint(seed, mid, 0, 0, o);
    expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(MEGA_R, 3);
    expect(onPiece(p, mid)).toBe(true); expect(onPiece(p, mid + 2 * Math.PI)).toBe(true);
    expect(megaDistance(seed, c, v3(c.x + o.x, c.y + o.y, c.z + o.z))).toBeLessThan(1);
    megaPoint(seed, mid, 0, 3000, o);
    expect(megaDistance(seed, c, v3(c.x + o.x, c.y + o.y, c.z + o.z))).toBeCloseTo(3000, 0);
    // the middle of the wide break: far from every piece
    const brk = (p[p.length - 1] + p[0] + 2 * Math.PI) / 2;
    expect(onPiece(p, brk)).toBe(false);
    megaPoint(seed, brk, 0, 0, o);
    expect(megaDistance(seed, c, v3(c.x + o.x, c.y + o.y, c.z + o.z))).toBeGreaterThan(MEGA_REACH * 3);
    // the centre is MEGA_R from it
    expect(megaDistance(seed, c, c)).toBeCloseTo(MEGA_R, 0);
  });
});

describe('the large sites in a flight', () => {
  const make = (list: Site[]) => { const s = new Sites(makeSystem(), list); s.enabled = true; s.look(v3()); return new Large(s); };
  it('flying through a wormhole\'s eye is an entry, even at cruise speed; passing by is not', () => {
    const lg = make([site(0, Poi.Wormhole, 0, 0, -100_000, 0.4, 5)]);
    lg.step(0.016, v3(0, 0, 0)); expect(lg.entered).toBe(-1); expect(lg.live[0]).toBe(1);
    lg.step(1, v3(0, 0, -90_000)); expect(lg.entered).toBe(-1); expect(lg.alert).toContain('WORMHOLE');
    lg.step(1, v3(0, 0, -110_000)); expect(lg.entered).toBe(0);   // 20 000 in one step, through the eye
    const by = make([site(0, Poi.Wormhole, 0, 0, -100_000, 0.4, 5)]);
    by.step(0.016, v3(WORM_EYE * 2, 0, -95_000)); by.step(1, v3(WORM_EYE * 2, 0, -105_000));
    expect(by.entered).toBe(-1);
  });
  it('a megastructure is reached along its arc once a visit; nothing when the sites are off', () => {
    const seed = 0.31, p = megaPieces(seed), o = v3();
    megaPoint(seed, (p[0] + p[1]) / 2, 0, 2000, o);
    const lg = make([site(0, Poi.Mega, 0, 0, 0, seed)]);
    lg.step(0.016, v3(o.x * 3, o.y * 3, o.z * 3)); expect(lg.reached).toBe(-1);
    lg.step(0.016, o); expect(lg.reached).toBe(0); expect(lg.alert).toContain('MEGASTRUCTURE');
    lg.step(0.016, o); expect(lg.reached).toBe(-1);
    lg.sites.enabled = false; lg.step(0.016, o); expect(lg.reached).toBe(-1); expect(lg.live[0]).toBe(0);
  });
  it('lets go out of range', () => {
    const lg = make([site(0, Poi.Mega, 0, 0, -2_000_000, 0.2)]);
    lg.step(0.016, v3()); expect(lg.live[0]).toBe(0);
  });
});
