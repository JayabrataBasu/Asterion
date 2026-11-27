import { describe, expect, it } from 'vitest';
import { WREN } from '../../src/sim/ships';
import { easeFlare, FLARE_LENGTH, FLARE_LEVEL, newFlare } from './flare';
import { type Input, newShip, stepShip } from './flight';
import { ENGINES, flameMesh, wrenMesh } from './meshes';
import { v3 } from './math';
import { makePlanet } from './planet';

const IDLE: Input = { mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };

function stepped(o: Partial<Input>, boostE: number = WREN.boostCap): number {
  const planet = makePlanet(1);
  planet.center = v3(0, -1e7, 0);
  const ship = newShip();
  ship.boostE = boostE;
  stepShip(ship, { ...IDLE, ...o }, planet);
  return ship.burn;
}

describe('how hard the engines burn', () => {
  it('starts coasting', () => expect(newShip().burn).toBe(0));
  it('is 0 coasting, 1 under thrust, 2 on boost', () => {
    expect(stepped({})).toBe(0);
    expect(stepped({ thrust: true })).toBe(1);
    expect(stepped({ thrust: true, boost: true })).toBe(2);
  });
  it('is not boost without thrust, or without boost energy', () => {
    expect(stepped({ boost: true })).toBe(0);
    expect(stepped({ thrust: true, boost: true }, 0)).toBe(1);
  });
  it('is full in cruise', () => expect(stepped({ cruise: true })).toBe(2));
});

describe('the flare', () => {
  it('keeps a pilot light, grows with thrust and more with boost', () => {
    expect(FLARE_LEVEL[0]).toBeGreaterThan(0);
    expect(FLARE_LEVEL[1]).toBeGreaterThan(FLARE_LEVEL[0] * 2);
    expect(FLARE_LEVEL[2]).toBeGreaterThan(FLARE_LEVEL[1]);
  });
  it('eases toward the burn without overshooting', () => {
    const f = newFlare();
    let last = f.level;
    for (let i = 0; i < 60; i++) {
      easeFlare(f, 1, 1 / 60);
      expect(f.level).toBeGreaterThanOrEqual(last);
      expect(f.level).toBeLessThanOrEqual(FLARE_LEVEL[1]);
      last = f.level;
    }
    expect(f.level).toBeCloseTo(FLARE_LEVEL[1], 3);
    for (let i = 0; i < 60; i++) easeFlare(f, 0, 1 / 60);
    expect(f.level).toBeCloseTo(FLARE_LEVEL[0], 3);
  });
  it('gets there at the same pace whatever the frame rate', () => {
    const slow = newFlare(), fast = newFlare();
    for (let i = 0; i < 3; i++) easeFlare(slow, 2, 1 / 30);
    for (let i = 0; i < 12; i++) easeFlare(fast, 2, 1 / 120);
    expect(slow.level).toBeCloseTo(fast.level, 9);
  });
  it('turns to the boost colour only on boost', () => {
    const f = newFlare();
    easeFlare(f, 1, 0.1); expect(f.boost).toBe(false);
    easeFlare(f, 2, 0.1); expect(f.boost).toBe(true);
    easeFlare(f, 0, 0.1); expect(f.boost).toBe(false);
  });
  it('does not move in no time', () => {
    const f = newFlare(), before = f.level;
    easeFlare(f, 2, 0);
    expect(f.level).toBe(before);
  });
});

describe('the flame mesh', () => {
  for (const boost of [false, true]) {
    const m = flameMesh(boost), name = boost ? 'boost' : 'thrust';
    const points = Array.from({ length: m.pos.length / 3 }, (_, i) => [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]]);
    it(`${name}: runs one unit backwards from the engine exits, to be stretched by length`, () => {
      expect(Math.min(...points.map(p => p[2]))).toBeCloseTo(0, 6);
      expect(Math.max(...points.map(p => p[2]))).toBeCloseTo(1, 6);
    });
    it(`${name}: has a flame at each of the four engines and nowhere else`, () => {
      for (const [ex, ey] of ENGINES) expect(points.some(p => Math.hypot(p[0] - ex, p[1] - ey) < 1.3)).toBe(true);
      for (const p of points) expect(ENGINES.some(([ex, ey]) => Math.hypot(p[0] - ex, p[1] - ey) < 1.3)).toBe(true);
    });
    it(`${name}: glows (a colour channel above 1 in every vertex)`, () => {
      for (let i = 0; i < m.col.length; i += 3) expect(Math.max(m.col[i], m.col[i + 1], m.col[i + 2])).toBeGreaterThan(1);
    });
  }
  it('is orange under thrust and blue on boost', () => {
    const a = flameMesh(false).col, b = flameMesh(true).col;
    expect(a[0]).toBeGreaterThan(a[2]);
    expect(b[2]).toBeGreaterThan(b[0]);
  });
  it('starts behind the engines of the ship model', () => {
    const ship = wrenMesh().pos;
    let back = -Infinity;
    for (let i = 2; i < ship.length; i += 3) back = Math.max(back, ship[i]);
    expect(FLARE_LENGTH).toBeGreaterThan(0);
    expect(back).toBeLessThanOrEqual(8.2 + 1e-4);
  });
});
