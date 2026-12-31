import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { BOTS, blankInput, scriptedTarget } from './dogBots';
import { createAi } from './dogAi';
import { paintDust } from './dogDust';
import { DogFx } from './dogFx';
import { placeDogStart } from './dogStart';
import { CellCanvas, Pri, Projector, Role } from './dogCells';
import { DOG } from './dogConfig';
import { HUD, arrowCell, crossCell, newHudState, paintHud } from './dogHud';
import { newMarkState, paintMarks } from './dogMarks';
import { DEG } from './dogMath';
import { DogSim } from './dogSim';
import { DogEv, type DogView, EState, ROOM, evSlot, newView } from './dogTypes';
import { newShip, stepShip } from './flight';
import { type Quat, type Vec3, qRotate, v3 } from './math';
import { makePlanet } from './planet';

const planet = makePlanet(1);
const COLS = 240, ROWS = 67, TAN = DOG.screenTanY;
const P = () => ({ x: 0, y: 0, depth: 0 });

function chase(proj: Projector, pos: Vec3, q: Quat, cols = COLS, rows = ROWS): Projector {
  const off = qRotate(v3(), q, v3(0, 10, 40));
  proj.set(v3(pos.x + off.x, pos.y + off.y, pos.z + off.z), q, cols, rows, TAN);
  return proj;
}
function handView(): DogView {
  const v = newView();
  v.foes = 0; v.player.hull = DOG.hull; v.player.shield = DOG.shield; v.aim.converge = 350; v.time = 10;
  return v;
}
function placeEnemy(v: DogView, i: number, pos: Vec3): void {
  v.foes = Math.max(v.foes, i + 1);
  const e = v.enemies[i];
  e.state = EState.Setup; e.hull = 18; e.charge = 0;
  Object.assign(e.pos, pos); Object.assign(e.prevPos, pos);
}
function addEvent(v: DogView, kind: DogEv, t: number, who: number): void {
  const s = evSlot(v.events.total++);
  v.events.kind[s] = kind; v.events.t[s] = t; v.events.who[s] = who;
}
/** The glyphs of a row from col a to b, nulls as spaces. */
function rowText(c: CellCanvas, row: number, a: number, b: number): string {
  let s = '';
  for (let x = a; x <= b; x++) s += c.at(x, row)?.glyph ?? ' ';
  return s;
}
function paint(v: DogView, proj: Projector, st = newHudState(), cols = COLS, rows = ROWS, mode: 'min' | 'full' = 'min'): CellCanvas {
  const c = new CellCanvas();
  c.begin(cols, rows); paintHud(c, proj, v, st, mode);
  return c;
}

describe('aim cross and lead', () => {
  it('the cross has an empty centre and arms 2 columns and 1 row out; a bolt head there shows', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    expect(crossCell(proj, v, p)).toBe(true);
    // a bolt head right on the convergence point
    v.boltCount = 1; v.boltHead.set([0, 0, -350]); v.boltVel.set([0, 0, -500]); v.boltAge[0] = 0.5; v.boltMine[0] = 1;
    const c = new CellCanvas(); c.begin(COLS, ROWS);
    paintMarks(c, proj, v, newMarkState()); paintHud(c, proj, v, newHudState(), 'min');
    expect(c.at(p.x, p.y)?.glyph).toBe('●');
    expect(c.at(p.x - 1, p.y)?.role ?? Role.None).not.toBe(Role.Hud);
    expect(c.at(p.x + 1, p.y)?.role ?? Role.None).not.toBe(Role.Hud);
    expect(c.at(p.x - 2, p.y)?.glyph).toBe('─'); expect(c.at(p.x + 2, p.y)?.glyph).toBe('─');
    expect(c.at(p.x, p.y + 1)?.glyph).toBe('│'); expect(c.at(p.x, p.y - 1)?.glyph).toBe('│');
    const empty = paint(handView(), proj);
    expect(empty.at(p.x, p.y)).toBeNull();
  });

  it('the lead diamond is never replaced by the cross; solid when on target and in range', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P(), q = P();
    crossCell(proj, v, p);
    placeEnemy(v, 0, v3(0, 0, -400));
    v.aim.target = 0; v.aim.hasLead = true; v.aim.range = 400;
    // a lead point on the cross's right arm
    for (let x = 0; x < 40; x += 0.05) {
      v.aim.lead.x = x; v.aim.lead.z = -350;
      proj.project(v.aim.lead, q);
      if (Math.floor(q.x) === p.x + 2 && Math.floor(q.y) === p.y) break;
    }
    expect(Math.floor(q.x)).toBe(p.x + 2);
    let c = paint(v, proj);
    expect(c.at(q.x, q.y)?.glyph).toBe('◇'); // two cells off: not solid
    v.aim.lead.x = 0.1; c = paint(v, proj);
    proj.project(v.aim.lead, q);
    expect(c.at(q.x, q.y)?.glyph).toBe('◆');
    v.aim.range = 700; c = paint(v, proj);
    expect(c.at(q.x, q.y)?.glyph).toBe('◇');
  });
});

describe('brackets and the target box', () => {
  it('every enemy on screen gets corner brackets at least 7 by 3', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), p = P();
    const at = [v3(-100, 20, -900), v3(80, -10, -1400), v3(30, 0, -120), v3(-200, 40, -600)];
    at.forEach((a, i) => placeEnemy(v, i, a));
    const c = paint(v, proj);
    for (const a of at) {
      proj.project(a, p);
      const cx = Math.floor(p.x), cy = Math.floor(p.y);
      let left = -1, up = -1;
      for (let d = 3; d < 90 && left < 0; d++) for (let u = 1; u <= d && left < 0; u++) {
        if (c.at(cx - (d - u), cy + u)?.glyph === '┌') { left = d - u; up = u; }
      }
      expect(left).toBeGreaterThan(0);
      let right = 0, down = 0;
      for (right = 0; right < 90 && c.at(cx + right, cy + up)?.glyph !== '┐'; right++);
      for (down = 0; down < 45 && c.at(cx - left, cy - down)?.glyph !== '└'; down++);
      expect(c.at(cx + right, cy - down)?.glyph).toBe('┘');
      expect(left + right + 1).toBeGreaterThanOrEqual(DOG.bracketCols);
      expect(up + down + 1).toBeGreaterThanOrEqual(DOG.bracketRows);
    }
    expect(c.count(Role.Hud)).toBeGreaterThanOrEqual(at.length * 4);
  });

  function runTarget(vz: number, z: number) {
    const ai = scriptedTarget();
    for (let i = 0; i < ROOM.enemies; i++) ai.at[i * 3 + 2] = 5000 + 100 * i;
    ai.at.set([40, 10, z]); ai.vel.set([20, 0, vz]);
    const sim = new DogSim(planet, ai, 3, { foes: 1, assist: false, spread: 0, rocks: false });
    const ship = newShip(); ship.pos.y = 20000; Object.assign(ship.prevPos, ship.pos); ship.vel.z = -120;
    sim.reset(ship);
    return { sim, ship };
  }
  for (const [name, vz, sign, z] of [['closing', 80, 1, -900], ['opening', -320, -1, -400]] as const) {
    it(`target readout: range within 1%, ${name} within 3 u/s with its sign, at most 4 changes a second`, () => {
      const r = runTarget(vz, z), v = newView(), proj = new Projector(), st = newHudState();
      const thrust = { mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
      let prev = NaN, checks = 0, changes = 0, lastChange = NaN, minGap = Infinity, last = '';
      for (let n = 0; n < 240; n++) {
        stepShip(r.ship, thrust, planet, DT); r.sim.step(r.ship, false, DT);
        r.sim.view(v, r.ship, 1, r.sim.drawTime(1));
        chase(proj, v.shipPos, v.shipQ);
        const c = paint(v, proj, st);
        const e = v.enemies[0];
        const range = Math.sqrt((e.pos.x - v.shipPos.x) ** 2 + (e.pos.y - v.shipPos.y) ** 2 + (e.pos.z - v.shipPos.z) ** 2);
        const closing = (prev - range) / DT; prev = range;
        if (v.aim.target !== 0 || n < 2) continue;
        if (st.shownAt === v.time) {
          expect(Math.abs(st.range - range) / range).toBeLessThan(0.01);
          expect(Math.abs(st.closing - closing)).toBeLessThan(3);
          expect(Math.sign(st.closing)).toBe(sign);
          checks++;
        }
        const now = `${st.range} ${st.closing}`;
        if (now !== last) {
          if (last !== '') {
            if (!Number.isNaN(lastChange)) { changes++; minGap = Math.min(minGap, v.time - lastChange); }
            lastChange = v.time;
          }
          last = now;
        }
        // the readout is on screen, as shown
        const p = P(); proj.project(e.pos, p);
        let found = false;
        for (let row = 0; row < ROWS && !found; row++) {
          if (rowText(c, row, Math.floor(p.x) - 12, Math.floor(p.x) + 12).includes(`${st.range} ${sign > 0 ? '▼' : '▲'}${Math.abs(st.closing)}`)) found = true;
        }
        expect(found).toBe(true);
      }
      expect(checks).toBeGreaterThanOrEqual(10);
      expect(minGap).toBeGreaterThanOrEqual(HUD.refresh - 1e-9);
      expect(changes).toBeLessThanOrEqual(4 * 4 + 1);
    });
  }

  it('with an interface grid (UI SIZE) the readout and the KILLS line are written in it, near the box, and not in the scene grid', () => {
    const r = runTarget(80, -900), v = newView(), proj = new Projector();
    const thrust = { mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
    let seen = 0;
    for (let n = 0; n < 120; n++) {
      stepShip(r.ship, thrust, planet, DT); r.sim.step(r.ship, false, DT);
      r.sim.view(v, r.ship, 1, r.sim.drawTime(1));
      chase(proj, v.shipPos, v.shipQ);
      const scene = new CellCanvas(), ui = new CellCanvas();
      scene.begin(COLS, ROWS); ui.begin(160, 45);
      paintHud(scene, proj, v, newHudState(), 'min', true, ui);
      const only = (c: CellCanvas, w: string): boolean => { for (let row = 0; row < c.rows; row++) if (rowText(c, row, 0, c.cols - 1).includes(w)) return true; return false; };
      expect(only(scene, 'KILLS')).toBe(false); expect(only(ui, 'KILLS')).toBe(true);
      if (v.aim.target !== 0) continue;
      const p = P(); proj.project(v.enemies[0].pos, p);
      // the range, in the interface grid, within a few of its cells of the box's place on the screen
      let near = false;
      for (let row = 0; row < ui.rows; row++) {
        const text = rowText(ui, row, 0, ui.cols - 1), at = text.search(/\d+ [▼▲]?\d+/);
        if (at >= 0 && /[▼▲]/.test(text) && Math.abs(at - p.x * 160 / COLS) < 14 && Math.abs(row - p.y * 45 / ROWS) < 8) near = true;
      }
      if (near) seen++;
      expect(only(scene, '▼')).toBe(false);
    }
    expect(seen).toBeGreaterThan(5);
  });

  it('no target: no box, no lead, no readout, no NaN', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ);
    placeEnemy(v, 0, v3(0, 0, -500));
    v.aim.target = -1; v.aim.hasLead = false; v.aim.range = NaN; v.aim.closing = NaN; v.aim.lead.x = NaN;
    const c = paint(v, proj), f = c.finish();
    for (let k = 0; k < (f.hideable + f.overShip + f.free) * 8; k++) expect(Number.isNaN(f.data[k])).toBe(false);
    let diamonds = 0, digitsNear = 0;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const g = c.at(x, y)?.glyph;
      if (g === '◇' || g === '◆') diamonds++;
      if (g && /[0-9]/.test(g) && y > 3 && y < ROWS - 3) digitsNear++;
    }
    expect(diamonds).toBe(0); expect(digitsNear).toBe(0);
    // a dead target is no target either
    v.aim.target = 0; v.aim.hasLead = true; v.aim.lead.x = 0; v.aim.lead.z = -500; v.aim.range = 500; v.enemies[0].state = EState.Dead;
    expect(paint(v, proj).count(Role.Hud)).toBe(paint(handView(), proj).count(Role.Hud));
  });
});

describe('off-screen arrows', () => {
  for (const [cols, rows] of [[80, 25], [240, 67]]) {
    it(`one per off-screen enemy, within 12 deg, also behind (${cols}x${rows})`, () => {
      const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ, cols, rows), tw = { x: 0, y: 0, behind: false };
      const dirs = [0, 50, 100, 150, 200, 250, 300, 340];
      dirs.forEach((a, i) => {
        // around the view axis, 60..170 deg off it: none on screen
        const off = (60 + i * 15) * DEG, r = 500;
        placeEnemy(v, i, v3(Math.sin(off) * Math.cos(a * DEG) * r, Math.sin(off) * Math.sin(a * DEG) * r + 10, 40 - Math.cos(off) * r));
      });
      v.aim.target = 2;
      const c = paint(v, proj, newHudState(), cols, rows);
      let arrows = 0;
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if ('▶◀▲▼'.includes(c.at(x, y)?.glyph ?? ' ')) arrows++;
      expect(arrows).toBe(dirs.length);
      const cell = { x: 0, y: 0 };
      let behind = 0;
      for (let i = 0; i < dirs.length; i++) {
        proj.toward(v.enemies[i].pos, tw);
        if (tw.behind) behind++;
        arrowCell(proj, tw.x, tw.y, cell);
        expect('▶◀▲▼').toContain(c.at(cell.x, cell.y)?.glyph);
        const ax = cell.x + 0.5 - cols / 2, ay = (cell.y + 0.5 - rows / 2) * 2;
        let d = Math.abs(Math.atan2(ay, ax) - Math.atan2(tw.y, tw.x));
        if (d > Math.PI) d = 2 * Math.PI - d;
        expect(d).toBeLessThan(12 * DEG);
      }
      expect(behind).toBeGreaterThan(2);
      // range only on the target's arrow (min); on every arrow with full
      const digits = (cc: CellCanvas): number => {
        let n = 0;
        for (let y = 3; y < rows - 2; y++) for (let x = 0; x < cols; x++) if (/[0-9]/.test(cc.at(x, y)?.glyph ?? ' ')) n++;
        return n;
      };
      expect(digits(c)).toBe(3);
      expect(digits(paint(v, proj, newHudState(), cols, rows, 'full'))).toBeGreaterThan(9);
    });
  }
});

describe('status', () => {
  it('bars, kills and time alive; the death text', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ);
    v.player.shield = DOG.shield / 2; v.player.hull = DOG.hull; v.player.kills = 3; v.player.aliveSince = 0; v.time = 42.7;
    const st = newHudState();
    let c = paint(v, proj, st);
    expect(rowText(c, 2, 1, 13)).toBe('SH █████░░░░░');
    expect(rowText(c, 1, 1, 13)).toBe('HL ██████████');
    expect(rowText(c, ROWS - 2, 1, 16)).toBe('KILLS 3  TIME 42');
    expect(rowText(c, Math.floor(ROWS / 2) + 3, 0, COLS - 1)).not.toContain('DESTROYED');
    v.player.alive = false; v.player.hull = 0; v.time = 50;
    c = paint(v, proj, st);
    expect(rowText(c, Math.floor(ROWS / 2) + 3, 0, COLS - 1).trim()).toBe(HUD.death);
    expect(rowText(c, ROWS - 2, 1, 16)).toBe('KILLS 3  TIME 42'); // frozen at death
    // the gaps between words are cells of their own (dark), so the world does not show through them
    for (let x = 1; x <= 16; x++) expect(c.at(x, ROWS - 2)?.role).toBe(Role.Hud);
    for (let x = 1; x <= 13; x++) expect(c.at(x, 1)?.role).toBe(Role.Hud);
    const d = Math.floor((COLS - HUD.death.length) / 2);
    for (let x = d; x < d + HUD.death.length; x++) expect(c.at(x, Math.floor(ROWS / 2) + 3)).not.toBeNull();
    expect(c.at(17, ROWS - 2)).toBeNull(); // and nothing beyond the text
    expect(rowText(c, 1, 1, 13)).toBe('HL ░░░░░░░░░░');
    const p = P(); crossCell(proj, v, p);
    expect(c.at(p.x - 2, p.y)).toBeNull(); // no cross while dead
  });

  it('hit marker (four slashes, the Voyage’s) for 0.15 s after a hit; Restart and time going back clear it', () => {
    const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), st = newHudState(), p = P();
    crossCell(proj, v, p);
    paint(v, proj, st);
    addEvent(v, DogEv.EnemyHit, 10, 0);
    v.time = 10.05;
    expect(paint(v, proj, st).at(p.x + 2, p.y + 1)?.glyph).toBe('╱');
    v.time = 10.2;
    expect(paint(v, proj, st).at(p.x + 2, p.y + 1)).toBeNull();
    addEvent(v, DogEv.EnemyKill, 10.2, 1); addEvent(v, DogEv.Restart, 10.2, -1);
    expect(paint(v, proj, st).at(p.x + 2, p.y + 1)).toBeNull();
    addEvent(v, DogEv.EnemyHit, 10.2, 1);
    expect(paint(v, proj, st).at(p.x - 2, p.y - 1)?.glyph).toBe('╱');
    v.time = 3; // time went back: nothing stale
    expect(paint(v, proj, st).at(p.x - 2, p.y - 1)).toBeNull();
    // lapped: many events at once do not throw and the newest counts
    v.time = 20;
    for (let k = 0; k < ROOM.events * 3; k++) addEvent(v, DogEv.EnemyHit, 19.99, 0);
    expect(paint(v, proj, st).at(p.x - 2, p.y + 1)?.glyph).toBe('╲');
  });

  it('stays in range at 80x25 and through resizes in a live fight', () => {
    const ai = scriptedTarget();
    ai.at.set([-60, 10, -300, 300, 0, -200, 0, 0, 200, -500, 0, 0]); ai.vel.set([30, 0, 50, -50, 0, 0, 0, 0, -50, 20, 0, 0]);
    ai.fire.set([1, 1, 0, 1]);
    const sim = new DogSim(planet, ai, 3, { foes: 4, assist: true, spread: DOG.spread, rocks: false });
    const ship = newShip(); ship.pos.y = 20000; Object.assign(ship.prevPos, ship.pos);
    sim.reset(ship);
    const v = newView(), proj = new Projector(), st = newHudState(), c = new CellCanvas();
    const inp = { mx: 0.4, my: 0.1, thrust: true, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
    for (let n = 0; n < 300; n++) {
      stepShip(ship, inp, planet, DT); sim.step(ship, n % 3 === 0, DT);
      sim.view(v, ship, 0.5, sim.drawTime(0.5));
      const [cols, rows] = n % 3 === 0 ? [80, 25] : n % 3 === 1 ? [300, 100] : [133, 41];
      chase(proj, v.shipPos, v.shipQ, cols, rows);
      c.begin(cols, rows); paintHud(c, proj, v, st, n % 2 ? 'full' : 'min');
      const f = c.finish();
      for (let k = 0; k < f.hideable + f.overShip + f.free; k++) {
        const x = f.data[k * 8], y = f.data[k * 8 + 1];
        expect(x >= 0 && x < cols && y >= 0 && y < rows).toBe(true);
      }
      expect(c.count(Role.Hud)).toBeGreaterThan(20);
    }
  });
});

describe('incoming fire (T13)', () => {
  const ARCS = '▲▼◀▶';
  /** Arc glyph cells round the cross (on the arc ellipse, not the arrows' one): their directions in square units. */
  function arcs(c: CellCanvas, proj: Projector, cx: number, cy: number): { x: number; y: number; g: string }[] {
    const out: { x: number; y: number; g: string }[] = [];
    const A = Math.min(HUD.arcCols, proj.cols / 2 - 4), B = Math.min(HUD.arcRows, proj.rows / 2 - 3);
    for (let y = 0; y < proj.rows; y++) for (let x = 0; x < proj.cols; x++) {
      const a = c.at(x, y);
      if (!a || !ARCS.includes(a.glyph)) continue;
      const q = Math.sqrt(((x - cx) / A) ** 2 + ((y - cy) / B) ** 2);
      if (q > 0.8 && q < 1.25) out.push({ x: x - cx, y: (y - cy) * 2, g: a.glyph });
    }
    return out;
  }
  /** Angle between two 2D directions, degrees. */
  const between = (ax: number, ay: number, bx: number, by: number): number =>
    Math.abs(((Math.atan2(ay, ax) - Math.atan2(by, bx)) / DEG + 540) % 360 - 180);

  it('R15: an arc toward each shooter within 2 frames of its shot, within 20 deg, also from behind', () => {
    const ai = scriptedTarget();
    // ahead right, left, above, behind (ship frame: x right, y up, z back)
    ai.at.set([120, 10, -300, -260, -20, -150, 30, 180, -250, 40, 20, 260]);
    ai.fire.set([1, 1, 1, 1]); ai.every = 0.5;
    const sim = new DogSim(planet, ai, 3, { foes: 4, assist: true, spread: DOG.spread, rocks: false });
    const ship = newShip(); ship.pos.y = 20000; Object.assign(ship.prevPos, ship.pos);
    sim.reset(ship);
    const v = newView(), proj = new Projector(), st = newHudState(), cross = P(), tp = P();
    const tw = { x: 0, y: 0, behind: false };
    const inp = { mx: 0.2, my: 0, thrust: true, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
    const pending = new Map<number, number>(); // shooter -> frame of its first unanswered shot
    let checked = 0, worst = 0, slowest = 0;
    for (let n = 0; n < 240; n++) {
      const total = sim.events.total;
      stepShip(ship, inp, planet, DT);
      sim.step(ship, false, DT);
      sim.view(v, ship, 1, sim.drawTime(1));
      chase(proj, v.shipPos, v.shipQ);
      const c = new CellCanvas(); c.begin(COLS, ROWS);
      paintHud(c, proj, v, st, 'min');
      for (let k = total; k < v.events.total; k++) {
        const s = evSlot(k);
        if (v.events.kind[s] === DogEv.EnemyShot && !pending.has(v.events.who[s])) pending.set(v.events.who[s], n);
      }
      if (!crossCell(proj, v, cross)) continue;
      const found = arcs(c, proj, cross.x, cross.y);
      for (const [i, from] of pending) {
        const p = v.enemies[i].pos;
        let dx: number, dy: number;
        if (proj.project(p, tp)) { dx = tp.x - (cross.x + 0.5); dy = (tp.y - (cross.y + 0.5)) * 2; }
        else { proj.toward(p, tw); dx = tw.x; dy = tw.y; }
        const hit = found.find(a => between(a.x, a.y, dx, dy) <= 20);
        if (hit) {
          worst = Math.max(worst, between(hit.x, hit.y, dx, dy)); slowest = Math.max(slowest, n - from);
          pending.delete(i); checked++;
        } else expect(n - from, `shooter ${i}`).toBeLessThan(2);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8);
    expect(slowest).toBeLessThanOrEqual(2);
    expect(worst).toBeLessThanOrEqual(20);
  });

  /** A hand view with enemy 0 at `at` and one EnemyShot from it at t with bolt direction `dir` (unit). */
  function shotView(at: Vec3, dir: Vec3, t: number): DogView {
    const v = handView();
    v.player.alive = true;
    placeEnemy(v, 0, at);
    const s = evSlot(v.events.total++);
    v.events.kind[s] = DogEv.EnemyShot; v.events.t[s] = t; v.events.who[s] = 0;
    v.events.pos.set([at.x, at.y, at.z], s * 3); v.events.vel.set([dir.x * 400, dir.y * 400, dir.z * 400], s * 3);
    return v;
  }
  const count = (c: CellCanvas, proj: Projector, v: DogView): number => {
    const p = P(); crossCell(proj, v, p); return arcs(c, proj, p.x, p.y).length;
  };

  it('only shots with you in the 10 deg cone; holds 1 s then goes; Restart and time going back clear it', () => {
    const at = v3(300, 0, -300), to = v3(-300, 0, 300), l = Math.sqrt(2) * 300;
    const aimed = v3(to.x / l, 0, to.z / l), wide = v3(Math.cos(60 * DEG) * aimed.x - Math.sin(60 * DEG) * aimed.z, 0, Math.sin(60 * DEG) * aimed.x + Math.cos(60 * DEG) * aimed.z);
    for (const [dir, expectArc] of [[aimed, 1], [wide, 0]] as const) {
      const v = shotView(at, dir, 10), proj = chase(new Projector(), v.shipPos, v.shipQ), st = newHudState();
      expect(count(paint(v, proj, st), proj, v)).toBe(expectArc);
    }
    const v = shotView(at, aimed, 10), proj = chase(new Projector(), v.shipPos, v.shipQ), st = newHudState();
    paint(v, proj, st);
    v.time = 10 + HUD.arcHold - 0.01;
    expect(count(paint(v, proj, st), proj, v)).toBe(1);
    v.time = 10 + HUD.arcHold + 0.02;
    expect(count(paint(v, proj, st), proj, v)).toBe(0);
    addEvent(v, DogEv.EnemyShot, v.time, 0); // a new shot, aimed
    const s = evSlot(v.events.total - 1);
    v.events.pos.set([at.x, at.y, at.z], s * 3); v.events.vel.set([aimed.x * 400, 0, aimed.z * 400], s * 3);
    expect(count(paint(v, proj, st), proj, v)).toBe(1);
    addEvent(v, DogEv.Restart, v.time, -1);
    expect(count(paint(v, proj, st), proj, v)).toBe(0);
    const w = shotView(at, aimed, 10), st2 = newHudState();
    paint(w, proj, st2);
    w.time = 9; // back
    expect(count(paint(w, proj, st2), proj, w)).toBe(0);
  });

  it('a bolt about to pass within 40 marks its shooter; one passing wide does not', () => {
    for (const [miss, expectArc] of [[20, 1], [90, 0]] as const) {
      const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), st = newHudState();
      v.player.alive = true;
      placeEnemy(v, 0, v3(-400, 0, -400));
      v.boltCount = 1; v.boltMine[0] = 0; v.boltOwner[0] = 0;
      v.boltHead.set([miss, 0, -200], 0); v.boltVel.set([0, 0, 400], 0);
      expect(count(paint(v, proj, st), proj, v)).toBe(expectArc);
    }
  });
});

describe('?hud=full extras (T13)', () => {
  it('hull pips on the target in full only, on the side away from the readout', () => {
    for (const mode of ['min', 'full'] as const) {
      const v = handView(), proj = chase(new Projector(), v.shipPos, v.shipQ), st = newHudState(), p = P();
      placeEnemy(v, 0, v3(0, 0, -300));
      v.enemies[0].hull = 9; v.aim.target = 0; v.aim.range = 340;
      const c = new CellCanvas(); c.begin(COLS, ROWS); paintHud(c, proj, v, st, mode);
      proj.project(v.enemies[0].pos, p);
      let pips = '';
      for (let y = 0; y < ROWS; y++) {
        const t = rowText(c, y, Math.floor(p.x) - 6, Math.floor(p.x) + 6).trim();
        if (/^[█░]+$/.test(t)) { pips = t; expect(y).toBeGreaterThan(p.y); }
      }
      expect(pips).toBe(mode === 'full' ? '███░░░' : '');
    }
  });
});

describe('crowding round the cross (T13)', () => {
  /** Flies the human hunter from the start of D 4.3 for `seconds` with the chase camera at 1920x1080's grid, painting
   *  every frame as the game does; per frame the cells taken in the 15x7 block round the cross, the cross's own four
   *  strokes and its hit marker not counted: all of them, and without explosion cells. */
  function crowding(seed: number, seconds: number): { all: number[]; noBlast: number[] } {
    const bot = BOTS.human(), ai = createAi(planet), sim = new DogSim(planet, ai, seed, { foes: DOG.foes, assist: true });
    const ship = newShip(), input = blankInput(), v = newView(), proj = new Projector(), c = new CellCanvas();
    const fx = new DogFx(seed), marks = newMarkState(), hud = newHudState(), cross = P();
    placeDogStart(ship, planet, v3(0.3, 0.2, 1));
    sim.reset(ship);
    const all: number[] = [], noBlast: number[] = [];
    let deadAt = -1;
    for (let n = 0, end = Math.round(seconds / DT); n < end; n++) {
      sim.view(v, ship, 1, sim.t);
      let trigger = bot.act(v, input);
      if (!sim.player.alive) { input.thrust = false; input.mx = 0; input.my = 0; trigger = false; }
      stepShip(ship, input, planet, DT);
      sim.step(ship, trigger, DT);
      if (!sim.player.alive) { if (deadAt < 0) deadAt = sim.t; else if (sim.t - deadAt > 1.5) { sim.restart(ship); deadAt = -1; } continue; }
      sim.view(v, ship, 1, sim.t);
      chase(proj, v.shipPos, v.shipQ);
      c.begin(COLS, ROWS);
      paintDust(c, proj, v); fx.paint(c, proj, v); paintMarks(c, proj, v, marks); paintHud(c, proj, v, hud, 'min');
      if (!crossCell(proj, v, cross)) continue;
      let a = 0, b = 0;
      for (let y = cross.y - 3; y <= cross.y + 3; y++) for (let x = cross.x - 7; x <= cross.x + 7; x++) {
        const cell = c.at(x, y);
        if (!cell) continue;
        const arm = cell.role === Role.Hud && ((y === cross.y && Math.abs(x - cross.x) === DOG.crossGapCols) || (x === cross.x && Math.abs(y - cross.y) === DOG.crossGapRows));
        const marker = cell.role === Role.Hit && cell.pri === Pri.Hud;   // the hit marker (boltLook.ts paintHitMarker) is the interface's
        if (arm || marker) continue;
        a++; if (cell.role === Role.Blast) b++;
      }
      all.push(a); noBlast.push(a - b);
    }
    return { all, noBlast };
  }
  const p95 = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * 0.95)]; };
  /** The plan's target, 12 cells (p95), is NOT MET and accepted for now (fix-2 ruling; the owner will judge): a kill's
   *  explosion fills the block for its 0.9 s, and each of your tracers keeps D 5's 3 cells there. What is asserted is
   *  a regression bound per seed: the p95 measured at fix 2 plus one cell, without explosion cells and in total.
   *  Measured (seeds 1..5): total 16, 23, 20, 23, 20; without explosions 14, 15, 14, 17, 14.
   *  P13a: the Wren's guns moved from the wing tips to the wing roots (x +-5), so the tracers start nearer the cross. Measured again: total 19, 23, 16, 22, 27;
   *  without explosions 15, 15, 14, 17, 16. Only seed 1 (total) and seed 5 (total, no-blast) needed a higher bound; the others keep theirs. */
  const BOUND: Record<number, { total: number; noBlast: number }> = {
    1: { total: 20, noBlast: 15 }, 2: { total: 24, noBlast: 16 }, 3: { total: 21, noBlast: 15 },
    4: { total: 24, noBlast: 18 }, 5: { total: 28, noBlast: 17 },
  };
  function check(seed: number, seconds: number): void {
    const r = crowding(seed, seconds), line = `seed ${seed}: crowding p95 ${p95(r.all)}, without explosions ${p95(r.noBlast)}`;
    console.log(line);
    expect(p95(r.noBlast), line).toBeLessThanOrEqual(BOUND[seed].noBlast);
    expect(p95(r.all), line).toBeLessThanOrEqual(BOUND[seed].total);
  }

  it('combat cells besides the cross in its 15x7 block, p95 (human hunter, seed 1, 60 s), within the measured bounds; the 12-cell target NOT MET (ruling: accepted pending the owner)',
    () => check(1, 60), 60000);
  it.skipIf(!(globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env.DOG_LONG)(
    'the same over seeds 2..5 (DOG_LONG)', () => { for (let seed = 2; seed <= 5; seed++) check(seed, 60); }, 300000);
});
