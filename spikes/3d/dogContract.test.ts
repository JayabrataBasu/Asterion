import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/util';
import { DOG, parseDog, parseSwish } from './dogConfig';
import {
  DEG, angleS, discDirS, intercept, lenS, noseOf, normS, qFromBasisS, qLookS, qNormS, qSlerpS, rightOf, sweptHit,
  turnTowardS, upOf,
} from './dogMath';
import { placeDogStart } from './dogStart';
import { ROOM, newView } from './dogTypes';
import { newShip } from './flight';
import { type Quat, type Vec3, len, norm, qFromBasis, qIdentity, qNorm, qRotate, qSlerp, sub, v3 } from './math';
import { CANNONS, RAIDER, wrenMesh } from './meshes';
import { makePlanet } from './planet';

const DIR = new URL('.', import.meta.url).pathname;
/** node:fs without node's types (the spike compiles with none). */
interface Fs { readFileSync(p: string, e: 'utf8'): string; readdirSync(p: string): string[] }
const { readFileSync, readdirSync } = (globalThis as unknown as { process: { getBuiltinModule(n: string): Fs } }).process.getBuiltinModule('node:fs');

let seed = 99;
const rnd = (): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 * 2 - 1; };
const rv = (): Vec3 => v3(rnd() * 50, rnd() * 50, rnd() * 50);
const rq = (): Quat => qNorm(qIdentity(), { x: rnd(), y: rnd(), z: rnd(), w: rnd() });
const closeV = (a: Vec3, b: Vec3, eps = 1e-12): void => {
  expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z)).toBeLessThan(eps);
};
const closeQ = (a: Quat, b: Quat, eps = 1e-12): void => {
  const s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1; // q and -q are the same turn
  expect(Math.abs(a.x - s * b.x) + Math.abs(a.y - s * b.y) + Math.abs(a.z - s * b.z) + Math.abs(a.w - s * b.w)).toBeLessThan(eps);
};

describe('dogMath agrees with math.ts', () => {
  it('lenS, normS, qNormS, qSlerpS, qFromBasisS to 1e-12', () => {
    for (let i = 0; i < 500; i++) {
      const a = rv();
      expect(Math.abs(lenS(a) - len(a))).toBeLessThan(1e-12);
      closeV(normS(v3(), a), norm(v3(), a));
      const q = { x: rnd(), y: rnd(), z: rnd(), w: rnd() };
      closeQ(qNormS(qIdentity(), q), qNorm(qIdentity(), q));
      const p = rq(), r = rq(), t = (rnd() + 1) / 2;
      closeQ(qSlerpS(qIdentity(), p, r, t), qSlerp(qIdentity(), p, r, t));
      const R = qRotate(v3(), p, v3(1, 0, 0)), U = qRotate(v3(), p, v3(0, 1, 0)), B = qRotate(v3(), p, v3(0, 0, 1));
      closeQ(qFromBasisS(qIdentity(), R, U, B), qFromBasis(R, U, B));
    }
    expect(normS(v3(), v3())).toEqual(v3());
    expect(qNormS(qIdentity(), { x: 0, y: 0, z: 0, w: 0 })).toEqual(qIdentity());
  });
  it('the axes of a pose, looking, angles and turning toward', () => {
    for (let i = 0; i < 200; i++) {
      const q = rq();
      closeV(noseOf(v3(), q), qRotate(v3(), q, v3(0, 0, -1)), 1e-12);
      closeV(rightOf(v3(), q), qRotate(v3(), q, v3(1, 0, 0)), 1e-12);
      closeV(upOf(v3(), q), qRotate(v3(), q, v3(0, 1, 0)), 1e-12);
      const f = normS(v3(), rv()), look = qLookS(qIdentity(), f, v3(0, 1, 0));
      closeV(noseOf(v3(), look), f, 1e-9);
      expect(upOf(v3(), look).y).toBeGreaterThanOrEqual(-1e-12); // up stays on the up side
      const a = normS(v3(), rv()), b = normS(v3(), rv()), th = angleS(a, b);
      expect(th).toBeCloseTo(Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))), 9);
      const step = 0.1, o = turnTowardS(v3(), a, b, step);
      expect(lenS(o)).toBeCloseTo(1, 12);
      if (th > step) { expect(angleS(a, o)).toBeCloseTo(step, 9); expect(angleS(o, b)).toBeCloseTo(th - step, 9); } else closeV(o, b, 1e-12);
    }
    closeV(noseOf(v3(), qLookS(qIdentity(), v3(0, 1, 0), v3(0, 1, 0))), v3(0, 1, 0), 1e-12); // looking straight up
    const back = turnTowardS(v3(), v3(1, 0, 0), v3(-1, 0, 0), 0.3);
    expect(angleS(back, v3(1, 0, 0))).toBeCloseTo(0.3, 9);
  });
  it('discDirS: inside the disc, filling it, two draws each', () => {
    const rng = new Rng(3), d = normS(v3(), v3(1, 2, 3)), o = v3();
    let most = 0, sum = 0;
    for (let i = 0; i < 2000; i++) { const a = angleS(discDirS(o, d, 0.01, rng), d); most = Math.max(most, a); sum += a; }
    expect(most).toBeLessThanOrEqual(0.01 + 1e-9); expect(most).toBeGreaterThan(0.0095);
    expect(sum / 2000).toBeCloseTo(0.01 * 2 / 3, 3); // uniform over a disc: mean radius 2/3
    const r1 = new Rng(5), r2 = new Rng(5);
    discDirS(o, d, 0, r1); r2.next(); r2.next();
    expect(r1.next()).toBe(r2.next());
    closeV(o, d);
  });
  it('intercept and sweptHit', () => {
    // standing target 300 ahead: 0.6 s at 500
    expect(intercept(0, 0, -300, 0, 0, 0, 500)).toBeCloseTo(0.6, 12);
    // crossing at 100 a second, 400 ahead: t solves (500t)^2 = 400^2 + (100t)^2
    expect(intercept(0, 0, -400, 100, 0, 0, 500)).toBeCloseTo(400 / Math.sqrt(500 ** 2 - 100 ** 2), 12);
    expect(intercept(0, 0, -400, 0, 0, -600, 500)).toBe(-1); // running away faster
    expect(sweptHit(-20, 0, 0, 20, 0, 0, 5)).toBeCloseTo(15 / 40, 12);
    expect(sweptHit(-20, 6, 0, 20, 6, 0, 5)).toBe(-1);
    expect(sweptHit(1, 0, 0, 30, 0, 0, 5)).toBe(0);
    expect(sweptHit(10, 0, 0, 30, 0, 0, 5)).toBe(-1);
  });
});

describe('no dog file uses what allocates', () => {
  const files = readdirSync(DIR).filter(f => /^dog.*\.ts$/.test(f) && !f.endsWith('.test.ts'));
  it('finds the dog files', () => { expect(files.length).toBeGreaterThanOrEqual(8); });
  it('imports none of len, norm, qNorm, qSlerp, qFromBasis from math.ts and never calls Math.hypot or Math.random', () => {
    for (const f of files) {
      const src = readFileSync(DIR + f, 'utf8');
      for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/math'/g)) {
        const names = m[1].split(',').map(s => s.replace(/^\s*type\s+/, '').trim()).filter(Boolean);
        for (const banned of ['len', 'norm', 'qNorm', 'qSlerp', 'qFromBasis']) expect(names, `${f} imports ${banned}`).not.toContain(banned);
      }
      expect(/Math\.hypot\s*\(/.test(src), `${f}: Math.hypot`).toBe(false);
      expect(/Math\.random\s*\(/.test(src), `${f}: Math.random`).toBe(false);
      expect(/\bDate\b|performance\.now/.test(src), `${f}: a clock`).toBe(false);
    }
  });
});

describe('dogConfig', () => {
  it('is frozen and holds the design numbers', () => {
    expect(Object.isFrozen(DOG)).toBe(true);
    expect([DOG.pairEvery, DOG.boltSpeed, DOG.boltLife, DOG.enemyHitR, DOG.playerHitR, DOG.foes, DOG.enemyHull]).toEqual([0.14, 500, 1.4, 11, 8, 6, 18]);
    expect([DOG.eBoltSpeed, DOG.eDamage, DOG.burst, DOG.maxAttackers, DOG.attackGap, DOG.convMin, DOG.convMax]).toEqual([400, 8, 7, 3, 0.8, 30, 700]);
    expect([DOG.shield, DOG.hull, DOG.shieldDelay, DOG.hullDelay]).toEqual([20, 100, 3, 5]);
    expect(DOG.sprint).toBeLessThan(238);
  });
  const P = (s: string): URLSearchParams => new URLSearchParams(s);
  it('parseDog: null outside the dogfight, defaults inside it', () => {
    expect(parseDog(P(''))).toBeNull();
    expect(parseDog(P('scene=combat&foes=3'))).toBeNull();
    expect(parseDog(P('scene=dogfight'))).toEqual({
      seed: 1, assist: true, steer: 'rate', cam: 'near', lag: null, hud: 'min', foes: 6, sound: true, blast: 'ramp',
    });
    expect(parseDog(P('scene=dogfight&seed=42&assist=0&steer=aim&cam=far&lag=0.12&hud=full&foes=1&sound=0&blast=block'))).toEqual({
      seed: 42, assist: false, steer: 'aim', cam: 'far', lag: 0.12, hud: 'full', foes: 1, sound: false, blast: 'block',
    });
  });
  it('parseDog rejects bad values: each keeps its default', () => {
    const bad = ['seed=-1', 'seed=1.5', 'seed=x', 'seed=', 'foes=0', 'foes=9', 'foes=2.5', 'foes=', 'lag=0', 'lag=-0.1', 'lag=2',
      'lag=abc', 'steer=mouse', 'cam=close', 'hud=all', 'blast=fire'];
    const def = parseDog(P('scene=dogfight'));
    for (const b of bad) expect(parseDog(P(`scene=dogfight&${b}`)), b).toEqual(def);
    expect(parseDog(P('scene=dogfight&foes=8'))?.foes).toBe(8);
  });
  it('parseSwish: on unless swish=0', () => {
    expect([parseSwish(P('')), parseSwish(P('swish=0')), parseSwish(P('swish=1&scene=dogfight'))]).toEqual([true, false, true]);
  });
});

describe('the start pose (D 4.3)', () => {
  const planet = makePlanet(1);
  for (const dir of [v3(0, 0, 1), v3(1, 0.2, -0.3), v3(0, 1, 0), v3(0, -1, 0.01)]) {
    it(`puts the planet centre 20 deg below and 25 deg left of the nose (dir ${dir.x},${dir.y},${dir.z})`, () => {
      const s = newShip();
      placeDogStart(s, planet, dir);
      const toC = normS(v3(), sub(v3(), planet.center, s.pos));
      const inv = { x: -s.q.x, y: -s.q.y, z: -s.q.z, w: s.q.w };
      const l = qRotate(v3(), inv, toC); // in the ship's frame
      expect(Math.asin(l.y) / DEG).toBeCloseTo(-20, 9);
      expect(Math.atan2(-l.x, -l.z) / DEG).toBeCloseTo(25, 9);
      expect(lenS(sub(v3(), s.pos, planet.center)) / planet.radius).toBeCloseTo(DOG.startRadii, 9);
      closeV(normS(v3(), sub(v3(), s.pos, planet.center)), normS(v3(), dir), 1e-9);
      expect(s.prevPos).toEqual(s.pos); expect(s.prevQ).toEqual(s.q);
      const nose = noseOf(v3(), s.q);
      closeV(s.vel, v3(nose.x * DOG.startSpeed, nose.y * DOG.startSpeed, nose.z * DOG.startSpeed), 1e-9);
      // the planet spans about 20 deg of radius, and flying straight on misses it and its air
      const angR = Math.asin(planet.radius / lenS(sub(v3(), s.pos, planet.center))) / DEG;
      expect(angR).toBeGreaterThan(18); expect(angR).toBeLessThan(23);
      const n = noseOf(v3(), s.q), rel = sub(v3(), s.pos, planet.center), along = -(rel.x * n.x + rel.y * n.y + rel.z * n.z);
      const miss = Math.sqrt(lenS(rel) ** 2 - along ** 2);
      expect(miss).toBeGreaterThan(planet.radius + planet.atmo + 2000);
    });
  }
  it('is the same pose every time for the same direction', () => {
    const a = newShip(), b = newShip();
    placeDogStart(a, planet, v3(0.3, 0.4, 0.5)); placeDogStart(b, planet, v3(0.3, 0.4, 0.5));
    expect(a.q).toEqual(b.q);
  });
});

describe('meshes: CANNONS and RAIDER; the view', () => {
  it('puts the cannons at the muzzles wrenMesh draws, in diagonal pairs', () => {
    const p = wrenMesh().pos;
    for (const [x, y, z] of CANNONS) {
      let best = Infinity;
      for (let i = 0; i < p.length; i += 3) best = Math.min(best, Math.abs(p[i] - x) + Math.abs(p[i + 1] - y) + Math.abs(p[i + 2] - z));
      expect(best).toBeLessThan(0.5);
    }
    expect(CANNONS[0][0] * CANNONS[1][0]).toBeLessThan(0); expect(CANNONS[0][1] * CANNONS[1][1]).toBeLessThan(0);
    expect(CANNONS[2][0] * CANNONS[3][0]).toBeLessThan(0); expect(CANNONS[2][1] * CANNONS[3][1]).toBeLessThan(0);
    expect(RAIDER).toEqual({ span: 26, length: 22, height: 6, nose: [0, 0, -12], engine: [0, 0, 10], radius: 15 });
  });
  it('newView has every array at its ROOM size', () => {
    const v = newView();
    expect([v.enemies.length, v.boltHead.length, v.boltAge.length, v.rocks.r.length, v.rocks.q.length, v.events.kind.length, v.events.pos.length])
      .toEqual([ROOM.enemies, ROOM.bolts * 3, ROOM.bolts, ROOM.rocks, ROOM.rocks * 4, ROOM.events, ROOM.events * 3]);
    expect(v.enemies.map(e => e.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
