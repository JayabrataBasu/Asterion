/** M5b F1: the travel pace (shipMods.ts PACE): faster flight outside a fight, the same relative contact damage. */
import { afterEach, describe, expect, it } from 'vitest';
import { FLIGHT, WREN } from '../src/sim/ships';
import { DT } from '../src/sim/sim';
import { type Input, hitSpeed, newShip, stepShip } from './flight';
import { len, v3 } from './math';
import { makePlanet } from './planet';
import { MODS, PACE, TRAVEL_PACE, TRAVEL_REGEN, paceTable } from './shipMods';

const IDLE: Input = { mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
const far = () => { const p = makePlanet(1); p.center = v3(0, -1e7, 0); return p; };
afterEach(() => { PACE.k = 1; });

/** Thrusts straight ahead for `seconds`; returns the speed reached and the seconds to 95% of it. */
function burn(k: number, seconds: number, boost: boolean): { top: number; t95: number } {
  PACE.k = k;
  const p = far(), s = newShip(); s.boostE = 1e9;
  let top = 0, t95 = Infinity;
  const traj: number[] = [];
  for (let i = 0; i < seconds / DT; i++) { stepShip(s, { ...IDLE, thrust: true, boost }, p); traj.push(len(s.vel)); }
  top = traj[traj.length - 1];
  t95 = (traj.findIndex(v => v >= top * 0.95) + 1) * DT;
  return { top, t95 };
}

describe('the travel pace', () => {
  it('is 1 by default and the table scales thrust, top speed and the hit speed', () => {
    expect(PACE.k).toBe(1);
    expect(paceTable(1)).toEqual({ thrust: 1, top: 1, hit: 1, regen: 1 });
    const t = paceTable(TRAVEL_PACE);
    expect(t.thrust).toBe(TRAVEL_PACE); expect(t.top).toBe(TRAVEL_PACE); expect(t.hit).toBe(TRAVEL_PACE); expect(t.regen).toBe(TRAVEL_REGEN);
    expect(TRAVEL_PACE).toBeGreaterThanOrEqual(1.5); expect(TRAVEL_PACE).toBeLessThanOrEqual(2);
  });
  it('speed table: normal top and boost top rise by the pace; the rise takes no longer (matching acceleration)', () => {
    const a = burn(1, 12, false), b = burn(TRAVEL_PACE, 12, false);
    expect(b.top / a.top).toBeGreaterThan(TRAVEL_PACE * 0.97); expect(b.top / a.top).toBeLessThan(TRAVEL_PACE * 1.03);
    const ab = burn(1, 12, true), bb = burn(TRAVEL_PACE, 12, true);
    expect(bb.top / ab.top).toBeGreaterThan(TRAVEL_PACE * 0.97); expect(bb.top / ab.top).toBeLessThan(TRAVEL_PACE * 1.03);
    expect(ab.top).toBeGreaterThan(WREN.maxSpeed * FLIGHT.BOOST_TOP_K * 0.97);   // unchanged at pace 1
    expect(bb.top).toBeGreaterThan(300);   // boost reaches over 300 u/s
    expect(b.t95).toBeLessThan(a.t95 * 1.15); expect(bb.t95).toBeLessThan(ab.t95 * 1.15);   // not floaty
  });
  it('contact damage: the hit speed scales with the pace; the same relative speed counts the same', () => {
    expect(hitSpeed()).toBe(22);
    PACE.k = TRAVEL_PACE;
    expect(hitSpeed()).toBeCloseTo(22 * TRAVEL_PACE, 9);
    // a 30 u/s hit at pace 1 is a hit of 8 over; a 52.5 u/s hit at the travel pace is the same hit, hitExcess the same
    const excess = (k: number, closing: number) => { PACE.k = k; return (closing - hitSpeed()) / k; };   // flight.ts: hitExcess per hit
    expect(excess(1, 30)).toBeCloseTo(excess(TRAVEL_PACE, 30 * TRAVEL_PACE), 9);
    expect(excess(TRAVEL_PACE, 30)).toBeLessThan(0);   // 30 u/s no longer hurts at the travel pace
  });
  it('the boost tank refills faster at the travel pace', () => {
    const fill = (k: number): number => { PACE.k = k; const s = newShip(); s.boostE = 0; for (let i = 0; i < 60; i++) stepShip(s, IDLE, far()); return s.boostE; };
    expect(fill(1)).toBeCloseTo(WREN.boostRegen * 1, 1);
    expect(fill(TRAVEL_PACE)).toBeCloseTo(WREN.boostRegen * TRAVEL_REGEN, 1);
    expect(MODS.boostCap).toBe(WREN.boostCap);
  });
});
