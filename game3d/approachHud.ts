/** The approach panel (M5b F4): a compact panel in the interface grid while within APPROACH_RANGE of the station and not
 *  moving away from it. It says which station (type glyph and name), the distance and whether it is closing, the speed
 *  against the safe dock speed (a bar with a marker at DOCK_SPEED, red past it), where the slot is from the nose (a
 *  small slot-view with a cross for the nose, and arrows with the angle off), one state line (APPROACH, TOO FAST, ALIGN,
 *  DOCK: E) and the X assist's hint or state.
 *
 *  Pure model first (`readApproach` fills the figures from the ship and the station, `ApproachModel` decides the state
 *  with some hysteresis so it does not flicker, `approachSpot` places the panel between the status block and the radar,
 *  or above the status block where the bottom has no room); `ApproachHud.paint` writes the cells. Allocates nothing
 *  per frame: numbers are written digit by digit, every string is made once. */
import { ASSIST_LINES, ASSIST_RANGE, type AssistState } from './approach';
import { COLOUR, type CellCanvas, type Rgb, Pri, Role } from './dogCells';
import { FLAGS, HUD_RGB, MARGIN, border } from './flightHud';
import { type Quat, type Vec3, qRotate, v3 } from './math';
import { CAT_RGB, lookOf } from './stationLook';
import { shapeOf } from './stationShape';
import { DOCK_RANGE, DOCK_SPEED, type Station } from './stations';
import { STYLE } from './uiPanel';
import { touch, touchLine } from './mobile';

/** The panel shows this near the station's centre. */
export const APPROACH_RANGE = 10_000;
/** Moving away faster than this (u/s), the panel goes (a launch, a departure). */
export const LEAVING = 20;
/** The nose is on the slot within ALIGN_IN degrees, off it past ALIGN_OUT (hysteresis). */
export const ALIGN_IN = 20, ALIGN_OUT = 28;
/** In front of the bay: the ship's bearing from the bay's axis (cosine) above this. */
export const FRONT_COS = 0.2;
/** Too fast: over the safe speed by this (u/s); back under it by FAST_BACK. */
const FAST_BACK = 8;
/** The panel's size in cells, its border included. */
export const PANEL_W = 45, PANEL_H = 8;
/** The speed bar: cells and the speed at its right end. */
export const BAR = 18, BAR_MAX = DOCK_SPEED * 2;

export type ApproachState = 'hidden' | 'approach' | 'fast' | 'align' | 'dock';
export const STATE_LINE: Readonly<Record<Exclude<ApproachState, 'hidden'>, string>> = {
  approach: 'APPROACH: CLOSE IN SLOW', fast: 'TOO FAST: BRAKE (S)', align: 'ALIGN: TURN TO THE SLOT', dock: 'DOCK: E',
};
export const FAR_SIDE = 'ALIGN: BAY ON FAR SIDE';

/** The panel is the station's: shown while the station is the target (`stationIndex`) or nothing is. */
export const forTarget = (target: number, stationIndex: number): boolean => stationIndex >= 0 && (target === stationIndex || target < 0);

/** `s` cut to `max` cells, ending in three dots where it was cut (the atlas has no single ellipsis glyph). */
export function ellipsis(s: string, max: number): string {
  return s.length <= max ? s : max <= 3 ? s.slice(0, Math.max(0, max)) : s.slice(0, max - 3) + '...';
}

/** The safe speed at `distance` from the centre: the dock speed near, more allowed farther out. */
export function safeSpeed(distance: number): number {
  return distance <= DOCK_RANGE + 2_000 ? DOCK_SPEED : DOCK_SPEED + (distance - DOCK_RANGE - 2_000) * 0.1;
}

/** The figures the panel reads. Angles in degrees: `right` and `up` where the slot is from the nose (positive right
 *  and up), `off` the whole angle. `along`: the bearing from the bay's axis (1 square in front, -1 behind). */
export interface ApproachInput {
  distance: number; speed: number; closing: number; along: number;
  right: number; up: number; off: number; behind: boolean;
}
export const newApproachInput = (): ApproachInput => ({ distance: Infinity, speed: 0, closing: 0, along: 1, right: 0, up: 0, off: 0, behind: false });

const conj: Quat = { x: 0, y: 0, z: 0, w: 1 }, to = v3(), loc = v3();
/** Fills `o` for a ship at `pos` (the active body's coordinates) moving at `vel`, turned `q`, by station `st`. The aim is
 *  the slot when in front of the bay, else the lane's entry out along the axis (go round). */
export function readApproach(o: ApproachInput, pos: Readonly<Vec3>, vel: Readonly<Vec3>, q: Readonly<Quat>, st: Station): ApproachInput {
  const d = st.def;
  if (!d) { o.distance = Infinity; return o; }
  const r = st.rel, px = pos.x - r.x, py = pos.y - r.y, pz = pos.z - r.z, dist = Math.hypot(px, py, pz) || 1, A = d.axis;
  o.distance = dist; o.speed = Math.hypot(vel.x, vel.y, vel.z);
  o.closing = -(vel.x * px + vel.y * py + vel.z * pz) / dist;
  o.along = (px * A.x + py * A.y + pz * A.z) / dist;
  const out = o.along > FRONT_COS ? shapeOf(d.type).slot.x : 3_000;
  to.x = r.x + A.x * out - pos.x; to.y = r.y + A.y * out - pos.y; to.z = r.z + A.z * out - pos.z;
  conj.x = -q.x; conj.y = -q.y; conj.z = -q.z; conj.w = q.w;
  qRotate(loc, conj, to);
  const l = Math.hypot(loc.x, loc.y, loc.z) || 1, fwd = -loc.z;
  o.behind = fwd <= 0;
  o.right = Math.atan2(loc.x, Math.max(1e-6, Math.abs(fwd))) * 180 / Math.PI;
  o.up = Math.atan2(loc.y, Math.max(1e-6, Math.abs(fwd))) * 180 / Math.PI;
  o.off = Math.acos(Math.max(-1, Math.min(1, fwd / l))) * 180 / Math.PI;
  return o;
}

export class ApproachModel {
  state: ApproachState = 'hidden';
  /** The bay is on the far side (the ALIGN line says so). */
  farSide = false;
  private aligned = true; private fast = false;

  /** `shown`: a Voyage's station, the HUD up, not docked, gliding or fighting. `canDock`: the station's rule (stations.ts). */
  update(i: Readonly<ApproachInput>, shown: boolean, canDock: boolean, cruising: boolean): ApproachState {
    if (!shown || !(i.distance <= APPROACH_RANGE) || i.closing < -LEAVING) {
      this.state = 'hidden'; this.aligned = true; this.fast = false; this.farSide = false;
      return this.state;
    }
    const safe = safeSpeed(i.distance);
    this.fast = this.fast ? i.speed > safe - FAST_BACK : i.speed > safe;
    this.aligned = this.aligned ? i.off < ALIGN_OUT : i.off < ALIGN_IN;
    this.farSide = i.along <= FRONT_COS;
    this.state = canDock ? 'dock' : this.fast && !cruising ? 'fast' : !this.aligned || this.farSide ? 'align' : 'approach';
    return this.state;
  }

  /** The state line. */
  get line(): string { return this.state === 'hidden' ? '' : this.state === 'align' && this.farSide ? FAR_SIDE : STATE_LINE[this.state]; }
}

/** The assist line under the state: its state while X is held, else how to use it. */
export function assistHint(state: AssistState, distance: number): string {
  if (state !== 'off') return ASSIST_LINES[state];
  return distance <= ASSIST_RANGE ? 'HOLD X  AUTO-APPROACH' : 'X AUTO-APPROACH WITHIN 6 KM';
}

/** Where the panel goes (its bottom-left cell, rows from the bottom), or null where there is no room. Between the status
 *  block (`leftCols` x `leftRows`, bottom left) and the radar (`rightCols` x `rightRows`, bottom right); else above the
 *  status block, over the warnings line, under the top's hint and toast lines. */
export function approachSpot(cols: number, rows: number, leftCols: number, leftRows: number, rightCols: number, _rightRows: number,
  out: { x: number; y: number } = { x: 0, y: 0 }): { x: number; y: number } | null {
  const from = leftCols + 1, to = cols - rightCols - 1;
  if (to - from >= PANEL_W && rows >= PANEL_H + 4) { out.x = from + ((to - from - PANEL_W) >> 1); out.y = 0; return out; }
  const y = leftRows + 1;
  if (y + PANEL_H <= rows - 4 && cols >= PANEL_W + 2 * MARGIN) { out.x = MARGIN; out.y = y; return out; }
  return null;
}

// ------------------------------------------------------------------ the painter

const DIG = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const buf = new Uint8Array(12);
const P = Pri.Hud, R = Role.Hud;

/** A whole number written at (x, y); returns its width. Allocates nothing. */
export function putInt(c: CellCanvas, x: number, y: number, n: number, rgb: Rgb, k = 1): number {
  n = Math.max(0, Math.round(n));
  let m = 0;
  do { buf[m++] = n % 10; n = Math.floor(n / 10); } while (n > 0 && m < buf.length);
  for (let i = 0; i < m; i++) c.put(x + i, y, DIG[buf[m - 1 - i]], P, R, rgb, k, 0, FLAGS);
  return m;
}
/** A distance: under 1 000 whole, under 100k as "12.3k", else "245k". Returns its width. */
export function putDist(c: CellCanvas, x: number, y: number, metres: number, rgb: Rgb, k = 1): number {
  if (!(metres < 1e9)) { c.put(x, y, '-', P, R, rgb, k, 0, FLAGS); return 1; }
  if (metres < 1_000) return putInt(c, x, y, metres, rgb, k);
  const tenths = Math.round(metres / 100);
  if (tenths < 1_000) {
    const w = putInt(c, x, y, Math.floor(tenths / 10), rgb, k);
    c.put(x + w, y, '.', P, R, rgb, k, 0, FLAGS); c.put(x + w + 1, y, DIG[tenths % 10], P, R, rgb, k, 0, FLAGS); c.put(x + w + 2, y, 'k', P, R, rgb, k, 0, FLAGS);
    return w + 3;
  }
  const w = putInt(c, x, y, metres / 1_000, rgb, k);
  c.put(x + w, y, 'k', P, R, rgb, k, 0, FLAGS);
  return w + 1;
}
/** Text written at (x, y), clipped to `max` cells; returns its width. */
function put(c: CellCanvas, x: number, y: number, s: string, rgb: Rgb, k = 1, max = 999): number {
  if (touch.on) s = touchLine(s);
  const n = Math.min(s.length, max);
  for (let i = 0; i < n; i++) { if (s[i] !== ' ') c.put(x + i, y, s[i], P, R, rgb, k, 0, FLAGS); else c.gap(x + i, y, P, R, FLAGS); }
  return n;
}

const STATE_RGB: Readonly<Record<Exclude<ApproachState, 'hidden'>, Rgb>> = { approach: STYLE.title, fast: HUD_RGB.critical, align: STYLE.sel, dock: CAT_RGB.market };
const SCOPE = ['┌───────┐', '│       │', '│       │', '│       │', '└───────┘'];
/** Degrees across half the slot-view: 3 cells either side, 1 row up and down. */
const SCOPE_DEG = 30;

export class ApproachHud {
  readonly model = new ApproachModel();
  readonly input = newApproachInput();
  /** The box painted in the last frame (for tests and the harness); w 0 when none. */
  readonly box = { x: 0, y: 0, w: 0, h: 0 };
  private readonly spot = { x: 0, y: 0 };

  /** Writes the panel at its spot for station `st` (its name and type); `assist`: the X assist's state. */
  paint(canvas: CellCanvas, st: Station, assist: AssistState, leftCols: number, leftRows: number, rightCols: number, rightRows: number): void {
    this.box.w = 0;
    const m = this.model, i = this.input, d = st.def;
    if (m.state === 'hidden' || !d) return;
    const spot = approachSpot(canvas.cols, canvas.rows, leftCols, leftRows, rightCols, rightRows, this.spot);
    if (!spot) return;
    const look = lookOf(d.type), W = PANEL_W, H = PANEL_H, x0 = spot.x, y0 = spot.y, top = y0 + H - 1, b = border;
    this.box.x = x0; this.box.y = y0; this.box.w = W; this.box.h = H;
    // the title on the top border: glyph and name
    canvas.put(x0, top, '╔', P, R, b, 1, 0, FLAGS); canvas.put(x0 + 1, top, '═', P, R, b, 1, 0, FLAGS);
    canvas.put(x0 + 3, top, look.glyph, P, R, look.tag, 1.2, 0, FLAGS);
    const nw = put(canvas, x0 + 5, top, ellipsis(st.name, W - 8), STYLE.title, 1, W - 8);
    canvas.gap(x0 + 2, top, P, R, FLAGS); canvas.gap(x0 + 4, top, P, R, FLAGS); canvas.gap(x0 + 5 + nw, top, P, R, FLAGS);
    for (let x = x0 + 6 + nw; x < x0 + W - 1; x++) canvas.put(x, top, '═', P, R, b, 1, 0, FLAGS);
    canvas.put(x0 + W - 1, top, '╗', P, R, b, 1, 0, FLAGS);
    canvas.put(x0, y0, '╚', P, R, b, 1, 0, FLAGS); canvas.put(x0 + W - 1, y0, '╝', P, R, b, 1, 0, FLAGS);
    for (let x = 1; x < W - 1; x++) canvas.put(x0 + x, y0, '═', P, R, b, 1, 0, FLAGS);
    for (let y = 1; y < H - 1; y++) { canvas.put(x0, y0 + y, '║', P, R, b, 1, 0, FLAGS); canvas.put(x0 + W - 1, y0 + y, '║', P, R, b, 1, 0, FLAGS); }
    // the slot-view: the nose at its centre, the slot (or an arrow on its rim) where it is
    const sx = x0 + 2, cx = sx + 4, cy = top - 3;
    const fx = i.right / SCOPE_DEG * 3, fy = i.up / SCOPE_DEG;
    if (!i.behind && Math.abs(fx) <= 3.4 && Math.abs(fy) <= 1.4) {
      canvas.put(cx + Math.round(fx), cy + Math.round(fy), '■', P, R, look.slot, 1.2, 0, FLAGS);
    } else {   // off the view: an arrow on its rim toward the slot
      const l = Math.hypot(fx, fy * 3) || 1, ux = i.behind && l < 1e-3 ? 0 : fx / l, uy = i.behind && l < 1e-3 ? -1 : fy * 3 / l;
      const ax = Math.abs(ux) > Math.abs(uy) * 1.2;
      canvas.put(cx + Math.round(ux * 3), cy + Math.round(uy * 1), ax ? (ux > 0 ? '▶' : '◀') : uy > 0 ? '▲' : '▼', P, R, STYLE.sel, 1.2, 0, FLAGS);
    }
    canvas.put(cx, cy, '+', P, R, COLOUR.hud, 1, 0, FLAGS);   // the nose (the slot's mark wins when on it)
    for (let r = 0; r < 5; r++) put(canvas, sx, top - 1 - r, SCOPE[r], b, 0.9);   // the frame after the marks: its spaces are gaps
    // the text column
    const tx = x0 + 13, lab = COLOUR.hud;
    let y = top - 1, x = tx;
    x += put(canvas, x, y, 'DIST  ', lab, 0.75);
    x += putDist(canvas, x, y, i.distance, COLOUR.hud) + 2;
    put(canvas, x, y, i.closing > 5 ? 'CLOSING' : i.closing < -5 ? 'OPENING' : 'HOLDING', lab, 0.75);
    y--; x = tx;
    const fast = m.state === 'fast' || i.speed > DOCK_SPEED, srgb = fast ? HUD_RGB.critical : CAT_RGB.market;
    x += put(canvas, x, y, 'SPEED ', lab, 0.75);
    x += putInt(canvas, x, y, i.speed, srgb);
    x += put(canvas, x, y, ' / ', lab, 0.75);
    x += putInt(canvas, x, y, DOCK_SPEED, STYLE.sel);
    put(canvas, x, y, ' SAFE', lab, 0.6);
    y--;
    const fill = Math.min(BAR, Math.round(i.speed / BAR_MAX * BAR)), mark = Math.round(DOCK_SPEED / BAR_MAX * BAR);
    for (let c = 0; c < BAR; c++) {
      if (c === mark) canvas.put(tx + c, y, '│', P, R, STYLE.sel, 1.3, 0, FLAGS);
      else canvas.put(tx + c, y, c < fill ? '█' : '░', P, R, c < fill ? srgb : lab, c < fill ? 1 : 0.45, 0, FLAGS);
    }
    put(canvas, tx + BAR + 1, y, fast ? 'FAST' : ' OK ', srgb, 1);
    y--; x = tx;
    x += put(canvas, x, y, 'SLOT  ', lab, 0.75);
    const h = i.behind ? (i.right >= 0 ? '▶' : '◀') : i.right > 3 ? '▶' : i.right < -3 ? '◀' : ' ', v = i.up > 3 ? '▲' : i.up < -3 ? '▼' : ' ';
    const on = h === ' ' && v === ' ';
    if (on) x += put(canvas, x, y, 'ON THE NOSE', CAT_RGB.market);
    else {
      if (h !== ' ') canvas.put(x, y, h, P, R, STYLE.sel, 1.2, 0, FLAGS);
      if (v !== ' ') canvas.put(x + 1, y, v, P, R, STYLE.sel, 1.2, 0, FLAGS);
      x += 3;
      x += putInt(canvas, x, y, i.off, COLOUR.hud);
      canvas.put(x, y, '°', P, R, COLOUR.hud, 1, 0, FLAGS); x++;
      put(canvas, x, y, ' OFF', lab, 0.75);
    }
    y--;
    put(canvas, tx, y, m.line, STATE_RGB[m.state as Exclude<ApproachState, 'hidden'>], 1.25, W - 15);
    y--;
    put(canvas, x0 + 2, y, assistHint(assist, i.distance), assist === 'cancelled' ? STYLE.sel : lab, assist === 'off' ? 0.7 : 1, W - 4);
    // the inside is solid: nothing of the world shows through
    for (let yy = 1; yy < H - 1; yy++) for (let xx = 1; xx < W - 1; xx++) canvas.gap(x0 + xx, y0 + yy, P, R, FLAGS);
  }
}
