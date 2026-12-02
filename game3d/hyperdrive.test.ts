import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { CRUSH_K } from './gas';
import {
  IDLE, RESERVE_SLOW, SCOOP_RATE, WREN_DRIVE, chargeRefusal, fuelAfter, hudLine, inRange, inScoopBand, jumpCost, progress,
  reserveTarget, scoop, startCharge, stepCharge,
} from './hyperdrive';
import { makeWorld } from './world';

const D = WREN_DRIVE;
describe('hyperdrive', () => {
  it('pins the 2D numbers', () => {
    expect(D).toEqual({ fuelMax: 100, burn: 0.25, range: 14, charge: 4 });
    expect(SCOOP_RATE).toBe(9);
    expect(jumpCost(D, 10)).toBe(Galaxy.jumpFuel(10, 0.25));
    expect(jumpCost(D, 10)).toBe(Math.ceil(10 * 1.6 * (0.6 + 0.25 * 1.6)));
    expect(jumpCost(D, 14)).toBe(23);
    expect(WREN.fuelMax).toBe(D.fuelMax);
  });
  it('range', () => { expect(inRange(D, 14)).toBe(true); expect(inRange(D, 14.01)).toBe(false); });
  it('refusals', () => {
    expect(chargeRefusal(D, 100, 20, false)).toBe('OUT OF RANGE');
    expect(chargeRefusal(D, 5, 10, false)).toBe('NOT ENOUGH FUEL');
    expect(chargeRefusal(D, 100, 10, false)).toBeNull();
    expect(chargeRefusal(D, 0, 40, true)).toBeNull();
  });
  it('charges for jumpCharge seconds, then is done', () => {
    let c = startCharge(D, 100, 10, 7, false);
    expect(c).toMatchObject({ kind: 'charging', to: 7, left: 4, total: 4, reserve: false });
    let r = stepCharge(c, 1); c = r.charge;
    expect(r.done).toBe(false); expect(progress(c)).toBeCloseTo(0.25);
    r = stepCharge(c, 3); expect(r.done).toBe(true); expect(r.charge).toBe(IDLE);
  });
  it('a refused start stays idle; idle does not step', () => {
    expect(startCharge(D, 0, 10, 1, false)).toBe(IDLE);
    expect(stepCharge(IDLE, 5)).toEqual({ charge: IDLE, done: false });
  });
  it('a reserve jump is 3x slower and free', () => {
    const c = startCharge(D, 0, 30, 2, true);
    expect(c).toMatchObject({ total: 4 * RESERVE_SLOW, reserve: true });
    expect(fuelAfter(D, 3, 30, true)).toBe(3);
    expect(fuelAfter(D, 50, 10, false)).toBe(50 - jumpCost(D, 10));
    expect(fuelAfter(D, 5, 10, false)).toBe(0);
  });
  it('scoops 9 a second, to the tank', () => {
    expect(scoop(D, 10, 2, true)).toBe(28);
    expect(scoop(D, 98, 2, true)).toBe(100);
    expect(scoop(D, 10, 2, false)).toBe(10);
  });
  it('scoops only in a gas giant\'s upper air', () => {
    const g = makeWorld('gas').planet, home = makeWorld(null).planet;
    const at = (p: typeof g, h: number) => ({ x: p.center.x, y: p.center.y, z: p.center.z + p.radius + h });
    expect(inScoopBand(g, at(g, 100))).toBe(true);
    expect(inScoopBand(g, at(g, -CRUSH_K * g.radius + 1))).toBe(true);
    expect(inScoopBand(g, at(g, -CRUSH_K * g.radius - 1))).toBe(false);
    expect(inScoopBand(g, at(g, g.atmo + 1))).toBe(false);
    expect(inScoopBand(home, at(home, 10))).toBe(false);
  });
  const sys = (id: number, fog: number, distance: number, fuel = 100) =>
    ({ id, fog, distance, cost: jumpCost(D, distance), inRange: distance <= 14 && fuel >= 0 });
  it('offers a reserve jump only when no system can be reached', () => {
    const s = [sys(0, 2, 0), sys(1, 1, 9), sys(2, 1, 5), sys(3, 0, 1), sys(4, 1, 30)];
    expect(reserveTarget(s, 0, 100)).toBeNull();
    expect(reserveTarget(s, 0, 2)).toBe(2); // nearest with a fix, not the unknown 3
    expect(reserveTarget([sys(0, 2, 0)], 0, 0)).toBeNull();
  });
  it('the HUD line', () => {
    expect(hudLine(D, 55.9, IDLE)).toBe('FUEL [######....] 55/100');
    const c = startCharge(D, 100, 10, 1, true);
    expect(hudLine(D, 100, c)).toContain('RESERVE JUMP [..........] 12s');
  });
});
