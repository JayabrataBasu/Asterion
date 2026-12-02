import { describe, expect, it } from 'vitest';
import { Galaxy, STAR_NAME, STAR_TINT } from '../src/sim/galaxy';
import { makeDestination } from './gameDest';
import { adoptFocus, pathFocus, pose } from './path';
import { makePlanet } from './planet';
import { addScaled, dot, len, sub, v3 } from './math';
import type { Planet } from './planet';
import { orbitOf } from './moon';
import { SCALE } from './scale';
import { BODY_IDS, MAX_BODIES, MIN_BODIES, SYSTEM_SEED, makeSystem, systemSun } from './system';

const system = makeSystem();
const GALAXY = new Galaxy(SYSTEM_SEED);
const others = GALAXY.systems.slice(1).map(s => makeSystem(s));
const at = (id: string) => system.bodies[BODY_IDS.indexOf(id as never)].pos;
const built = (p: Planet): boolean => Object.getOwnPropertyDescriptor(p, 'layout') !== undefined;

describe('the system layout', () => {
  it('holds home, ringed, gas, ice, desert and lava, found by id', () => {
    expect(system.bodies.map(b => b.dest)).toEqual(['home', 'ringed', 'gas', 'ice', 'desert', 'lava']);
    system.bodies.forEach((b, i) => expect(system.index(b.dest!)).toBe(i));
    system.bodies.forEach((b, i) => expect([b.system, b.index]).toEqual([0, i]));
  });
  it('is pinned: HELIX keeps its six bodies, seeds, sizes, order and places', () => {
    expect(system.bodies.map(b => [b.seed, b.radius / SCALE.radiusK, b.pos.x, b.pos.y, b.pos.z])).toEqual([
      [1, 46, 370_000, 0, 0], [2, 46, 180_000, 25_000, 320_000], [1, 90, -200_000, -15_000, 340_000],
      [3, 46, -390_000, 30_000, 10_000], [4, 46, -180_000, -25_000, -325_000], [5, 46, 190_000, 10_000, -330_000]]);
    expect(makeSystem(GALAXY.systems[0]).bodies).toEqual(system.bodies);
    expect(makeSystem(GALAXY.systems[0]).skySeed).toBe(1);
  });
  it('has every pair 300k to 800k apart', () => {
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
      const d = len(sub(v3(), system.bodies[i].pos, system.bodies[j].pos));
      expect(d, `${i}-${j}`).toBeGreaterThanOrEqual(300_000);
      expect(d, `${i}-${j}`).toBeLessThanOrEqual(800_000);
    }
  });
  it('has no third body near the straight ways home-ringed and ringed-gas', () => {
    for (const [from, to] of [['home', 'ringed'], ['ringed', 'gas']]) {
      const a = at(from), way = sub(v3(), at(to), a);
      for (const b of system.bodies) {
        if (b.dest === from || b.dest === to) continue;
        const k = Math.max(0, Math.min(1, dot(sub(v3(), b.pos, a), way) / dot(way, way)));
        expect(len(sub(v3(), b.pos, addScaled(v3(), a, way, k))), `${b.dest} by ${from}-${to}`).toBeGreaterThan(250_000);
      }
    }
  });
  it('is the same every time', () => {
    const other = makeSystem();
    expect(other.bodies).toEqual(system.bodies);
    expect([other.name, other.star, other.skySeed]).toEqual([system.name, system.star, system.skySeed]);
  });
});

describe('names and star', () => {
  it('are the galaxy\'s first system\'s', () => {
    const first = new Galaxy(SYSTEM_SEED).systems[0];
    expect(system.name).toBe('HELIX');
    expect(system.name).toBe(first.name);
    expect(system.star).toBe(first.star);
    expect(system.starName).toBe(STAR_NAME[first.star]);
    expect(system.tint).toEqual(STAR_TINT[first.star]);
    expect(Number.isInteger(system.skySeed)).toBe(true);
    expect(system.skySeed).toBe(1); // the sky the home planet has today
  });
  it('number the bodies after the system, with a kind', () => {
    expect(system.bodies.map(b => b.name)).toEqual(['HELIX I', 'HELIX II', 'HELIX III', 'HELIX IV', 'HELIX V', 'HELIX VI']);
    expect(system.bodies.map(b => b.label)).toEqual(['TERRAN', 'RINGED', 'GAS GIANT', 'ICE', 'DESERT', 'LAVA']);
    expect(system.bodies.map(b => b.kind)).toEqual(['terran', 'terran', 'gas', 'ice', 'desert', 'lava']);
    expect(system.bodies.map(b => b.ring)).toEqual([false, true, false, false, false, false]);
    expect(system.bodies.map(b => b.biome)).toEqual([undefined, undefined, undefined, 'ice', 'desert', 'lava']);
  });
});

describe('the bodies\' worlds', () => {
  it('are made once, on first use, and know their radius beforehand without building any land', () => {
    const s = makeSystem();
    for (let i = 0; i < 6; i++) {
      const w = s.world(i);
      expect(s.world(i)).toBe(w);
      expect(w.planet.radius).toBe(s.bodies[i].radius);
      expect(w.planet.center).toEqual(v3());
      expect(built(w.planet)).toBe(false);
    }
    expect(s.bodies[0].radius).toBe(46 * SCALE.radiusK);
    expect(s.bodies[2].radius).toBe(90 * SCALE.radiusK);
  });
  it('are, for home, ringed and gas, what makeDestination builds', () => {
    for (const id of ['home', 'ringed', 'gas'] as const) {
      const i = system.index(id), mine = system.destination(i), today = makeDestination(id);
      expect(system.destination(i)).toBe(mine);
      expect(mine.world).toBe(system.world(i));
      expect(mine.id).toBe(id);
      expect(system.bodies[i].dest).toBe(id);
      expect(mine.focus).toEqual(today.focus);
      expect(mine.world.scene).toBe(today.world.scene);
      expect(mine.world.planet).toEqual(today.world.planet);
      expect(!!mine.world.moon).toBe(!!today.world.moon);
      expect(!!mine.world.ring).toBe(!!today.world.ring);
      expect(system.bodies[i].starts).toEqual(id === 'home' ? ['orbit', 'chain', 'valley', 'coast', 'moon', 'space']
        : id === 'ringed' ? ['ring', 'orbit', 'chain', 'valley', 'coast', 'space'] : ['arrive', 'space']);
    }
  });
  it('are, for ice, desert and lava, land worlds of their own biome and seed', () => {
    const seeds = new Set<number>();
    for (const id of ['ice', 'desert', 'lava'] as const) {
      const w = system.world(system.index(id));
      expect(w.scene).toBeNull();
      expect(w.planet.kind).toBeUndefined();
      expect(w.planet.biome).toBe(id);
      expect(w.moon ?? w.ring).toBeUndefined();
      seeds.add(w.planet.seed);
    }
    expect(seeds.size).toBe(3);
    expect(seeds.has(1) || seeds.has(2)).toBe(false);
  });
});

describe('a body\'s focus', () => {
  it('is found once and kept, or taken as found elsewhere, and is not part of the planet\'s value', () => {
    const p = makePlanet(3);
    adoptFocus(p, v3(0, 1, 0));
    expect(pathFocus(p)).toEqual(v3(0, 1, 0));   // nothing searched for
    expect(Object.keys(p)).not.toContain('focus');
    const q = makePlanet(3), first = pathFocus(q);
    expect(q.focus).toEqual(first);
    first.x += 1;   // a copy: the kept one does not change
    expect(pathFocus(q)).not.toEqual(first);
    expect(pose(30, q).shipPos).toEqual(pose(30, makePlanet(3)).shipPos);
  });
});

describe('the other systems', () => {
  it('are the same every time, and differ from one another', () => {
    for (const s of GALAXY.systems.slice(1)) {
      const a = makeSystem(s), b = makeSystem(s);
      expect(b.bodies).toEqual(a.bodies);
      expect(b.skySeed).toBe(a.skySeed);
    }
    const looks = new Set(others.map(s => s.bodies.map(b => `${b.kind}${b.seed}`).join()));
    expect(looks.size).toBe(others.length);
    expect(new Set([system.skySeed, ...others.map(s => s.skySeed)]).size).toBe(GALAXY.systems.length);
  });
  it('take their name, star and tint from the galaxy, and number their bodies (system, index)', () => {
    others.forEach((s, k) => {
      const g = GALAXY.systems[k + 1];
      expect([s.id, s.name, s.star, s.starName, s.tint]).toEqual([g.id, g.name, g.star, STAR_NAME[g.star], STAR_TINT[g.star]]);
      expect(Number.isInteger(s.skySeed)).toBe(true);
      s.bodies.forEach((b, i) => {
        expect([b.system, b.index, b.dest]).toEqual([g.id, i, null]);
        expect(b.name.startsWith(`${g.name} `)).toBe(true);
        expect(s.index('home')).toBe(-1);
      });
    });
  });
  it('have 3 to 6 bodies, every pair 300k to 800k apart, of a known kind, size and seed', () => {
    // the system's own bodies; its rogue planets (D7) stand at their sites after them (largeSites.test.ts)
    for (const sys of others) {
      const s = { ...sys, name: sys.name, bodies: sys.bodies.filter(b => b.rogue === undefined) };
      expect(s.bodies.length).toBeGreaterThanOrEqual(MIN_BODIES);
      expect(s.bodies.length).toBeLessThanOrEqual(MAX_BODIES);
      expect(s.bodies.some(b => b.kind !== 'gas'), s.name).toBe(true);
      for (const [i, a] of s.bodies.entries()) {
        expect(['terran', 'gas', 'ice', 'desert', 'lava']).toContain(a.kind);
        expect(a.biome).toBe(a.kind === 'terran' || a.kind === 'gas' ? undefined : a.kind);
        expect(Number.isInteger(a.seed) && a.seed > 0).toBe(true);
        expect(a.ring && a.moon).toBe(false);
        if (a.kind === 'gas') expect([a.ring, a.moon, a.radius]).toEqual([false, false, 90 * SCALE.radiusK]);
        else expect(a.radius / SCALE.radiusK).toBeGreaterThanOrEqual(28), expect(a.radius / SCALE.radiusK).toBeLessThanOrEqual(52);
        for (const b of s.bodies.slice(i + 1)) {
          const d = len(sub(v3(), a.pos, b.pos));
          expect(d, `${s.name} ${a.index}-${b.index}`).toBeGreaterThanOrEqual(300_000);
          expect(d, `${s.name} ${a.index}-${b.index}`).toBeLessThanOrEqual(800_000);
        }
      }
    }
  });
  it('weigh kinds by the star: hot stars lava and desert, red dwarfs small cold worlds; gas giants are common', () => {
    const tally = (pick: (star: number) => boolean) => {
      const n: Record<string, number> = {}; let all = 0, size = 0, land = 0;
      for (let seed = 1; seed <= 12; seed++) for (const g of new Galaxy(seed).systems.slice(1)) {
        if (!pick(g.star)) continue;
        for (const b of makeSystem(g, seed).bodies) {
          n[b.kind] = (n[b.kind] ?? 0) + 1; all++;
          if (b.kind !== 'gas') { size += b.radius / SCALE.radiusK; land++; }
        }
      }
      const share = (k: string) => (n[k] ?? 0) / all;
      return { share, size: size / land };
    };
    const hot = tally(s => s === 2 || s === 4), red = tally(s => s === 1), mild = tally(s => s === 0 || s === 3);
    expect(hot.share('lava') + hot.share('desert')).toBeGreaterThan(0.5);
    expect(hot.share('lava') + hot.share('desert')).toBeGreaterThan(mild.share('lava') + mild.share('desert') + 0.15);
    expect(red.share('ice')).toBeGreaterThan(0.4);
    expect(red.size).toBeLessThan(mild.size - 6);
    for (const t of [hot, red, mild]) expect(t.share('gas')).toBeGreaterThan(0.1);
    expect(mild.share('terran')).toBeGreaterThan(red.share('terran'));
  });
  it('have moons and rings on some land worlds, and the starts that go with them', () => {
    const bodies = others.flatMap(s => s.bodies);
    expect(bodies.some(b => b.moon)).toBe(true);
    expect(bodies.some(b => b.ring)).toBe(true);
    for (const b of bodies) {
      if (b.kind === 'gas') expect(b.starts).toEqual(['arrive', 'space']);
      else if (b.ring) expect(b.starts).toEqual(['ring', 'orbit', 'chain', 'valley', 'coast', 'space']);
      else if (b.moon) expect(b.starts).toEqual(['orbit', 'chain', 'valley', 'coast', 'moon', 'space']);
      else expect(b.starts).toEqual(['orbit', 'chain', 'valley', 'coast', 'space']);
    }
  });
  it('make their worlds on first use, cheaply, of the body\'s kind, size, seed, moon and ring', () => {
    for (const s of others) s.bodies.forEach((b, i) => {
      const w = s.world(i);
      expect(s.world(i)).toBe(w);
      expect(built(w.planet)).toBe(false);
      expect([w.planet.radius, w.planet.seed, w.planet.biome, !!w.moon, !!w.ring]).toEqual([b.radius, b.seed, b.biome, b.moon, b.ring]);
      expect(w.planet.kind).toBe(b.kind === 'gas' ? 'gas' : undefined);
      expect(w.scene).toBe(b.kind === 'gas' ? 'gas' : b.ring ? 'ring' : b.moon ? 'moon' : null);
    });
  });
});

describe('the sun of a system', () => {
  it('is HELIX\'s own, exactly, in HELIX; its planets carry none (they compare as before)', async () => {
    const { SUN_DIR } = await import('./terrain/sun');
    expect(system.sun).toBe(SUN_DIR);
    expect(systemSun(SYSTEM_SEED, 0)).toBe(SUN_DIR);
    expect([SUN_DIR.x, SUN_DIR.y, SUN_DIR.z].map(x => +x.toFixed(4))).toEqual([0.5683, 0.5168, 0.6403]);
    system.bodies.forEach((_, i) => expect(system.world(i).planet.sun).toBeUndefined());
  });
  it('elsewhere is the same every time, from the galaxy seed and system, a unit vector 24 to 50 degrees up', () => {
    const suns = others.map(s => s.sun);
    for (const s of suns) {
      expect(len(s)).toBeCloseTo(1, 12);
      const up = Math.asin(s.y) * 180 / Math.PI;
      expect(up).toBeGreaterThanOrEqual(24); expect(up).toBeLessThanOrEqual(50);
    }
    expect(makeSystem(GALAXY.systems[5]).sun).toEqual(others[4].sun);
    expect(systemSun(2, 5)).not.toEqual(systemSun(SYSTEM_SEED, 5));
    const apart = new Set(suns.map(s => `${s.x.toFixed(3)},${s.z.toFixed(3)}`));
    expect(apart.size).toBe(suns.length);
  });
  it('lights rings and moon orbits from the side: neither edge-on nor straight down on them', async () => {
    const { ORBIT_NORMAL } = await import('./moon');
    for (const s of others.map(o => o.sun)) {
      const k = Math.abs(dot(s, ORBIT_NORMAL));
      expect(k).toBeGreaterThan(0.25); expect(k).toBeLessThan(0.9);
    }
  });
  it('is every body\'s planet\'s sun, moons and rings included', () => {
    for (const s of others.slice(0, 12)) s.bodies.forEach((_, i) => {
      const w = s.world(i);
      expect(w.planet.sun).toBe(s.sun);
      // the moon starts with this sun over its outward side (moon.ts START_SUN), as HELIX's does with its own
      if (w.moon) expect(dot(orbitOf(w.planet).start, s.sun)).toBeCloseTo(0.35, 9);
      if (!w.ring) return;
      // the ring's lit quarter faces this sun (ring.ts: e2 is 50 degrees round from the sun's part in the plane)
      const n = w.ring.n, flat = addScaled(v3(), s.sun, n, -dot(s.sun, n));
      expect(dot(w.ring.e2, flat) / len(flat)).toBeCloseTo(Math.cos(50 * Math.PI / 180), 9);
      const k = Math.abs(dot(s.sun, n));
      expect(k).toBeGreaterThan(0.25); expect(k).toBeLessThan(0.9);
    });
  });
});
