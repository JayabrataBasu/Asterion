import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { type ScriptedAi, blankInput, pursuer, scriptedTarget } from './dogBots';
import { DOG } from './dogConfig';
import { DEG, angleS, lenS, noseOf, normS, qLookS, sweptHit } from './dogMath';
import { RockCache, fillRocks, rockGrowth, rockOfCell } from './dogRocks';
import { type DogOpts, DogSim } from './dogSim';
import { DogEv, EState, ROOM, evSlot, newRocks, newView } from './dogTypes';
import { type ShipState, newShip, stepShip } from './flight';
import { type Quat, type Vec3, qAxisAngle, qIdentity, qMul, qRotate, v3 } from './math';
import { CANNONS } from './meshes';
import { makePlanet } from './planet';

const planet = makePlanet(1);
const HOME = v3(0, 20000, 0); // far above the planet, nose (-Z) along its surface

interface Rig { sim: DogSim; ai: ScriptedAi; ship: ShipState }
/** One scripted enemy (or `foes`) set by `setup`, the ship at HOME at rest, nose -Z; no rocks, no spread, no assist. */
function rig(setup: (ai: ScriptedAi) => void = () => {}, opts: Partial<DogOpts> = {}, seed = 7): Rig {
  const ai = scriptedTarget();
  for (let i = 0; i < ROOM.enemies; i++) ai.at[i * 3 + 2] = 5000 + 100 * i; // default: far behind, out of target range
  setup(ai);
  const sim = new DogSim(planet, ai, seed, { foes: 1, assist: false, spread: 0, rocks: false, ...opts });
  const ship = newShip();
  ship.pos.x = HOME.x; ship.pos.y = HOME.y; ship.pos.z = HOME.z;
  Object.assign(ship.prevPos, ship.pos);
  sim.reset(ship);
  return { sim, ai, ship };
}
/** The caller's part of a step without stepShip: straight on at the ship's velocity. */
function coast(s: ShipState, dt = DT): void {
  Object.assign(s.prevPos, s.pos); Object.assign(s.prevQ, s.q);
  s.pos.x += s.vel.x * dt; s.pos.y += s.vel.y * dt; s.pos.z += s.vel.z * dt;
}
function run(r: Rig, seconds: number, trigger = false, each?: () => void): void {
  for (let i = 0, n = Math.round(seconds / DT); i < n; i++) { each?.(); coast(r.ship); r.sim.step(r.ship, trigger, DT); }
}
const unprotect = (r: Rig): void => { r.sim.player.invulnUntil = 0; };
/** Events since `from` (an event count) as kinds. */
function kindsSince(r: Rig, from: number): DogEv[] {
  const ev = r.sim.events, out: DogEv[] = [];
  for (let n = Math.max(from, ev.total - ROOM.events); n < ev.total; n++) out.push(ev.kind[evSlot(n)]);
  return out;
}
const at = (ai: ScriptedAi, i: number, x: number, y: number, z: number): void => { ai.at[i * 3] = x; ai.at[i * 3 + 1] = y; ai.at[i * 3 + 2] = z; };
const vel = (ai: ScriptedAi, i: number, x: number, y: number, z: number): void => { ai.vel[i * 3] = x; ai.vel[i * 3 + 1] = y; ai.vel[i * 3 + 2] = z; };
const muzzle = (pos: Vec3, q: Quat, k: number): Vec3 => {
  const m = qRotate(v3(), q, v3(...CANNONS[k]));
  return v3(pos.x + m.x, pos.y + m.y, pos.z + m.z);
};

describe('sweptHit (no tunnelling)', () => {
  it('equals the answer found by fine sampling on 10,000 paths up to 1,500 u/s', () => {
    let s = 4242;
    const rnd = (): number => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296 * 2 - 1; };
    const SAMPLES = 2000;
    let hits = 0;
    for (let k = 0; k < 10000; k++) {
      const r = 5 + 10 * Math.abs(rnd()), sp = 1500 * Math.abs(rnd()) * DT;
      const ax = rnd() * 40, ay = rnd() * 40, az = rnd() * 40;
      const d = normS(v3(), v3(rnd(), rnd(), rnd()));
      const bx = ax + d.x * sp, by = ay + d.y * sp, bz = az + d.z * sp;
      const got = sweptHit(ax, ay, az, bx, by, bz, r);
      let first = -1;
      for (let i = 0; i <= SAMPLES; i++) {
        const t = i / SAMPLES, x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
        if (x * x + y * y + z * z <= r * r) { first = t; break; }
      }
      if (first < 0) expect(got, `path ${k}`).toBe(-1);
      else { hits++; expect(Math.abs(got - first), `path ${k}`).toBeLessThanOrEqual(1 / SAMPLES + 1e-9); }
    }
    expect(hits).toBeGreaterThan(100);
  });
});

describe('the guns', () => {
  it('starts the first bolt at its cannon: age >= 0 and never behind the muzzle at any alpha, while turning', () => {
    const r = rig();
    r.ship.vel.x = 40; r.ship.vel.z = -150;
    const view = newView(), spin = qAxisAngle(qIdentity(), v3(0.3, 1, 0.2), 1.5 * DT);
    for (let step = 0; step < 30; step++) {
      coast(r.ship);
      qMul(r.ship.q, r.ship.q, spin);
      r.sim.step(r.ship, true, DT);
      for (let a = 0; a <= 1.0001; a += 0.125) {
        r.sim.view(view, r.ship, a, r.sim.drawTime(a));
        for (let i = 0; i < view.boltCount; i++) {
          expect(view.boltAge[i]).toBeGreaterThanOrEqual(0);
          const k = view.boltOwner[i], m = muzzle(view.shipPos, view.shipQ, k), n = noseOf(v3(), view.shipQ);
          const ahead = (view.boltHead[i * 3] - m.x) * n.x + (view.boltHead[i * 3 + 1] - m.y) * n.y + (view.boltHead[i * 3 + 2] - m.z) * n.z;
          expect(ahead).toBeGreaterThanOrEqual(-1e-9);
        }
      }
      if (step === 0) {
        r.sim.view(view, r.ship, 0, r.sim.drawTime(0));
        expect(view.boltCount).toBe(2);
        for (let i = 0; i < 2; i++) {
          const m = muzzle(r.ship.prevPos, r.ship.prevQ, view.boltOwner[i]);
          expect(Math.abs(view.boltHead[i * 3] - m.x) + Math.abs(view.boltHead[i * 3 + 1] - m.y) + Math.abs(view.boltHead[i * 3 + 2] - m.z)).toBeLessThan(1e-9);
          expect(view.boltAge[i]).toBe(0);
        }
        expect([view.boltOwner[0], view.boltOwner[1]]).toEqual([0, 1]);
      }
    }
  });
  it('fires the diagonal pairs alternately, one pair every 0.14 s', () => {
    const r = rig();
    const pairs: [number, number][] = [];
    run(r, 3, true);
    const ev = r.sim.events;
    for (let n = 0; n < ev.total; n++) if (ev.kind[evSlot(n)] === DogEv.PlayerShot) pairs.push([ev.t[evSlot(n)], n]);
    // shots come two to a step
    expect(pairs.length % 2).toBe(0);
    const starts = pairs.filter((_, i) => i % 2 === 0).map(p => p[0]);
    expect(starts.length).toBe(Math.ceil(3 / 0.14));
    for (let i = 1; i < starts.length; i++) expect(Math.round((starts[i] - starts[i - 1]) / DT)).toBeOneOf([8, 9]);
    expect((starts[starts.length - 1] - starts[0]) / (starts.length - 1)).toBeCloseTo(0.14, 2);
    expect(r.sim.player.shots).toBe(pairs.length);
  });
  it('alternates cannons 0,1 then 2,3', () => {
    const r = rig();
    const owners: number[] = [];
    for (let i = 0; i < 40; i++) {
      coast(r.ship);
      const n0 = r.sim.bolts.count;
      r.sim.step(r.ship, true, DT);
      for (let k = n0; k < r.sim.bolts.count; k++) owners.push(r.sim.bolts.owner[k]);
    }
    expect(owners.slice(0, 8)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
  });
  it('with spread and assist off, a drifting ship\'s bolts pass within 0.5 of the convergence point', () => {
    const r = rig();
    r.ship.vel.x = 60; r.ship.vel.y = 25; r.ship.vel.z = -120; // sliding sideways and up
    const view = newView(), best = new Float64Array(ROOM.bolts).fill(Infinity);
    for (let step = 0; step < 90; step++) {
      coast(r.ship);
      r.sim.step(r.ship, step < 10, DT);
      for (let sub = 0; sub < 4; sub++) {
        const a = sub / 4;
        r.sim.view(view, r.ship, a, r.sim.drawTime(a));
        const n = noseOf(v3(), view.shipQ), C = view.aim.converge;
        for (let i = 0; i < view.boltCount; i++) {
          const born = r.sim.bolts.born[i];
          const dx = view.boltHead[i * 3] - (view.shipPos.x + n.x * C), dy = view.boltHead[i * 3 + 1] - (view.shipPos.y + n.y * C);
          const dz = view.boltHead[i * 3 + 2] - (view.shipPos.z + n.z * C);
          const key = Math.round(born / DT) * 4 + r.sim.bolts.owner[i];
          best[key % ROOM.bolts] = Math.min(best[key % ROOM.bolts], Math.sqrt(dx * dx + dy * dy + dz * dz));
        }
      }
    }
    expect(r.sim.aim.converge).toBe(DOG.convDefault);
    const seen = [...best].filter(Number.isFinite);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    // sampled four times a step, at 500 a second a bolt moves 2.1 between samples
    for (const d of seen) expect(d).toBeLessThan(0.5 + 500 * DT / 8);
  });
  it('the exact crossing: bolt and convergence point meet at C / 500 after firing, to 1e-6', () => {
    const r = rig();
    r.ship.vel.x = 60; r.ship.vel.y = 25; r.ship.vel.z = -120;
    coast(r.ship); r.sim.step(r.ship, true, DT);
    const b = r.sim.bolts, P = r.ship.prevPos, C = r.sim.aim.converge;
    for (let i = 0; i < 2; i++) {
      // in the frame moving with the ship the bolt goes straight from its muzzle at 500
      const m = muzzle(P, r.ship.prevQ, b.owner[i]);
      const cx = P.x, cy = P.y, cz = P.z - C;
      const t = Math.sqrt((cx - m.x) ** 2 + (cy - m.y) ** 2 + (cz - m.z) ** 2) / DOG.boltSpeed;
      const hx = b.origin[i * 3] + b.vel[i * 3] * t - (cx + r.ship.vel.x * t);
      const hy = b.origin[i * 3 + 1] + b.vel[i * 3 + 1] * t - (cy + r.ship.vel.y * t);
      const hz = b.origin[i * 3 + 2] + b.vel[i * 3 + 2] * t - (cz + r.ship.vel.z * t);
      expect(Math.sqrt(hx * hx + hy * hy + hz * hz)).toBeLessThan(1e-6);
    }
  });
});

describe('convergence', () => {
  it('clamps C to 30..700 and moves it at most 800 a second', () => {
    // the lead point is never beyond 500 * 1.4 = 700 from the ship, so 700 is reached only as a distance
    for (const [z, want] of [[-690, 690], [-25, 30], [-500, 500]] as const) {
      const r = rig(ai => { at(ai, 0, 0, 3, z); });
      let last = r.sim.aim.converge, most = 0;
      run(r, 1.5, false, () => { most = Math.max(most, Math.abs(r.sim.aim.converge - last)); last = r.sim.aim.converge; });
      expect(most).toBeLessThanOrEqual(DOG.convRate * DT + 1e-9);
      expect(r.sim.aim.converge).toBeCloseTo(want, 0);
    }
  });
  it('a tail target at 40 and at 60 is hit', () => {
    for (const d of [40, 60]) {
      const r = rig(ai => { at(ai, 0, 0, 0, -d); vel(ai, 0, 0, 0, -150); });
      r.ship.vel.z = -150;
      run(r, 1, true);
      expect(r.sim.player.hits, `at ${d}`).toBeGreaterThanOrEqual(8);
      expect(r.sim.aim.converge).toBeCloseTo(Math.max(DOG.convMin, d), 0);
    }
  });
});

/** Aims the nose at the lead point (or the target's middle) before each step, holding still in between. */
function gunner(r: Rig, middle = false): () => void {
  return () => {
    const a = r.sim.aim, e = r.sim.enemies[0];
    const p = middle || !a.hasLead ? e.pos : a.lead;
    const d = normS(v3(), v3(p.x - r.ship.pos.x, p.y - r.ship.pos.y, p.z - r.ship.pos.z));
    qLookS(r.ship.q, d, v3(0, 1, 0)); Object.assign(r.ship.prevQ, r.ship.q);
  };
}
function hitShare(d: number, middle: boolean, opts: Partial<DogOpts> = {}): number {
  const r = rig(ai => { at(ai, 0, -d * 0.4, 0, -d * 0.92); vel(ai, 0, 130, 10, 0); }, { spread: DOG.spread, ...opts });
  const aim = gunner(r, middle); // before each step; coast then makes it the pose the step fires from
  run(r, 0.6, false, aim);
  run(r, 1, true, aim);
  run(r, 1.6, false, aim);
  return r.sim.player.hits / r.sim.player.shots;
}

describe('lead', () => {
  it('aiming at the lead point hits a crossing target at 200, 400 and 600', () => {
    for (const d of [200, 400, 600]) expect(hitShare(d, false), `at ${d}`).toBeGreaterThanOrEqual(0.9);
  });
  it('aiming at the middle of a crossing target at 400 misses', () => {
    expect(hitShare(400, true)).toBeLessThanOrEqual(0.1);
  });
  it('gives the lead, range and closing speed of the target', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -400); vel(ai, 0, 100, 0, 50); });
    run(r, DT);
    const a = r.sim.aim, e = r.sim.enemies[0];
    expect(a.target).toBe(0);
    expect(a.hasLead).toBe(true);
    expect(a.range).toBeCloseTo(Math.hypot(e.pos.x - r.ship.pos.x, e.pos.y - r.ship.pos.y, e.pos.z - r.ship.pos.z), 9);
    expect(a.closing).toBeCloseTo(-((e.pos.x - r.ship.pos.x) * 100 + (e.pos.z - r.ship.pos.z) * 50) / a.range, 9);
    // the lead is where a bolt from the ship at 500 meets it
    const t = lenS(v3(a.lead.x - r.ship.pos.x, a.lead.y - r.ship.pos.y, a.lead.z - r.ship.pos.z)) / DOG.boltSpeed;
    expect(a.lead.x).toBeCloseTo(e.pos.x + 100 * t, 6); expect(a.lead.z).toBeCloseTo(e.pos.z + 50 * t, 6);
  });
  it('has no lead when the target outruns the bolts\' life', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -1400); vel(ai, 0, 0, 0, -400); });
    run(r, DT);
    expect(r.sim.aim.target).toBe(0); expect(r.sim.aim.hasLead).toBe(false);
  });
});

describe('aim assist', () => {
  function bend(offDeg: number): number {
    const r = rig(ai => { at(ai, 0, 0, 0, -300); }, { assist: true });
    // nose offDeg to the right of the target
    qLookS(r.ship.q, normS(v3(), v3(Math.tan(offDeg * DEG), 0, -1)), v3(0, 1, 0)); Object.assign(r.ship.prevQ, r.ship.q);
    run(r, 0.5);
    coast(r.ship); r.sim.step(r.ship, true, DT);
    const b = r.sim.bolts, P = r.ship.prevPos, n = noseOf(v3(), r.ship.prevQ), C = r.sim.aim.converge;
    let most = 0;
    for (let i = b.count - 2; i < b.count; i++) {
      const m = muzzle(P, r.ship.prevQ, b.owner[i]);
      const plain = normS(v3(), v3(P.x + n.x * C - m.x, P.y + n.y * C - m.y, P.z + n.z * C - m.z));
      most = Math.max(most, angleS(plain, v3(b.vel[i * 3], b.vel[i * 3 + 1], b.vel[i * 3 + 2])));
    }
    return most / DEG;
  }
  it('bends by at most 1.5 deg, fully inside 1.5 deg, less toward 4 deg, not beyond', () => {
    expect(bend(1)).toBeCloseTo(1, 1);
    expect(bend(2.5)).toBeLessThanOrEqual(1.5 + 1e-9);
    expect(bend(2.5)).toBeGreaterThan(0.5);
    expect(bend(3.8)).toBeLessThan(0.2);
    expect(bend(5)).toBeLessThan(1e-9);
  });
});

describe('the player\'s defence', () => {
  it('protects for 2 s, then shield first, then hull, with the 2D delays', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -200); ai.fire[0] = 1; ai.every = 0.12; });
    const p = r.sim.player;
    run(r, 1.99);
    expect([p.shield, p.hull]).toEqual([20, 100]);
    const kinds = kindsSince(r, 0);
    expect(kinds.includes(DogEv.EnemyShot)).toBe(true);
    expect(kinds.includes(DogEv.PlayerHit)).toBe(false);
    // hits of 8: 20 -> 12 -> 4 -> 0 and hull 96
    const seen: [number, number][] = [];
    for (let i = 0; i < 120 && seen.length < 4; i++) {
      run(r, DT);
      if (seen.length === 0 || seen[seen.length - 1][0] !== p.shield || seen[seen.length - 1][1] !== p.hull) seen.push([p.shield, p.hull]);
    }
    expect(seen).toEqual([[20, 100], [12, 100], [4, 100], [0, 96]]);
    expect(p.shieldHit).toBe(false);
    expect(p.hitFrom.z).toBeCloseTo(-1, 3); // toward the shooter, ahead
    // stop the fire: nothing for 3 s, then the shield at 8 a second; the hull after 5 s at 3.5
    r.ai.fire[0] = 0;
    run(r, 0.6); // bolts on the way still land
    const last = p.lastHitAt, shield = p.shield, hull = p.hull;
    while (r.sim.t < last + 3 - 1e-9) { run(r, DT); expect([p.shield, p.hull]).toEqual([shield, hull]); }
    run(r, 1);
    expect(p.shield).toBeCloseTo(Math.min(20, shield + 8 * (r.sim.t - last - 3)), 0);
    while (r.sim.t < last + 5 - 1e-9) { run(r, DT); expect(p.hull).toBe(hull); }
    run(r, 2);
    expect(p.hull).toBeCloseTo(hull + 3.5 * (r.sim.t - last - 5), 0);
  });
  it('ramming costs both ships 10, at most once a second per enemy', () => {
    const r = rig(ai => { at(ai, 0, 0, 3, -15); });
    unprotect(r);
    const p = r.sim.player, e = r.sim.enemies[0];
    run(r, DT);
    expect([p.shield, p.hull, e.hull]).toEqual([10, 100, 8]);
    run(r, 0.95);
    expect([p.shield, e.hull]).toEqual([10, 8]);
    run(r, 0.1);
    expect([p.shield, e.hull, e.state]).toEqual([0, 0, EState.Dead]);
    expect(kindsSince(r, 0).filter(k => k === DogEv.EnemyKill)).toHaveLength(1);
    expect(p.kills).toBe(1);
  });
  it('death stops damage and shooting', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -200); ai.fire[0] = 1; ai.every = 0.12; });
    run(r, 2.1);
    const p = r.sim.player;
    p.shield = 0; p.hull = 5;
    let n = 0;
    while (p.alive && n++ < 200) run(r, DT, true);
    expect(p.alive).toBe(false);
    expect(p.hull).toBe(0);
    const from = r.sim.events.total;
    expect(kindsSince(r, from - 10)).toContain(DogEv.PlayerDown);
    const shots = p.shots;
    run(r, 3, true);
    const after = kindsSince(r, from);
    expect(after.filter(k => k === DogEv.PlayerHit || k === DogEv.EnemyShot || k === DogEv.PlayerShot)).toEqual([]);
    expect([p.hull, p.shield, p.shots]).toEqual([0, 0, shots]);
  });
});

describe('restart and reset', () => {
  it('restart with bolts flying and an enemy mid-pass leaves nothing but a Restart event', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -300); vel(ai, 0, 0, 0, 200); ai.fire[0] = 1; }, { foes: 2 });
    r.ship.vel.z = -100;
    run(r, 2.5, true);
    expect(r.sim.bolts.count).toBeGreaterThan(0);
    const spawns = r.ai.firstSpawns;
    r.ai.fire[0] = 0;
    r.sim.cycleTarget();
    r.sim.restart(r.ship);
    expect(r.ship.pos).toEqual(HOME); expect(r.ship.prevPos).toEqual(HOME);
    const from = r.sim.events.total;
    r.sim.step(r.ship, false, DT); // the ship stays put this step
    expect(kindsSince(r, from)).toEqual([DogEv.Restart]);
    const p = r.sim.player;
    expect([p.hull, p.shield, p.alive, p.kills, p.shots, p.hits, p.hitFlash]).toEqual([100, 20, true, 0, 0, 0, 0]);
    expect(p.invulnUntil).toBeCloseTo(r.sim.t - DT + 2, 9);
    expect(r.sim.bolts.count).toBe(0);
    expect(r.ai.firstSpawns).toBe(spawns + 2);
    const view = newView();
    r.sim.view(view, r.ship, 1, r.sim.drawTime(1));
    expect(view.boltCount).toBe(0);
    expect(view.events.total).toBe(r.sim.events.total);
  });
  it('reset sets the clock back to 0 and appends a Restart; the event count never goes back', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -300); });
    run(r, 1, true);
    const total = r.sim.events.total;
    r.sim.reset(r.ship);
    expect(r.sim.t).toBe(0);
    expect(r.sim.events.total).toBe(total + 1);
    expect(r.sim.events.kind[evSlot(total)]).toBe(DogEv.Restart);
  });
});

describe('no living enemy', () => {
  it('target -1, no NaN, C back to 350, and firing still works', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -100); });
    run(r, 0.3);
    expect(r.sim.aim.target).toBe(0);
    r.sim.enemies[0].hull = 1;
    run(r, 0.5, true);
    expect(r.sim.enemies[0].state).toBe(EState.Dead);
    expect(r.sim.aim.target).toBe(-1);
    const shots = r.sim.player.shots;
    run(r, 1, true);
    expect(r.sim.player.shots).toBeGreaterThan(shots);
    expect(r.sim.aim.converge).toBe(DOG.convDefault);
    const view = newView();
    r.sim.view(view, r.ship, 0.5, r.sim.drawTime(0.5));
    const nums = [view.aim.range, view.aim.closing, view.aim.converge, view.aim.lead.x, view.aim.lead.y, view.aim.lead.z,
      view.shipPos.x, view.shipQ.w, ...view.boltHead.subarray(0, view.boltCount * 3)];
    for (const x of nums) expect(Number.isFinite(x)).toBe(true);
    expect(view.aim.hasLead).toBe(false);
    // and it comes back after 4 s
    run(r, 3);
    expect(r.sim.enemies[0].state).toBe(EState.Setup);
    expect(r.sim.enemies[0].hull).toBe(DOG.enemyHull);
    expect(kindsSince(r, 0)).toContain(DogEv.EnemySpawn);
  });
});

describe('full pools', () => {
  it('drop the oldest bolts and events, quietly', () => {
    const r = rig(ai => {
      for (let i = 0; i < 8; i++) { at(ai, i, (i - 4) * 30, 0, -900); ai.fire[i] = 1; }
      ai.every = 0;
    }, { foes: 8 });
    r.sim.player.invulnUntil = 1e9;
    let most = 0, oldest = -1;
    run(r, 3, true, () => {
      const b = r.sim.bolts;
      most = Math.max(most, b.count);
      if (b.count > 0) { expect(b.born[0]).toBeGreaterThanOrEqual(oldest); oldest = b.born[0]; }
      for (let i = 1; i < b.count; i++) expect(b.born[i]).toBeGreaterThanOrEqual(b.born[i - 1]);
    });
    expect(most).toBe(ROOM.bolts);
    expect(r.sim.events.total).toBeGreaterThan(ROOM.events * 2);
    const last = evSlot(r.sim.events.total - 1);
    expect(r.sim.events.t[last]).toBeCloseTo(r.sim.t - DT, 9);
  });
});

describe('rocks', () => {
  it('are the same per cell every time, repeat with the period, and are sparse', () => {
    const p = v3(), q = v3(), P = DOG.rockPeriod;
    let found = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 10; j++) {
      const a = rockOfCell(i, j, 3, 9, p), b = rockOfCell(i, j, 3, 9, q);
      expect(a).toBe(b);
      if (a > 0) expect(p).toEqual(q);
      const c = rockOfCell(i + P, j - P, 3 + 2 * P, 9, q);
      expect(c).toBe(a);
      if (a > 0) {
        found++;
        expect(q.x - p.x).toBeCloseTo(P * DOG.rockCell, 6); expect(q.y - p.y).toBeCloseTo(-P * DOG.rockCell, 6);
        expect(a).toBeGreaterThanOrEqual(DOG.rockMin); expect(a).toBeLessThanOrEqual(DOG.rockMax);
      }
    }
    expect(found / 400).toBeGreaterThan(0.15); expect(found / 400).toBeLessThan(0.28);
  });
  it('about 24 within 600; size 0 at 900, full inside 800', () => {
    expect([rockGrowth(900), rockGrowth(950), rockGrowth(800), rockGrowth(300), rockGrowth(850)]).toEqual([0, 0, 1, 1, 0.5]);
    const out = newRocks(), c = v3();
    let near = 0;
    for (let k = 0; k < 20; k++) {
      c.x = k * 3517; c.y = 40000 + k * 911; c.z = -k * 2203;
      fillRocks(out, c, 9, null, planet);
      for (let i = 0; i < out.count; i++) {
        const d = Math.sqrt((out.pos[i * 3] - c.x) ** 2 + (out.pos[i * 3 + 1] - c.y) ** 2 + (out.pos[i * 3 + 2] - c.z) ** 2);
        expect(d).toBeLessThan(900);
        const full = rockOfCell(Math.floor(out.pos[i * 3] / DOG.rockCell), Math.floor(out.pos[i * 3 + 1] / DOG.rockCell), Math.floor(out.pos[i * 3 + 2] / DOG.rockCell), 9, v3());
        expect(out.r[i]).toBeCloseTo(full * rockGrowth(d), 4);
        if (d < 600) near++;
      }
      expect(out.count).toBeLessThanOrEqual(ROOM.rocks);
    }
    expect(near / 20).toBeGreaterThan(16); expect(near / 20).toBeLessThan(34);
  });
  it('a RockCache gives what fillRocks gives, along a path through many cells', () => {
    const cache = new RockCache(9, HOME, planet), a = newRocks(), b = newRocks(), c = v3();
    for (let k = 0; k < 300; k++) {
      c.x = HOME.x + k * 13.7; c.y = HOME.y - k * 5.1; c.z = HOME.z - k * 21.3;
      cache.fill(a, c); fillRocks(b, c, 9, HOME, planet);
      expect(a.count).toBe(b.count);
      expect([...a.pos.subarray(0, a.count * 3), ...a.r.subarray(0, a.count), ...a.kind.subarray(0, a.count), ...a.q.subarray(0, a.count * 4)])
        .toEqual([...b.pos.subarray(0, b.count * 3), ...b.r.subarray(0, b.count), ...b.kind.subarray(0, b.count), ...b.q.subarray(0, b.count * 4)]);
    }
  });
  it('none near the start or in the planet\'s air', () => {
    const out = newRocks();
    fillRocks(out, HOME, 9, HOME, planet);
    for (let i = 0; i < out.count; i++) {
      const d = Math.sqrt((out.pos[i * 3] - HOME.x) ** 2 + (out.pos[i * 3 + 1] - HOME.y) ** 2 + (out.pos[i * 3 + 2] - HOME.z) ** 2);
      expect(d).toBeGreaterThanOrEqual(DOG.rockClear);
    }
    const low = v3(0, planet.radius + 100, 0);
    fillRocks(out, low, 9, null, planet);
    for (let i = 0; i < out.count; i++) {
      const d = Math.sqrt(out.pos[i * 3] ** 2 + out.pos[i * 3 + 1] ** 2 + out.pos[i * 3 + 2] ** 2);
      expect(d).toBeGreaterThan(planet.radius + planet.atmo);
    }
  });
  /** A rock some way from HOME, and the ship placed `back` from it heading straight in. */
  function rockRig(speed: number, largest = false): { r: Rig; centre: Vec3; radius: number } {
    const r = rig(() => {}, { rocks: true });
    unprotect(r);
    const out = newRocks();
    fillRocks(out, v3(HOME.x + 3000, HOME.y, HOME.z), 7, null, planet);
    let k = 0;
    for (let i = 1; i < out.count; i++) if (largest ? out.r[i] > out.r[k] : out.r[i] < out.r[k]) k = i; // smallest: hardest to hit
    const centre = v3(out.pos[k * 3], out.pos[k * 3 + 1], out.pos[k * 3 + 2]), radius = out.r[k];
    const s = r.ship;
    s.pos.x = centre.x; s.pos.y = centre.y; s.pos.z = centre.z + radius + 5 + 3 * speed * DT + 1;
    Object.assign(s.prevPos, s.pos);
    s.vel.x = 0; s.vel.y = 0; s.vel.z = -speed;
    return { r, centre, radius };
  }
  for (const speed of [238, 2000]) it(`stop and bounce the ship, swept, at ${speed} a second`, () => {
    const { r, centre, radius } = rockRig(speed);
    let bounced = false;
    for (let i = 0; i < 10; i++) {
      coast(r.ship); r.sim.step(r.ship, false, DT);
      const d = Math.sqrt((r.ship.pos.x - centre.x) ** 2 + (r.ship.pos.y - centre.y) ** 2 + (r.ship.pos.z - centre.z) ** 2);
      expect(d).toBeGreaterThanOrEqual(radius + 5 - 1e-6);
      if (r.ship.vel.z > 0) bounced = true;
    }
    expect(bounced).toBe(true);
    expect(r.ship.vel.z).toBeCloseTo(speed * (DOG.rockBounce - 1), 3);
    expect(r.sim.player.shield).toBe(DOG.shield - DOG.rockChip);
  });
  it('stop bolts, with a RockHit at the rock', () => {
    const { r, centre, radius } = rockRig(0, true);
    r.ship.pos.z += 200; Object.assign(r.ship.prevPos, r.ship.pos);
    run(r, 1, true);
    const ev = r.sim.events;
    let rockHits = 0;
    for (let n = 0; n < ev.total; n++) {
      const s = evSlot(n);
      if (ev.kind[s] !== DogEv.RockHit) continue;
      rockHits++;
      const d = Math.sqrt((ev.pos[s * 3] - centre.x) ** 2 + (ev.pos[s * 3 + 1] - centre.y) ** 2 + (ev.pos[s * 3 + 2] - centre.z) ** 2);
      expect(d).toBeCloseTo(radius, 3);
    }
    expect(rockHits).toBeGreaterThan(0);
  });
});

describe('targets', () => {
  it('takes the smallest angle * 400 + distance, keeps it until another is 25% better, and cycles on T', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -500); at(ai, 1, 300 * Math.sin(30 * DEG), 0, -300 * Math.cos(30 * DEG)); }, { foes: 2 });
    run(r, DT);
    expect(r.sim.aim.target).toBe(0); // 500 against 509
    const place = (i: number, x: number, z: number): void => {
      const e = r.sim.enemies[i];
      e.pos.x = HOME.x + x; e.pos.z = HOME.z + z; Object.assign(e.prevPos, e.pos);
    };
    place(1, 0, -390); // 390: better, not 25% better
    run(r, DT);
    expect(r.sim.aim.target).toBe(0);
    place(1, 0, -370); // under 375
    run(r, DT);
    expect(r.sim.aim.target).toBe(1);
    r.sim.cycleTarget();
    expect(r.sim.aim.target).toBe(1); // applied at the next step
    run(r, DT);
    expect(r.sim.aim.target).toBe(0);
    run(r, 0.5);
    expect(r.sim.aim.target).toBe(0); // a chosen target stays
    r.sim.cycleTarget(); run(r, DT);
    expect(r.sim.aim.target).toBe(1);
    place(0, 0, -1600); place(1, 0, -1700); // both out of range
    run(r, DT);
    expect(r.sim.aim.target).toBe(-1);
  });
});

describe('determinism and the view', () => {
  function fight(seed: number): { sim: DogSim; ship: ShipState; shots: number } {
    const ai = scriptedTarget();
    for (let i = 0; i < 6; i++) { at(ai, i, (i - 3) * 120, (i % 2) * 60, -400 - i * 50); vel(ai, i, (i % 3 - 1) * 40, 0, 30); ai.fire[i] = i % 2; }
    ai.every = 0.3;
    const sim = new DogSim(planet, ai, seed, { foes: 6, assist: true });
    const ship = newShip();
    Object.assign(ship.pos, HOME); Object.assign(ship.prevPos, HOME);
    sim.reset(ship);
    const bot = pursuer(), input = blankInput(), view = newView();
    let shots = 0;   // P13a: `player.shots` restarts with each life, so the whole run is summed here
    for (let k = 0; k < 120 * 60; k++) {
      sim.view(view, ship, 1, sim.drawTime(1));
      const trigger = bot.act(view, input);
      stepShip(ship, input, planet, DT);
      sim.step(ship, trigger, DT);
      if (!sim.player.alive) { shots += sim.player.shots; sim.restart(ship); }
    }
    return { sim, ship, shots: shots + sim.player.shots };
  }
  it('same seed and inputs: identical arrays after 120 s', () => {
    const a = fight(3), b = fight(3);
    expect(a.sim.events.total).toBeGreaterThan(100);
    expect(a.shots).toBeGreaterThan(100);
    expect([...a.sim.bolts.origin]).toEqual([...b.sim.bolts.origin]);
    expect([...a.sim.bolts.vel]).toEqual([...b.sim.bolts.vel]);
    expect([...a.sim.events.pos]).toEqual([...b.sim.events.pos]);
    expect([...a.sim.events.kind]).toEqual([...b.sim.events.kind]);
    expect(a.sim.player).toEqual(b.sim.player);
    expect(a.ship).toEqual(b.ship);
    expect(a.sim.enemies).toEqual(b.sim.enemies);
    const c = fight(4);
    expect([...c.sim.events.pos]).not.toEqual([...a.sim.events.pos]);
  }, 60000);
  it('view() changes nothing and interpolates the enemies', () => {
    const r = rig(ai => { at(ai, 0, 0, 0, -300); vel(ai, 0, 120, 0, 0); });
    run(r, 0.5, true);
    const snap = JSON.stringify([r.sim.enemies, r.sim.player, r.sim.aim, [...r.sim.bolts.origin], r.sim.t]);
    const view = newView();
    r.sim.view(view, r.ship, 0.25, r.sim.drawTime(0.25));
    expect(JSON.stringify([r.sim.enemies, r.sim.player, r.sim.aim, [...r.sim.bolts.origin], r.sim.t])).toBe(snap);
    const e = r.sim.enemies[0];
    expect(view.enemies[0].pos.x).toBeCloseTo(e.prevPos.x + (e.pos.x - e.prevPos.x) * 0.25, 9);
    expect(view.enemies[0]).not.toBe(e);
    expect(view.foes).toBe(1);
    expect(view.time).toBeCloseTo(r.sim.t - 0.75 * DT, 12);
  });
});

const env = (globalThis as unknown as { process?: { env: Record<string, string | undefined>; memoryUsage(): { heapUsed: number } } }).process;
describe.skipIf(!env?.env.DOG_PERF)('perf', () => {
  it('no heap growth over 10,000 steps, and a step costs well under 2 ms', () => {
    const ai = scriptedTarget();
    for (let i = 0; i < 6; i++) { at(ai, i, (i - 3) * 120, 0, -400); vel(ai, i, 30, 0, 20); ai.fire[i] = 1; }
    ai.every = 0.12;
    const sim = new DogSim(planet, ai, 1, { foes: 6, assist: true });
    const ship = newShip();
    Object.assign(ship.pos, HOME); Object.assign(ship.prevPos, HOME);
    sim.reset(ship); sim.player.invulnUntil = 1e9;
    const bot = pursuer(), input = blankInput(), view = newView();
    const loop = (n: number): void => {
      for (let k = 0; k < n; k++) {
        sim.view(view, ship, 1, sim.drawTime(1));
        const trigger = bot.act(view, input);
        stepShip(ship, input, planet, DT);
        sim.step(ship, trigger, DT);
      }
    };
    loop(20000); // warm up
    const gc = (globalThis as { gc?: () => void }).gc;
    gc?.(); gc?.();
    const before = env!.memoryUsage().heapUsed, t0 = performance.now();
    loop(10000);
    const ms = (performance.now() - t0) / 10000, young = env!.memoryUsage().heapUsed - before;
    gc?.(); gc?.();
    const kept = env!.memoryUsage().heapUsed - before;
    console.log(`dogSim: ${ms.toFixed(4)} ms a step (with view, bot and stepShip); over 10,000 steps the heap kept ` +
      `${(kept / 1024).toFixed(0)} KB, ${(young / 1024).toFixed(0)} KB before collection; gc ${gc ? 'forced' : 'not available'}`);
    expect(ms).toBeLessThan(0.5);
    expect(kept).toBeLessThan(gc ? 256 * 1024 : 4 * 1024 * 1024);
  });
});

describe('K2: a held trigger fires on (owner)', () => {
  it('fires a pair every pairEvery for 20 s held, no pause, no lockout', () => {
    const r = rig();
    const before = r.sim.player.shots;
    run(r, 20, true);
    const pairs = r.sim.player.shots - before;
    expect(pairs).toBeGreaterThanOrEqual(Math.floor(20 / DOG.pairEvery) - 2);
  });
});
