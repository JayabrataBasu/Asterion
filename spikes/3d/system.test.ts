import { describe, expect, it } from 'vitest';
import { Galaxy, STAR_NAME, STAR_TINT } from '../../src/sim/galaxy';
import { makeDestination } from './gameDest';
import { adoptFocus, pathFocus, pose } from './path';
import { makePlanet } from './planet';
import { addScaled, dot, len, sub, v3 } from './math';
import type { Planet } from './planet';
import { SCALE } from './scale';
import { BODY_IDS, SYSTEM_SEED, makeSystem } from './system';

const system = makeSystem();
const at = (id: string) => system.bodies[BODY_IDS.indexOf(id as never)].pos;
const built = (p: Planet): boolean => Object.getOwnPropertyDescriptor(p, 'layout') !== undefined;

describe('the system layout', () => {
  it('holds home, ringed, gas, ice, desert and lava, found by id', () => {
    expect(system.bodies.map(b => b.id)).toEqual(['home', 'ringed', 'gas', 'ice', 'desert', 'lava']);
    system.bodies.forEach((b, i) => expect(system.index(b.id)).toBe(i));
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
        if (b.id === from || b.id === to) continue;
        const k = Math.max(0, Math.min(1, dot(sub(v3(), b.pos, a), way) / dot(way, way)));
        expect(len(sub(v3(), b.pos, addScaled(v3(), a, way, k))), `${b.id} by ${from}-${to}`).toBeGreaterThan(250_000);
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
