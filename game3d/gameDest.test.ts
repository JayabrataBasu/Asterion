import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { Controls } from './controls';
import { SHIP_R } from './flight';
import { DESTS, DEST_IDS, START_LABELS, addressDest, makeDestWorld, makeDestination, parseDest, parseStartId, placeShip, startLabel } from './gameDest';
import { makeSystem } from './system';
import { len, scale, sub, v3 } from './math';
import { CARRY_RADII } from './moon';
import { pathFocus } from './path';
import { altitude } from './planet';
import { CELL, newRingRock } from './ring';
import { makeScene } from './scene';
import { FlightSession } from './session';
import { sceneStatus } from './status';
import { makeWorld } from './world';

const flight = (id: typeof DEST_IDS[number], start: string) => {
  const d = makeDestination(id), c = new Controls();
  const s = new FlightSession(d.world.planet, d.focus, {
    near: d.scene.near, start: ship => placeShip(d, ship, parseStartId(id, start)),
  });
  return { d, s, c };
};

describe('destinations', () => {
  it('are the planet with its moon, the ringed planet and the gas giant', () => {
    const [home, ringed, gas] = DEST_IDS.map(makeDestination);
    expect([home.world.planet.seed, !!home.world.moon, home.world.planet.kind]).toEqual([1, true, undefined]);
    expect([ringed.world.planet.seed, !!ringed.world.ring, ringed.world.planet.kind]).toEqual([2, true, undefined]);
    expect([gas.world.planet.kind, !!gas.world.moon, !!gas.world.ring]).toEqual(['gas', false, false]);
    expect(home.focus).toEqual(pathFocus(home.world.planet));
    expect(home.scene.near?.moon).toBe(home.world.moon);
    expect(ringed.scene.near?.ring).toBe(ringed.world.ring);
  });

  it('home and the ringed planet have the four ground starts; every name parses, anything else is the first', () => {
    for (const id of ['home', 'ringed'] as const) {
      expect(DESTS[id].starts).toEqual(expect.arrayContaining(['orbit', 'chain', 'valley', 'coast', 'space']));
    }
    expect(DESTS.home.starts).toContain('moon');
    expect(DESTS.ringed.starts[0]).toBe('ring');
    expect(parseDest('gas')).toBe('gas');
    expect(parseDest('moon')).toBe('home');
    expect(parseStartId('gas', 'valley')).toBe('arrive');
    expect(parseStartId('home', 'valley')).toBe('valley');
  });

  it('every start is clear of everything solid, and flies 2 s without a hit', () => {
    for (const id of DEST_IDS) {
      for (const start of DESTS[id].starts) {
        const { d, s, c } = flight(id, start), what = `${id} ${start}`;
        c.resume();
        for (let i = 0; i < 120; i++) s.advance(DT, c);
        expect(s.ship.hits, what).toBe(0);
        expect(s.ship.chips, what).toBe(0);
        expect(s.ship.alt, what).toBeGreaterThan(SHIP_R);
        expect(altitude(d.world.planet, s.ship.pos), what).toBeGreaterThan(SHIP_R);
        const moon = d.world.moon;
        if (moon) expect(altitude(moon.body, s.ship.pos), what).toBeGreaterThan(SHIP_R);
      }
    }
  }, 60_000);

  it('the open-space start is not carried by the moon', () => {
    const { d, s } = flight('home', 'space');
    const moon = d.world.moon!;
    expect(len(sub(v3(), s.ship.pos, moon.body.center))).toBeGreaterThan(CARRY_RADII * moon.body.radius);
  });

  it('the moon, ring and gas starts are those of the old ?scene= pages', () => {
    for (const [id, start, name] of [['home', 'moon', 'moon'], ['ringed', 'ring', 'ring'], ['gas', 'arrive', 'gas']] as const) {
      const world = makeWorld(name, id === 'ringed' ? 2 : 1), scene = makeScene(world);
      const old = new FlightSession(world.planet, scene.focus, { near: scene.near, start: scene.start?.bind(scene) });
      const now = flight(id, start).s;
      expect(now.ship.pos, id).toEqual(old.ship.pos);
      expect(now.ship.q, id).toEqual(old.ship.q);
    }
  });

  it('the moon start follows the moon after its orbit has been held', () => {
    const { d, s, c } = flight('home', 'moon');
    const moon = d.world.moon!;
    c.resume();
    moon.hold();
    for (let i = 0; i < 600; i++) s.advance(DT, c);
    moon.release();
    for (let i = 0; i < 60; i++) s.advance(DT, c);
    s.restart(c);
    moon.place(moon.time);
    expect(len(sub(v3(), s.ship.pos, moon.body.center)) / moon.body.radius).toBeCloseTo(CARRY_RADII - 0.04, 6);
    expect(moon.carries(s.ship.pos)).toBe(true);
  });

  it('keeps the moon: it carries a ship near it and its ground is solid', () => {
    const { d, s, c } = flight('home', 'moon');
    const moon = d.world.moon!, off = () => sub(v3(), s.ship.pos, moon.body.center);
    c.resume();
    for (let i = 0; i < 60; i++) s.advance(DT, c);
    moon.place(moon.time);
    const before = off();
    for (let i = 0; i < 600; i++) s.advance(DT, c); // at rest: carried along, no gravity without air
    moon.place(moon.time);
    expect(len(sub(v3(), off(), before))).toBeLessThan(1e-6);
    c.keyDown('KeyW');
    for (let i = 0; i < 60 * 30; i++) s.advance(DT, c); // the nose is at the moon
    moon.place(moon.time);
    expect(s.ship.hits).toBeGreaterThan(0);
    expect(altitude(moon.body, s.ship.pos)).toBeGreaterThan(SHIP_R - 0.5);
  });

  it('keeps the ring rocks solid', () => {
    const { d, s, c } = flight('ringed', 'ring');
    const ring = d.world.ring!, rock = newRingRock();
    let i = Math.floor((ring.inner + ring.outer) / 2 / CELL);
    while (!ring.rockAt(i, 0, 1, rock)) i++;
    ring.toWorld(s.ship.pos, rock.u, rock.v, rock.h + rock.r + 12);
    s.ship.prevPos = { ...s.ship.pos };
    s.ship.vel = scale(v3(), ring.n, -100);
    c.resume();
    for (let k = 0; k < 12; k++) s.advance(DT, c);
    expect(s.ship.chips).toBe(1);
    expect(sceneStatus(d.world, s.ship, 0).line).toContain('hull chips 1');
    expect(len(sub(v3(), s.ship.pos, ring.toWorld(v3(), rock.u, rock.v, rock.h)))).toBeGreaterThan(rock.r);
  });

  it('keeps the gas giant floor, its crush damage and warning', () => {
    const { d, s, c } = flight('gas', 'arrive');
    c.resume(); c.keyDown('KeyY'); // cruise down to the clouds, then dive
    for (let i = 0; i < 60 * 40; i++) { c.keyDown('KeyW'); s.advance(DT, c); }
    expect(s.ship.crushTime).toBeGreaterThan(0);
    expect(sceneStatus(d.world, s.ship, 0).warning).toMatch(/CRUSH DEPTH/);
    expect(altitude(d.world.planet, s.ship.pos)).toBeGreaterThanOrEqual(SHIP_R - 1e-6);
  });
});

describe('the destinations and the system', () => {
  it('are the same six bodies: the first three keep their names, the others are named for their kind', () => {
    const { bodies } = makeSystem();
    expect(bodies.map(b => b.dest)).toEqual([...DEST_IDS]);
    expect(DEST_IDS.slice(0, 3).map(id => DESTS[id].name))
      .toEqual(['Home planet and its moon', 'Ringed planet', 'Gas giant']);
    expect(bodies.slice(3).map(b => DESTS[b.dest!].name)).toEqual(['Ice world', 'Desert world', 'Lava world']);
    for (const b of bodies.slice(3)) {
      expect(DESTS[b.dest!].starts).toEqual(DESTS.home.starts.filter(s => s !== 'moon'));
      expect(makeDestWorld(b.dest!).planet.biome).toBe(b.kind);
      for (const s of DESTS[b.dest!].starts) expect(startLabel(b.dest!, s)).not.toMatch(/undefined|plain/);
    }
    expect(startLabel('home', 'coast')).toBe(START_LABELS.coast);
    expect(startLabel('desert', 'coast')).not.toBe(START_LABELS.coast);
    expect(DEST_IDS.map(parseDest)).toEqual([...DEST_IDS]);
  });
});

describe('addressDest', () => {
  it('names no place at the title or in a Voyage, so a reload is never Free flight', () => {
    expect(addressDest(true, false, 'home')).toBeNull();
    expect(addressDest(false, true, 'home')).toBeNull();
    expect(addressDest(false, false, 'home')).toBe('home');
  });
});
