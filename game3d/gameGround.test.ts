import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { Controls } from './controls';
import { AI } from './dogAi';
import { DOG } from './dogConfig';
import { RockCache } from './dogRocks';
import { EState, newRocks } from './dogTypes';
import { DogFlight, HOME } from './dogFlying';
import { crushRadius, floorRadius } from './gas';
import { type DestId, type StartId, makeDestination, placeShip } from './gameDest';
import { makeGround } from './gameGround';
import { addScaled, dot, len, norm, qRotate, scale, sub, v3 } from './math';
import { altitude } from './planet';
import { CELL, LAYER, newRingRock } from './ring';
import { FlightSession } from './session';

const out = v3();
const from = (centre: ReturnType<typeof v3>, dir: ReturnType<typeof v3>, r: number) => addScaled(v3(), centre, dir, r);

describe('the ground of a world', () => {
  it('is the planet land and water, measured along the way out', () => {
    const d = makeDestination('home'), g = makeGround(d.world), p = d.world.planet;
    const pos = from(p.center, d.focus, p.radius + 700);
    expect(g.clearance(pos, out)).toBeCloseTo(altitude(p, pos), 6);
    expect(dot(out, d.focus)).toBeCloseTo(1, 9);
    // far above: only a lower bound
    const far = from(p.center, d.focus, p.radius + 9000);
    expect(g.clearance(far, out)).toBeGreaterThan(600);
    expect(g.clearance(far, out)).toBeLessThanOrEqual(altitude(p, far));
  });
  it('is the moon where the moon is nearer', () => {
    const d = makeDestination('home'), g = makeGround(d.world), moon = d.world.moon!;
    const dir = norm(v3(), v3(0.3, 1, 0.2)), pos = from(moon.body.center, dir, moon.body.radius + 300);
    expect(g.clearance(pos, out)).toBeCloseTo(altitude(moon.body, pos), 6);
    expect(dot(out, dir)).toBeCloseTo(1, 9);
    expect(g.keepsOut(moon.body.center.x, moon.body.center.y, moon.body.center.z, 6)).toBe(true);
    expect(g.keepsOut(pos.x * 3, pos.y * 3, pos.z * 3, 6)).toBe(false);
  });
  it('on a gas giant is the crush depth for flying and the floor for bolts', () => {
    const d = makeDestination('gas'), g = makeGround(d.world), p = d.world.planet;
    const at = (r: number) => from(p.center, d.focus, r);
    expect(g.clearance(at(p.radius), out)).toBeCloseTo(p.radius - crushRadius(p), 6);
    expect(g.blocks(at(crushRadius(p) + 5), at(crushRadius(p) - 5))).toBe(-1);
    expect(g.blocks(at(floorRadius(p) + 5), at(floorRadius(p) - 5))).toBeCloseTo(0.5, 6);
  });
  it('knows the ring rocks: bolts end on them, a way ahead is seen and bodies are put out of them', () => {
    const d = makeDestination('ringed'), ring = d.world.ring!, g = makeGround(d.world);
    const rock = newRingRock();
    let i = Math.floor((ring.inner + ring.outer) / 2 / CELL);
    while (!ring.rockAt(i, 0, 1, rock)) i++;
    const centre = ring.toWorld(v3(), rock.u, rock.v, rock.h);
    const a = ring.toWorld(v3(), rock.u, rock.v, rock.h + rock.r + 40), b = { ...centre };
    const share = g.blocks(a, b);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(1);
    const vel = scale(v3(), sub(v3(), b, a), 4);
    expect(g.rockAhead(a, vel, 1, out)).toBe(true);
    expect(len(out)).toBeGreaterThan(0);
    const inside = { ...centre };
    g.eject(inside);
    expect(len(sub(v3(), inside, centre))).toBeGreaterThanOrEqual(rock.r + 5 - 1e-6);
    expect(g.keepsOut(centre.x, centre.y, centre.z, 6)).toBe(true);
    const clear = ring.toWorld(v3(), rock.u, rock.v, LAYER + 100);
    expect(g.keepsOut(clear.x, clear.y, clear.z, 30)).toBe(false);
    // none of the fight's own rocks in the ring
    const rocks = newRocks();
    new RockCache(1, null, d.world.planet, (x, y, z, r) => g.keepsOut(x, y, z, r)).fill(rocks, centre);
    for (let k = 0; k < rocks.count; k++) {
      const l = ring.toLocal(v3(), v3(rocks.pos[k * 3], rocks.pos[k * 3 + 1], rocks.pos[k * 3 + 2]));
      const rho = Math.hypot(l.x, l.y);
      expect(Math.abs(l.z) >= LAYER || rho <= ring.inner || rho >= ring.outer).toBe(true);
    }
  });
});

/** A fight started at a destination's start, optionally moved, flown level by the ship for `seconds`; `each` after
 *  every step. */
function fight(id: DestId, start: StartId, seconds: number, move: (pos: ReturnType<typeof v3>, d: ReturnType<typeof makeDestination>) => void,
  each: (dog: DogFlight, d: ReturnType<typeof makeDestination>, s: FlightSession) => void) {
  const d = makeDestination(id), controls = new Controls();
  let dog: DogFlight | null = null;
  const s = new FlightSession(d.world.planet, d.focus, {
    near: d.scene.near, start: ship => { placeShip(d, ship, start); move(ship.pos, d); ship.prevPos = { ...ship.pos }; },
    beforeStep: (ship, i) => dog?.beforeStep(ship, i), afterStep: (ship, i, dt) => dog?.afterStep(ship, i, dt),
  });
  d.world.moon?.hold();
  const ground = makeGround(d.world);
  dog = new DogFlight(d.world.planet, { seed: 3, assist: true, steer: 'rate', cam: 'near', lag: null, hud: 'min', foes: DOG.foesMax, sound: false, blast: 'ramp' },
    controls, d.focus, ground);
  dog.engage(s.ship);
  controls.resume();
  each(dog, d, s);
  for (let i = 0; i < seconds * 60; i++) {
    s.advance(DT, controls);
    each(dog, d, s);
  }
  return { dog, d, s, ground, controls };
}

/** The least clearance any live enemy had, over the whole fight. */
function lowestEnemy(id: DestId, start: StartId, move: Parameters<typeof fight>[3] = () => {}, seconds = 45): number {
  let least = Infinity;
  const up = v3();
  fight(id, start, seconds, move, (dog, d) => {
    const g = makeGround(d.world);
    for (let i = 0; i < dog.sim.count; i++) {
      const e = dog.sim.enemies[i];
      if (e.state === EState.Dead) continue;
      least = Math.min(least, g.clearance(e.pos, up));
      const q = Math.hypot(e.q.x, e.q.y, e.q.z, e.q.w);
      expect(q).toBeCloseTo(1, 6);
    }
  });
  return least;
}

describe('enemies keep above the ground', () => {
  it.each(['chain', 'valley', 'coast'] as const)('in a fight started low over the home planet (%s)', start => {
    expect(lowestEnemy('home', start)).toBeGreaterThanOrEqual(AI.hard - 1e-6);
  });
  it('and over the ringed planet land', () => {
    expect(lowestEnemy('ringed', 'chain')).toBeGreaterThanOrEqual(AI.hard - 1e-6);
  });
  it('over the moon', () => {
    const low = lowestEnemy('home', 'moon', (pos, d) => {
      const body = d.world.moon!.body, up = norm(v3(), sub(v3(), pos, body.center));
      addScaled(pos, body.center, up, body.radius + body.relief + 60);
    });
    expect(low).toBeGreaterThanOrEqual(AI.hard - 1e-6);
  });
  it('above the gas giant crush depth, and the fight comes down to a low player', () => {
    let nearest = Infinity;
    const up = v3();
    let least = Infinity;
    fight('gas', 'arrive', 45, (pos, d) => addScaled(pos, d.world.planet.center, d.scene.focus, d.world.planet.radius - 100),
      (dog, d, s) => {
        const g = makeGround(d.world);
        for (let i = 0; i < dog.sim.count; i++) {
          const e = dog.sim.enemies[i];
          if (e.state === EState.Dead) continue;
          least = Math.min(least, g.clearance(e.pos, up));
          nearest = Math.min(nearest, len(sub(v3(), e.pos, s.ship.pos)));
        }
      });
    expect(least).toBeGreaterThanOrEqual(AI.hard - 1e-6);
    expect(nearest).toBeLessThan(DOG.fireIn);
  });
  it('low over land the enemies still come within firing range, well under the open-space floor', () => {
    let low = Infinity;
    fight('home', 'chain', 45, () => {}, (dog, d, s) => {
      for (let i = 0; i < dog.sim.count; i++) {
        const e = dog.sim.enemies[i];
        if (e.state === EState.Dead || len(sub(v3(), e.pos, s.ship.pos)) > DOG.fireIn) continue;
        low = Math.min(low, altitude(d.world.planet, e.pos));
      }
    });
    expect(low).toBeLessThan(AI.floor / 2);
  });
  it('and stay out of the ring rocks', () => {
    const rock = newRingRock();
    let inside = 0;
    fight('ringed', 'ring', 45, (pos, d) => d.world.ring!.toWorld(pos, -600, 210 * CELL, 80), (dog, d) => {
      const ring = d.world.ring!;
      for (let i = 0; i < dog.sim.count; i++) {
        const e = dog.sim.enemies[i];
        if (e.state === EState.Dead) continue;
        const l = ring.toLocal(v3(), e.pos);
        if (!ring.rockAt(Math.floor(l.x / CELL), Math.floor(l.y / CELL), Math.floor((l.z + LAYER) / LAYER), rock)) continue;
        if (Math.hypot(l.x - rock.u, l.y - rock.v, l.z - rock.h) < rock.r) inside++;
      }
    });
    expect(inside).toBe(0);
  });
  it('no bolt flies on under the ground', () => {
    const up = v3();
    fight('home', 'valley', 20, () => {}, (dog, d) => {
      const g = makeGround(d.world), b = dog.sim.bolts;
      for (let i = 0; i < b.count; i++) {
        const age = dog.sim.t - b.born[i];
        const p = v3(b.origin[i * 3] + b.vel[i * 3] * age, b.origin[i * 3 + 1] + b.vel[i * 3 + 1] * age, b.origin[i * 3 + 2] + b.vel[i * 3 + 2] * age);
        expect(g.clearance(p, up)).toBeGreaterThan(-1e-6);
      }
    });
  });
});

/** An idle player held still at the valley start (about 70 over the floor), or as high again over open space, his
 *  hull kept full, in fights of `seconds` with each seed: hits taken, the times of the first hits, and the least
 *  clearance of any live enemy. */
function idle(high: boolean, seeds: readonly number[], seconds: number) {
  let hits = 0, least = Infinity, clear = 0;
  const firsts: number[] = [], up = v3();
  for (const seed of seeds) {
    const d = makeDestination('home'), controls = new Controls(), p = d.world.planet, at = v3();
    let dog: DogFlight | null = null;
    const s = new FlightSession(p, d.focus, {
      near: d.scene.near, start: ship => {
        placeShip(d, ship, 'valley');
        if (high) addScaled(ship.pos, p.center, norm(v3(), sub(v3(), ship.pos, p.center)), p.radius + 4000);
        ship.vel = v3(); ship.prevPos = { ...ship.pos }; Object.assign(at, ship.pos);
      },
      beforeStep: (ship, i) => dog?.beforeStep(ship, i), afterStep: (ship, i, dt) => dog?.afterStep(ship, i, dt),
    });
    d.world.moon?.hold();
    const ground = makeGround(d.world);
    dog = new DogFlight(p, { seed, assist: true, steer: 'rate', cam: 'near', lag: null, hud: 'min', foes: DOG.foesMax, sound: false, blast: 'ramp' },
      controls, d.focus, ground);
    dog.engage(s.ship);
    controls.resume();
    clear = ground.clearance(s.ship.pos, up);
    const player = dog.sim.player;
    let last = player.lastHitAt, first = Infinity;
    for (let k = 1; k <= seconds * 60; k++) {
      s.advance(DT, controls);
      if (player.lastHitAt !== last) { hits++; last = player.lastHitAt; first = Math.min(first, k * DT); }
      player.hull = DOG.hull; player.shield = DOG.shield;
      s.ship.pos = { ...at }; s.ship.prevPos = { ...at }; s.ship.vel = v3();
      for (let i = 0; i < dog.sim.count; i++) {
        const e = dog.sim.enemies[i];
        if (e.state !== EState.Dead) least = Math.min(least, ground.clearance(e.pos, up));
      }
    }
    firsts.push(first);
  }
  return { perMin: hits / seeds.length / seconds * 60, firsts, least, clear };
}

describe('an idle player low in a valley', () => {
  it('is hit soon, nearly as often as in open space and no more often, and no enemy goes under the ground', () => {
    const seeds = [1, 2, 3, 4], valley = idle(false, seeds, 120), open = idle(true, seeds, 120);   // P14b: twice as long, the grace takes its share
    expect(valley.clear).toBeLessThan(AI.soft);
    expect(open.clear).toBeGreaterThan(AI.floor);
    for (const t of valley.firsts) expect(t).toBeLessThan(DOG.graceFirst + 12);   // P14b: the grace comes first
    expect(valley.perMin).toBeLessThanOrEqual(open.perMin);
    expect(valley.perMin).toBeGreaterThan(0.75 * open.perMin);   // 0.85 before the grace (P14b: measured 0.81 with it)
    expect(valley.least).toBeGreaterThanOrEqual(AI.hard - 1e-6);
  }, 120000);
});

describe('a fight started where the ship is', () => {
  it('starts from there, out of cruise and no faster than the ship flies, and restarts there', () => {
    const d = makeDestination('home'), controls = new Controls();
    const s = new FlightSession(d.world.planet, d.focus, { start: ship => placeShip(d, ship, 'orbit') });
    s.ship.cruising = true; s.ship.vel = v3(5000, 0, 0);
    const pos = { ...s.ship.pos };
    const dog = new DogFlight(d.world.planet, { seed: 1, assist: true, steer: 'rate', cam: 'near', lag: null, hud: 'min', foes: 3, sound: false, blast: 'ramp' },
      controls, d.focus);
    dog.engage(s.ship);
    expect(s.ship.cruising).toBe(false);
    expect(len(s.ship.vel)).toBeLessThanOrEqual(118 + 1e-9);
    expect(s.ship.pos).toEqual(pos);
    s.ship.pos = v3(); controls.resume();
    dog.sim.restart(s.ship);
    expect(s.ship.pos).toEqual(pos);
  });
  it('from a dive into the ground restarts clear of it with the nose level', () => {
    const d = makeDestination('home'), controls = new Controls(), p = d.world.planet;
    const s = new FlightSession(p, d.focus, { start: ship => placeShip(d, ship, 'orbit') });
    const up = d.focus, low = from(p.center, up, p.radius + 560);
    s.ship.pos = { ...low };
    while (altitude(p, s.ship.pos) > 40) addScaled(s.ship.pos, s.ship.pos, up, -5);
    // the orbit start looks straight down
    const dog = new DogFlight(p, { seed: 1, assist: true, steer: 'rate', cam: 'near', lag: null, hud: 'min', foes: 3, sound: false, blast: 'ramp' },
      controls, d.focus);
    dog.engage(s.ship);
    dog.sim.restart(s.ship);
    expect(altitude(p, s.ship.pos)).toBeCloseTo(HOME.clear, 3);
    const nose = qRotate(v3(), s.ship.q, v3(0, 0, -1));
    expect(Math.abs(dot(nose, up))).toBeLessThan(1e-6);
    expect(dot(norm(v3(), s.ship.vel), nose)).toBeCloseTo(1, 9);
  });
  it('costs hull for a ring rock struck hard', () => {
    const rock = newRingRock();
    let struck = false;
    const run = fight('ringed', 'ring', 0, () => {}, () => {});
    const ring = run.d.world.ring!, s = run.s;
    let i = Math.floor((ring.inner + ring.outer) / 2 / CELL);
    while (!ring.rockAt(i, 0, 1, rock)) i++;
    ring.toWorld(s.ship.pos, rock.u, rock.v, rock.h + rock.r + 12);
    s.ship.prevPos = { ...s.ship.pos };
    s.ship.vel = scale(v3(), ring.n, -100);
    for (let k = 0; k < 180; k++) s.advance(DT, run.controls); // past the start's protection comes the second strike
    run.dog.sim.player.invulnUntil = 0;
    const before = run.dog.sim.player.shield + run.dog.sim.player.hull;
    ring.toWorld(s.ship.pos, rock.u, rock.v, rock.h + rock.r + 12);
    s.ship.prevPos = { ...s.ship.pos };
    s.ship.vel = scale(v3(), ring.n, -100);
    const chips = s.ship.chips;
    for (let k = 0; k < 12 && !struck; k++) { s.advance(DT, run.controls); struck = s.ship.chips > chips; }
    expect(struck).toBe(true);
    expect(run.dog.sim.player.shield + run.dog.sim.player.hull).toBeLessThan(before);
  });
  it('costs hull for time below the crush depth', () => {
    const run = fight('gas', 'arrive', 0, () => {}, () => {});
    const { s, d, dog, controls } = run, p = d.world.planet, player = dog.sim.player;
    addScaled(s.ship.pos, p.center, d.scene.focus, crushRadius(p) - 20);
    s.ship.prevPos = { ...s.ship.pos }; s.ship.vel = v3();
    player.invulnUntil = 0;
    const before = player.shield + player.hull;
    for (let k = 0; k < 45; k++) s.advance(DT, controls);
    expect(s.ship.crushDamage).toBeGreaterThan(0);
    expect(player.shield + player.hull).toBeLessThan(before);
  });
});
