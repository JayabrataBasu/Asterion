/** The body a free flight is headed for: which one T picks, when it is dropped, and its marker in characters (name and
 *  distance: bracketed in view, else an arrow at the screen's edge). Pure; nothing here allocates per frame. */
import { bracketK } from './holo';
import type { LabelBoxes } from './labelBoxes';
import { CRISP, type CellCanvas, DARK, INK, NEVER_HIDDEN, Pri, type Projector, Role } from './dogCells';
import { arrowCell, digitCount } from './dogHud';
import { type Quat, type Vec3, qRotate, v3 } from './math';
import { STYLE } from './uiPanel';

/** A body is reached this many radii over its surface: above where cruise ends at every body. */
export const REACH = 0.6;

/** `index`: the target body, -1 for none. `first`: the one the round of presses began with. */
export interface Target { index: number; first: number }
export function newTarget(): Target { return { index: -1, first: -1 }; }

/** Whether a ship at `pos` (from the body's centre) has reached a body of this radius. */
export function reached(radius: number, pos: Readonly<Vec3>): boolean {
  return Math.hypot(pos.x, pos.y, pos.z) < radius * (1 + REACH);
}

const NOSE = v3(0, 0, -1), nose = v3();

/** Which of the points may be a target (a site not yet known may not); absent: all. */
export type Usable = (i: number) => boolean;

/** The body whose centre is closest to the nose of a ship at `pos` turned `q`, leaving out `skip`. `rel`: every
 *  body's centre (and after them the sites'), in the coordinates of `pos`. */
export function closestToNose(rel: readonly Readonly<Vec3>[], pos: Readonly<Vec3>, q: Quat, skip: number, usable?: Usable): number {
  qRotate(nose, q, NOSE);
  let best = -1, most = -Infinity;
  for (let i = 0; i < rel.length; i++) {
    if (i === skip || (usable && !usable(i))) continue;
    const x = rel[i].x - pos.x, y = rel[i].y - pos.y, z = rel[i].z - pos.z;
    const along = (x * nose.x + y * nose.y + z * nose.z) / (Math.hypot(x, y, z) || 1);
    if (along > most) { best = i; most = along; }
  }
  return best;
}

/** A press of T: with no target, the body closest to the nose; then round the others in the system's order; after
 *  the last, none. `done`: a body already reached, which cannot be chosen (-1: none). */
export function nextTarget(t: Target, rel: readonly Readonly<Vec3>[], pos: Readonly<Vec3>, q: Quat, done: number, usable?: Usable): void {
  if (t.index < 0) { t.index = t.first = closestToNose(rel, pos, q, done, usable); return; }
  for (let k = 1; k < rel.length; k++) {
    const i = (t.index + k) % rel.length;
    if (i === t.first) break;
    if (i !== done && (!usable || usable(i))) { t.index = i; return; }
  }
  t.index = t.first = -1;
}

/** A course set on the system map: body `i` is the target, and the round of T presses starts at it. False, and
 *  nothing changes, for a body already reached (`done`, -1: none). */
export function setTarget(t: Target, i: number, done: number): boolean {
  if (i === done) return false;
  t.index = t.first = i;
  return true;
}

/** Drops the target once it is the active body and `there` (reached). */
export function settleTarget(t: Target, active: number, there: boolean): void {
  if (there && t.index === active) t.index = t.first = -1;
}

// ------------------------------------------------------------------ the marker

/** A block of cells at the bottom left that the marker keeps out of (the page's figures). */
export interface Clear { cols: number; rows: number; /** The navigation cluster's block at the bottom right (navHud.ts). */ rcols?: number; rrows?: number;
  /** A box anywhere (the approach panel): cells from the left and from the bottom. */ bx?: number; by?: number; bw?: number; bh?: number }

const MARK = NEVER_HIDDEN | CRISP | DARK;
/** The brackets: thin lines, dark ink over a bright sky (dogShaders.ts), as the fight's aiming marks. */
const BRACKET = MARK | INK;
/** The brackets stand at least and at most this many columns from the centre. */
const LEAST = 2, MOST = 12;
/** A target nearer the edge than this many cells counts as out of view. */
const EDGE_COLS = 3, EDGE_ROWS = 2;

const at = { x: 0, y: 0, depth: 0 }, edge = { x: 0, y: 0 }, dir = { x: 0, y: 0, behind: false };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** The two lines of the label: the name over the distance, each centred in `w` columns from `col`, on a dark ground.
 *  `row`: the name's (from the bottom). */
const inBox = (c: Readonly<Clear>, x: number, y: number): boolean =>
  (c.bw ?? 0) > 0 && x >= c.bx! && x < c.bx! + c.bw! && y >= c.by! && y < c.by! + c.bh!;

function label(canvas: CellCanvas, col: number, row: number, w: number, name: string, distance: number): void {
  const left = col + ((w - name.length) >> 1);
  for (let i = 0; i < name.length; i++) {
    if (name[i] === ' ') canvas.gap(left + i, row, Pri.Hud, Role.Hud, MARK);
    else canvas.put(left + i, row, name[i], Pri.Hud, Role.Hud, STYLE.title, 1, 0, MARK);
  }
  canvas.digits(col + ((w - digitCount(distance)) >> 1), row - 1, distance, Pri.Hud, Role.Hud, STYLE.sel, 1, MARK);
}

/** Paints the marker of a body of `radius` at `centre` (the projector's coordinates), `distance` away. */
export function paintTarget(canvas: CellCanvas, proj: Projector, centre: Vec3, radius: number, name: string,
  distance: number, clear: Readonly<Clear>, labels?: LabelBoxes): void {
  const { cols, rows } = proj, w = Math.max(name.length, digitCount(distance)), rc = clear.rcols ?? 0, rr = clear.rrows ?? 0;
  const seen = proj.project(centre, at) && at.x >= EDGE_COLS && at.x < cols - EDGE_COLS &&
    at.y >= EDGE_ROWS && at.y < rows - EDGE_ROWS && !(at.x < clear.cols && at.y < clear.rows) && !(at.x >= cols - rc && at.y < rr);
  let col: number, row: number;
  if (seen) {
    const x = Math.floor(at.x), y = Math.floor(at.y);
    // the body's radius in columns (a cell is twice as tall as wide)
    const half = clamp(Math.ceil(radius / (at.depth * proj.tanY) * rows) + 1, LEAST, MOST);
    if (!inBox(clear, x - half, y)) canvas.put(x - half, y, '[', Pri.Hud, Role.Hud, STYLE.sel, bracketK(), 0, BRACKET);
    if (!inBox(clear, x + half, y)) canvas.put(x + half, y, ']', Pri.Hud, Role.Hud, STYLE.sel, bracketK(), 0, BRACKET);
    // above the body, clear of the ship; under it where there is no room above
    const over = (half >> 1) + 1;
    row = y + over + 1 < rows ? y + over + 1 : y - over;
    col = x - (w >> 1);
  } else {
    proj.toward(centre, dir);
    arrowCell(proj, dir.x, dir.y, edge);
    const side = Math.abs(dir.x) >= Math.abs(dir.y);
    const glyph = side ? (dir.x > 0 ? '▶' : '◀') : (dir.y > 0 ? '▲' : '▼');
    let x = edge.x, y = edge.y;
    // out of the figures' block: the arrow and the two lines go above it
    if (x < clear.cols + 1 && y < clear.rows + 1) y = clear.rows + 1;
    if (x >= cols - rc - 1 && y < rr + 1) y = rr + 1;
    if (inBox(clear, Math.floor(x), Math.floor(y))) y = clear.by! + clear.bh!;
    canvas.put(x, y, glyph, Pri.Hud, Role.Hud, STYLE.sel, 1, 0, MARK);
    if (side) { col = dir.x > 0 ? x - w - 1 : x + 2; row = y; }
    else { col = x - (w >> 1); row = dir.y > 0 ? y - 1 : y + 2; }
  }
  col = clamp(col, 1, Math.max(1, cols - w - 1));
  row = clamp(row, 1, rows - 1);
  if (col < clear.cols && row - 1 < clear.rows) row = Math.min(rows - 1, clear.rows + 1);
  if (col + w > cols - rc && row - 1 < rr) row = Math.min(rows - 1, rr + 1);
  if ((clear.bw ?? 0) > 0 && col < clear.bx! + clear.bw! && col + w > clear.bx! && row >= clear.by! && row - 1 < clear.by! + clear.bh!) {
    row = clear.by! + clear.bh! + 1;   // over the box (the label is two rows: the name over the distance)
    if (row >= rows) row = rows - 1;
  }
  labels?.claim(col - 1, col + w, row - 1, row);   // P6b: the highest priority: every other tag keeps off it
  label(canvas, col, row, w, name, distance);
}
