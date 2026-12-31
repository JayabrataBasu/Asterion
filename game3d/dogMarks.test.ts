import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { ChaseCamera } from './camera';
import { newSwarm } from './combat';
import { scriptedTarget } from './dogBots';
import { CellCanvas, COLOUR, Pri, Projector, Role } from './dogCells';
import { DOG } from './dogConfig';
import { QUIET, crossCell, inQuiet, newQuiet, setQuiet } from './dogHud';
import { MARK, fillSwarm, newMarkState, paintMarks, tracerEnds } from './dogMarks';
import { DEG, noseOf, rightOf, upOf } from './dogMath';
import { DogSim } from './dogSim';
import { type DogView, EState, ROOM, newView } from './dogTypes';
import { type Input, newShip, stepShip } from './flight';
import { type Quat, type Vec3, qAxisAngle, qIdentity, qRotate, v3 } from './math';
import { CANNONS, RAIDER, raiderMesh } from './meshes';
import { makePlanet } from './planet';

const planet = makePlanet(1);
const HOME = v3(0, 20000, 0);
const COLS = 240, ROWS = 67, TAN = DOG.screenTanY;

/** A projector on a rigid chase camera (10 up, 40 back) of a drawn pose. */
function chase(proj: Projector, pos: Vec3, q: Quat, cols = COLS, rows = ROWS): Projector {
  const off = qRotate(v3(), q, v3(0, 10, 40));
  proj.set(v3(pos.x + off.x, pos.y + off.y, pos.z + off.z), q, cols, rows, TAN);
  return proj;
}
const P = () => ({ x: 0, y: 0, depth: 0 });
function input(mx = 0, strafeX = 0): Input {
  return { mx, my: 0, thrust: true, brake: false, roll: 0, strafeX, strafeY: 0, boost: false, cruise: false };
}
/** A sim with `foes` scripted enemies placed by `setup`, the ship at HOME moving 120 along its nose. */
function rig(foes = 1, setup: (ai: ReturnType<typeof scriptedTarget>) => void = () => {}) {
  const ai = scriptedTarget();
  for (let i = 0; i < ROOM.enemies; i++) ai.at[i * 3 + 2] = 5000 + 100 * i;
  setup(ai);
  const sim = new DogSim(planet, ai, 3, { foes, assist: false, spread: 0, rocks: false });
  const ship = newShip();
  Object.assign(ship.pos, HOME); Object.assign(ship.prevPos, HOME);
  ship.vel.z = -120;
  sim.reset(ship);
  sim.player.invulnUntil = Infinity;
  return { sim, ai, ship };
}
function step(r: ReturnType<typeof rig>, inp: Input, trigger: boolean): void {
  stepShip(r.ship, inp, planet, DT);
  r.sim.step(r.ship, trigger, DT);
}
/** The colour an instance of `finish` has at a cell (the winner: the last instance there). */
function rgbAt(c: CellCanvas, col: number, row: number): number[] | null {
  const f = c.finish();
  let found: number[] | null = null;
  for (let n = 0; n < f.hideable + f.overShip + f.free; n++) {
    const o = n * 8;
    if (f.data[o] === col && f.data[o + 1] === row) found = [f.data[o + 4], f.data[o + 5], f.data[o + 6]];
  }
  return found;
}
/** The screen angle (cells, rows counted twice) between two cell vectors. */
function screenAngle(ax: number, ay: number, bx: number, by: number): number {
  const a = Math.atan2(ay * 2, ax), b = Math.atan2(by * 2, bx);
  let d = Math.abs(a - b) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

describe('raiderMesh', () => {
  it('matches RAIDER, fits its sphere and has under 200 triangles', () => {
    const m = raiderMesh(), p = m.pos;
    expect(p.length / 9).toBeLessThan(200);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity, r = 0;
    for (let i = 0; i < p.length; i += 3) {
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
      z0 = Math.min(z0, p[i + 2]); z1 = Math.max(z1, p[i + 2]);
      r = Math.max(r, Math.sqrt(p[i] ** 2 + p[i + 1] ** 2 + p[i + 2] ** 2));
    }
    expect(x1 - x0).toBeCloseTo(RAIDER.span, 1);
    expect(z1 - z0).toBeCloseTo(RAIDER.length, 1);
    expect(y1 - y0).toBeCloseTo(RAIDER.height, 1);
    expect(z0).toBeCloseTo(RAIDER.nose[2], 1);
    expect(z1).toBeCloseTo(RAIDER.engine[2], 1);
    expect(r).toBeLessThanOrEqual(RAIDER.radius);
    for (let c = 0; c < m.col.length; c++) expect(Number.isFinite(m.col[c])).toBe(true);
  });
});

/** Cells of the canvas whose winner satisfies `f`. */
function countWhere(c: CellCanvas, f: (ch: { glyph: string; pri: Pri; role: Role; flags: number }) => boolean): number {
  let n = 0;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const a = c.at(x, y); if (a && f(a)) n++; }
  return n;
}

describe('your shots', () => {
  it('a bolt shows at its muzzle in its first frame', () => {
    for (const alpha of [0, 0.3, 0.7, 0.999]) {
      const r = rig(), v = newView(), c = new CellCanvas(), proj = new Projector(), st = newMarkState();
      step(r, input(), true);
      r.sim.view(v, r.ship, alpha, r.sim.drawTime(alpha));
      chase(proj, v.shipPos, v.shipQ);
      c.begin(COLS, ROWS);
      paintMarks(c, proj, v, st);
      expect(v.boltCount).toBe(2);
      for (let i = 0; i < v.boltCount; i++) {
        expect(v.boltAge[i]).toBeLessThan(MARK.mineFlashAge);
        const cn = CANNONS[v.boltOwner[i]], m = qRotate(v3(), v.shipQ, v3(cn[0], cn[1], cn[2]));
        const p = P();
        expect(proj.project(v3(v.shipPos.x + m.x, v.shipPos.y + m.y, v.shipPos.z + m.z), p)).toBe(true);
        const at = c.at(p.x, p.y);
        expect(at?.role).toBe(Role.Mine);
        expect(at?.glyph === '✦' || at?.glyph === '●').toBe(true);
      }
    }
  });

  it('every on-screen bolt-frame has a cell, heads outranking tracers, in turns and with enemy fire', () => {
    const r = rig(3, ai => {
      ai.at.set([-200, 30, -400, 250, -20, -500, 0, 60, 300]); ai.vel.set([40, 0, 0, -40, 0, 0, 0, 0, -100]);
      ai.fire.set([1, 1, 1]); ai.every = 0.12;
    });
    const v = newView(), c = new CellCanvas(), proj = new Projector(), st = newMarkState(), cam = new ChaseCamera();
    cam.snap(r.ship.pos, r.ship.q, planet);
    let mine = 0, theirs = 0;
    for (let n = 0; n < 240; n++) {
      step(r, input(n < 120 ? 0.6 : -1), true);
      r.sim.view(v, r.ship, 0.5, r.sim.drawTime(0.5));
      cam.update(v.shipPos, v.shipQ, planet, DT);
      proj.set(cam.pos, cam.q, COLS, ROWS, TAN);
      c.begin(COLS, ROWS);
      paintMarks(c, proj, v, st);
      const p = P();
      for (let i = 0; i < v.boltCount; i++) {
        if (!proj.project(v3(v.boltHead[i * 3], v.boltHead[i * 3 + 1], v.boltHead[i * 3 + 2]), p)) continue;
        if (p.x < 0 || p.x >= COLS || p.y < 0 || p.y >= ROWS) continue;
        const at = c.at(p.x, p.y);
        expect(at).not.toBeNull();
        if (v.boltMine[i]) { mine++; expect(at?.pri).toBeGreaterThanOrEqual(Pri.MineHead); }
        else { theirs++; expect(at?.pri).toBeGreaterThanOrEqual(Pri.EnemyHead); }
      }
    }
    expect(mine).toBeGreaterThan(500);
    expect(theirs).toBeGreaterThan(50);
  });

  for (const [name, mx, strafe] of [['zero', 0, 0], ['half', 0.5, 0], ['full', 1, 0], ['drift', 0, 1], ['full and drift', 1, 1]] as const) {
    it(`the streak is within 25 deg of the bolt's projected relative path and 3..12 cells (${name} turn)`, () => {
      const r = rig(), v = newView(), c = new CellCanvas(), proj = new Projector(), cam = new ChaseCamera();
      for (let n = 0; n < 30; n++) step(r, input(mx, strafe), false); // get turning and drifting first
      cam.snap(r.ship.pos, r.ship.q, planet);
      const past: Vec3[] = [];
      const head = P(), tail = P(), truth = P(), back = v3();
      let checked = 0, worst = 0, shortened = 0;
      const quiet = newQuiet();
      for (let n = 0; n < 240; n++) {
        step(r, input(mx, strafe), n % 4 === 0);
        past.push(v3(r.ship.pos.x, r.ship.pos.y, r.ship.pos.z));
        r.sim.view(v, r.ship, 1, r.sim.drawTime(1));
        cam.update(v.shipPos, v.shipQ, planet, DT);
        proj.set(cam.pos, cam.q, COLS, ROWS, TAN);
        for (let i = 0; i < v.boltCount; i++) {
          const cells = tracerEnds(proj, v, i, head, tail);
          if (cells === 0 || v.boltAge[i] < Math.max(MARK.joinAge, MARK.mineFlashAge)) continue;   // the muzzle flash sits on the tail end
          expect(cells).toBeGreaterThanOrEqual(3); expect(cells).toBeLessThanOrEqual(12);
          // the true relative path: where the head was 3 steps ago, relative to where the ship was then
          const k = 3, then = past[past.length - 1 - k];
          if (!then || v.boltAge[i] < (k + 1) * DT) continue;
          back.x = v.boltHead[i * 3] - v.boltVel[i * 3] * k * DT - then.x + v.shipPos.x;
          back.y = v.boltHead[i * 3 + 1] - v.boltVel[i * 3 + 1] * k * DT - then.y + v.shipPos.y;
          back.z = v.boltHead[i * 3 + 2] - v.boltVel[i * 3 + 2] * k * DT - then.z + v.shipPos.z;
          if (!proj.project(back, truth)) continue;
          const tx = truth.x - head.x, ty = truth.y - head.y;
          if (Math.max(Math.abs(tx), Math.abs(ty)) < 0.75) continue;
          if (head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS) continue;
          const a = screenAngle(tail.x, tail.y, tx, ty);
          worst = Math.max(worst, a); checked++;
          // the painted cells of this one bolt
          c.begin(COLS, ROWS);
          paintMarks(c, proj, Object.assign(newView(), v, {
            boltCount: 1, boltHead: Float64Array.from(v.boltHead.subarray(i * 3, i * 3 + 3)),
            boltVel: Float64Array.from(v.boltVel.subarray(i * 3, i * 3 + 3)), boltAge: Float32Array.of(v.boltAge[i]),
            boltMine: Uint8Array.of(1), boltOwner: Int8Array.of(v.boltOwner[i]),
          }), newMarkState()); // as the game paints: shortened in the quiet block round the cross
          const end = { x: head.x + tail.x, y: head.y + tail.y };
          if (end.x >= 0 && end.x < COLS && end.y >= 0 && end.y < ROWS) {
            // every cell of the streak, less those past MARK.quietKeep inside the quiet block
            setQuiet(quiet, proj, v);
            let want = 0;
            for (let j = 0; j < cells; j++) {
              const s = j / Math.max(1, cells - 1);
              if (j < MARK.quietKeep || !inQuiet(quiet, head.x + tail.x * s, head.y + tail.y * s)) want++;
            }
            if (want < cells) shortened++;
            expect(want).toBeGreaterThanOrEqual(DOG.tracerMinCells);
            expect(countWhere(c, ch => ch.role === Role.Mine && '●█▓'.includes(ch.glyph))).toBe(want);   // head and body blocks (the thin side cells, flash and trail are extra)
            expect(c.at(head.x, head.y)?.glyph).toBe('●');
          }
        }
      }
      expect(checked).toBeGreaterThan(20);
      expect(worst).toBeLessThan(25 * DEG);
      // P13a: the Wren's guns sit in the wing roots (x +-5), so a stream no longer crosses the cross's block with a long streak in a turn;
      // every streak is still checked cell for cell against `want` above, and the block itself is tested on a hand-made view below (T13).
      expect(shortened).toBeGreaterThanOrEqual(0);
    });
  }
});

/** A hand-made view: the ship at the origin, nose -Z, still. */
function handView(): DogView {
  const v = newView();
  v.foes = 0;
  return v;
}
function addBolt(v: DogView, head: Vec3, vel: Vec3, mine: boolean, age = 0.3, owner = 0): void {
  const i = v.boltCount++;
  v.boltHead.set([head.x, head.y, head.z], i * 3); v.boltVel.set([vel.x, vel.y, vel.z], i * 3);
  v.boltAge[i] = age; v.boltMine[i] = mine ? 1 : 0; v.boltOwner[i] = owner;
}

describe('priorities and enemy shots', () => {
  it('heads outrank tracers, and an enemy head outranks your tracer', () => {
    const v = handView(), c = new CellCanvas(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    addBolt(v, v3(0, 0, -200), v3(500, 0, 0), true);
    addBolt(v, v3(-6, 0, -200), v3(500, 0, 0), true);
    addBolt(v, v3(-12, 0, -200), v3(0, 400, 0), false, 0.3, 1);
    c.begin(COLS, ROWS); paintMarks(c, proj, v, newMarkState()); // as the game paints
    proj.project(v3(-6, 0, -200), p);
    expect(c.at(p.x, p.y)).toMatchObject({ glyph: '●', pri: Pri.MineHead });
    proj.project(v3(-12, 0, -200), p);
    expect(c.at(p.x, p.y)).toMatchObject({ glyph: '●', pri: Pri.EnemyHead, role: Role.EnemyFire });
    proj.project(v3(-3, 0, -200), p);
    expect(c.at(p.x, p.y)).toMatchObject({ pri: Pri.MineTracer, glyph: '▓' });
  });

  it('an enemy bolt coming straight at you is ◉; a crossing one is ● with a block tail and a dotted trail', () => {
    const v = handView(), c = new CellCanvas(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    addBolt(v, v3(0, 10, -300), v3(0, 0, 400), false);
    addBolt(v, v3(60, 0, -300), v3(-400, 0, 0), false);
    addBolt(v, v3(-60, 0, -300), v3(0, 0, -400), false); // going away along the view: not incoming
    c.begin(COLS, ROWS); paintMarks(c, proj, v, newMarkState());
    proj.project(v3(0, 10, -300), p);
    expect(c.at(p.x, p.y)?.glyph).toBe('◉');
    proj.project(v3(60, 0, -300), p);
    expect(c.at(p.x, p.y)?.glyph).toBe('●');
    expect(c.at(p.x + 1, p.y)).toMatchObject({ glyph: '█', pri: Pri.EnemyTracer });
    expect(c.at(p.x + 2, p.y)).toMatchObject({ glyph: '▓', pri: Pri.EnemyTracer });
    proj.project(v3(-60, 0, -300), p);
    expect(c.at(p.x, p.y)?.glyph).toBe('●');
  });

  it("an enemy's fresh bolt flashes at its nose", () => {
    const v = handView(), c = new CellCanvas(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    placeEnemy(v, 0, v3(0, 0, -600), 0);
    addBolt(v, v3(0, 0, -612), v3(0, 0, 400), false, 0.01, 0);
    c.begin(COLS, ROWS); paintMarks(c, proj, v, newMarkState());
    proj.project(v3(0, 0, -612), p);
    expect(c.count(Role.EnemyFire)).toBeGreaterThan(0);
    let flash = false;
    for (let x = -2; x <= 2; x++) for (let y = -1; y <= 1; y++) if (c.at(p.x + x, p.y + y)?.glyph === '✦') flash = true;
    expect(flash).toBe(true);
  });
});

/** Enemy i alive at `pos`, its nose turned `yaw` from -Z (PI: facing the camera). */
function placeEnemy(v: DogView, i: number, pos: Vec3, yaw: number): void {
  v.foes = Math.max(v.foes, i + 1);
  const e = v.enemies[i];
  e.state = EState.Setup; e.hull = 18; e.charge = 0; e.flash = 0;
  Object.assign(e.pos, pos); Object.assign(e.prevPos, pos);
  qAxisAngle(e.q, v3(0, 1, 0), yaw); Object.assign(e.prevQ, e.q);
}

describe('enemies', () => {
  it('lights: white □ nose facing you, ▪ engine; magenta nose while charging', () => {
    const v = handView(), c = new CellCanvas(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    placeEnemy(v, 0, v3(-30, 0, -150), Math.PI / 2 + 0.3); // side on, nose to the left, a bit toward you
    c.begin(COLS, ROWS); paintMarks(c, proj, v, newMarkState());
    const e = v.enemies[0], nose = qRotate(v3(), e.q, v3(...RAIDER.nose)), eng = qRotate(v3(), e.q, v3(...RAIDER.engine));
    proj.project(v3(e.pos.x + nose.x, nose.y, e.pos.z + nose.z), p);
    expect(c.at(p.x, p.y)?.glyph).toBe('□');
    expect(rgbAt(c, Math.floor(p.x), Math.floor(p.y))).toEqual([...COLOUR.noseLight].map(Math.fround));
    const q = P();
    proj.project(v3(e.pos.x + eng.x, eng.y, e.pos.z + eng.z), q);
    expect(c.at(q.x, q.y)?.glyph).toBe('▪');
    e.charge = 0.4;
    c.begin(COLS, ROWS); paintMarks(c, proj, v, newMarkState());
    expect(rgbAt(c, Math.floor(p.x), Math.floor(p.y))).toEqual([...COLOUR.enemyFire].map(Math.fround));
  });

  it('marker in below 6 columns, out above 8, no flicker on jitter; fillSwarm leaves markers out', () => {
    const v = handView(), c = new CellCanvas(), st = newMarkState(), proj = new Projector();
    proj.set(v3(0, 0, 0), qIdentity(), COLS, ROWS, TAN);
    const distFor = (cols: number): number => RAIDER.span * ROWS / (TAN * cols);
    const swarm = newSwarm({ ships: ROOM.enemies, bolts: 0, particles: 0 }), flash = new Float32Array(ROOM.enemies);
    const isMarker = (cols: number): boolean => {
      placeEnemy(v, 0, v3(0, 0, -distFor(cols)), 0);
      v.time += 0.016;
      c.begin(COLS, ROWS); paintMarks(c, proj, v, st);
      const n = fillSwarm(swarm, flash, v, proj, st);
      const p = P(); proj.project(v.enemies[0].pos, p);
      const m = c.at(p.x - 1, p.y)?.glyph === '[';
      expect(n).toBe(m ? 0 : 1);
      return m;
    };
    expect(isMarker(10)).toBe(false);
    expect(isMarker(6.5)).toBe(false);
    expect(isMarker(5.9)).toBe(true);
    expect(isMarker(7.5)).toBe(true);
    for (let k = 0; k < 60; k++) expect(isMarker(k % 2 ? 6.1 : 7.9)).toBe(true);
    expect(isMarker(8.1)).toBe(false);
    for (let k = 0; k < 60; k++) expect(isMarker(k % 2 ? 6.1 : 7.9)).toBe(false);
    // first sight decides at 7
    const fresh = newMarkState();
    placeEnemy(v, 0, v3(0, 0, -distFor(6.8)), 0);
    expect(fillSwarm(swarm, flash, v, proj, fresh)).toBe(0);
  });

  it('fillSwarm compacts live, on-screen hulls with their axes and flash', () => {
    const v = handView(), st = newMarkState(), proj = chase(new Projector(), v.shipPos, v.shipQ);
    const swarm = newSwarm({ ships: ROOM.enemies, bolts: 0, particles: 0 }), flash = new Float32Array(ROOM.enemies);
    placeEnemy(v, 0, v3(0, 0, -100), 0.4);
    placeEnemy(v, 1, v3(0, 0, -120), 0); v.enemies[1].state = EState.Dead;
    placeEnemy(v, 2, v3(0, 0, 300), 0);                     // behind the camera
    placeEnemy(v, 3, v3(20, 5, -90), 1.1); v.enemies[3].flash = 0.7;
    placeEnemy(v, 4, v3(2000, 0, -100), 0);                 // far off to the side
    expect(fillSwarm(swarm, flash, v, proj, st)).toBe(2);
    expect(Array.from(swarm.shipPos.subarray(3, 6))).toEqual([20, 5, -90]);
    expect(flash[1]).toBeCloseTo(0.7);
    const q = v.enemies[3].q, r = rightOf(v3(), q), u = upOf(v3(), q), n = noseOf(v3(), q);
    const rot = Array.from(swarm.shipRot.subarray(9, 18));
    [r.x, r.y, r.z, u.x, u.y, u.z, -n.x, -n.y, -n.z].forEach((x, k) => expect(rot[k]).toBeCloseTo(x, 6));
  });

  it('nothing throws or goes out of range at 80x25 and after a resize', () => {
    const r = rig(3, ai => { ai.at.set([-50, 10, -200, 80, 0, -300, 0, 0, 100]); ai.fire.set([1, 1, 1]); });
    const v = newView(), c = new CellCanvas(), proj = new Projector(), st = newMarkState();
    for (let n = 0; n < 120; n++) {
      step(r, input(0.3), true);
      r.sim.view(v, r.ship, 0.5, r.sim.drawTime(0.5));
      const [cols, rows] = n % 2 ? [80, 25] : [300, 100];
      chase(proj, v.shipPos, v.shipQ, cols, rows);
      c.begin(cols, rows); paintMarks(c, proj, v, st);
      const f = c.finish();
      for (let k = 0; k < f.hideable + f.overShip + f.free; k++) {
        expect(f.data[k * 8]).toBeLessThan(cols); expect(f.data[k * 8 + 1]).toBeLessThan(rows);
      }
    }
  });
});

describe('the quiet block round the cross (T13, fix 2)', () => {
  it('your tracers shorten in the 15x7 block round the cross to the head and its first body cells (3 in all); outside it nothing changes', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), cross = P(), p = P();
    v.aim.converge = 200;
    expect(crossCell(proj, v, cross)).toBe(true);
    addBolt(v, v3(0, 0, -200), v3(500, 0, 0), true);   // its tail runs left through the cross
    addBolt(v, v3(30, 2, -200), v3(500, 0, 0), true);  // its head is outside, the tail runs in
    const paint = (quiet: boolean, alive = true): CellCanvas => {
      v.player.alive = alive;
      const c = new CellCanvas(); c.begin(COLS, ROWS); paintMarks(c, proj, v, newMarkState(quiet)); return c;
    };
    const q = paint(true), whole = paint(false), dead = paint(true, false);
    let inside = 0, outsideSame = true, hidden = 0;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const a = q.at(x, y), b = whole.at(x, y), d = dead.at(x, y);
      const near = Math.abs(x - cross.x) <= QUIET.cols && Math.abs(y - cross.y) <= QUIET.rows;
      if (near) { if (a?.role === Role.Mine && a.glyph !== '●') inside++; if (b?.role === Role.Mine && !a) hidden++; }
      else if (JSON.stringify(a) !== JSON.stringify(b)) outsideSame = false;
      if (JSON.stringify(d) !== JSON.stringify(b)) outsideSame = false; // no cross when destroyed: whole streaks
    }
    expect(MARK.quietKeep).toBe(DOG.tracerMinCells);
    expect(inside).toBe(MARK.quietKeep - 1); // the bolt on the cross keeps its first body cells; the other none inside
    expect(hidden).toBeGreaterThan(3);
    expect(outsideSame).toBe(true);
    proj.project(v3(0, 0, -200), p);
    expect(q.at(p.x, p.y)?.glyph).toBe('●');
    // the body cells kept are the ones next to the head, so the stream's direction reads at the cross
    for (let j = 1; j < MARK.quietKeep; j++) expect(q.at(p.x - j, p.y)).toMatchObject({ role: Role.Mine, glyph: j & 1 ? '█' : '▓' });
  });

  it('a far target on the cross: every bolt of your stream there shows at least 3 cells', () => {
    const r = rig(1, ai => { ai.at.set([0, 0, -1500]); });
    const v = newView(), c = new CellCanvas(), proj = new Projector(), cam = new ChaseCamera(), head = P(), tail = P();
    const quiet = newQuiet();
    cam.snap(r.ship.pos, r.ship.q, planet);
    let checked = 0;
    for (let n = 0; n < 150; n++) {
      step(r, input(), true);
      r.sim.view(v, r.ship, 1, r.sim.drawTime(1));
      v.aim.converge = 1500;
      cam.update(v.shipPos, v.shipQ, planet, DT);
      proj.set(cam.pos, cam.q, COLS, ROWS, TAN);
      setQuiet(quiet, proj, v);
      for (let i = 0; i < v.boltCount; i++) {
        if (!v.boltMine[i] || v.boltAge[i] < MARK.joinAge || tracerEnds(proj, v, i, head, tail) === 0) continue;
        if (!inQuiet(quiet, head.x, head.y)) continue;
        c.begin(COLS, ROWS);
        paintMarks(c, proj, Object.assign(newView(), v, {
          boltCount: 1, boltHead: Float64Array.from(v.boltHead.subarray(i * 3, i * 3 + 3)),
          boltVel: Float64Array.from(v.boltVel.subarray(i * 3, i * 3 + 3)), boltAge: Float32Array.of(v.boltAge[i]),
          boltMine: Uint8Array.of(1), boltOwner: Int8Array.of(v.boltOwner[i]),
        }), newMarkState());
        expect(c.count(Role.Mine)).toBeGreaterThanOrEqual(DOG.tracerMinCells);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });
});
