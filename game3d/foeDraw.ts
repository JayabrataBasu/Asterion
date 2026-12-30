/** The hostiles on screen (M6 I4). In the scene's cells (FoePainter, as the traffic's and the gun's painters): their
 *  bolts (magenta, a sniper's bigger), the station's and the allies' (green), mines (blinking red), the debris of kills,
 *  a sniper's charge glowing at its nose, engine dots, and a red speck for one too far for its mesh. In the interface's
 *  cells (FoeHud): a red bracket round every hostile in reach (never smaller than MIN_BRACKET, so a far one is found),
 *  green round an ally, its kind and distance when near or targeted; the red edge flash and the arrow toward where a hit
 *  came from; the kill feed (the last lines, fading). Nothing is made per frame. */
import { bracketK } from './holo';
import type { LabelBoxes } from './labelBoxes';
import { CRISP, type CellCanvas, COLOUR, DARK, NEVER_HIDDEN, Pri, type Projector, Role, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { FOE_CAP, type Foes, MINES, DEBRIS, St } from './foes';
import { FOE_SHAPES } from './foeShapes';
import { FOES, FoeKind, RELATION_RGB, TELE, WARN_LINE } from './foeTable';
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
/** Shield feedback colours and the seconds each cue lasts (P3). */
const WARN_TEXT: readonly string[] = WARN_LINE.map(l => `! ${l} !`);
const SHIELD_RGB: Rgb = [0.5, 1.4, 2.4], AMBER: Rgb = [3.0, 1.7, 0.25];
export const RING_S = 0.9, DOWN_S = 1.6, KILL_S = 0.7, CLEAR_S = 2.4, LOW_HULL = 0.3, EDGE_REACH = 3_000, WARN_AT = 0.08;
/** Which states of a hostile are an attack on the pilot (the rest hold their places, break off or flee). */
const attacking = (st: number): boolean => st === St.Attack || st === St.Wind || st === St.Lock;

/** The interface's part: brackets and tags, the edge flash and the damage arrow, the shield ring, the warning before a big shot, the lead and lock marks,
 *  the kill mark and the kill feed. */
export class FoeHud {
  readonly feed = new KillFeed();
  readonly marks = new HitMarks();
  private readonly o = v3();
  /** Set by the page each frame: the pilot's velocity, the speed of the selected gun's bolts (0: no lead, the beam), the missile lock on a hostile (its slot, its state 0-2 and build 0..1). */
  readonly shipVel = v3(); leadSpeed = 0; lockSlot = -1; lockState = 0; lockProgress = 0;
  /** Cues, each 1 at its start and running down: the shield taking a hit, the shield gone, a kill of the pilot's, a pack cleared (and its line). */
  ring = 0; down = 0; kill = 0; clearT = 0; clearLine = '';
  /** The strongest warning now (0..1, the charge of a gun or a ram's wind-up on the pilot) and its kind (-1: none); rising counters for the sound: warnings, hull hits, shield collapses, kills. */
  warn = 0; warnKind = -1; nWarn = 0; nHurt = 0; nDown = 0; nKill = 0;
  /** 0..1: how far under LOW_HULL of the hull the pilot is (a slow red rim). */
  low = 0;
  private lastShield = -1; private seenKills = 0; private warned = false;

  /** One frame. `shield`, `hull` and `hullMax`: the pilot's figures (-1: not known). */
  update(dt: number, fs: Foes, shield = -1, hull = -1, hullMax = 100): void {
    this.feed.update(dt); this.marks.update(dt, fs.hits, fs.hitFrom);
    if (dt > 0) {
      this.ring = Math.max(0, this.ring - dt / RING_S); this.down = Math.max(0, this.down - dt / DOWN_S);
      this.kill = Math.max(0, this.kill - dt / KILL_S); this.clearT = Math.max(0, this.clearT - dt / CLEAR_S);
    }
    if (fs.hits !== this.nHurt) this.nHurt = fs.hits;
    if (shield >= 0) {
      if (this.lastShield >= 0 && shield < this.lastShield - 1e-6) {
        this.ring = 1;
        if (shield <= 1e-6) { this.down = 1; this.nDown++; }
      }
      this.lastShield = shield;
    }
    if (hull >= 0) { this.low = hull / Math.max(1, hullMax) < LOW_HULL ? 1 - hull / Math.max(1, hullMax) / LOW_HULL : 0; }
    if (fs.mineKills > this.seenKills) { this.kill = 1; this.nKill++; }
    this.seenKills = fs.mineKills;
    // the warning: the strongest glow among the hostiles whose guns are on the pilot
    let w = 0, wk = -1;
    if (fs.enabled) for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i] || fs.side[i] !== 0) continue;
      const k = fs.kind[i], c = fs.charge[i];
      if (c > w && (TELE[k] > 0 || k === FoeKind.Rammer) && fs.dist[i] <= FOES[k].range * 1.3 + 700) { w = c; wk = k; }
    }
    this.warn = w > WARN_AT ? w : 0; this.warnKind = this.warn > 0 ? wk : -1;
    if (this.warn > 0 && !this.warned) this.nWarn++;
    this.warned = this.warn > 0;
  }

  /** The line shown at the middle (a pack cleared, with its bounty) for CLEAR_S seconds. */
  note(line: string): void { this.clearLine = line; this.clearT = 1; }

  /** The rim of the screen, `k` bright; stronger toward (tx, ty) (a unit way in the screen's plane) by `dirw` (0 even all round). */
  private rim(ui: CellCanvas, cols: number, rows: number, k: number, tx: number, ty: number, dirw: number, rgb: Rgb): void {
    const uni = dirw === 0;
    for (let x = 0; x < cols; x++) {
      const fx = (x / cols) * 2 - 1, near = Math.max(0, 1 - Math.abs(fx - tx) * 0.8);
      const top = uni ? 1 : 0.25 + 0.75 * Math.max(0, ty) * near, bot = uni ? 1 : 0.25 + 0.75 * Math.max(0, -ty) * near;
      ui.put(x, rows - 1, '▀', Pri.Hud, Role.Hud, rgb, k * top * 1.6, 0, CRISP);
      ui.put(x, 0, '▄', Pri.Hud, Role.Hud, rgb, k * bot * 1.6, 0, CRISP);
    }
    for (let y = 1; y < rows - 1; y++) {
      const fy = (y / rows) * 2 - 1, near = Math.max(0, 1 - Math.abs(fy - ty) * 0.8);
      const lf = uni ? 1 : 0.25 + 0.75 * Math.max(0, -tx) * near, rt = uni ? 1 : 0.25 + 0.75 * Math.max(0, tx) * near;
      ui.put(0, y, '▌', Pri.Hud, Role.Hud, rgb, k * lf * 1.6, 0, CRISP);
      ui.put(cols - 1, y, '▐', Pri.Hud, Role.Hud, rgb, k * rt * 1.6, 0, CRISP);
    }
  }

  /** `proj` set for the interface grid; `ship` the pilot's place (active body's coordinates); `target` the targeted foe's
   *  slot (-1 none); `keep` the HUD blocks' corners (cells from the bottom-left and bottom-right) the brackets keep off. */
  /** P6b: the page's label boxes (labelBoxes.ts): a foe's bracket and name claim cells here. */
  labels: LabelBoxes | null = null;
  paint(ui: CellCanvas, proj: Projector, fs: Foes, ship: Readonly<Vec3>, target: number, keepL: number, keepLR: number, keepR: number, keepRR: number, t: number): void {
    const cols = proj.cols, rows = proj.rows, cam = proj.camPos, cx = cols / 2, cy = rows / 2;
    const pulse = 0.65 + 0.35 * Math.sin(t * 15);   // 2.4 a second: under the 3 Hz limit
    if (fs.enabled) for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i]) continue;
      const c = fs.rel[i], dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z), hostile = fs.side[i] === 0;
      const st = fs.state[i], atk = hostile && attacking(st), chg = hostile && fs.charge[i] > WARN_AT;
      const onScreen = dist <= BRACKET_REACH && proj.project(c, at);
      const d = FOES[fs.kind[i]], L = d.length * foeBoost(fs, i, d.length, dist, rows, proj.tanY);
      const half = onScreen ? Math.max(MIN_BRACKET, Math.min(16, Math.round(L * rows / (Math.max(dist, 1) * 2 * proj.tanY) * 0.8))) : 0, x = Math.floor(at.x), y = Math.floor(at.y);
      const inside = onScreen && !(x - half < 1 || x + half >= cols - 1 || y < 2 || y >= rows - 2);
      if (!inside) {
        // off the screen and near: an arrow on the rim toward it, bright for one on its run, dim for one waiting (the pack's flanks, behind or beside)
        if (!hostile || dist > EDGE_REACH) continue;
        proj.toward(c, tw);
        const m = Math.max(Math.abs(tw.x), Math.abs(tw.y)) || 1, ex = cx - 3, ey = cy - 3;
        const ax = Math.floor(cx + tw.x / m * ex), ay = Math.floor(cy + tw.y / m * ey);
        if ((ax < keepL && ay < keepLR) || (ax > cols - keepR && ay < keepRR)) continue;
        const sector = ((Math.round(Math.atan2(tw.x, tw.y) / (Math.PI / 4)) % 8) + 8) % 8;
        ui.put(ax, ay, ARROWS[sector], Pri.Hud, Role.Hud, chg ? AMBER : atk ? RED : DIM_RED, chg ? 2.2 * pulse : atk ? 1.8 : 0.8, 0, FLAGS);
        continue;
      }
      if ((x - half < keepL && y < keepLR) || (x + half > cols - keepR && y < keepRR)) continue;
      const rgb = hostile ? (chg ? AMBER : atk ? RED : DIM_RED) : ALLY, tgt = i === target, k = (tgt ? 1.4 * bracketK(t) : 1) * (chg ? 1.2 + pulse : atk || !hostile ? 1 : 0.55);
      const vh = Math.max(1, Math.round(half / 2.5));
      this.labels?.claim(x - half - 1, x + half + 1, y - vh, y + vh);
      ui.put(x - half, y + vh, '┌', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS); ui.put(x + half, y + vh, '┐', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS);
      ui.put(x - half, y - vh, '└', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS); ui.put(x + half, y - vh, '┘', Pri.Hud, Role.Hud, rgb, k, 0, FLAGS);
      if (atk && !chg) ui.put(x, y + vh + 1, '▼', Pri.Hud, Role.Hud, RED, 1.6, 0, FLAGS);   // one of the two on its run: a mark over the bracket
      if (chg) { ui.put(x - half - 1, y, '!', Pri.Hud, Role.Hud, AMBER, 2.2 * pulse, 0, FLAGS); ui.put(x + half + 1, y, '!', Pri.Hud, Role.Hud, AMBER, 2.2 * pulse, 0, FLAGS); }
      else if (fs.flash[i] > 0.3) { ui.put(x - half - 1, y, '×', Pri.Hud, Role.Hud, COLOUR.hit, 1.5, 0, FLAGS); ui.put(x + half + 1, y, '×', Pri.Hud, Role.Hud, COLOUR.hit, 1.5, 0, FLAGS); }
      // the missile lock on it: the bracket's sides close in as the lock builds, and LOCK when held
      if (i === this.lockSlot && this.lockState > 0) {
        const done = this.lockState === 2, e = done ? 0 : Math.round((1 - this.lockProgress) * 3);
        for (let q = -vh + 1; q < vh; q++) { ui.put(x - half + 1 + e, y + q, '│', Pri.Hud, Role.Hud, done ? AMBER : SHIELD_RGB, done ? 2 : 1.3, 0, FLAGS); ui.put(x + half - 1 - e, y + q, '│', Pri.Hud, Role.Hud, done ? AMBER : SHIELD_RGB, done ? 2 : 1.3, 0, FLAGS); }
        if (done && y - vh - 2 >= 2) ui.text(x - 2, y - vh - 2, 'LOCK', Pri.Hud, Role.Hud, AMBER, 2, FLAGS);
      }
      // the lead: where to aim the selected gun to hit it, for the target, when near enough for the shot
      if (tgt && hostile && this.leadSpeed > 0 && fs.dist[i] < 2_200) {
        const tl = fs.dist[i] / this.leadSpeed, o = this.o, v = fs.vel[i], sv = this.shipVel;
        o.x = c.x + (v.x - sv.x) * tl; o.y = c.y + (v.y - sv.y) * tl; o.z = c.z + (v.z - sv.z) * tl;
        if (proj.project(o, at) && Math.abs(at.x - x) + Math.abs(at.y - y) > 1.5) ui.put(Math.floor(at.x), Math.floor(at.y), '◎', Pri.Hud, Role.Hud, COLOUR.hudSel, 2, 0, FLAGS);
      }
      if (!(tgt || dist < NAME_REACH)) continue;
      // under it: the kind (and the name when targeted), and the hull's share as a short bar
      const word = d.name, ty = y - vh - 1;
      if (ty < 2) continue;
      const x0 = x - (word.length >> 1);
      if (x0 < 1 || x0 + word.length + 8 >= cols) continue;
      if (this.labels && !this.labels.take(x0, x0 + word.length + 7, ty, ty)) continue;   // P6b: not over another mark
      ui.text(x0, ty, word, Pri.Hud, Role.Hud, hostile ? (atk ? RED : DIM_RED) : ALLY, 0.95, FLAGS);
      const hp = fs.hp[i], frac = Math.max(0, Math.min(1, hp.hull / d.hull)), cells = 5, n = Math.ceil(frac * cells);
      for (let q = 0; q < cells; q++) ui.put(x0 + word.length + 1 + q, ty, q < n ? '■' : '□', Pri.Hud, Role.Hud, hp.shield > 0 ? [0.5, 1.4, 2.2] : rgb, 0.9, 0, FLAGS);
    }
    // the edge flash: the screen's rim in red, stronger on the side the hit came from
    const m = this.marks;
    if (m.flash > 0.02) {
      const o = this.o; o.x = ship.x + m.from.x * 1000; o.y = ship.y + m.from.y * 1000; o.z = ship.z + m.from.z * 1000;
      proj.toward(o, tw);
      this.rim(ui, cols, rows, m.flash, tw.x, tw.y, 1, COLOUR.enemyHull);
    }
    // a hull under a third: a slow red rim, steady (about 0.7 a second)
    if (this.low > 0) this.rim(ui, cols, rows, (0.18 + 0.2 * this.low) * (0.6 + 0.4 * Math.sin(t * 4.4)), 0, 0, 0, COLOUR.enemyHull);
    // the damage arrow round the crosshair, toward the shooter
    if (m.arrow > 0) {
      const o = this.o; o.x = ship.x + m.from.x * 1000; o.y = ship.y + m.from.y * 1000; o.z = ship.z + m.from.z * 1000;
      proj.toward(o, tw);
      const rx = 9, ry = 5, ax = Math.floor(cx + tw.x * rx), ay = Math.floor(cy + tw.y * ry);
      const sector = ((Math.round(Math.atan2(tw.x, tw.y) / (Math.PI / 4)) % 8) + 8) % 8;
      const blink = m.arrow > 0.5 || Math.sin(t * 18) > 0;
      if (blink) { ui.put(ax, ay, ARROWS[sector], Pri.Hud, Role.Hud, RED, 2.2, 0, FLAGS); ui.put(Math.floor(cx + tw.x * (rx + 2)), Math.floor(cy + tw.y * (ry + 1)), ARROWS[sector], Pri.Hud, Role.Hud, RED, 1.2, 0, FLAGS); }
    }
    // the shield ring: a ring of cells about the crosshair, blue, when the shield takes a hit; broken and amber when it goes down
    if (this.ring > 0 || this.down > 0) {
      const down = this.down > 0, k = down ? this.down : this.ring, rgb = down ? AMBER : SHIELD_RGB;
      for (let q = 0; q < 28; q++) {
        if (down && (q & 3) === 1) continue;
        const a = q * Math.PI * 2 / 28;
        ui.put(Math.floor(cx + Math.cos(a) * 13), Math.floor(cy + Math.sin(a) * 6.5), down ? '·' : '○', Pri.Hud, Role.Hud, rgb, k * 2, 0, FLAGS);
      }
      if (down) { const w = 'SHIELD DOWN'; ui.text(Math.floor(cx - w.length / 2), Math.floor(cy - 9), w, Pri.Hud, Role.Hud, AMBER, 1.2 + this.down, FLAGS); }
    }
    // the warning before a big shot or a ram, over the crosshair
    if (this.warn > 0 && this.warnKind >= 0) {
      const w = WARN_TEXT[this.warnKind] as string, y = Math.floor(cy + 9);
      if (y < rows - 4) { const x0 = Math.floor(cx - w.length / 2); ui.text(x0, y, w, Pri.Hud, Role.Hud, AMBER, 1.3 + 1.4 * pulse * this.warn, FLAGS); for (let q = -1; q <= w.length; q++) ui.gap(x0 + q, y, Pri.Hud, Role.Hud, FLAGS); }
    }
    // a kill of the pilot's: four crosses about the crosshair; a cleared pack: its line
    if (this.kill > 0) { const r = 2 + Math.round((1 - this.kill) * 3); for (let q = 0; q < 4; q++) { const sx = q & 1 ? 1 : -1, sy = q & 2 ? 1 : -1; ui.put(Math.floor(cx + sx * r * 2), Math.floor(cy + sy * r), '×', Pri.Hud, Role.Hud, COLOUR.hit, this.kill * 2.4, 0, FLAGS); } }
    if (this.clearT > 0 && this.clearLine) { const y = Math.floor(cy + 13); if (y < rows - 4) { const x0 = Math.floor(cx - this.clearLine.length / 2); ui.text(x0, y, this.clearLine, Pri.Hud, Role.Hud, COLOUR.hudSel, Math.min(1.6, this.clearT * 3), FLAGS); for (let q = -1; q <= this.clearLine.length; q++) ui.gap(x0 + q, y, Pri.Hud, Role.Hud, FLAGS); } }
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
