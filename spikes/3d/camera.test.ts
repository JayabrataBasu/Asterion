import { describe, expect, it } from 'vitest';
import { CHASE, ChaseCamera, EASE, MIN_ALT, SWAY, swayCamera } from './camera';
import { type Quat, add, addScaled, cross, len, norm, qAxisAngle, qFromBasis, qIdentity, qRotate, scale, sub, v3 } from './math';
import { altitude, layoutOf, makePlanet, surfaceRadius } from './planet';
import { surfaceAt } from './terrain/surface';

const planet = makePlanet(1);
const far = v3(0, 0, 1e6);
const DT = 1 / 60;
const yaw = (rad: number): Quat => qAxisAngle(qIdentity(), v3(0, 1, 0), rad);
/** Angle between two orientations. */
const between = (a: Quat, b: Quat): number => 2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)));

describe('ChaseCamera', () => {
  it('sits 40 back and 10 up in the ship frame', () => {
    expect(CHASE).toEqual(v3(0, 10, 40));
    const c = new ChaseCamera(), q = yaw(Math.PI / 2);
    c.snap(far, q, planet);
    const off = sub(v3(), c.pos, far);
    expect(off.x).toBeCloseTo(40, 6); expect(off.y).toBeCloseTo(10, 6); expect(off.z).toBeCloseTo(0, 6);
    expect(c.q).toEqual(q);
  });
  it('eases its orientation at rate 8', () => {
    expect(EASE).toBe(8);
    const c = new ChaseCamera(), to = yaw(1);
    c.snap(far, qIdentity(), planet);
    c.update(far, to, planet, 0.1);
    expect(between(c.q, to)).toBeCloseTo(Math.exp(-0.8), 6);
    for (let i = 0; i < 300; i++) c.update(far, to, planet, DT);
    expect(between(c.q, to)).toBeLessThan(1e-3);
  });
  it('keeps its distance while turning: no zoom', () => {
    const c = new ChaseCamera(), to = yaw(2.5);
    c.snap(far, qIdentity(), planet);
    for (let i = 0; i < 60; i++) {
      c.update(far, to, planet, DT);
      expect(len(sub(v3(), c.pos, far))).toBeCloseTo(Math.hypot(10, 40), 6);
    }
  });
  it('does not trail behind at cruise speed: the offset is eased relative to the ship', () => {
    const c = new ChaseCamera(), q = qIdentity(), ship = { ...far };
    c.snap(ship, q, planet);
    for (let i = 0; i < 120; i++) { ship.z -= 20000 * DT; c.update(ship, q, planet, DT); }
    const off = sub(v3(), c.pos, ship);
    expect(off.z).toBeCloseTo(40, 6); expect(off.y).toBeCloseTo(10, 6);
  });
  it('does not move on a frame with no time passed (paused)', () => {
    const c = new ChaseCamera();
    c.snap(far, qIdentity(), planet);
    const pos = { ...c.pos };
    c.update(far, yaw(1), planet, 0);
    expect(c.q).toEqual(qIdentity());
    expect(c.pos).toEqual(pos);
  });
  it('stays at least 6 units above the ground', () => {
    expect(MIN_ALT).toBe(6);
    const dir = norm(v3(), v3(0.3, 0.2, 0.9));
    const ship = addScaled(v3(), v3(), dir, surfaceRadius(planet, dir) + 8);
    // nose straight up: "back" is straight down, into the ground
    const q = qIdentity(), axis = v3(dir.y, -dir.x, 0);
    qAxisAngle(q, axis, Math.acos(-dir.z)); // turns -Z onto dir
    const nose = qRotate(v3(), q, v3(0, 0, -1));
    expect(nose.x * dir.x + nose.y * dir.y + nose.z * dir.z).toBeGreaterThan(0.99);
    const c = new ChaseCamera();
    c.snap(ship, q, planet);
    expect(altitude(planet, c.pos)).toBeGreaterThanOrEqual(MIN_ALT - 1e-6);
    c.update(ship, q, planet, DT);
    expect(altitude(planet, c.pos)).toBeGreaterThanOrEqual(MIN_ALT - 1e-6);
    expect(between(c.q, q)).toBeLessThan(1e-6); // lifting the camera does not turn it
  });
});

describe('ChaseCamera in the terrain', () => {
  it('never goes under the surface, and in a narrow valley moves toward the ship instead of over the wall', () => {
    const l = layoutOf(planet), cam = new ChaseCamera(), at = v3(), next = v3();
    let deep = 0, pulled = 0, n = 0;
    for (const v of l.valleys) {
      for (let i = v.trunk[0]; i + 1 < v.trunk[1]; i++) {
        at.x = v.pts[3 * i]; at.y = v.pts[3 * i + 1]; at.z = v.pts[3 * i + 2];
        next.x = v.pts[3 * i + 3]; next.y = v.pts[3 * i + 4]; next.z = v.pts[3 * i + 5];
        const across = norm(v3(), cross(v3(), at, sub(v3(), next, at)));
        for (const way of [1, -1]) {
          // walk across to the foot of the wall on this side, then put the ship 15 short of it, 20 over the ground,
          // nose away from the wall: "back" runs into it
          const side = scale(v3(), across, way), probe = v3();
          let foot = 0;
          while (foot < 400 && surfaceAt(planet, norm(probe, addScaled(probe, at, side, foot / planet.radius))) < planet.radius + v.level[i] + 10) foot += 5;
          if (foot >= 400 || foot < 20) continue;
          const spot = norm(v3(), addScaled(v3(), at, side, (foot - 15) / planet.radius));
          const nose = scale(v3(), side, -1), ship = addScaled(v3(), v3(), spot, surfaceAt(planet, spot) + 20);
          const right = norm(v3(), cross(v3(), nose, spot)), up = cross(v3(), right, nose);
          const q = qFromBasis(right, up, scale(v3(), nose, -1));
          const wanted = add(v3(), ship, qRotate(v3(), q, CHASE));
          cam.snap(ship, q, planet);
          expect(altitude(planet, cam.pos)).toBeGreaterThanOrEqual(MIN_ALT - 1e-6);
          n++;
          if (MIN_ALT - altitude(planet, wanted) < 16) continue;
          deep++;
          if (len(sub(v3(), cam.pos, ship)) < Math.hypot(10, 40) - 1) pulled++;
        }
      }
    }
    expect(n).toBeGreaterThanOrEqual(50);
    expect(deep).toBeGreaterThan(5);
    expect(pulled).toBeGreaterThanOrEqual(0.8 * deep);
  });

  it('stays where it was over open ground (no pull without a wall)', () => {
    const dir = norm(v3(), v3(0.3, 0.2, 0.9)), c = new ChaseCamera();
    const ship = addScaled(v3(), v3(), dir, surfaceRadius(planet, dir) + 300);
    c.snap(ship, qIdentity(), planet);
    expect(len(sub(v3(), c.pos, ship))).toBeCloseTo(Math.hypot(10, 40), 6);
  });
});

describe('ChaseCamera switches (dogfight ?cam=far, ?lag=)', () => {
  it('without arguments is today\'s camera, step for step', () => {
    const a = new ChaseCamera(), b = new ChaseCamera(CHASE, null), to = yaw(2);
    a.snap(far, qIdentity(), planet); b.snap(far, qIdentity(), planet);
    for (let i = 0; i < 90; i++) { a.update(far, to, planet, DT); b.update(far, to, planet, DT); }
    expect(a.q).toEqual(b.q); expect(a.pos).toEqual(b.pos);
  });
  it('takes another offset', () => {
    const c = new ChaseCamera(v3(0, 12, 55));
    c.snap(far, qIdentity(), planet);
    const off = sub(v3(), c.pos, far);
    expect(off.y).toBeCloseTo(12, 6); expect(off.z).toBeCloseTo(55, 6);
  });
  it('never trails the ship by more than the lag limit', () => {
    const c = new ChaseCamera(CHASE, 0.12), free = new ChaseCamera();
    c.snap(far, qIdentity(), planet); free.snap(far, qIdentity(), planet);
    let worstFree = 0;
    for (let i = 1; i <= 120; i++) {
      const q = yaw(2.6 * i * DT); // the fastest turn
      c.update(far, q, planet, DT); free.update(far, q, planet, DT);
      expect(between(c.q, q)).toBeLessThanOrEqual(0.12 + 1e-9);
      worstFree = Math.max(worstFree, between(free.q, q));
      expect(len(sub(v3(), c.pos, far))).toBeCloseTo(Math.hypot(10, 40), 6);
    }
    expect(worstFree).toBeGreaterThan(0.2); // the limit acted
  });
});

describe('the title view', () => {
  const pivot = v3(10, 20, 30), pos = v3(10, 24, 50), q = qIdentity();
  const at = (t: number) => { const p = v3(), o = qIdentity(); swayCamera(p, o, pos, q, pivot, t); return { p, o }; };

  it('starts where the camera is', () => {
    const { p, o } = at(0);
    expect(len(sub(v3(), p, pos))).toBeCloseTo(0, 9);
    expect(o).toEqual(q);
  });

  it('swings round the ship, which stays at the same place in the picture', () => {
    const { p, o } = at(SWAY.period / 4);
    expect(len(sub(v3(), p, pos))).toBeGreaterThan(5);
    expect(len(sub(v3(), p, pivot))).toBeCloseTo(len(sub(v3(), pos, pivot)), 9);
    // the ship in the camera's frame is unchanged
    const before = qRotate(v3(), { x: -q.x, y: -q.y, z: -q.z, w: q.w }, sub(v3(), pivot, pos));
    const after = qRotate(v3(), { x: -o.x, y: -o.y, z: -o.z, w: o.w }, sub(v3(), pivot, p));
    expect(len(sub(v3(), after, before))).toBeCloseTo(0, 9);
  });
});
