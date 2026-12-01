import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/sim';
import { ChaseCamera } from './camera';
import { Controls } from './controls';
import { cruiseExit, newShip } from './flight';
import { placeShip } from './gameDest';
import { makeGround } from './gameGround';
import { cruiseDatum } from './gas';
import { type Quat, type Vec3, add, addScaled, cross, len, norm, qFromBasis, scale, sub, v3 } from './math';
import { moonPosition } from './moon';
import { type Planet, altitude, surfaceRadius } from './planet';
import { SCALE } from './scale';
import { placeAtStart, START_ALT, START_CLEAR } from './session';
import { type BodyId, makeSystem } from './system';
import { type BodyChange, HYSTERESIS, SystemFlight, nearestBody } from './systemFlight';

const system = makeSystem();
const HOME = system.index('home'), RINGED = system.index('ringed'), GAS = system.index('gas');
const pad = (): Controls => { const c = new Controls(); c.resume(); return c; };
const built = (p: Planet): boolean => Object.getOwnPropertyDescriptor(p, 'layout') !== undefined;
/** The body `j` as seen from the body `i`. */
const between = (i: number, j: number): Vec3 => sub(v3(), system.bodies[j].pos, system.bodies[i].pos);
/** A point the share `k` of the way from body `i` to body `j`, in `i`'s coordinates. */
const along = (i: number, j: number, k: number): Vec3 => scale(v3(), between(i, j), k);
/** The system position of a point given in the active body's coordinates. */
const global = (f: SystemFlight, p: Vec3): Vec3 => add(v3(), f.origin, p);
function facing(dir: Vec3): Quat {
  const back = norm(v3(), scale(v3(), dir, -1)), right = norm(v3(), cross(v3(), v3(0, 1, 0), back));
  return qFromBasis(right, cross(v3(), back, right), back);
}
/** Over the body of `f` on the side facing `to`, at the start altitude, at rest, nose on `to`. */
function aim(f: SystemFlight, to: number): void {
  const s = f.session.ship, dir = norm(v3(), between(f.active, to));
  placeAtStart(s, f.session.planet, dir);
  Object.assign(s.q, facing(dir)); Object.assign(s.prevQ, s.q);
  f.session.moved();
}
/** Puts the ship at `pos` (active body's coordinates), at rest. */
function put(f: SystemFlight, pos: Vec3): void {
  const s = f.session.ship;
  Object.assign(s.pos, pos); Object.assign(s.prevPos, pos); Object.assign(s.vel, v3());
  f.session.moved();
}
/** The ship just short of the switch to `to`, flying at it at cruise. */
function nearSwitch(f: SystemFlight, to: number, c: Controls): void {
  const gap = len(between(f.active, to));
  aim(f, to);
  put(f, along(f.active, to, (gap / 2 + HYSTERESIS / 2 - 3000) / gap));
  c.keyDown('KeyY'); c.keyUp('KeyY');
}

describe('which body is active', () => {
  const half = (k: number): Vec3 => {
    const way = norm(v3(), between(HOME, RINGED));
    return addScaled(v3(), along(HOME, RINGED, 0.5), way, k);
  };
  it('stays until another is nearer by the margin', () => {
    expect(nearestBody(system.bodies, HOME, v3())).toBe(HOME);
    expect(nearestBody(system.bodies, HOME, half(HYSTERESIS * 0.49))).toBe(HOME);
    expect(nearestBody(system.bodies, HOME, half(HYSTERESIS * 0.51))).toBe(RINGED);
  });
  it('is the nearest of all when more than one is nearer by the margin', () => {
    expect(nearestBody(system.bodies, HOME, between(HOME, GAS))).toBe(GAS);
  });
  it('does not flicker for a ship weaving along the halfway surface', () => {
    const changes: BodyChange[] = [];
    const f = new SystemFlight(system, HOME, 'orbit', { onSwitch: c => changes.push(c) });
    const c = pad(), way = norm(v3(), between(HOME, RINGED));
    for (let i = 0; i < 40; i++) {
      // either side of halfway by less than half the margin, in whichever coordinates are current
      const p = add(v3(), system.bodies[HOME].pos, half((i % 2 ? 1 : -1) * HYSTERESIS * 0.45));
      put(f, sub(v3(), p, f.origin));
      f.session.advance(DT, c);
    }
    expect(changes.length).toBe(0);
    // once past the margin it changes, and weaving as before does not change it back
    put(f, half(HYSTERESIS));
    f.session.advance(DT, c);
    for (let i = 0; i < 40; i++) {
      const p = add(v3(), system.bodies[HOME].pos, addScaled(v3(), along(HOME, RINGED, 0.5), way, (i % 2 ? 1 : -1) * HYSTERESIS * 0.45));
      put(f, sub(v3(), p, f.origin));
      f.session.advance(DT, c);
    }
    expect(changes.length).toBe(1);
    expect(f.active).toBe(RINGED);
    expect(f.switches).toBe(1);
  });
});

describe('what the flight offers', () => {
  it('starts at the body and place asked for', () => {
    const f = new SystemFlight(system, RINGED);
    expect(f.active).toBe(RINGED);
    expect(f.start).toBe('ring');
    expect(f.body).toBe(system.bodies[RINGED]);
    expect(f.world).toBe(system.world(RINGED));
    expect(f.session.planet).toBe(f.world.planet);
    expect(f.origin).toEqual(system.bodies[RINGED].pos);
    const low = new SystemFlight(system, HOME, 'chain');
    expect(altitude(low.session.planet, low.session.ship.pos)).toBeLessThan(START_ALT / 2);
  });
  it('gives every body\'s place as seen from the active one, in the same vectors after a change', () => {
    const f = new SystemFlight(system, HOME), vectors = [...f.rel];
    const check = (): void => system.bodies.forEach((_, i) => expect(f.rel[i]).toEqual(between(f.active, i)));
    check();
    put(f, along(HOME, GAS, 0.9));
    f.session.advance(DT, pad());
    expect(f.active).toBe(GAS);
    check();
    f.rel.forEach((r, i) => expect(r).toBe(vectors[i]));
  });
  it('does not build the land of bodies not visited', () => {
    const s = makeSystem(), f = new SystemFlight(s, 'home');
    f.session.advance(DT, pad());
    for (const id of ['ringed', 'ice', 'desert', 'lava'] as BodyId[]) expect(built(s.world(s.index(id)).planet), id).toBe(false);
  });
});

describe('a change of the active body', () => {
  it('is announced before anything moves, with the offset', () => {
    const c = pad(), seen: unknown[] = [];
    let before: Vec3 = v3();
    const f: SystemFlight = new SystemFlight(system, HOME, 'orbit', {
      onSwitch: change => {
        before = { ...f.session.ship.pos };
        seen.push(change.from, change.to, { ...change.shift }, f.active, f.session.planet);
      },
    });
    nearSwitch(f, RINGED, c);
    while (!f.switches) f.session.advance(DT, c);
    const shift = sub(v3(), system.bodies[HOME].pos, system.bodies[RINGED].pos);
    expect(seen).toEqual([HOME, RINGED, shift, HOME, system.world(HOME).planet]);
    expect(f.shift).toEqual(shift);
    expect(len(sub(v3(), f.session.ship.pos, add(v3(), before, shift)))).toBeLessThan(1e-6);
  });

  it('keeps the motion: system position, velocity, turn, time, drawn state and camera', () => {
    const c = pad(), camera = new ChaseCamera();
    const f = new SystemFlight(system, HOME, 'orbit', { camera });
    nearSwitch(f, RINGED, c);
    const s = f.session;
    camera.snap(s.pos, s.q, s.planet);
    const frame = DT * 1.3; // between steps, so the drawn state is a blend
    const read = () => ({
      ship: global(f, s.ship.pos), prev: global(f, s.ship.prevPos), drawn: global(f, s.pos),
      arm: sub(v3(), camera.pos, s.pos), vel: { ...s.ship.vel }, q: { ...s.ship.q }, time: s.time,
    });
    let last = read(), changed = 0;
    for (let i = 0; i < 40; i++) {
      const steps = s.advance(frame, c);
      camera.update(s.pos, s.q, s.planet, s.time - last.time);
      const now = read(), moved = sub(v3(), now.ship, last.ship);
      if (i > 2) {
        expect(len(now.vel)).toBeCloseTo(SCALE.cruiseMax, 6);
        expect(len(sub(v3(), moved, scale(v3(), now.vel, steps * DT)))).toBeLessThan(1e-5);
        expect(len(sub(v3(), sub(v3(), now.drawn, last.drawn), scale(v3(), now.vel, frame)))).toBeLessThan(1e-5);
        expect(len(sub(v3(), sub(v3(), now.ship, now.prev), scale(v3(), now.vel, DT)))).toBeLessThan(1e-5);
        expect(len(sub(v3(), now.arm, last.arm))).toBeLessThan(1e-5);
        expect(len(sub(v3(), now.vel, last.vel))).toBeLessThan(1e-9);
        expect(now.q).toEqual(last.q);
        expect(now.time - last.time).toBeCloseTo(frame, 9);
        expect(s.ship.cruising).toBe(true);
      }
      if (f.switches > changed) changed = f.switches;
      last = now;
    }
    expect(changed).toBe(1);
    expect(f.active).toBe(RINGED);
    expect(s.planet).toBe(system.world(RINGED).planet);
    expect(s.ship.alt).toBeCloseTo(altitude(s.planet, s.ship.pos), 6);
  });

  it('shifts a camera that is not updated afterwards', () => {
    const camera = new ChaseCamera(), f = new SystemFlight(system, HOME, 'orbit', { camera });
    const c = pad();
    put(f, along(HOME, RINGED, 0.8));
    camera.snap(f.session.pos, f.session.q, f.session.planet);
    const before = global(f, camera.pos);
    f.session.advance(DT, c);
    expect(f.active).toBe(RINGED);
    expect(len(sub(v3(), global(f, camera.pos), before))).toBeLessThan(1e-6);
  });

  it('has the altitude of the new body at once', () => {
    const f = new SystemFlight(system, HOME), s = f.session;
    put(f, along(HOME, GAS, 0.7));
    s.advance(DT, pad());
    expect(s.ship.alt).toBeCloseTo(altitude(system.world(GAS).planet, s.ship.pos), 6);
  });

  it('is followed by restarts at the new body, at its first start place', () => {
    const f = new SystemFlight(system, HOME, 'chain'), c = pad();
    put(f, along(HOME, GAS, 0.9));
    f.session.advance(DT, c);
    expect(f.start).toBe('arrive');
    f.session.restart(c);
    f.session.advance(DT, c);
    expect(f.active).toBe(GAS);
    expect(f.switches).toBe(1);
    const there = newShip();
    placeShip(system.destination(GAS), there, 'arrive');
    expect(f.session.ship.pos).toEqual(there.pos);
    expect(f.session.ship.q).toEqual(there.q);
  });

  it('keeps the worlds, and the moon where drawing and collision agree, on coming back', () => {
    const f = new SystemFlight(system, HOME), c = pad(), s = f.session;
    const home = f.world, moon = home.moon!;
    /** The moon's clock is the flight's (steps done x DT), and its body is where the drawn time has it. */
    const agrees = (): void => {
      expect(moon.time).toBeCloseTo(s.time - s.alpha * DT + DT, 6);
      expect(len(sub(v3(), moon.body.center, moonPosition(v3(), home.planet, s.time)))).toBeLessThan(1e-6);
    };
    for (let i = 0; i < 60; i++) s.advance(DT, c);
    const layout = home.planet.layout;
    put(f, along(HOME, RINGED, 0.9));
    for (let i = 0; i < 300; i++) s.advance(DT, c);
    expect(f.active).toBe(RINGED);
    put(f, add(v3(), f.rel[HOME], v3(0, 40000, 0)));
    s.advance(DT * 1.5, c);
    expect(f.active).toBe(HOME);
    expect(f.world).toBe(home);
    expect(home.planet.layout).toBe(layout);
    expect(s.planet).toBe(home.planet);
    agrees();
    for (let i = 0; i < 10; i++) s.advance(DT * 1.5, c);
    agrees();
  });

  it('syncs a moon first met after the flight began', () => {
    const s0 = makeSystem(), f = new SystemFlight(s0, 'ringed'), c = pad(), s = f.session;
    for (let i = 0; i < 200; i++) s.advance(DT, c);
    put(f, add(v3(), f.rel[s0.index('home')], v3(0, 40000, 0)));
    s.advance(DT, c);
    const moon = f.world.moon!;
    expect(moon.time).toBeCloseTo(s.time - s.alpha * DT + DT, 6);
  });
});

describe('the ground at the new origin', () => {
  it('is the active body\'s, for flight and for the dogfight\'s ground', () => {
    for (const id of ['ringed', 'ice', 'desert', 'lava'] as BodyId[]) {
      const f = new SystemFlight(system, HOME), c = pad(), s = f.session, to = system.index(id);
      put(f, along(HOME, to, 0.9));
      s.advance(DT, c);
      expect(f.active, id).toBe(to);
      const dir = norm(v3(), v3(0.3, 0.5, 0.8)), r = surfaceRadius(s.planet, dir);
      // let fall into the ground: contact holds it over the surface
      put(f, scale(v3(), dir, r + 2));
      s.advance(DT, c);
      expect(altitude(s.planet, s.ship.pos), id).toBeGreaterThan(0);
      expect(s.ship.alt, id).toBeCloseTo(altitude(s.planet, s.ship.pos), 6);
      expect(makeGround(f.world).clearance(s.ship.pos, v3()), id).toBeCloseTo(s.ship.alt, 6);
    }
  });
  it('can be started on at every body', () => {
    for (const body of system.bodies) {
      for (const start of body.starts) {
        const f = new SystemFlight(system, body.id, start);
        expect(f.session.ship.pos.x, `${body.id} ${start}`).not.toBeNaN();
        f.session.advance(DT, pad());
        expect(f.switches, `${body.id} ${start}`).toBe(0);
        if (start === 'chain') expect(altitude(f.session.planet, f.session.ship.pos)).toBeGreaterThan(START_CLEAR / 2);
      }
    }
  });
});

describe('a cruise between bodies', () => {
  for (const [from, to] of [['home', 'ringed'], ['ringed', 'gas']] as const) {
    it(`from ${from} to ${to}: one change, out of cruise at the target, in good time`, () => {
      const f = new SystemFlight(system, from), c = pad(), s = f.session, goal = system.index(to);
      aim(f, goal);
      c.keyDown('KeyY'); c.keyUp('KeyY');
      let t = 0, top = 0, changed = 0;
      do {
        s.advance(DT, c);
        t += DT;
        top = Math.max(top, len(s.ship.vel));
        if (f.switches && !changed) changed = t;
      } while (s.ship.cruising && t < 120);
      const planet = system.world(goal).planet, over = altitude(planet, s.ship.pos) - cruiseDatum(planet);
      console.log(`cruise ${from} -> ${to}: ${(len(between(system.index(from), goal)) / 1000).toFixed(0)}k, `
        + `change at ${changed.toFixed(1)} s, out at ${t.toFixed(1)} s, ${over.toFixed(0)} over, top ${top.toFixed(0)}`);
      expect(f.switches).toBe(1);
      expect(f.active).toBe(goal);
      expect(s.ship.cruising).toBe(false);
      expect(over).toBeLessThan(cruiseExit(planet));
      expect(over).toBeGreaterThan(0);
      expect(s.ship.chips + s.ship.hits).toBe(0);
      expect(top).toBeCloseTo(SCALE.cruiseMax, 6);
      expect(t).toBeGreaterThan(15);
      expect(t).toBeLessThan(55); // 40 s at the most, and the ramps
    });
  }
});
