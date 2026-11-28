import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/sim';
import { DOG } from './dogConfig';
import { DEG, angleS, noseOf, rightOf, upOf } from './dogMath';
import { AIM, type AimSteer, aimDirection, aimSteer, newAimSteer, resetAimSteer } from './dogSteer';
import { type Input, type ShipState, newShip, stepShip } from './flight';
import { type Vec3, dot, qAxisAngle, qMul, qIdentity, v3 } from './math';
import { type Planet, makePlanet } from './planet';

const IDLE: Input = { mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
const STILL = { x: 0, y: 0 };
/** A planet too far away to pull on, level or stop anything near the origin. */
function farPlanet(): Planet { const p = makePlanet(1); p.center = v3(0, -1e7, 0); return p; }
const planet = farPlanet();
/** A ship in some attitude that is along no world axis. */
function ship(): ShipState {
  const s = newShip();
  qMul(s.q, qAxisAngle(qIdentity(), v3(1, 2, 3), 1.1), s.q);
  return s;
}
const nose = (s: ShipState): Vec3 => noseOf(v3(), s.q);
const off = (st: AimSteer, s: ShipState): number => angleS(aimDirection(st), nose(s));
/** Mouse travel that moves the aim by the given angles, right and up. */
const travel = (right: number, up: number) => ({ x: right / AIM.perUnit, y: up / AIM.perUnit });

/** One step as the live loop makes it: the steering writes the input, the ship flies it. */
function step(st: AimSteer, s: ShipState, input: Input, motion = STILL): void {
  aimSteer(st, motion, s, DT, input);
  stepShip(s, input, planet, DT);
}
/** A state whose aim is the nose, then moved by `motion` without the ship flying. */
function aimed(s: ShipState, right: number, up: number): AimSteer {
  const st = newAimSteer();
  aimSteer(st, travel(right, up), s, DT, { mx: 0, my: 0 });
  return st;
}
const SIDES: [string, number, number][] = [
  ['right', 1, 0], ['left', -1, 0], ['up', 0, 1], ['down', 0, -1], ['diagonal', Math.SQRT1_2, -Math.SQRT1_2],
];

describe('aim point', () => {
  it('starts on the nose and asks for no turn', () => {
    const s = ship(), st = newAimSteer(), out = { mx: 9, my: 9 };
    aimSteer(st, STILL, s, DT, out);
    expect(off(st, s)).toBeLessThan(1e-9);
    expect(out).toEqual({ mx: 0, my: 0 });
  });
  it.each(SIDES)('moves %s with the mouse, in the ship\'s own axes', (_, x, y) => {
    const s = ship(), st = aimed(s, x * 10 * DEG, y * 10 * DEG), a = aimDirection(st);
    expect(off(st, s)).toBeCloseTo(10 * DEG, 9);
    expect(dot(a, rightOf(v3(), s.q))).toBeCloseTo(x * Math.sin(10 * DEG), 9);
    expect(dot(a, upOf(v3(), s.q))).toBeCloseTo(y * Math.sin(10 * DEG), 9);
  });
  it('takes the same mouse travel to its limit as the reticle does to its rim', () => {
    expect(AIM.perUnit * 250).toBeCloseTo(DOG.aimMaxOff, 12);
  });
  it('is held in the world: turning and rolling the ship do not move it', () => {
    const s = ship(), st = aimed(s, 20 * DEG, 5 * DEG), before = { ...aimDirection(st) };
    for (let i = 0; i < 30; i++) step(st, s, { ...IDLE, roll: 1 });
    expect(angleS(aimDirection(st), before)).toBeLessThan(1e-9);
  });
  it('never goes further than 35 deg from the nose, whichever way it is pushed', () => {
    for (const [, x, y] of SIDES) {
      const s = ship(), st = newAimSteer(), input = { ...IDLE };
      for (let i = 0; i < 40; i++) {
        aimSteer(st, travel(x * 20 * DEG, y * 20 * DEG), s, DT, input);
        expect(off(st, s)).toBeLessThanOrEqual(DOG.aimMaxOff + 1e-9);
        stepShip(s, input, planet, DT);
      }
      const t = newAimSteer();
      aimSteer(t, travel(x * 3, y * 3), ship(), DT, input);
      expect(off(t, ship())).toBeCloseTo(DOG.aimMaxOff, 9);
    }
  });
  it('comes back to the nose after a reset', () => {
    const s = ship(), st = aimed(s, 20 * DEG, 0), out = { mx: 9, my: 9 };
    resetAimSteer(st);
    aimSteer(st, STILL, s, DT, out);
    expect(off(st, s)).toBeLessThan(1e-9);
    expect(out).toEqual({ mx: 0, my: 0 });
  });
  it('ignores travel that is not a number, and a step of no length', () => {
    const s = ship(), st = aimed(s, 10 * DEG, 0), out = { mx: 9, my: 9 };
    aimSteer(st, { x: NaN, y: 1 }, s, DT, out);
    expect(off(st, s)).toBeCloseTo(10 * DEG, 9);
    aimSteer(st, STILL, s, 0, out);
    expect(out).toEqual({ mx: 0, my: 0 });
  });
});

describe('steering to the aim point', () => {
  it('asks for min(2.6, 6 x error) rad/s of a still aim', () => {
    const rate = (err: number): number => {
      const s = ship(), st = aimed(s, err, 0), out = { mx: 0, my: 0 };
      aimSteer(st, STILL, s, DT, out);
      return Math.hypot(out.mx, out.my) * 2.6;
    };
    expect(rate(10 * DEG)).toBeCloseTo(6 * 10 * DEG, 9);
    expect(rate(3 * DEG)).toBeCloseTo(6 * 3 * DEG, 9);
    expect(rate(30 * DEG)).toBeCloseTo(DOG.aimTurnMax, 9);
  });
  it.each(SIDES)('turns the nose %s through the flight code, within 1 deg in 0.8 s, overshoot 1 deg at most', (_, x, y) => {
    const s = ship(), start = nose(s), st = aimed(s, x * 30 * DEG, y * 30 * DEG), input = { ...IDLE };
    const right = rightOf(v3(), s.q), up = upOf(v3(), s.q);
    let furthest = 0, reached = Infinity;
    for (let i = 1; i <= 120; i++) {
      step(st, s, input);
      expect(Math.hypot(input.mx, input.my)).toBeLessThanOrEqual(1 + 1e-9);
      expect(angleS(nose(s), nose({ ...s, q: s.prevQ }))).toBeLessThanOrEqual(DOG.aimTurnMax * DT + 1e-9);
      const n = nose(s), along = Math.atan2(dot(n, right) * x + dot(n, up) * y, dot(n, start));
      furthest = Math.max(furthest, along);
      if (off(st, s) > 1 * DEG) reached = Infinity;
      else if (reached === Infinity) reached = i * DT;
    }
    expect(reached).toBeLessThanOrEqual(0.8);
    expect(furthest).toBeGreaterThan(29 * DEG);
    expect(furthest).toBeLessThanOrEqual(31 * DEG);
    expect(off(st, s)).toBeLessThan(0.1 * DEG);
  });
  it('gets through the dead zone: a small error is closed, and every command is nothing or large enough to turn', () => {
    for (const err of [0.1 * DEG, 0.5 * DEG, 1.2 * DEG]) {
      const s = ship(), st = aimed(s, 0, err), input = { ...IDLE };
      for (let i = 0; i < 120; i++) {
        step(st, s, input);
        const m = Math.hypot(input.mx, input.my);
        expect(m === 0 || m >= 0.05).toBe(true);
      }
      expect(off(st, s)).toBeLessThan(0.07 * DEG);
    }
  });
  it.each([0.02, 0.5, 2])('keeps up with an aim moving at %s rad/s', speed => {
    const s = ship(), st = newAimSteer(), input = { ...IDLE };
    let worst = 0;
    for (let i = 0; i < 180; i++) {
      step(st, s, input, travel(speed * DT, 0));
      if (i > 30) worst = Math.max(worst, off(st, s));
    }
    expect(worst).toBeLessThan(0.3 * DEG);
  });
  it('does not overshoot an aim that jumps a little and stops', () => {
    const s = ship(), st = newAimSteer(), input = { ...IDLE };
    step(st, s, input);
    const start = nose(s), right = rightOf(v3(), s.q);
    step(st, s, input, travel(2 * DEG, 0));
    for (let i = 0; i < 60; i++) {
      expect(Math.atan2(dot(nose(s), right), dot(nose(s), start))).toBeLessThanOrEqual(2.07 * DEG);
      step(st, s, input);
    }
    expect(off(st, s)).toBeLessThan(0.07 * DEG);
  });
  it('leaves roll to the pilot and still arrives while rolling', () => {
    for (const roll of [-1, 1]) {
      const s = ship(), st = aimed(s, 20 * DEG, 20 * DEG), input = { ...IDLE, roll };
      for (let i = 0; i < Math.round(0.8 / DT); i++) step(st, s, input);
      expect(input.roll).toBe(roll);
      expect(off(st, s)).toBeLessThan(1 * DEG);
      for (let i = 0; i < 60; i++) step(st, s, input);
      expect(off(st, s)).toBeLessThan(0.1 * DEG); // rolling on the aim does not shake the nose off it
    }
  });
  it('writes only mx and my', () => {
    const s = ship(), input: Input = { ...IDLE, thrust: true, boost: true, roll: -1, strafeX: 1 };
    aimSteer(newAimSteer(), travel(10 * DEG, 0), s, DT, input);
    expect({ ...input, mx: 0, my: 0 }).toEqual({ ...IDLE, thrust: true, boost: true, roll: -1, strafeX: 1 });
  });
});
