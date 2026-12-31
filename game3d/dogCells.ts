/** The dogfight's character cells: one canvas the painters (marks, instruments, effects, dust, trails) all write
 *  into, keeping per cell the entry that should show, and a projector from the world to cells. Nothing here touches
 *  the graphics chip; `finish` hands the renderer instances in combatDraw.ts's GLYPH_FLOATS layout:
 *  column, row from the bottom, view depth, atlas glyph index, r, g, b (times k), and flags & (CRISP | DARK | INK).
 *  All arrays are made once (the per-cell ones again only when the screen grows); nothing allocates per frame. */
import { CHARSET, gi } from '../src/gfx/atlas';
import { GLYPH_FLOATS } from './combatDraw';
import { ROOM } from './dogTypes';
import { type Quat, type Vec3, qIdentity, v3 } from './math';

export const enum Pri { Dust = 1, Trail, Hull, EnemyTracer, MineTracer, EnemyHead, MineHead, Blast, Hud, Panel }
export const enum Role { None, Mine, Enemy, EnemyFire, Hud, Hit, Dust, Trail, Blast, Smoke, Flare, Panel }
/** CRISP, DARK (near-black backdrop) and INK (over a bright sky or ground: dark ink of its colour and no backdrop
 *  shading, FS_DOG_GLYPH) and SOLID (a menu panel: nearly black over anything) go to the shader in slot 7 as bits 1, 2,
 *  16 and 32; the others only choose the group. */
export const CRISP = 1, DARK = 2, NOT_BY_SHIP = 4, NEVER_HIDDEN = 8, INK = 16, SOLID = 32;
export type Rgb = readonly [number, number, number];

/** One colour per role (D 5). Above 1 glows through the bloom. */
export const COLOUR: Record<'mineHead' | 'mine' | 'muzzle' | 'enemyHull' | 'enemyFire' | 'enemyMuzzle' | 'noseLight'
  | 'engineLight' | 'enemyTrail' | 'hud' | 'hudSel' | 'arrow' | 'opening' | 'hit' | 'blastCore' | 'blast1' | 'blast2'
  | 'blast3' | 'smoke' | 'dust' | 'flare' | 'flareBoost', Rgb> = Object.freeze({
  mineHead: [2.3, 1.8, 0.6], mine: [1.7, 1.1, 0.3], muzzle: [2.6, 2.1, 1.1],             // your fire: yellow-amber
  enemyHull: [1.5, 0.22, 0.18], enemyTrail: [0.95, 0.3, 0.18],                          // enemy hulls: red
  enemyFire: [1.9, 0.3, 1.7], enemyMuzzle: [2.3, 0.7, 2.1], opening: [1.9, 0.3, 1.7],    // enemy fire: magenta
  noseLight: [2.2, 2.2, 2.2], engineLight: [2.2, 0.75, 0.25],                           // white nose, red-orange engine
  hud: [0.45, 1.45, 1.0], hudSel: [0.75, 2.0, 1.45], arrow: [0.45, 1.45, 1.0],          // instruments: mint
  hit: [2.5, 2.5, 2.5], blastCore: [2.6, 2.5, 2.2],                                     // hits: white
  blast1: [2.4, 1.6, 0.5], blast2: [1.8, 0.7, 0.2], blast3: [0.9, 0.3, 0.12], smoke: [0.42, 0.4, 0.38],
  dust: [0.3, 0.34, 0.45],                                                              // dust: dim blue-grey
  flare: [2.6, 1.1, 0.3], flareBoost: [0.5, 1.5, 2.8],                                  // as meshes.ts flameMesh
});

/** Combat characters the world (render.ts GLYPHS3, the classic luminance ramp the spike uses) and the ship matcher
 *  (MATCH_CHARS, FILL_CHARS) never produce, so a cell showing one is a mark. Explosions may use world characters. */
export const RESERVED = '●◉○•·◆◇□▪─│┌┐└┘├┤┼▲▼◀▶×✦╱╲[]o';

// ------------------------------------------------------------------ projector

const NEAR = 0.5;

/** World to cells for one camera. Cells: x from the left, y from the bottom, continuous (cell (c, r) covers
 *  c..c+1, r..r+1); the same mapping as combatDraw.ts SwarmList. */
export class Projector {
  cols = 1; rows = 1; readonly camPos: Vec3 = v3(); readonly camQ: Quat = qIdentity(); tanY = Math.tan(Math.PI / 6);
  /** tanY * aspect, aspect = cols / (rows * 2) (a cell is twice as tall as wide). */
  tanX = this.tanY;
  private readonly m = new Float64Array(9); // world to view: rows right, up, back

  set(camPos: Vec3, camQ: Quat, cols: number, rows: number, tanY: number): void {
    this.camPos.x = camPos.x; this.camPos.y = camPos.y; this.camPos.z = camPos.z;
    this.camQ.x = camQ.x; this.camQ.y = camQ.y; this.camQ.z = camQ.z; this.camQ.w = camQ.w;
    this.cols = cols; this.rows = rows; this.tanY = tanY; this.tanX = tanY * cols / (rows * 2);
    const { x, y, z, w } = camQ, m = this.m;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + w * z); m[2] = 2 * (x * z - w * y);
    m[3] = 2 * (x * y - w * z); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + w * x);
    m[6] = 2 * (x * z + w * y); m[7] = 2 * (y * z - w * x); m[8] = 1 - 2 * (x * x + y * y);
  }

  /** Cells, continuous, y from the bottom, depth along the view; false behind the near plane (0.5). Points off the
   *  sides still get their cell coordinates (outside 0..cols, 0..rows). */
  project(p: Vec3, out: { x: number; y: number; depth: number }): boolean {
    const px = p.x - this.camPos.x, py = p.y - this.camPos.y, pz = p.z - this.camPos.z, m = this.m;
    const vx = m[0] * px + m[1] * py + m[2] * pz, vy = m[3] * px + m[4] * py + m[5] * pz;
    const depth = -(m[6] * px + m[7] * py + m[8] * pz);
    out.depth = depth;
    if (!(depth >= NEAR)) { out.x = NaN; out.y = NaN; return false; }
    out.x = (vx / (depth * this.tanX) * 0.5 + 0.5) * this.cols;
    out.y = (vy / (depth * this.tanY) * 0.5 + 0.5) * this.rows;
    return true;
  }

  /** Camera-space direction toward p, also behind, for arrows and arcs: (x, y) is a unit vector in the camera's
   *  right-up plane (in world units, not cells: a cell is twice as tall as wide), straight down when p is straight
   *  ahead or behind; `behind` when p is not in front of the near plane. */
  toward(p: Vec3, out: { x: number; y: number; behind: boolean }): void {
    const px = p.x - this.camPos.x, py = p.y - this.camPos.y, pz = p.z - this.camPos.z, m = this.m;
    const vx = m[0] * px + m[1] * py + m[2] * pz, vy = m[3] * px + m[4] * py + m[5] * pz;
    out.behind = !(-(m[6] * px + m[7] * py + m[8] * pz) >= NEAR);
    const l = Math.sqrt(vx * vx + vy * vy);
    if (!(l > 1e-9)) { out.x = 0; out.y = -1; return; }
    out.x = vx / l; out.y = vy / l;
  }
}

// ------------------------------------------------------------------ the canvas

/** Instances `finish` can return: a winner and a fallback for every cell taken. */
export const CELL_INSTANCES = ROOM.cells * 2;

const EMPTY = 0xffff;

/** Per cell keeps the winner (highest Pri, nearest within it; the first put wins a tie) and, when the winner can be
 *  hidden (not NEVER_HIDDEN), the nearest entry of lower Pri that is nearer than it (the fallback, which shows if the
 *  world or a ship hides the winner). At most ROOM.cells cells are taken a frame; puts into further cells are
 *  dropped quietly. */
export class CellCanvas {
  cols = 0; rows = 0;
  private stamp = new Uint32Array(0);         // per cell: the frame it was last taken in
  private slot = new Int32Array(0);           // per cell: its index in the taken list
  private frame = 0;
  // per taken cell, two entries: 2k the winner, 2k + 1 the nearest of lower Pri (glyph EMPTY when none)
  private readonly cell = new Int32Array(ROOM.cells);
  private readonly glyph = new Uint16Array(CELL_INSTANCES);
  private readonly pri = new Uint8Array(CELL_INSTANCES);
  private readonly role = new Uint8Array(CELL_INSTANCES);
  private readonly flag = new Uint8Array(CELL_INSTANCES);
  private readonly depth = new Float32Array(CELL_INSTANCES);
  private readonly rgb = new Float32Array(CELL_INSTANCES * 3);
  private taken = 0;
  private readonly out = { data: new Float32Array(CELL_INSTANCES * GLYPH_FLOATS), hideable: 0, overShip: 0, free: 0 };
  private readonly seen = { glyph: ' ', pri: 0 as Pri, role: Role.None as Role, flags: 0 };

  /** Empties the canvas for a frame of this size. */
  begin(cols: number, rows: number): void {
    cols = Math.max(0, Math.floor(cols) || 0); rows = Math.max(0, Math.floor(rows) || 0);
    if (cols * rows > this.stamp.length) { this.stamp = new Uint32Array(cols * rows); this.slot = new Int32Array(cols * rows); this.frame = 0; }
    this.cols = cols; this.rows = rows; this.taken = 0;
    if (++this.frame === 0xffffffff) { this.stamp.fill(0); this.frame = 1; }
  }

  /** Per cell keeps the winner (highest Pri, nearest within it) and, if the winner can be hidden, the nearest entry
   *  of lower Pri that is nearer than it (the fallback). k multiplies rgb. Off-screen and NaN ignored. Never throws. */
  put(col: number, row: number, glyph: string, pri: Pri, role: Role, rgb: Rgb, k: number, depth: number, flags: number): void {
    const g = glyph.length > 0 ? gi(glyph) : 0;
    if (g === undefined || g === 0) return; // not in the atlas, or a space
    this.sk = k; this.sd = depth;
    this.place(col + this.xshift, row + this.shift, g, pri, role, rgb, flags);
  }

  /** The brightness and depth of the next `putS` (fields, not arguments: a fractional number passed down a chain of calls
   *  is boxed on the heap each time, which cost a painter of thousands of cells a frame about 2 MB a second). */
  sk = 1; sd = 0;
  /** `put` for painters that set `sk` and `sd` first and pass whole cells. */
  putS(col: number, row: number, glyph: string, pri: Pri, role: Role, rgb: Rgb, flags: number): void {
    const g = glyph.length > 0 ? gi(glyph) : 0;
    if (g === undefined || g === 0) return;
    this.place(col + this.xshift, row + this.shift, g, pri, role, rgb, flags);
  }

  /** Rows added to every `put`, `putS` and `gap` (0 but where a painter puts a block at the top, from the bottom's rows: P12 phone HUD). */
  shift = 0;
  /** Columns added likewise (a painter that keeps clear of something at the edge). */
  xshift = 0;

  /** An empty cell over the world (only its backdrop shows, near-black with DARK) where nothing of this Pri or higher
   *  is: put after text, it fills the gaps between words so the world's characters do not show through. */
  gap(col: number, row: number, pri: Pri, role: Role, flags: number): void {
    row += this.shift; col += this.xshift;
    if (col >= 0 && col < this.cols && row >= 0 && row < this.rows && this.stamp[Math.floor(row) * this.cols + Math.floor(col)] === this.frame) {
      const w = 2 * this.slot[Math.floor(row) * this.cols + Math.floor(col)];
      if (this.pri[w] >= pri) return;
    }
    this.sk = 1; this.sd = 0; this.place(col, row, 0, pri, role, NO_RGB, flags);
  }

  private place(col: number, row: number, g: number, pri: Pri, role: Role, rgb: Rgb, flags: number): void {
    if (!(col >= 0 && col < this.cols && row >= 0 && row < this.rows && this.sd === this.sd && this.sk === this.sk)) return;
    col = Math.floor(col); row = Math.floor(row);
    const c = row * this.cols + col;
    let s: number;
    if (this.stamp[c] !== this.frame) {
      if (this.taken >= ROOM.cells) return;
      s = this.taken++;
      this.stamp[c] = this.frame; this.slot[c] = s; this.cell[s] = c;
      this.write(2 * s, g, pri, role, rgb, flags);
      this.glyph[2 * s + 1] = EMPTY;
      return;
    }
    s = this.slot[c];
    const w = 2 * s, f = w + 1;
    if (pri > this.pri[w]) {
      // the old winner, or the old fallback if nearer, is the nearest of lower Pri now
      if (this.glyph[f] === EMPTY || this.depth[w] <= this.depth[f]) this.move(f, w);
      this.write(w, g, pri, role, rgb, flags);
    } else if (pri === this.pri[w]) {
      if (this.sd < this.depth[w]) this.write(w, g, pri, role, rgb, flags);
    } else if (this.glyph[f] === EMPTY || this.sd < this.depth[f]) this.write(f, g, pri, role, rgb, flags);
  }

  /** A string from (col, row) rightward, at depth 0. Spaces leave their cells alone. */
  text(col: number, row: number, s: string, pri: Pri, role: Role, rgb: Rgb, k: number, flags: number): void {
    for (let i = 0; i < s.length; i++) this.put(col + i, row, s[i], pri, role, rgb, k, 0, flags);
  }

  /** An integer (rounded) from (col, row) rightward, as String(value) writes it, at depth 0; returns the columns it
   *  takes (0 for NaN and infinities, which write nothing). */
  digits(col: number, row: number, value: number, pri: Pri, role: Role, rgb: Rgb, k: number, flags: number): number {
    if (!Number.isFinite(value)) return 0;
    let v = Math.round(value);
    if (v === 0) { this.put(col, row, '0', pri, role, rgb, k, 0, flags); return 1; }
    const neg = v < 0;
    if (neg) v = -v;
    let n = 0;
    for (let t = v; t >= 1; t = Math.floor(t / 10)) n++;
    const width = n + (neg ? 1 : 0);
    if (neg) this.put(col, row, '-', pri, role, rgb, k, 0, flags);
    for (let i = width - 1; i >= (neg ? 1 : 0); i--, v = Math.floor(v / 10)) this.put(col + i, row, DIGITS[v % 10], pri, role, rgb, k, 0, flags);
    return width;
  }

  /** One reused object. Instances in GLYPH_FLOATS layout: hideable, then not-by-ship, then never-hidden; each
   *  fallback immediately before its winner (in its winner's group). */
  finish(): { data: Float32Array; hideable: number; overShip: number; free: number } {
    const o = this.out;
    let n = 0;
    n = this.emit(n, 0); o.hideable = n;
    n = this.emit(n, NOT_BY_SHIP); o.overShip = n - o.hideable;
    n = this.emit(n, NEVER_HIDDEN); o.free = n - o.hideable - o.overShip;
    return o;
  }

  /** The winner of a cell, or null. One reused object. */
  at(col: number, row: number): { glyph: string; pri: Pri; role: Role; flags: number } | null {
    if (!(col >= 0 && col < this.cols && row >= 0 && row < this.rows)) return null;
    const c = Math.floor(row) * this.cols + Math.floor(col);
    if (this.stamp[c] !== this.frame) return null;
    const w = 2 * this.slot[c], r = this.seen;
    r.glyph = CHARSET[this.glyph[w]]; r.pri = this.pri[w] as Pri; r.role = this.role[w] as Role; r.flags = this.flag[w];
    return r;
  }

  /** How many cells this role wins. */
  count(role: Role): number {
    let n = 0;
    for (let s = 0; s < this.taken; s++) if (this.role[2 * s] === role) n++;
    return n;
  }

  /** Cells taken this frame. */
  get used(): number { return this.taken; }

  private write(e: number, g: number, pri: Pri, role: Role, rgb: Rgb, flags: number): void {
    const k = this.sk;
    this.glyph[e] = g; this.pri[e] = pri; this.role[e] = role; this.flag[e] = flags; this.depth[e] = this.sd;
    this.rgb[e * 3] = rgb[0] * k; this.rgb[e * 3 + 1] = rgb[1] * k; this.rgb[e * 3 + 2] = rgb[2] * k;
  }
  private move(to: number, from: number): void {
    this.glyph[to] = this.glyph[from]; this.pri[to] = this.pri[from]; this.role[to] = this.role[from];
    this.flag[to] = this.flag[from]; this.depth[to] = this.depth[from];
    this.rgb[to * 3] = this.rgb[from * 3]; this.rgb[to * 3 + 1] = this.rgb[from * 3 + 1]; this.rgb[to * 3 + 2] = this.rgb[from * 3 + 2];
  }

  /** Writes the winners of one group (NOT_BY_SHIP, NEVER_HIDDEN or neither: hideable), fallbacks first. */
  private emit(n: number, group: number): number {
    const d = this.out.data;
    for (let s = 0; s < this.taken; s++) {
      const w = 2 * s, f = w + 1, fl = this.flag[w];
      const g = fl & NEVER_HIDDEN ? NEVER_HIDDEN : fl & NOT_BY_SHIP ? NOT_BY_SHIP : 0;
      if (g !== group) continue;
      const c = this.cell[s], col = c % this.cols, row = (c - col) / this.cols;
      if (!(fl & NEVER_HIDDEN) && this.glyph[f] !== EMPTY && this.depth[f] < this.depth[w]) n = this.instance(d, n, f, col, row);
      n = this.instance(d, n, w, col, row);
    }
    return n;
  }
  private instance(d: Float32Array, n: number, e: number, col: number, row: number): number {
    const o = n * GLYPH_FLOATS;
    d[o] = col; d[o + 1] = row; d[o + 2] = this.depth[e]; d[o + 3] = this.glyph[e];
    d[o + 4] = this.rgb[e * 3]; d[o + 5] = this.rgb[e * 3 + 1]; d[o + 6] = this.rgb[e * 3 + 2];
    d[o + 7] = this.flag[e] & (CRISP | DARK | INK | SOLID);
    return n + 1;
  }
}

const DIGITS = '0123456789';
const NO_RGB: Rgb = [0, 0, 0];
