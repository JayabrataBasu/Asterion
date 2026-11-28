import { describe, expect, it } from 'vitest';
import { WREN } from '../../src/sim/ships';
import { ChaseCamera } from './camera';
import { bendFlame, easeFlare, FLARE_LENGTH, FLARE_LEVEL, FLARE_REACH, FLARE_RINGS, newFlare, newSwish, resetSwish, stepSwish, type Swish } from './flare';
import { type Input, newShip, stepShip } from './flight';
import { ENGINE_BACK, ENGINES, flameMesh, wrenMesh } from './meshes';
import { type Quat, qIdentity, qMul, qRotate, sub, v3, viewProj } from './math';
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
    it(`${name}: has corners on every ring, and thins to a dimmer tail`, () => {
      expect(new Set(points.map(p => Math.round(p[2] * (FLARE_RINGS - 1)))).size).toBe(FLARE_RINGS);
      const half = (z: number) => Math.max(...points.filter(p => Math.abs(p[2] - z) < 1e-4 && p[0] > 0 && p[1] > 0).map(p => p[0] - ENGINES[3][0]));
      expect(half(1)).toBeLessThan(half(0) / 3);
      const bright = (z: number) => Math.max(...points.flatMap((p, i) => Math.abs(p[2] - z) < 1e-4 ? [Math.max(m.col[3 * i], m.col[3 * i + 1], m.col[3 * i + 2])] : []));
      expect(bright(1)).toBeLessThan(bright(0));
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

const TIP = FLARE_RINGS - 1, DT = 1 / 60;
/** Turns `q` for `secs` at `rate` rad/s about the ship's own axis, feeding each drawn frame to the swish. */
function turn(s: Swish, q: Quat, axis: 0 | 1 | 2, rate: number, secs: number, dt = DT): void {
  for (let i = 0; i < Math.round(secs / dt); i++) {
    const h = rate * dt / 2, n = Math.sin(h);
    qMul(q, q, { x: axis === 0 ? n : 0, y: axis === 1 ? n : 0, z: axis === 2 ? n : 0, w: Math.cos(h) });
    stepSwish(s, q, dt);
  }
}
const started = (): [Swish, Quat] => { const s = newSwish(), q = qIdentity(); stepSwish(s, q, DT); return [s, q]; };

describe('the swish', () => {
  it('is exactly straight when the ship holds still', () => {
    const [s, q] = started();
    turn(s, q, 1, 0, 1);
    expect([...s.x, ...s.y, ...s.twist].every(v => v === 0)).toBe(true);
  });
  it('trails behind the way the tail swings, far more at the tip than at the root', () => {
    const [s, q] = started();
    turn(s, q, 1, 2.6, 1); // nose left, tail right: the flames trail to the left
    expect(s.x[TIP]).toBeLessThan(-5);
    expect(Math.abs(s.x[1])).toBeLessThan(Math.abs(s.x[TIP]) / 5);
    const [p, r] = started();
    turn(p, r, 0, 2.6, 1); // nose up, tail down: the flames trail upward
    expect(p.y[TIP]).toBeGreaterThan(5);
  });
  it('shows even in a gentle turn', () => {
    const [s, q] = started();
    turn(s, q, 1, 0.8, 1);
    expect(s.x[TIP]).toBeLessThan(-4.5);
  });
  it('twists against a roll', () => {
    const [s, q] = started();
    turn(s, q, 2, 3.5, 1);
    expect(s.twist[TIP]).toBeLessThan(-0.3);
  });
  it('whips: the tip answers later than the root', () => {
    const [s, q] = started(), [t, r] = started();
    turn(s, q, 1, 2, 0.08); turn(t, r, 1, 2, 2);
    expect(s.x[1] / t.x[1]).toBeGreaterThan(s.x[TIP] / t.x[TIP]);
  });
  it('swings back past straight once when the turn stops, then rests exactly straight', () => {
    const [s, q] = started();
    turn(s, q, 1, 2.6, 1);
    const bent = -s.x[TIP];
    let back = 0, again = 0;
    for (let i = 0; i < 180; i++) {
      turn(s, q, 1, 0, DT);
      if (s.x[TIP] > back) back = s.x[TIP];
      if (back > 0.5 && -s.x[TIP] > again) again = -s.x[TIP];
    }
    expect(back).toBeGreaterThan(0.12 * bent);
    expect(back).toBeLessThan(0.4 * bent);
    expect(again).toBeLessThan(0.1 * bent);
    expect([...s.x].every(v => v === 0)).toBe(true);
  });
  it('moves the same at 30 and 120 frames a second', () => {
    const [a, q] = started(), [b, r] = started();
    turn(a, q, 1, 2, 0.4, 1 / 30); turn(b, r, 1, 2, 0.4, 1 / 120);
    expect(Math.abs(a.x[TIP] - b.x[TIP])).toBeLessThan(0.1 * Math.abs(b.x[TIP]));
  });
  it('is not thrown by a jump, and a reset leaves nothing', () => {
    const [s, q] = started();
    qMul(q, q, { x: 0, y: 1, z: 0, w: 0 }); stepSwish(s, q, 0.5);
    expect(s.x[TIP]).toBe(0);
    turn(s, q, 1, 2, 0.5); resetSwish(s);
    expect([...s.x, ...s.vx].every(v => v === 0)).toBe(true);
  });
  it('bends the mesh ring by ring and leaves a straight flame as it was', () => {
    const base = flameMesh(false).pos, out = new Float32Array(base.length), [s, q] = started();
    bendFlame(out, base, s, 0.9);
    expect(out).toEqual(base);
    turn(s, q, 1, 2.6, 1);
    bendFlame(out, base, s, 1);
    s.twist.fill(0); bendFlame(out, base, s, 1);
    for (let i = 0; i < base.length; i += 3) {
      const ring = Math.round(base[i + 2] * TIP);
      expect(out[i] - base[i]).toBeCloseTo(s.x[ring], 4);
      expect(out[i + 2]).toBe(base[i + 2]);
    }
  });
  it('shows on screen: in a full turn the tail tip leaves the rigid flame by many columns', () => {
    const planet = makePlanet(1); planet.center = v3(0, -1e7, 0);
    const [s, q] = started(), cam = new ChaseCamera(), ship = v3();
    cam.snap(ship, q, planet);
    for (let i = 0; i < 90; i++) { turn(s, q, 1, 2.6, DT); cam.update(ship, q, planet, DT); }
    const vp = viewProj(new Float32Array(16), cam.q, Math.PI / 3, 240 / 134);
    const column = (x: number, y: number, z: number): number => {
      const w = sub(v3(), qRotate(v3(), q, v3(x, y, z)), cam.pos);
      const cx = vp[0] * w.x + vp[4] * w.y + vp[8] * w.z, cw = vp[3] * w.x + vp[7] * w.y + vp[11] * w.z;
      return cx / cw * 120;
    };
    const z = ENGINE_BACK + 0.9 * FLARE_REACH;
    expect(Math.abs(column(s.x[TIP], 0, z) - column(0, 0, z))).toBeGreaterThan(12);
  });
});
