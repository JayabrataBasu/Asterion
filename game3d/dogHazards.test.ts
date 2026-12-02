import { describe, expect, it } from 'vitest';
import { Poi } from '../src/sim/galaxy';
import { DT } from '../src/sim/sim';
import { type ScriptedAi, scriptedTarget } from './dogBots';
import { DOG } from './dogConfig';
import { ENEMY_HULL_SHARE, FightHazards, HAZ_FIGHT } from './dogHazards';
import { DogSim } from './dogSim';
import { EState, ROOM } from './dogTypes';
import { type ShipState, newShip } from './flight';
import { COMET_DAMAGE, COMET_HEAD, COMET_PAUSE, Hazards, PULSAR_RANGE, STORM_FULL, STORM_RANGE, cometOffset, jetAt, pulsarDps } from './hazards';
import { type Vec3, v3 } from './math';
import { makePlanet } from './planet';
import { Sites, type Site } from './sites';
import { makeSystem } from './system';

const site = (index: number, kind: number, p: Vec3, seed = 0.37): Site => ({ index, kind, pos: p, seed, link: -1, state: 'known' });
const HOME = v3(0, 20000, 0);

interface Rig { sim: DogSim; ai: ScriptedAi; ship: ShipState; fh: FightHazards; hz: Hazards; sites: Sites }
/** A fight at HOME with `foes` enemies at the absolute spots `at` (x, y, z each, at rest), and the sites given (their
 *  positions are the world's, the origin at 0). */
function rig(list: Site[], at: number[] = [], foes = 1, seed = 5): Rig {
  const sites = new Sites(makeSystem(), list);
  sites.enabled = true; sites.look(v3());
  const hz = new Hazards(sites), ai = scriptedTarget();
  ai.relative = false;
  for (let i = 0; i < ROOM.enemies; i++) { ai.at[i * 3] = 90000 + i * 100; ai.at[i * 3 + 1] = 0; ai.at[i * 3 + 2] = 0; }
  at.forEach((v, i) => { ai.at[i] = v - [HOME.x, HOME.y, HOME.z][i % 3]; });   // the scripted spawn adds the ship's place
  const sim = new DogSim(makePlanet(1), ai, seed, { foes, assist: false, spread: 0, rocks: false });
  const ship = newShip();
  ship.pos.x = HOME.x; ship.pos.y = HOME.y; ship.pos.z = HOME.z; Object.assign(ship.prevPos, ship.pos);
  sim.reset(ship);
  sim.player.invulnUntil = 0;
  const fh = new FightHazards(hz);
  fh.attach(sim);
  return { sim, ai, ship, fh, hz, sites };
}
/** Frames of 1/60 s at the clock `t0` on (the ship at rest): the page's hazard step, then the sim's. */
function frames(r: Rig, n: number, t0 = 0, vel = 0): number {
  let t = t0;
  for (let i = 0; i < n; i++) {
    Object.assign(r.ship.prevPos, r.ship.pos);
    r.ship.pos.x += vel * DT;
    r.fh.step(r.ship, t, DT, Math.abs(vel));
    r.sim.step(r.ship, false, DT);
    t += DT;
  }
  return t;
}
const total = (r: Rig): number => r.sim.player.hull + r.sim.player.shield;
/** The pulsar's position that puts `p` in its beam at `d` away at clock `t`. */
function pulsarFor(p: Vec3, d: number, t: number, seed = 0.37): Vec3 {
  const j = jetAt(seed, t, v3());
  return v3(p.x - j.x * d, p.y - j.y * d, p.z - j.z * d);
}

describe('the numbers', () => {
  it('are one frozen object, moderate: 40 to 50 per cent of free flight', () => {
    expect(Object.isFrozen(HAZ_FIGHT)).toBe(true);
    for (const k of [HAZ_FIGHT.pulsar, HAZ_FIGHT.comet]) { expect(k).toBeGreaterThanOrEqual(0.4); expect(k).toBeLessThanOrEqual(0.5); }
    expect(HAZ_FIGHT.stormLevel).toBeGreaterThan(0.3);
    expect(HAZ_FIGHT.stormBoost).toBeGreaterThan(0.25); expect(HAZ_FIGHT.stormBoost).toBeLessThan(1);
    expect(ENEMY_HULL_SHARE).toBeCloseTo(DOG.enemyHull / DOG.hull, 12);
  });
  it('belt rocks hurt as the fight rocks do, at under half a free-flight strike (8 and more)', () => {
    expect(DOG.rockChip / 8).toBeLessThan(0.5);
  });
});

describe('pulsar', () => {
  const T = 0;
  it('hurts the player in the beam by 45 per cent of the free-flight rate, shield first', () => {
    const r = rig([site(0, Poi.Pulsar, pulsarFor(HOME, 6400, T))]);
    const before = total(r);
    r.fh.step(r.ship, T, 1, 0);   // one second of it
    const dps = pulsarDps(6400, 1, 0) * HAZ_FIGHT.pulsar;
    expect(before - total(r)).toBeCloseTo(dps, 9);
    expect(r.sim.player.hull).toBe(DOG.hull);   // the shield took it
  });
  it('hurts an enemy in the beam, scaled by hull share, and none out of it or out of range', () => {
    const p = v3(HOME.x + 100, HOME.y, HOME.z);
    const r = rig([site(0, Poi.Pulsar, pulsarFor(p, 4000, T))], [p.x, p.y, p.z, 40000, 0, 0], 2);
    r.sim.enemies[1].hull = DOG.enemyHull;
    for (let i = 0; i < 6; i++) r.fh.step(r.ship, T, DT, 0);
    const e = r.sim.enemies[0];
    const expected = pulsarDps(4000, 1, 0) * HAZ_FIGHT.pulsar * ENEMY_HULL_SHARE * DT * 6;
    expect(DOG.enemyHull - e.hull).toBeCloseTo(expected, 9);
    expect(r.sim.enemies[1].hull).toBe(DOG.enemyHull);   // far out of range
    expect(e.hull).toBeGreaterThan(0);
  });
  it('does nothing outside its range or off the beam', () => {
    const far = rig([site(0, Poi.Pulsar, pulsarFor(HOME, PULSAR_RANGE * 1.1, T))]);
    const a = total(far); frames(far, 120, T);
    expect(total(far)).toBe(a);
    const j = jetAt(0.37, T, v3()), side = v3(j.y, -j.x, 0);   // square to the jet: off the beam
    const off = rig([site(0, Poi.Pulsar, v3(HOME.x + side.x * 3000, HOME.y + side.y * 3000, HOME.z))]);
    const b = total(off); frames(off, 1, T);
    expect(total(off)).toBe(b);
  });
  it('is times the ship EM resist (the player) and not for the enemies (none)', () => {
    const r = rig([site(0, Poi.Pulsar, pulsarFor(HOME, 3000, T))]);
    expect(r.hz.em).toBe(0);
  });
});

describe('ion storm', () => {
  it('takes the shield of the player and holds it off, for good while inside', () => {
    const r = rig([site(0, Poi.IonStorm, v3(HOME.x + 1000, HOME.y, HOME.z))]);
    expect(r.sim.player.shield).toBe(DOG.shield);
    frames(r, 2, 0);
    expect(r.sim.shieldsOut).toBe(true);
    expect(r.sim.player.shield).toBe(0);
    r.sim.player.lastHitAt = -1e9;   // long since the last hit: it would recharge
    frames(r, 600, 0.1);
    expect(r.sim.player.shield).toBe(0);
  });
  it('cuts the boost recharge for the player, none outside', () => {
    const r = rig([site(0, Poi.IonStorm, v3(HOME.x, HOME.y, HOME.z))]);
    r.ship.boostE = 10;
    frames(r, 1, 0);
    r.ship.boostE = 20;   // a recharge of 10 in a frame
    frames(r, 1, DT);
    expect(r.ship.boostE).toBeCloseTo(10 + 10 * HAZ_FIGHT.stormBoost, 9);
    const o = rig([site(0, Poi.IonStorm, v3(HOME.x + STORM_RANGE * 1.2, HOME.y, HOME.z))]);
    o.ship.boostE = 10; frames(o, 1, 0); o.ship.boostE = 20; frames(o, 1, DT);
    expect(o.ship.boostE).toBe(20);
    expect(o.sim.shieldsOut).toBe(false);
  });
  it('is not full-strength out in the thin edge: shields stay (level under the threshold)', () => {
    const edge = STORM_FULL + (STORM_RANGE - STORM_FULL) * 0.7;   // level 0.3
    const r = rig([site(0, Poi.IonStorm, v3(HOME.x + edge, HOME.y, HOME.z))]);
    frames(r, 5, 0);
    expect(r.sim.shieldsOut).toBe(false);
    expect(r.sim.player.shield).toBe(DOG.shield);
  });
  it('leaves the enemies as they are (they have no shield or boost)', () => {
    const r = rig([site(0, Poi.IonStorm, HOME)], [HOME.x + 300, HOME.y, HOME.z]);
    frames(r, 60, 0);
    expect(r.sim.enemies[0].hull).toBe(DOG.enemyHull);
  });
});

describe('comet', () => {
  /** The comet's site such that its head is at `p` at clock `t`. */
  const cometAt = (p: Vec3, t: number, seed = 0.37): Site => {
    const o = cometOffset(seed, t, v3());
    return site(0, Poi.Comet, v3(p.x - o.x, p.y - o.y, p.z - o.z), seed);
  };
  /** Frames of 0.05 s from 3 s before the head is at the ship to 1 s after (the head is slow near its site: it
   *  touches over a stretch of steps, and the touch's pause covers the rest). */
  const pass = (r: Rig, tHit: number): void => {
    for (let t = tHit - 3; t < tHit + 1; t += 0.05) r.fh.step(r.ship, t, 0.05, 0);
  };
  it('hurts the player by 45 per cent of its touch, once in its pause', () => {
    const tHit = 30, r = rig([cometAt(HOME, tHit)]);
    const before = total(r);
    pass(r, tHit);
    expect(before - total(r)).toBeCloseTo(COMET_DAMAGE * HAZ_FIGHT.comet, 9);
    expect(r.sim.player.hitFlash).toBe(1);
    expect(COMET_PAUSE).toBeGreaterThan(1);
  });
  it('hurts an enemy it touches by the same share of hull, and not one far from it', () => {
    const tHit = 30;
    const r = rig([cometAt(v3(HOME.x + 5000, HOME.y, HOME.z), tHit)], [HOME.x + 5000 + COMET_HEAD * 0.5, HOME.y, HOME.z, HOME.x - 20000, HOME.y, HOME.z], 2);
    pass(r, tHit);
    expect(DOG.enemyHull - r.sim.enemies[0].hull).toBeCloseTo(COMET_DAMAGE * HAZ_FIGHT.comet * ENEMY_HULL_SHARE, 9);
    expect(r.sim.enemies[1].hull).toBe(DOG.enemyHull);
    expect(total(r)).toBe(DOG.hull + DOG.shield);   // the player is 5000 away
  });
  it('can kill a weakened enemy, without a kill for the player', () => {
    const tHit = 30, p = v3(HOME.x + 5000, HOME.y, HOME.z), r = rig([cometAt(p, tHit)], [p.x, p.y, p.z]);
    r.sim.enemies[0].hull = 1;
    pass(r, tHit);
    expect(r.sim.enemies[0].state).toBe(EState.Dead);
    expect(r.sim.player.kills).toBe(0);
  });
  it('does not touch the player outside its head', () => {
    const tHit = 30, r = rig([cometAt(v3(HOME.x + COMET_HEAD * 4, HOME.y, HOME.z), tHit)]);
    pass(r, tHit);
    expect(total(r)).toBe(DOG.hull + DOG.shield);
  });
});

describe('ore belt', () => {
  it('puts its rocks among the fight rocks, and a struck rock costs what a fight rock does', () => {
    const r = rig([site(0, Poi.OreBelt, v3(HOME.x + 200, HOME.y, HOME.z))]);
    frames(r, 1, 0);
    expect(r.hz.rocks[0]).not.toBeNull();
    expect(r.sim.rocks.count).toBeGreaterThan(0);
    expect(r.fh.listed).toBe(r.sim.rocks.count);
    expect(r.hz.contact).toBe(0);           // the free-flight strike is off in a fight
    let big = 0;
    for (let i = 0; i < r.sim.rocks.count; i++) if (r.sim.rocks.r[i] > DOG.rockMax) big++;
    expect(big).toBeGreaterThan(0);
    // fly at the nearest rock
    let k = 0, best = Infinity;
    for (let i = 0; i < r.sim.rocks.count; i++) {
      const d = Math.hypot(r.sim.rocks.pos[i * 3] - r.ship.pos.x, r.sim.rocks.pos[i * 3 + 1] - r.ship.pos.y, r.sim.rocks.pos[i * 3 + 2] - r.ship.pos.z) - r.sim.rocks.r[i];
      if (d < best) { best = d; k = i; }
    }
    const rk = r.sim.rocks;
    r.ship.pos.x = rk.pos[k * 3] - rk.r[k] - 30; r.ship.pos.y = rk.pos[k * 3 + 1]; r.ship.pos.z = rk.pos[k * 3 + 2];
    Object.assign(r.ship.prevPos, r.ship.pos);
    r.ship.vel.x = 100;
    const before = total(r);
    frames(r, 20, 0.05, 100);
    expect(before - total(r)).toBeGreaterThanOrEqual(DOG.rockChip - 1e-9);
  });
  it('has no rocks to list far from the belt', () => {
    const r = rig([site(0, Poi.OreBelt, v3(HOME.x + 40000, HOME.y, HOME.z))]);
    frames(r, 2, 0);
    expect(r.sim.rocks.count).toBe(0);
  });
});

describe('fight in general', () => {
  it('is the same in a system with no hazard: nothing changes', () => {
    const r = rig([]);
    const a = total(r); frames(r, 120, 0);
    expect(total(r)).toBe(a);
    expect(r.sim.shieldsOut).toBe(false);
  });
  it('does nothing when the sites are off (Free flight)', () => {
    const r = rig([site(0, Poi.Pulsar, pulsarFor(HOME, 3000, 0))]);
    r.sites.enabled = false;
    const a = total(r); frames(r, 60, 0);
    expect(total(r)).toBe(a);
  });
  it('kills the player in the end, as damage does', () => {
    const r = rig([site(0, Poi.Pulsar, pulsarFor(HOME, 100, 0))]);
    r.sim.player.hull = 0.01; r.sim.player.shield = 0;
    frames(r, 3, 0);
    expect(r.sim.player.alive).toBe(false);
  });
  it('is quick: all of it under 0.5 ms a frame (the pulsar, a belt, 8 enemies)', () => {
    const r = rig([site(0, Poi.Pulsar, pulsarFor(HOME, 6000, 0)), site(1, Poi.OreBelt, HOME), site(2, Poi.IonStorm, HOME)], [], 8);
    frames(r, 30, 0);
    const t0 = performance.now();
    for (let i = 0; i < 600; i++) { r.fh.step(r.ship, i * DT, DT, 0); r.sim.player.hull = DOG.hull; }
    expect((performance.now() - t0) / 600).toBeLessThan(0.5);
  });
});
