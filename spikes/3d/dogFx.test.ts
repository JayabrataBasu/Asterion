import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/sim';
import { scriptedTarget } from './dogBots';
import { CellCanvas, Projector, Role } from './dogCells';
import { DOG } from './dogConfig';
import { DUST, motePos, paintDust } from './dogDust';
import { FX, DogFx } from './dogFx';
import { newMarkState, paintMarks } from './dogMarks';
import { DogSim } from './dogSim';
import { DogEv, type DogView, EState, ROOM, evSlot, newView } from './dogTypes';
import { newShip } from './flight';
import { type Quat, type Vec3, qAxisAngle, qIdentity, qRotate, v3 } from './math';
import { RAIDER } from './meshes';
import { makePlanet } from './planet';

const planet = makePlanet(1);
const COLS = 240, ROWS = 67, TAN = DOG.screenTanY;
const P = () => ({ x: 0, y: 0, depth: 0 });

function chase(proj: Projector, pos: Vec3, q: Quat): Projector {
  const off = qRotate(v3(), q, v3(0, 10, 40));
  proj.set(v3(pos.x + off.x, pos.y + off.y, pos.z + off.z), q, COLS, ROWS, TAN);
  return proj;
}
function handView(): DogView { const v = newView(); v.foes = 0; v.time = 10; return v; }
function addEvent(v: DogView, kind: DogEv, t: number, who: number, pos = v3(), vel = v3()): void {
  const s = evSlot(v.events.total++);
  v.events.kind[s] = kind; v.events.t[s] = t; v.events.who[s] = who;
  v.events.pos.set([pos.x, pos.y, pos.z], s * 3); v.events.vel.set([vel.x, vel.y, vel.z], s * 3);
}
function placeEnemy(v: DogView, i: number, pos: Vec3, yaw = 0): void {
  v.foes = Math.max(v.foes, i + 1);
  const e = v.enemies[i];
  e.state = EState.Setup; e.hull = 18;
  Object.assign(e.pos, pos); Object.assign(e.prevPos, pos);
  qAxisAngle(e.q, v3(0, 1, 0), yaw); Object.assign(e.prevQ, e.q);
}
function paintFx(fx: DogFx, v: DogView, proj: Projector): CellCanvas {
  const c = new CellCanvas(); c.begin(COLS, ROWS); fx.paint(c, proj, v); return c;
}

describe('sparks and explosions', () => {
  it('a spark shows in the frame after a hit, at the impact', () => {
    const ai = scriptedTarget();
    for (let i = 0; i < ROOM.enemies; i++) ai.at[i * 3 + 2] = 5000;
    ai.at.set([0, 0, -150]);
    const sim = new DogSim(planet, ai, 3, { foes: 1, assist: false, spread: 0, rocks: false });
    const ship = newShip(); ship.pos.y = 20000; Object.assign(ship.prevPos, ship.pos);
    sim.reset(ship);
    const v = newView(), fx = new DogFx(1), proj = new Projector(), p = P();
    let seen = false;
    for (let n = 0; n < 120 && !seen; n++) {
      sim.view(v, ship, 1, sim.drawTime(1));
      const total = v.events.total;
      sim.step(ship, true, DT);
      sim.view(v, ship, 1, sim.drawTime(1));
      chase(proj, v.shipPos, v.shipQ);
      const c = paintFx(fx, v, proj);
      for (let k = total; k < v.events.total; k++) {
        const s = evSlot(k);
        if (v.events.kind[s] !== DogEv.EnemyHit) continue;
        proj.project(v3(v.events.pos[s * 3], v.events.pos[s * 3 + 1], v.events.pos[s * 3 + 2]), p);
        expect(c.at(p.x, p.y)).toMatchObject({ glyph: '✦', role: Role.Hit });
        expect(c.count(Role.Hit)).toBeGreaterThan(1);
        seen = true;
      }
    }
    expect(seen).toBe(true);
  });

  it('an explosion takes at least 20 cells and is gone by its lifetime', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ);
    for (const z of [-150, -500, -1200]) {
      const f = new DogFx(2);
      const w = handView(); addEvent(w, DogEv.EnemyKill, 10, 0, v3(20, 0, z), v3(100, 0, 0));
      for (const t of [10, 10.02, 10.3, 10.7, 10 + FX.blastLife - 0.02]) {
        w.time = t;
        expect(paintFx(f, w, proj).count(Role.Blast)).toBeGreaterThanOrEqual(20);
      }
      w.time = 10 + FX.blastLife + 0.001;
      expect(paintFx(f, w, proj).count(Role.Blast)).toBe(0);
      expect(f.effects).toBe(0);
    }
  });

  it('the player\'s death is an explosion at the ship, gone by its lifetime', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ);
    const f = new DogFx(2);
    addEvent(v, DogEv.PlayerDown, 10, -1, v3(0, 0, 0), v3(0, 0, -150));
    for (const t of [10, 10.02, 10.3, 10.7, 10 + FX.blastLife - 0.02]) {
      v.time = t;
      expect(paintFx(f, v, proj).count(Role.Blast)).toBeGreaterThanOrEqual(20);
    }
    v.time = 10 + FX.blastLife + 0.001;
    expect(paintFx(f, v, proj).count(Role.Blast)).toBe(0);
    expect(f.effects).toBe(0);
  });
});

describe('engine trails', () => {
  /** Enemy 0 on a circle of radius 150 round (0, 0, -400), nose along it, at `t`. */
  function circle(v: DogView, t: number): void {
    const a = t * 1.2, c = v3(0, 0, -400);
    placeEnemy(v, 0, v3(c.x + Math.cos(a) * 150, c.y, c.z + Math.sin(a) * 150));
    // flying toward increasing a: velocity (-sin, 0, cos); nose -Z turned by yaw
    const vx = -Math.sin(a), vz = Math.cos(a);
    qAxisAngle(v.enemies[0].q, v3(0, 1, 0), Math.atan2(-vx, -vz));
    v.time = t;
  }

  it('follow the flown path, and clear on death, respawn and Restart', () => {
    const v = handView(), fx = new DogFx(3), proj = chase(new Projector(), v.shipPos, v.shipQ);
    let c = new CellCanvas();
    for (let n = 0; n <= 90; n++) { circle(v, 10 + n * DT); c = paintFx(fx, v, proj); }
    expect(fx.trailLength(0)).toBeGreaterThan(40);
    expect(c.count(Role.Trail)).toBeGreaterThan(15);
    // every trail cell is on the engine's path of the last 0.8 s
    const path: { x: number; y: number }[] = [], p = P(), eng = v3();
    for (let t = v.time - DOG.enemyTrail - DT; t <= v.time; t += 0.002) {
      const w = handView(); circle(w, t);
      const e = w.enemies[0], o = qRotate(v3(), e.q, v3(...RAIDER.engine));
      eng.x = e.pos.x + o.x; eng.y = e.pos.y + o.y; eng.z = e.pos.z + o.z;
      proj.project(eng, p); path.push({ x: p.x, y: p.y });
    }
    let off = 0;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (c.at(x, y)?.role !== Role.Trail) continue;
      let best = Infinity;
      for (const q of path) best = Math.min(best, Math.max(Math.abs(q.x - (x + 0.5)), Math.abs(q.y - (y + 0.5))));
      if (best > 1.01) off++;
    }
    expect(off).toBe(0);
    // death
    v.enemies[0].state = EState.Dead;
    expect(paintFx(fx, v, proj).count(Role.Trail)).toBe(0);
    expect(fx.trailLength(0)).toBe(0);
    // respawn event, Restart
    for (const k of [DogEv.EnemySpawn, DogEv.Restart]) {
      for (let n = 1; n <= 30; n++) { circle(v, v.time + DT); paintFx(fx, v, proj); }
      expect(fx.trailLength(0)).toBeGreaterThan(10);
      addEvent(v, k, v.time, k === DogEv.Restart ? -1 : 0);
      circle(v, v.time + DT * 0.1);
      v.enemies[0].pos.x += 1000; // jumped away at respawn
      paintFx(fx, v, proj);
      expect(fx.trailLength(0)).toBe(1);
    }
  });

  it('never outrank the hull: the engine light keeps its cell', () => {
    const v = handView(), fx = new DogFx(3), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    for (let n = 0; n < 30; n++) { placeEnemy(v, 0, v3(-n * 2, 0, -200), Math.PI / 2); v.time = 10 + n * DT; paintFx(fx, v, proj); }
    const c = new CellCanvas(); c.begin(COLS, ROWS);
    paintMarks(c, proj, v, newMarkState()); fx.paint(c, proj, v);
    const e = v.enemies[0], o = qRotate(v3(), e.q, v3(...RAIDER.engine));
    proj.project(v3(e.pos.x + o.x, o.y, e.pos.z + o.z), p);
    expect(c.at(p.x, p.y)?.glyph).toBe('▪');
    expect(c.count(Role.Trail)).toBeGreaterThan(3);
  });

  it('time going back and lapped events are safe; deterministic by seed', () => {
    const run = (seed: number): Float32Array => {
      const v = handView(), fx = new DogFx(seed), proj = chase(new Projector(), v.shipPos, v.shipQ);
      let c = new CellCanvas();
      for (let n = 0; n < 40; n++) {
        placeEnemy(v, 0, v3(n * 3, 0, -300)); v.time = 10 + n * DT;
        if (n === 5) addEvent(v, DogEv.EnemyHit, v.time, 0, v3(n * 3, 0, -300), v3(0, 0, -500));
        if (n === 10) addEvent(v, DogEv.EnemyKill, v.time, 0, v3(n * 3, 0, -300), v3(50, 0, 0));
        c = paintFx(fx, v, proj);
      }
      const f = c.finish();
      return f.data.slice(0, (f.hideable + f.overShip + f.free) * 8);
    };
    expect(run(4)).toEqual(run(4));
    expect(run(4)).not.toEqual(run(5));

    const v = handView(), fx = new DogFx(1), proj = chase(new Projector(), v.shipPos, v.shipQ);
    placeEnemy(v, 0, v3(0, 0, -300));
    addEvent(v, DogEv.EnemyKill, 10, 0, v3(0, 0, -300));
    for (let n = 0; n < 10; n++) { v.time = 10 + n * DT; paintFx(fx, v, proj); }
    expect(fx.effects).toBe(1);
    v.time = 5; // back
    expect(paintFx(fx, v, proj).count(Role.Blast)).toBe(0);
    expect(fx.effects).toBe(0);
    v.time = 20;
    for (let k = 0; k < ROOM.events * 3; k++) addEvent(v, DogEv.EnemyHit, 19.99, 0, v3(0, 0, -300), v3(0, 0, -500));
    expect(() => paintFx(fx, v, proj)).not.toThrow();
    expect(fx.effects).toBe(FX.slots);
  });
});

describe('speed dust', () => {
  it('no mote within 8 of the camera; still: single cells; moving: streaks of at most 5', () => {
    const v = handView();
    const proj = new Projector(), m = v3();
    // the camera right on mote 0
    motePos(0, v.shipPos, m);
    proj.set(m, qIdentity(), COLS, ROWS, TAN);
    let expected = 0;
    const p = P(), q = v3();
    for (let i = 0; i < DOG.dustMotes; i++) {
      motePos(i, v.shipPos, q);
      const d = Math.sqrt((q.x - m.x) ** 2 + (q.y - m.y) ** 2 + (q.z - m.z) ** 2);
      const f = Math.max(Math.abs(q.x - v.shipPos.x), Math.abs(q.y - v.shipPos.y), Math.abs(q.z - v.shipPos.z)) / (DUST.cube / 2);
      if (d >= DUST.near && proj.project(q, p) && p.x >= 0 && p.x < COLS && p.y >= 0 && p.y < ROWS && f < 1) expected++;
    }
    let c = new CellCanvas(); c.begin(COLS, ROWS);
    expect(paintDust(c, proj, v)).toBe(expected);
    expect(expected).toBeGreaterThan(20);

    const camAt = chase(new Projector(), v.shipPos, v.shipQ);
    c = new CellCanvas(); c.begin(COLS, ROWS);
    const drawn = paintDust(c, camAt, v);
    expect(c.count(Role.Dust)).toBeLessThanOrEqual(drawn);
    v.shipVel.z = -230;
    c = new CellCanvas(); c.begin(COLS, ROWS);
    const moving = paintDust(c, camAt, v);
    expect(c.count(Role.Dust)).toBeGreaterThan(moving * 1.3);
    expect(c.count(Role.Dust)).toBeLessThanOrEqual(moving * DUST.maxCells);
  });

  it('motes are world-fixed and wrap round the ship', () => {
    const a = v3(), b = v3(), s = v3(0, 0, 0);
    motePos(7, s, a);
    s.x = 30; motePos(7, s, b);
    if (Math.abs(a.x - 30) < DUST.cube / 2 - 1) expect(b).toEqual(a);
    s.x = 5000; motePos(7, s, b);
    expect(Math.abs(b.x - 5000)).toBeLessThanOrEqual(DUST.cube / 2);
    expect(((b.x - a.x) % DUST.cube + DUST.cube) % DUST.cube).toBeCloseTo(0, 6);
  });
});
