import { afterEach, describe, expect, it } from 'vitest';
import { WREN } from '../src/sim/ships';
import { type Input, newShip, stepShip } from './flight';
import { len, v3 } from './math';
import { makePlanet } from './planet';
import { modsFor } from './modules';
import { newNavView } from './navHud';
import { Scanner, SCAN_TIME, sensorRange } from './scan';
import { MODS, PLAIN, setMods } from './shipMods';
import { makeSystem } from './system';
import { newVoyage } from './voyage';

const IDLE: Input = { mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
const DT = 1 / 60;
const levels = (o: Record<number, number>): number[] => { const l = new Array(10).fill(0); for (const k in o) l[k] = o[k]; return l; };
afterEach(() => setMods(null));

function farPlanet() { const p = makePlanet(1); p.center = v3(0, -1e7, 0); return p; }
/** The speed after `s` seconds of full thrust in empty space. */
function topSpeed(boost: boolean, secs = 12): number {
  const p = farPlanet(), sh = newShip();
  for (let i = 0; i < secs / DT; i++) stepShip(sh, { ...IDLE, thrust: true, boost }, p);
  return len(sh.vel);
}

describe('module effects reach the flight, and only in a Voyage', () => {
  it('Free flight and level 0 are the same plain Wren: speed, boost tank', () => {
    const plain = topSpeed(false), boosted = topSpeed(true);
    setMods(modsFor(levels({})));
    expect(topSpeed(false)).toBe(plain); expect(topSpeed(true)).toBe(boosted);
    expect(newShip().boostE).toBe(WREN.boostCap);
    setMods(modsFor(levels({ 0: 5, 5: 5, 6: 5, 7: 5 })));   // the four later modules do nothing
    expect(topSpeed(false)).toBe(plain);
    setMods(null); expect(MODS).toEqual({ ...PLAIN });
  });
  it('engines raise top speed by 8% a level', () => {
    const base = topSpeed(false);
    setMods(modsFor(levels({ 3: 5 })));
    expect(topSpeed(false)).toBeGreaterThan(base * 1.3);
    expect(topSpeed(false)).toBeLessThan(base * 1.5);
  });
  it('boost cells raise the tank a ship starts with and refills to', () => {
    setMods(modsFor(levels({ 2: 4 })));
    const s = newShip();
    expect(s.boostE).toBe(160);
    s.boostE = 10;
    const p = farPlanet();
    for (let i = 0; i < 20 / DT; i++) stepShip(s, IDLE, p);
    expect(s.boostE).toBeGreaterThan(WREN.boostCap); expect(s.boostE).toBeLessThanOrEqual(160);
  });
  it('sensors lengthen the reach and speed the scan', () => {
    const sys = makeSystem(), b = sys.bodies[0], range = sensorRange();
    const view = (up: number) => {
      const rel = sys.bodies.map(x => v3(x.pos.x - b.pos.x, x.pos.y - b.pos.y, x.pos.z - b.pos.z));
      const v = newNavView(sys.bodies.map(x => x.name), sys.bodies.map(x => x.radius), sys.name, sys.starName, rel);
      Object.assign(v, { pos: v3(0, 0, b.radius + up), active: 0 });
      return v;
    };
    const far = view(range * 1.3);
    let sc = new Scanner(sys); sc.step(DT, false, far, []);
    expect(sc.near).toBe(-1);
    setMods(modsFor(levels({ 8: 5 })));   // x1.75: 1.3 is in reach
    sc = new Scanner(sys); sc.step(DT, false, far, []);
    expect(sc.near).toBe(0);
    // the scan rate: 1.75x faster to finish
    const near = view(2000);
    let t = 0; sc = new Scanner(sys);
    while (t < 10 && sc.step(DT, true, near, []) < 0) t += DT;
    expect(t).toBeLessThan(SCAN_TIME / 1.7);
  });
  it('fuel tanks and hull plating are the Voyage\'s maxima', () => {
    const v = newVoyage(1); v.levels[9] = 2; v.levels[1] = 3;
    setMods(modsFor(v.levels));
    expect(MODS.fuelMax).toBe(v.fuelMax); expect(MODS.hullMax).toBe(v.hullMax);
    expect(v.fuelMax).toBe(130); expect(v.hullMax).toBe(136);
  });
});
