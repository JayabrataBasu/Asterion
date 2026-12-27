/** M5b F1: the docking approach assist's state machine and the timing targets (travelSim.ts). */
import { afterEach, describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { ASSIST_RANGE, ASSIST_SPEED, Approach, MOUSE_TAKE, aimAt, assistSpeed, manualInput } from './approach';
import type { Input } from './flight';
import { qIdentity, v3 } from './math';
import { PACE } from './shipMods';
import { DOCK_RANGE, DOCK_SPEED, KEEP_OUT } from './stations';
import { approachStation, hopBodies } from './travelSim';

const idle = (): Input => ({ mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false });
const shipAt = (x: number, y = 0, z = 0, speed = 0) => ({ pos: v3(x, y, z), vel: v3(0, 0, -speed), q: qIdentity(), cruising: false });
const AXIS = v3(1, 0, 0), REL = v3();
afterEach(() => { PACE.k = 1; });

describe('the approach assist', () => {
  it('does nothing until X is held, and nothing beyond 6 km', () => {
    const a = new Approach(), i = idle();
    expect(a.step(false, false, shipAt(5000), REL, AXIS, i)).toBe(false); expect(a.state).toBe('off'); expect(a.line).toBe('');
    expect(a.step(true, false, shipAt(ASSIST_RANGE + 100), REL, AXIS, i)).toBe(false); expect(a.state).toBe('far'); expect(a.line).toMatch(/WORKS WITHIN 6 KM/);
    expect(i.thrust).toBe(false);
  });
  it('turns first, then thrusts once the nose is on the course, and flies at no more than the safe speed', () => {
    const a = new Approach(), i = idle();
    // the station is to the ship's right (+x here is its right; the nose is -z): turn, no thrust
    expect(a.step(true, false, shipAt(5000), REL, AXIS, i)).toBe(true);
    expect(a.state).toBe('turn'); expect(i.thrust).toBe(false); expect(Math.abs(i.mx)).toBeGreaterThan(0);
    // station dead ahead (-z): thrust
    const j = idle(); a.reset();
    a.step(true, false, shipAt(0, 0, 5000), v3(0, 0, 0), v3(0, 0, 1), j);
    expect(a.state).toBe('fly'); expect(j.thrust).toBe(true);
    // too fast: brake
    const k = idle(); a.step(true, false, shipAt(0, 0, 5000, ASSIST_SPEED * 1.5), v3(), v3(0, 0, 1), k);
    expect(k.thrust).toBe(false); expect(k.brake).toBe(true);
    expect(ASSIST_SPEED).toBeLessThan(DOCK_SPEED);
  });
  it('the speed it wants is safe everywhere and eases off toward the dock range', () => {
    for (let d = 6000; d >= 3000; d -= 100) expect(assistSpeed(d)).toBeLessThanOrEqual(ASSIST_SPEED);
    expect(assistSpeed(6000)).toBe(ASSIST_SPEED);
    expect(assistSpeed(DOCK_RANGE - 100)).toBeLessThan(assistSpeed(5000));
    expect(assistSpeed(0)).toBeGreaterThan(0);
  });
  it('ends at the dock prompt: inside the range and slow it says done and brakes', () => {
    const a = new Approach(), i = idle();
    a.step(true, false, shipAt(0, 0, 3500, 0), v3(), v3(0, 0, 1), i);
    expect(a.state).toBe('ready'); expect(a.line).toMatch(/E TO DOCK/); expect(i.thrust).toBe(false);
    const j = idle(); a.step(true, false, shipAt(0, 0, 3500, 100), v3(), v3(0, 0, 1), j);
    expect(j.brake).toBe(true); expect(j.thrust).toBe(false);
  });
  it('cancels on any manual input and stays off until X is let go and pressed again', () => {
    const a = new Approach();
    for (const k of ['thrust', 'brake', 'boost', 'cruise'] as const) {
      expect(manualInput({ ...idle(), [k]: true }, 0, 0)).toBe(true);
    }
    expect(manualInput({ ...idle(), roll: 1 }, 0, 0)).toBe(true); expect(manualInput({ ...idle(), strafeY: -1 }, 0, 0)).toBe(true);
    expect(manualInput(idle(), MOUSE_TAKE + 1, 0)).toBe(true); expect(manualInput(idle(), 2, 2)).toBe(false); expect(manualInput(idle(), 0, 0)).toBe(false);
    const i = idle(), s = shipAt(0, 0, 5000);
    expect(a.step(true, false, s, v3(), v3(0, 0, 1), i)).toBe(true);
    expect(a.step(true, true, s, v3(), v3(0, 0, 1), i)).toBe(false); expect(a.state).toBe('cancelled'); expect(a.line).toMatch(/CANCELLED/);
    expect(a.step(true, false, s, v3(), v3(0, 0, 1), i)).toBe(false); expect(a.state).toBe('cancelled');   // still held: stays off
    a.step(false, false, s, v3(), v3(0, 0, 1), i); expect(a.state).toBe('off');
    expect(a.step(true, false, s, v3(), v3(0, 0, 1), i)).toBe(true);   // pressed again
  });
  it('leaves a cruise alone', () => {
    const a = new Approach(), s = shipAt(0, 0, 5000); s.cruising = true;
    expect(a.step(true, false, s, v3(), v3(0, 0, 1), idle())).toBe(false); expect(a.state).toBe('off');
  });
  it('aims the reticle at the point and reports how near the nose is', () => {
    const i = idle();
    expect(aimAt(i, qIdentity(), v3(0, 0, -100))).toBeCloseTo(1, 9); expect(i.mx).toBe(0); expect(i.my).toBe(0);
    expect(aimAt(i, qIdentity(), v3(100, 0, 0))).toBeCloseTo(0, 9); expect(i.mx).toBe(1);
    expect(aimAt(i, qIdentity(), v3(0, 100, 0))).toBeCloseTo(0, 9); expect(i.my).toBe(1);
  });
  it('flown by the real flight rules, from in front and from behind the station, it docks and never enters the keep-out', () => {
    for (const side of [1, -1] as const) {
      const r = approachStation({ from: 5_900, side, cruise: false, assist: true, limit: 120 });
      expect(r.docked, `side ${side}`).toBe(true);
      expect(r.nearest).toBeGreaterThan(KEEP_OUT);
      expect(r.speed).toBeLessThanOrEqual(DOCK_SPEED);
      expect(r.seconds).toBeLessThan(25);
    }
    expect(DT).toBeGreaterThan(0);
  });
});

describe('the timing targets (M5b F1; 100 000 units out to where E docks, at the travel pace)', () => {
  it('with cruise: under 40 s (the bot presses Y once and slows by the station\'s own ramp)', () => {
    const r = approachStation({ from: 100_000, cruise: true });
    expect(r.docked).toBe(true);
    expect(r.seconds).toBeLessThan(40);
    expect(r.nearest).toBeGreaterThan(KEEP_OUT);   // no overshoot into the station
    expect(r.dropDistance).toBeLessThan(KEEP_OUT + 800);   // cruise ends within a few hundred units of the keep-out
  });
  it('without cruise it is far under the old time but 90 s covers only the last ~25 000 units', () => {
    const old = approachStation({ from: 20_000, cruise: false, boost: true, pace: 1 });
    const now = approachStation({ from: 20_000, cruise: false, boost: true });
    expect(now.docked).toBe(true);
    expect(now.seconds).toBeLessThan(90);
    expect(now.seconds).toBeLessThan(old.seconds * 0.85);
  });
  it('a hop between bodies ends cruise close over the target and arrives at the travel pace', () => {
    const r = hopBodies(0, 1);
    expect(r.cruiseEnd).toBeGreaterThan(0);
    expect(r.dropRadii).toBeLessThan(0.15);
    expect(r.speed).toBeGreaterThan(150);
  });
});
