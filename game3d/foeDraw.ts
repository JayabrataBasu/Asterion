/** The hostiles on screen (M6 I4). In the scene's cells (FoePainter, as the traffic's and the gun's painters): their
 *  bolts (magenta, a sniper's bigger), the station's and the allies' (green), mines (blinking red), the debris of kills,
 *  a sniper's charge glowing at its nose, engine dots, and a red speck for one too far for its mesh. In the interface's
 *  cells (FoeHud): a red bracket round every hostile in reach (never smaller than MIN_BRACKET, so a far one is found),
 *  green round an ally, its kind and distance when near or targeted; the red edge flash and the arrow toward where a hit
 *  came from; the kill feed (the last lines, fading). Nothing is made per frame. */
import { CRISP, type CellCanvas, COLOUR, DARK, NEVER_HIDDEN, Pri, type Projector, Role, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { FOE_CAP, type Foes, MINES, DEBRIS } from './foes';
import { FOE_SHAPES } from './foeShapes';
import { FOES, FoeKind, RELATION_RGB } from './foeTable';
import { SHIP_MIN_PX, foeBoost, shipBasis } from './props';
import { Role as ShipRole } from './traffic';

export const FOE_BUDGET = 1_400;
/** A bracket's least half width (cells) and the reach brackets are drawn within; names within NAME_REACH. */
export const MIN_BRACKET = 2, BRACKET_REACH = 25_000, NAME_REACH = 3_000;
const MAG: Rgb = COLOUR.enemyFire, MAG_HEAD: Rgb = [2.6, 0.6, 2.4], GREEN: Rgb = [0.5, 2.6, 0.9], GREEN_HEAD: Rgb = [1.2, 3.0, 1.4];
const MINE_RGB: Rgb = [3.0, 0.45, 0.3], SMOKE: Rgb = [0.5, 0.45, 0.42];
const RED = RELATION_RGB[1] as Rgb, ALLY = RELATION_RGB[2] as Rgb, DIM_RED: Rgb = [1.2, 0.22, 0.2];
const at = { x: 0, y: 0, depth: 0 }, tw = { x: 0, y: 0, behind: false };
const FLAGS = CRISP | NEVER_HIDDEN | DARK;

export class FoePainter extends HazardPainter {
  private readonly F = v3(); private readonly U = v3(); private readonly R = v3(); private readonly o = v3();
  private readonly t1 = v3(); private readonly t2 = v3();
  constructor() { super(); this.budget = FOE_BUDGET; }

  /** Paints `fs` (its `rel` set) for the camera `proj` holds, at clock `t`. */
  paintFoes(canvas: CellCanvas, proj: Projector, fs: Foes, t: number): void {
    this.c = canvas; this.p = proj; this.used = 0;
    this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    if (!fs.enabled) return;
    const org = fs.org, cam = proj.camPos, o = this.o;
    // bolts: a bright head and a tracer behind it
    for (let b = 0; b < fs.bc; b++) {
      const hx = fs.bx[b] - org.x, hy = fs.by[b] - org.y, hz = fs.bz[b] - org.z, mine = fs.bside[b] === 1, heavy = fs.bheavy[b] === 1;
      const L = heavy ? 0.06 : 0.035;
      this.line(hx - fs.bvx[b] * L, hy - fs.bvy[b] * L, hz - fs.bvz[b] * L, hx, hy, hz, heavy ? '═' : '─', '·', mine ? GREEN : MAG, 1.6, 0.4, Pri.EnemyTracer, Role.EnemyFire, CRISP, heavy);
      o.x = hx; o.y = hy; o.z = hz;
      if (proj.project(o, at)) this.put(at.x, at.y, heavy ? '◉' : '•', mine ? GREEN_HEAD : MAG_HEAD, heavy ? 3 : 2.2, at.depth, Pri.EnemyHead, Role.EnemyFire, CRISP);
    }
    // mines: a red light blinking faster as they age
    for (let m = 0; m < MINES; m++) {
      if (fs.mt[m] <= 0) continue;
      o.x = fs.mx[m] - org.x; o.y = fs.my[m] - org.y; o.z = fs.mz[m] - org.z;
      if (!proj.project(o, at)) continue;
      const on = Math.sin(t * (6 + (50 - fs.mt[m]) * 0.2)) > -0.2;
      this.put(at.x, at.y, '◆', MINE_RGB, on ? 2.6 : 0.9, at.depth, Pri.MineHead, Role.Mine, CRISP);
    }
    // debris: hot pieces cooling to smoke
    if (fs.debris > 0) for (let i = 0; i < DEBRIS; i++) {
      if (fs.dlife[i] <= 0) continue;
      o.x = fs.dx[i] - org.x; o.y = fs.dy[i] - org.y; o.z = fs.dz[i] - org.z;
      if (!proj.project(o, at)) continue;
      const life = fs.dlife[i], hot = life > 2.2 ? COLOUR.blast1 : life > 1.2 ? COLOUR.blast2 : SMOKE;
      this.put(at.x, at.y, life > 2.6 ? '▪' : life > 1.4 ? '•' : '·', hot, Math.min(2, 0.5 + life * 0.6), at.depth, Pri.Blast, Role.Blast, CRISP);
    }
    // the ships' lights: engines, a sniper's charge, a speck when too small for the mesh
    for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i]) continue;
      const c = fs.rel[i], k = fs.kind[i], d = FOES[k], dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
      const boost = foeBoost(fs, i, d.length, dist, this.rows, this.tanY), L = d.length * boost, px = L * this.rows / (Math.max(dist, 1) * 2 * this.tanY);
      const hostile = fs.side[i] === 0;
      if (px < SHIP_MIN_PX) {
        if (proj.project(c, at)) this.put(at.x, at.y, '•', hostile ? RED : ALLY, 2.2, at.depth, Pri.Hull, Role.Flare, CRISP);
        continue;
      }
      if (k === FoeKind.Patrol) continue;   // the traffic painter's lights are not drawn for a taken patrol; its mesh glows
      const F = this.F, U = this.U, R = this.R, s = FOE_SHAPES[k], kk = L / 100;
      shipBasis(fs.fwd[i], ShipRole.Patrol, 0, t, F, U, R, this.t1, this.t2, fs.bank[i] + fs.roll[i], fs.upv[i]);
      const dot = Math.min(1, Math.max(0, (16 - px) / 5));   // the engine's light: steady (it throbbed three times a second), gone little by little as the hull grows
      if (dot > 0.05) {
        const e = s.engine;
        o.x = c.x + (F.x * e[0] + U.x * e[1]) * kk; o.y = c.y + (F.y * e[0] + U.y * e[1]) * kk; o.z = c.z + (F.z * e[0] + U.z * e[1]) * kk;
        if (proj.project(o, at)) this.put(at.x, at.y, '●', d.rgb as Rgb, 2.1 * dot, at.depth, Pri.Hull, Role.Flare, CRISP);
      }
      const ch = fs.charge[i];
      if (ch > 0) {
        const n = s.nose;
        o.x = c.x + F.x * n[0] * kk; o.y = c.y + F.y * n[0] * kk; o.z = c.z + F.z * n[0] * kk;
        if (proj.project(o, at)) this.put(at.x, at.y, ch > 0.6 ? '◉' : '○', MAG_HEAD, 1 + 2.5 * ch, at.depth, Pri.EnemyHead, Role.EnemyFire, CRISP);
      }
    }
  }
}

/** The kill feed: the newest line on top, three at most, each for FEED_S seconds. */
export const FEED_N = 3, FEED_S = 5;
export class KillFeed {
  readonly lines: string[] = ['', '', ''];
  readonly age = new Float32Array(FEED_N).fill(FEED_S);
  push(line: string): void {
    for (let i = FEED_N - 1; i > 0; i--) { this.lines[i] = this.lines[i - 1]; this.age[i] = this.age[i - 1]; }
    this.lines[0] = line; this.age[0] = 0;
  }
  update(dt: number): void { for (let i = 0; i < FEED_N; i++) if (this.age[i] < FEED_S) this.age[i] += dt; }
  /** How many lines show now. */
  get shown(): number { let n = 0; for (let i = 0; i < FEED_N; i++) if (this.age[i] < FEED_S && this.lines[i]) n++; return n; }
  clear(): void { this.age.fill(FEED_S); }
}

/** The hit indicator: the edge flash (1 at a hit, fading at EDGE_DECAY a second) and the arrow (ARROW_S seconds). */
export const EDGE_DECAY = 2.2, ARROW_S = 1.4;
export class HitMarks {
  flash = 0; arrow = 0; seen = 0;
  readonly from = v3(0, 0, -1);
  /** One frame: a new hit (the counter moved) starts both, from the unit way `from`. */
  update(dt: number, hits: number, from: Readonly<Vec3>): void {
    if (hits !== this.seen) {
      if (hits > this.seen) { this.flash = 1; this.arrow = ARROW_S; this.from.x = from.x; this.from.y = from.y; this.from.z = from.z; }
      this.seen = hits;
    }
    if (this.flash > 0) this.flash = Math.max(0, this.flash - EDGE_DECAY * dt);
    if (this.arrow > 0) this.arrow = Math.max(0, this.arrow - dt);
  }
}

/** Arrows by the way's sector, as radarKinds.ts ARROWS (8 ways, from up, clockwise; the atlas has no diagonal heads). */
const ARROWS = ['▲', '╱', '▶', '╲', '▼', '╱', '◀', '╲'] as const;

/** The interface's part: brackets and tags, the edge flash and the damage arrow, the kill feed. */
export class FoeHud {
  readonly feed = new KillFeed();
  readonly marks = new HitMarks();
  private readonly o = v3();

  update(dt: number, fs: Foes): void { this.feed.update(dt); this.marks.update(dt, fs.hits, fs.hitFrom); }

  /** `proj` set for the interface grid; `ship` the pilot's place (active body's coordinates); `target` the targeted foe's
   *  slot (-1 none); `keep` the HUD blocks' corners (cells from the bottom-left and bottom-right) the brackets keep off. */
  paint(ui: CellCanvas, proj: Projector, fs: Foes, ship: Readonly<Vec3>, target: number, keepL: number, keepLR: number, keepR: number, keepRR: number, t: number): void {
    const cols = proj.cols, rows = proj.rows, cam = proj.camPos;
    if (fs.enabled) for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i]) continue;
      const c = fs.rel[i], dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
      if (dist > BRACKET_REACH || !proj.project(c, at)) continue;
      const d = FOES[fs.kind[i]], hostile = fs.side[i] === 0, L = d.length * foeBoost(fs, i, d.length, dist, rows, proj.tanY);
      const half = Math.max(MIN_BRACKET, Math.min(16, Math.round(L * rows / (Math.max(dist, 1) * 2 * proj.tanY) * 0.8))), x = Math.floor(at.x), y = Math.floor(at.y);
      if (x - half < 1 || x + half >= cols - 1 || y < 2 || y >= rows - 2) continue;
      if ((x - half < keepL && y < keepLR) || (x + half > cols - keepR && y < keepRR)) continue;
      const rgb = hostile ? RED : ALLY, tgt = i === target, k = tgt ? 1.4 : 1;
      const vh = Math.max(1, Math.round(half / 2.5));
      ui.put(x - half, y + vh, '┌', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS); ui.put(x + half, y + vh, '┐', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS);
      ui.put(x - half, y - vh, '└', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS); ui.put(x + half, y - vh, '┘', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS);
      if (fs.flash[i] > 0.3) { ui.put(x - half - 1, y, '×', Pri.Hud, Role.Hud, COLOUR.hit, 1.5, 0, FLAGS); ui.put(x + half + 1, y, '×', Pri.Hud, Role.Hud, COLOUR.hit, 1.5, 0, FLAGS); }
      if (!(tgt || dist < NAME_REACH)) continue;
      // under it: the kind (and the name when targeted), and the hull's share as a short bar
      const word = d.name, ty = y - vh - 1;
      if (ty < 2) continue;
      const x0 = x - (word.length >> 1);
      if (x0 < 1 || x0 + word.length + 8 >= cols) continue;
      ui.text(x0, ty, word, Pri.Hud, Role.Hud, hostile ? DIM_RED : ALLY, 0.95, FLAGS);
      const hp = fs.hp[i], frac = Math.max(0, Math.min(1, hp.hull / d.hull)), cells = 5, n = Math.ceil(frac * cells);
      for (let q = 0; q < cells; q++) ui.put(x0 + word.length + 1 + q, ty, q < n ? '■' : '□', Pri.Hud, Role.Hud, hp.shield > 0 ? [0.5, 1.4, 2.2] : rgb, 0.9, 0, FLAGS);
    }
    // the edge flash: the screen's rim in red, stronger on the side the hit came from
    const m = this.marks;
    if (m.flash > 0.02) {
      const o = this.o; o.x = ship.x + m.from.x * 1000; o.y = ship.y + m.from.y * 1000; o.z = ship.z + m.from.z * 1000;
      proj.toward(o, tw);
      const k = m.flash;
      for (let x = 0; x < cols; x++) {
        const fx = (x / cols) * 2 - 1;
        const top = 0.25 + 0.75 * Math.max(0, tw.y) * Math.max(0, 1 - Math.abs(fx - tw.x) * 0.8), bot = 0.25 + 0.75 * Math.max(0, -tw.y) * Math.max(0, 1 - Math.abs(fx - tw.x) * 0.8);
        ui.put(x, rows - 1, '▀', Pri.Hud, Role.Hud, COLOUR.enemyHull, k * top * 1.6, 0, CRISP);
        ui.put(x, 0, '▄', Pri.Hud, Role.Hud, COLOUR.enemyHull, k * bot * 1.6, 0, CRISP);
      }
      for (let y = 1; y < rows - 1; y++) {
        const fy = (y / rows) * 2 - 1;
        const lf = 0.25 + 0.75 * Math.max(0, -tw.x) * Math.max(0, 1 - Math.abs(fy - tw.y) * 0.8), rt = 0.25 + 0.75 * Math.max(0, tw.x) * Math.max(0, 1 - Math.abs(fy - tw.y) * 0.8);
        ui.put(0, y, '▌', Pri.Hud, Role.Hud, COLOUR.enemyHull, k * lf * 1.6, 0, CRISP);
        ui.put(cols - 1, y, '▐', Pri.Hud, Role.Hud, COLOUR.enemyHull, k * rt * 1.6, 0, CRISP);
      }
    }
    // the damage arrow round the crosshair, toward the shooter
    if (m.arrow > 0) {
      const o = this.o; o.x = ship.x + m.from.x * 1000; o.y = ship.y + m.from.y * 1000; o.z = ship.z + m.from.z * 1000;
      proj.toward(o, tw);
      const cx = cols / 2, cy = rows / 2, rx = 9, ry = 5, ax = Math.floor(cx + tw.x * rx), ay = Math.floor(cy + tw.y * ry);
      const sector = ((Math.round(Math.atan2(tw.x, tw.y) / (Math.PI / 4)) % 8) + 8) % 8;
      const blink = m.arrow > 0.5 || Math.sin(t * 18) > 0;
      if (blink) { ui.put(ax, ay, ARROWS[sector], Pri.Hud, Role.Hud, RED, 2.2, 0, FLAGS); ui.put(Math.floor(cx + tw.x * (rx + 2)), Math.floor(cy + tw.y * (ry + 1)), ARROWS[sector], Pri.Hud, Role.Hud, RED, 1.2, 0, FLAGS); }
    }
    // the kill feed at the top left, under the key hints
    const f = this.feed;
    for (let j = 0, row = rows - 3; j < FEED_N; j++) {
      if (!f.lines[j] || f.age[j] >= FEED_S) continue;
      const a = f.age[j], k = a < 0.3 ? 1.6 : a > FEED_S - 1 ? (FEED_S - a) : 1, line = f.lines[j];
      const n = Math.min(line.length, cols - 4);
      ui.put(2, row, '×', Pri.Hud, Role.Hud, RED, k * 1.4, 0, FLAGS);
      for (let q = 0; q < n; q++) ui.put(4 + q, row, line[q], Pri.Hud, Role.Hud, j === 0 ? COLOUR.hudSel : COLOUR.hud, k, 0, FLAGS);
      for (let q = 1; q <= n + 3; q++) ui.gap(q, row, Pri.Hud, Role.Hud, FLAGS);
      row--;
    }
  }
}
