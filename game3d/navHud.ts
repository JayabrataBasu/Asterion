/** The flight HUD's navigation cluster (blueprint A6 "In flight", A13, M3b B2): bottom right, opposite the status block,
 *  in every flight mode where a system exists. A round radar in cells (the ship at the centre, ahead is up): the
 *  system's bodies, the active body's moon, its orbit and ring as dotted arcs, the target bracketed in amber with a
 *  course marker on the rim, and for what is above or below the ship's plane a stalk (a line from where it stands on
 *  the plane to where it is). Under it the target's name, distance and closing speed, and the system and its star.
 *
 *  The radar's range is automatic: near the active body it is local (its moon, orbit and ring fit); far from it, in
 *  cruise, it is the system's (every body), or with a target the target's (it closes in as the target does), and it
 *  glides between them. Pure model first (the functions up to `NavHud`); `NavHud.paint` writes cells above the
 *  world and below the menu panels, as the status block does. Makes nothing per frame. */
import { COLOUR, type CellCanvas, Pri, type Rgb, Role } from './dogCells';
import { FLAGS, paintBox } from './flightHud';
import { type Quat, type Vec3, qRotate, v3 } from './math';
import { SITE_GLYPH, SITE_RGB, type Sites } from './sites';
import { STATION_GLYPH, STATION_RGB, type Station } from './stations';
import type { Signals } from './surfaceSignals';
import { STYLE } from './uiPanel';

// ------------------------------------------------------------------ the model

/** The range ladder: the smallest of these times a power of ten that is at least the wanted range. */
const LADDER = [1, 1.5, 2, 3, 4, 5, 7, 10] as const;
export function niceRange(x: number): number {
  if (!(x > 1)) return 1;
  const p = 10 ** Math.floor(Math.log10(x)), m = x / p;
  for (let i = 0; i < LADDER.length; i++) if (m <= LADDER[i] * (1 + 1e-9)) return LADDER[i] * p;
  return 10 * p;
}

/** The local range is this many radii of the active body (its moon's orbit is 3, its ring's edge 2.2); the radar goes
 *  local while the ship is within LOCAL_AT radii of the centre. */
const SIGNAL_RGB: Rgb = [0.5, 1.5, 1.3];
export const LOCAL_RADII = 5, LOCAL_AT = 6;
/** A target's range leaves this much room round the target. */
const TARGET_ROOM = 1.2, SYSTEM_ROOM = 1.1;

/** The range wanted now. `toActive`: ship to the active body's centre, `radius` its radius; `farthest`: the farthest
 *  body's centre; `toTarget`: to the target's centre (-1: no target). Never less than the local range. */
export function rangeFor(toActive: number, radius: number, farthest: number, toTarget: number): number {
  const local = niceRange(LOCAL_RADII * radius);
  if (toActive < LOCAL_AT * radius) return local;
  const far = toTarget >= 0 ? TARGET_ROOM * toTarget : SYSTEM_ROOM * farthest;
  return Math.max(local, niceRange(far));
}

const qinv: Quat = { x: 0, y: 0, z: 0, w: 1 }, loc = v3();
/** A world offset (x, y, z) as the radar reads it, for a ship turned `q` (right x, up y, ahead -z): `x` to the right,
 *  `y` ahead, `h` above the ship's plane. */
export interface Plot { x: number; y: number; h: number }
export function toRadar(out: Plot, dx: number, dy: number, dz: number, q: Quat): Plot {
  qinv.x = -q.x; qinv.y = -q.y; qinv.z = -q.z; qinv.w = q.w;
  loc.x = dx; loc.y = dy; loc.z = dz;
  const r = qRotate(v3Scratch, qinv, loc);
  out.x = r.x; out.y = -r.z; out.h = r.y;
  return out;
}
const v3Scratch = v3();

/** Where a plot lands on a radar of `range`, as a fraction of the disc: x and y in [-1, 1], the length at most 1
 *  (`out` is the same Plot, h kept); true when it was past the range (it sits on the rim, in its direction). */
export function onDisc(out: Plot, range: number): boolean {
  const px = out.x / range, py = out.y / range, d = Math.hypot(px, py);
  if (d <= 1) { out.x = px; out.y = py; return false; }
  out.x = px / d; out.y = py / d;
  return true;
}

/** The stalk of a body `h` above the plane (negative: below) on a radar of `range` whose disc is `ry` rows tall to a
 *  side: whole cells up (+) or down (-), at most MAX_STALK; heights under a tenth of the range stand on the plane. */
export const MAX_STALK = 3;
export function stalkOf(h: number, range: number, ry: number): number {
  const f = h / range;
  if (!(Math.abs(f) >= 0.1)) return 0;
  const n = Math.min(MAX_STALK, Math.max(1, Math.round(Math.abs(f) * ry * 1.5)));
  return f > 0 ? n : -n;
}

/** The cell offsets of a dotted ellipse `rx` x `ry` cells (the radar's rim), each once. */
export function rimCells(rx: number, ry: number): { dx: Int8Array; dy: Int8Array } {
  const seen = new Set<number>(), dx: number[] = [], dy: number[] = [], n = 8 * (rx + ry);
  for (let k = 0; k < n; k++) {
    const a = 2 * Math.PI * k / n, x = Math.round(Math.cos(a) * rx), y = Math.round(Math.sin(a) * ry), key = x * 1000 + y;
    if (!seen.has(key)) { seen.add(key); dx.push(x); dy.push(y); }
  }
  return { dx: Int8Array.from(dx), dy: Int8Array.from(dy) };
}

/** A dotted circle in space: `center` plus `radius` times (cos t e1 + sin t e2). */
export interface Arc { center: Readonly<Vec3>; e1: Readonly<Vec3>; e2: Readonly<Vec3>; radius: number }
export const ARC_POINTS = 48;
const COS = new Float64Array(ARC_POINTS), SIN = new Float64Array(ARC_POINTS);
for (let k = 0; k < ARC_POINTS; k++) { COS[k] = Math.cos(2 * Math.PI * k / ARC_POINTS); SIN[k] = Math.sin(2 * Math.PI * k / ARC_POINTS); }

/** What the cluster reads each frame (the game sets it; every field is a reference or a number, nothing is copied). */
export interface NavView {
  /** Every body's centre seen from the active body, and their radii and marker names, in the system's order. */
  rel: readonly Readonly<Vec3>[]; radii: readonly number[]; names: readonly string[];
  active: number; target: number;
  /** The ship in the active body's coordinates. */
  pos: Readonly<Vec3>; q: Quat; vel: Readonly<Vec3>;
  /** The active body's moon (centre, radius), the moon's orbit and the ring: null where there is none. */
  moon: { center: Readonly<Vec3>; radius: number } | null; orbit: Arc | null; ring: Arc | null;
  system: string; star: string;
  /** The scan (scan.ts): the line for the box's bottom border ('' none) and the progress ring, 0..1. */
  scanPrompt: string; scanProgress: number;
  /** The system's sites (sites.ts), shown when enabled and known; null where there are none. A target from
   *  `rel.length` on is a site (`target - rel.length`), named in `names` after the bodies. */
  sites: Sites | null;
  /** The active land world's surface signals in sight (surfaceSignals.ts); null in a fight's small view. */
  signals?: Signals | null;
  /** The system's station (stations.ts), shown when it is; a target of `rel.length` + the sites' count is it. */
  station?: Station | null;
}
export function newNavView(names: readonly string[], radii: readonly number[], system: string, star: string, rel: readonly Readonly<Vec3>[]): NavView {
  const zero = v3(), q: Quat = { x: 0, y: 0, z: 0, w: 1 };
  return { rel, radii, names, active: 0, target: -1, pos: zero, q, vel: zero, moon: null, orbit: null, ring: null, system, star, scanPrompt: '', scanProgress: 0, sites: null };
}

/** Closing speed on a point `d` away (the offset from the ship) at velocity `vel`: positive when the gap shrinks. */
export function closing(dx: number, dy: number, dz: number, vel: Readonly<Vec3>): number {
  const d = Math.hypot(dx, dy, dz);
  return d > 0 ? (vel.x * dx + vel.y * dy + vel.z * dz) / d : 0;
}

// ------------------------------------------------------------------ the painter

interface Size { w: number; rx: number; ry: number; text: number; rim: { dx: Int8Array; dy: Int8Array }; /** Each rim cell's turn from the top, clockwise, 0..1: the scan's ring fills in this order. */ turn: Float32Array }
export function rimTurns(rim: { dx: Int8Array; dy: Int8Array }, rx: number, ry: number): Float32Array {
  const t = new Float32Array(rim.dx.length);
  for (let i = 0; i < t.length; i++) { const a = Math.atan2(rim.dx[i] / rx, rim.dy[i] / ry); t[i] = ((a + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI); }
  return t;
}
const sized = (w: number, rx: number, ry: number, text: number): Size => { const rim = rimCells(rx, ry); return { w, rx, ry, text, rim, turn: rimTurns(rim, rx, ry) }; };
/** The full cluster (radar 21 x 11, five lines) and the small one (13 x 7, two lines). */
export const FULL = sized(32, 10, 5, 5);
export const SMALL = sized(24, 6, 3, 2);
export const heightOf = (s: Size): number => s.text + 2 * s.ry + 1 + 2;

const LABEL = 8;
const RIM_RGB: Rgb = [0.18, 0.4, 0.5], ORBIT_RGB: Rgb = [0.3, 0.5, 0.6], RING_RGB: Rgb = [0.85, 0.6, 0.3];
const MOON_RGB: Rgb = [0.7, 0.9, 1.4], FAR_RGB: Rgb = [0.3, 0.55, 0.45];
/** Depths: the lower wins a cell of the same Pri. */
const D_SHIP = 0, D_TARGET = 0.1, D_BLIP = 1, D_STALK = 2, D_ARC = 3, D_RIM = 4;
const P = Pri.Hud, R = Role.Hud;
const plot: Plot = { x: 0, y: 0, h: 0 };

export class NavHud {
  /** The radar's range now (eased), and the one it is going to. */
  range = 0; goal = 0;
  /** The block's size in cells as last painted (0: not painted): the target's marker keeps out of it. */
  cols = 0; rows = 0;
  private toTarget = -1; private toTargetEdge = 0; private closeSpeed = 0;
  private toActive = 0;
  constructor(readonly view: NavView) {}

  /** The figures of this frame: range wanted, target distance and closing. `dt` seconds since the last frame. */
  update(dt: number): void {
    const v = this.view, p = v.pos;
    this.toActive = Math.hypot(p.x, p.y, p.z);
    let far = 0;
    for (let i = 0; i < v.rel.length; i++) far = Math.max(far, Math.hypot(v.rel[i].x - p.x, v.rel[i].y - p.y, v.rel[i].z - p.z));
    const t = v.target, c = targetAt(v);
    if (c) {
      const dx = c.x - p.x, dy = c.y - p.y, dz = c.z - p.z;
      this.toTarget = Math.hypot(dx, dy, dz);
      this.toTargetEdge = Math.max(0, this.toTarget - (t < v.rel.length ? v.radii[t] : 0));
      this.closeSpeed = closing(dx, dy, dz, v.vel);
    } else { this.toTarget = -1; this.toTargetEdge = 0; this.closeSpeed = 0; }
    this.goal = rangeFor(this.toActive, v.radii[v.active] ?? 1, far, this.toTarget);
    if (!(this.range > 0) || !(dt > 0) || dt > 1) this.range = this.goal;
    else {
      this.range += (this.goal - this.range) * (1 - Math.exp(-3 * dt));
      if (Math.abs(this.goal - this.range) < this.goal * 1e-3) this.range = this.goal;
    }
  }

  get distance(): number { return this.toTargetEdge; }
  get closingSpeed(): number { return this.closeSpeed; }

  /** Writes the cluster at the bottom right, the small one when `small` or when the full one has no room beside a
   *  block of `reserve` columns at the bottom left. Nothing when not even that fits. Sets `cols` and `rows`. */
  paint(canvas: CellCanvas, small = false, reserve = 0): void {
    this.cols = 0; this.rows = 0;
    let s = small ? SMALL : FULL;
    if (!fits(canvas, s, reserve)) { s = SMALL; if (!fits(canvas, s, reserve)) return; }
    const w = s.w, h = heightOf(s), x0 = canvas.cols - w;
    this.cols = w; this.rows = h;
    const v = this.view;
    // the range on the top border, written before the box so that its cells are not the border's
    if (s === FULL) {
      canvas.gap(x0 + 1, h - 1, P, R, FLAGS);
      canvas.text(x0 + 2, h - 1, 'RANGE', P, R, STYLE.title, 1, FLAGS);
      canvas.gap(x0 + 7, h - 1, P, R, FLAGS);
      const n = canvas.digits(x0 + 8, h - 1, this.goal, P, R, STYLE.title, 1, FLAGS);
      canvas.gap(x0 + 8 + n, h - 1, P, R, FLAGS);
    }
    // the scan's line on the bottom border, likewise
    const sp = v.scanPrompt;
    if (s === FULL && sp) {
      const t = sp.length > w - 6 ? sp.slice(0, w - 6) : sp;
      canvas.text(x0 + 2, 0, t, P, R, v.scanProgress > 0 ? STYLE.sel : STYLE.title, 1, FLAGS);
      for (let i = 1; i <= t.length + 2; i++) canvas.gap(x0 + i, 0, P, R, FLAGS);
    }
    paintBox(canvas, x0, w, h);
    const cx = x0 + (w >> 1), cy = s.text + 1 + s.ry, range = this.range > 0 ? this.range : this.goal || 1;
    // the radar's own cells first (the box's cells below them are gaps filled at the end)
    this.radar(canvas, s, cx, cy, range);
    // the lines, from the top: target, distance, closing, then the system and its star
    const t = v.target, has = t >= 0 && t < v.names.length, tx = x0 + 2, text = COLOUR.hud;
    let y = s.text;
    const name = has ? v.names[t] : '--', max = w - 4 - LABEL;
    if (s === SMALL) {
      canvas.text(tx, y, 'TGT', P, R, text, 0.8, FLAGS);
      canvas.text(tx + 4, y, name.length > w - 8 ? name.slice(0, w - 8) : name, P, R, has ? STYLE.sel : text, 1, FLAGS);
      canvas.text(tx, y - 1, 'DIST', P, R, text, 0.8, FLAGS);
      if (has) canvas.digits(tx + 5, y - 1, this.toTargetEdge, P, R, text, 1, FLAGS); else canvas.text(tx + 5, y - 1, '--', P, R, text, 1, FLAGS);
    } else {
      canvas.text(tx, y, 'TARGET', P, R, text, 0.8, FLAGS);
      canvas.text(tx + LABEL, y, name.length > max ? name.slice(0, max) : name, P, R, has ? STYLE.sel : text, 1, FLAGS);
      canvas.text(tx, y - 1, 'DIST', P, R, text, 0.8, FLAGS);
      const closes = this.closeSpeed >= 0;
      canvas.text(tx, y - 2, closes ? 'CLOSING' : 'OPENING', P, R, text, 0.8, FLAGS);
      if (has) {
        canvas.digits(tx + LABEL, y - 1, this.toTargetEdge, P, R, text, 1, FLAGS);
        canvas.digits(tx + LABEL, y - 2, Math.abs(this.closeSpeed), P, R, closes ? text : STYLE.sel, 1, FLAGS);
      } else { canvas.text(tx + LABEL, y - 1, '--', P, R, text, 1, FLAGS); canvas.text(tx + LABEL, y - 2, '--', P, R, text, 1, FLAGS); }
      canvas.text(tx, y - 3, 'SYSTEM', P, R, text, 0.8, FLAGS);
      canvas.text(tx + LABEL, y - 3, v.system.length > max ? v.system.slice(0, max) : v.system, P, R, STYLE.title, 1, FLAGS);
      canvas.text(tx, y - 4, 'STAR', P, R, text, 0.8, FLAGS);
      canvas.text(tx + LABEL, y - 4, v.star.length > max ? v.star.slice(0, max) : v.star, P, R, text, 1, FLAGS);
    }
    // every empty cell inside the box is a solid gap, so nothing of the world shows through
    for (let yy = 1; yy < h - 1; yy++) for (let xx = x0 + 1; xx < x0 + w - 1; xx++) canvas.gap(xx, yy, P, R, FLAGS);
  }

  /** The disc: rim, arcs, blips, stalks, the target and the ship. */
  private radar(canvas: CellCanvas, s: Size, cx: number, cy: number, range: number): void {
    const v = this.view, p = v.pos, q = v.q, rx = s.rx, ry = s.ry;
    for (let i = 0; i < s.rim.dx.length; i++) canvas.put(cx + s.rim.dx[i], cy + s.rim.dy[i], '·', P, R, RIM_RGB, 1, D_RIM, FLAGS);
    if (v.orbit) this.arc(canvas, v.orbit, '°', ORBIT_RGB, D_ARC, cx, cy, rx, ry, range);
    if (v.ring) this.arc(canvas, v.ring, '•', RING_RGB, D_ARC, cx, cy, rx, ry, range);
    // the bodies, the moon and the target's course marker
    for (let i = 0; i < v.rel.length; i++) {
      if (i === v.target) continue;
      this.blip(canvas, v.rel[i].x - p.x, v.rel[i].y - p.y, v.rel[i].z - p.z, q, '●', COLOUR.hud, D_BLIP, cx, cy, rx, ry, range, false);
    }
    if (v.moon) this.blip(canvas, v.moon.center.x - p.x, v.moon.center.y - p.y, v.moon.center.z - p.z, q, '○', MOON_RGB, D_BLIP, cx, cy, rx, ry, range, false);
    // the sites known: each kind's glyph, dimmer once scanned and once resolved
    const st = v.sites, n = v.rel.length;
    if (st && st.enabled) for (let i = 0; i < st.count; i++) {
      if (!st.shown(i) || n + i === v.target) continue;
      const s = st.list[i], c = st.rel[i];
      this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, SITE_GLYPH[s.kind] ?? '?', SITE_RGB[s.kind] ?? FAR_RGB, D_BLIP, cx, cy, rx, ry, range, false,
        s.state === 'resolved' ? 0.45 : s.state === 'scanned' ? 0.7 : 1);
    }
    // the station
    const sn = v.station, si = n + (st ? st.count : 0);
    if (sn && sn.shown && si !== v.target) this.blip(canvas, sn.rel.x - p.x, sn.rel.y - p.y, sn.rel.z - p.z, q, STATION_GLYPH, STATION_RGB, D_BLIP, cx, cy, rx, ry, range, false);
    // the surface signals in sight: a wreck or a detected marker, near
    const sg = v.signals;
    if (sg && sg.enabled) for (let i = 0; i < sg.list.length; i++) {
      if (!sg.shown(i)) continue;
      const c = sg.list[i].pos;
      this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, sg.list[i].kind === 1 ? '%' : '+', SIGNAL_RGB, D_BLIP, cx, cy, rx, ry, range, false);
    }
    const t = v.target, c = targetAt(v);
    if (c) this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, t < n ? '◉' : t === si ? STATION_GLYPH : SITE_GLYPH[st!.list[t - n].kind] ?? '?', STYLE.sel, D_TARGET, cx, cy, rx, ry, range, true);
    // the scan's ring: the rim fills clockwise from the top
    const f = v.scanProgress;
    if (f > 0) for (let i = 0; i < s.rim.dx.length; i++) if (s.turn[i] < f) canvas.put(cx + s.rim.dx[i], cy + s.rim.dy[i], '●', P, R, STYLE.sel, 1, D_TARGET, FLAGS);
    canvas.put(cx, cy, '▲', P, R, COLOUR.hudSel, 1, D_SHIP, FLAGS);
  }

  private blip(canvas: CellCanvas, dx: number, dy: number, dz: number, q: Quat, glyph: string, rgb: Rgb, depth: number,
    cx: number, cy: number, rx: number, ry: number, range: number, target: boolean, dim = 1): void {
    toRadar(plot, dx, dy, dz, q);
    const h = plot.h, far = onDisc(plot, range);
    const col = cx + Math.round(plot.x * rx), base = cy + Math.round(plot.y * ry);
    const n = far ? 0 : stalkOf(h, range, ry), top = base + n;
    const k = (far && !target ? 0.7 : 1) * dim;
    if (target) {
      // the course marker, on the rim toward the target; the blip itself is bracketed when it is in range
      const d = Math.hypot(plot.x, plot.y) || 1, mx = cx + Math.round(plot.x / d * rx), my = cy + Math.round(plot.y / d * ry);
      canvas.put(mx, my, '◆', P, R, STYLE.sel, 1, D_TARGET, FLAGS);
      if (far) return;
      canvas.put(col - 1, top, '[', P, R, STYLE.sel, 1, D_TARGET, FLAGS);
      canvas.put(col + 1, top, ']', P, R, STYLE.sel, 1, D_TARGET, FLAGS);
    }
    if (n !== 0) {
      canvas.put(col, base, n > 0 ? '┴' : '┬', P, R, rgb, 0.6, D_STALK, FLAGS);
      const step = n > 0 ? 1 : -1;
      for (let y = base + step; y !== top; y += step) canvas.put(col, y, '│', P, R, rgb, 0.6, D_STALK, FLAGS);
    }
    // past the range a body or moon is a small square on the rim; a site keeps its glyph, dimmed
    const square = far && (glyph === '●' || glyph === '○' || glyph === '◉');
    canvas.put(col, top, square ? '▪' : glyph, P, R, square ? FAR_RGB : rgb, far && !square && !target ? k * 0.8 : k, depth, FLAGS);
  }

  /** A dotted circle in space, the points inside the disc only. */
  private arc(canvas: CellCanvas, a: Arc, glyph: string, rgb: Rgb, depth: number, cx: number, cy: number, rx: number, ry: number, range: number): void {
    // too small on this radar to read as a circle: left out
    if (a.radius < range * 0.12) return;
    const p = this.view.pos, q = this.view.q;
    for (let k = 0; k < ARC_POINTS; k++) {
      const c = COS[k] * a.radius, s = SIN[k] * a.radius;
      toRadar(plot, a.center.x + a.e1.x * c + a.e2.x * s - p.x, a.center.y + a.e1.y * c + a.e2.y * s - p.y, a.center.z + a.e1.z * c + a.e2.z * s - p.z, q);
      if (onDisc(plot, range)) continue;
      canvas.put(cx + Math.round(plot.x * rx), cy + Math.round(plot.y * ry), glyph, P, R, rgb, 0.8, depth, FLAGS);
    }
  }
}

/** The target's centre (a body's, or a site's from `rel.length` on), or null for none. */
export function targetAt(v: Readonly<NavView>): Readonly<Vec3> | null {
  const t = v.target, n = v.rel.length;
  if (t >= 0 && t < n) return v.rel[t];
  const s = v.sites, k = s ? s.count : 0;
  if (s && t >= n && t - n < k) return s.rel[t - n];
  return v.station && v.station.shown && t === n + k ? v.station.rel : null;
}

function fits(canvas: CellCanvas, z: Size, reserve: number): boolean { return canvas.cols >= z.w + reserve + 2 && canvas.rows >= heightOf(z); }
