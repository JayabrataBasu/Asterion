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
import { FLAGS, MARGIN, paintBox } from './flightHud';
import { type Quat, type Vec3, qRotate, v3 } from './math';
import { POI_NAME } from '../src/sim/galaxy';
import {
  GLYPH, GROUP_RGB, type Bearing, type Compact, type LegendItem, Neutrals, arrowOf, bearingOf, coneCells, compact, labelAt, legendFor, rimPoint, siteGlyph, siteRgb,
  stepZoom, zoomed,
} from './radarKinds';
import { type Sites, siteTag } from './sites';
import type { Station } from './stations';
import { ROLES, TRAFFIC_CAP, type Traffic } from './traffic';
import { FOE_CAP, type Foes } from './foes';
import { FOES, RELATION_RGB } from './foeTable';
import { LOOKS, lookOf } from './stationLook';
/** The type line of a station target, by its type (made once). */
const STATION_TYPE = LOOKS.map(l => `STATION, ${l.word}`);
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
export const LOCAL_RADII = 5, LOCAL_AT = 6;
/** A target's range leaves this much room round the target. */
const TARGET_ROOM = 1.2, SYSTEM_ROOM = 1.1;
/** A fight's radar leaves this much room round the nearest hostile, and is never under FOE_MIN. */
const FOE_ROOM = 1.6, FOE_MIN = 2500;

/** The range wanted now. `toActive`: ship to the active body's centre, `radius` its radius; `farthest`: the farthest
 *  body's centre; `toTarget`: to the target's centre (-1: no target). Never less than the local range. */
export function rangeFor(toActive: number, radius: number, farthest: number, toTarget: number, toFoe = -1): number {
  const local = niceRange(LOCAL_RADII * radius);
  // hostiles about and no target: a combat radar sized to the nearest hostile (P1, B6), smaller than the local or whole-system range it replaces
  if (toTarget < 0 && toFoe >= 0) {
    const f = niceRange(Math.max(FOE_MIN, FOE_ROOM * toFoe));
    if (toActive >= LOCAL_AT * radius) return Math.min(f, niceRange(SYSTEM_ROOM * farthest));
    if (f < local) return f;
  }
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
export const MAX_STALK = 4;
export function stalkOf(h: number, range: number, ry: number): number {
  const f = h / range;
  if (!(Math.abs(f) >= 0.1)) return 0;
  const n = Math.min(MAX_STALK, Math.max(1, Math.round(Math.abs(f) * ry * 2.4)));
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
  /** Each body's short kind (system.ts `label`), for the target's type line; absent: WORLD. */
  labels?: readonly string[];
  /** The star's centre in the active body's coordinates (as `rel`), shown as a star; null for none. */
  sun?: Readonly<Vec3> | null;
  /** Ambient ships' blips (radarKinds.ts), neutral grey; F5 fills them. */
  neutral?: Neutrals | null;
  /** The ambient ships (traffic.ts): the targets after the station, one per slot (`rel.length` + sites + 1 + slot). */
  traffic?: Traffic | null;
  /** The hostiles and allies (foes.ts, M6 I4): the targets after the ambient ships (`rel.length` + sites + 1 + TRAFFIC_CAP +
   *  slot); red and green blips, and the threat on the radar's border. */
  foes?: Foes | null;
  /** The ambient ships' colour by the faction's standing (foeTable.ts Relation: 0 grey, 1 red, 2 green). */
  relation?: number;
  /** The legend line shows under the radar, and the manual range step (each step halves or doubles the range). */
  legend?: boolean; zoom?: number;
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

interface Size {
  w: number; rx: number; ry: number; text: number; big: boolean;
  rim: { dx: Int8Array; dy: Int8Array }; half: { dx: Int8Array; dy: Int8Array };
  cone: { dx: Int8Array; dy: Int8Array; left: Uint8Array };
  /** Each rim cell's turn from the top, clockwise, 0..1: the scan's ring fills in this order. */
  turn: Float32Array;
}
export function rimTurns(rim: { dx: Int8Array; dy: Int8Array }, rx: number, ry: number): Float32Array {
  const t = new Float32Array(rim.dx.length);
  for (let i = 0; i < t.length; i++) { const a = Math.atan2(rim.dx[i] / rx, rim.dy[i] / ry); t[i] = ((a + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI); }
  return t;
}
const sized = (w: number, rx: number, ry: number, text: number, big: boolean): Size => {
  const rim = rimCells(rx, ry);
  return { w, rx, ry, text, big, rim, half: rimCells(rx >> 1, ry >> 1), cone: coneCells(rx, ry, 28), turn: rimTurns(rim, rx, ry) };
};
/** The full cluster (radar 29 x 15, five lines, an optional legend line) and the small one (13 x 7, two lines). */
export const FULL = sized(46, 14, 7, 5, true);
export const SMALL = sized(24, 6, 3, 2, false);
/** The phone's: a radar 9 x 5 and the target's two lines (P12; at the top right, under the menu's corner). */
export const MINI = sized(18, 4, 2, 2, false);
/** The cluster's rows, box included; the legend line adds one to the full cluster. */
export const heightOf = (s: Size, legend = false): number => s.text + (legend && s.big ? 1 : 0) + 2 * s.ry + 3;

const LABEL = 8;
const RIM_RGB: Rgb = [0.18, 0.4, 0.5], HALF_RGB: Rgb = [0.14, 0.3, 0.38], CONE_RGB: Rgb = [0.2, 0.5, 0.5], SCALE_RGB: Rgb = [0.45, 0.8, 0.95];
const ORBIT_RGB: Rgb = [0.3, 0.5, 0.6], RING_RGB: Rgb = [0.85, 0.6, 0.3], FAR_BODY_K = 0.5;
/** Depths: the lower wins a cell of the same Pri. Labels beat the dotted rings and the cone, not a blip. */
const D_SHIP = 0, D_TARGET = 0.1, D_BLIP = 1, D_STALK = 2, D_ARC = 3, D_LABEL = 3.5, D_RIM = 4, D_CONE = 5;
const P = Pri.Hud, R = Role.Hud;
const plot: Plot = { x: 0, y: 0, h: 0 };
const cmp: Compact = { int: 0, frac: -1, unit: '' }, brg: Bearing = { sector: 0, deg: 0, vert: 0 }, rimAt = { x: 0, y: 0 };

/** A distance in compact figures (12.3k) from (x, y) rightward; the columns it takes. Makes nothing. */
export function metric(canvas: CellCanvas, x: number, y: number, v: number, rgb: Rgb, k: number, depth = 0): number {
  const c = compact(cmp, v), unit = c.unit, frac = c.frac;
  let n = canvas.digits(x, y, c.int, P, R, rgb, k, FLAGS);
  if (frac >= 0) { canvas.put(x + n, y, '.', P, R, rgb, k, depth, FLAGS); canvas.digits(x + n + 1, y, frac, P, R, rgb, k, FLAGS); n += 2; }
  if (unit) canvas.put(x + n++, y, unit, P, R, rgb, k, depth, FLAGS);
  return n;
}
/** The columns `metric` takes for `v`. */
export function metricWidth(v: number): number {
  const c = compact(cmp, v);
  return (c.int < 10 ? 1 : c.int < 100 ? 2 : c.int < 1000 ? 3 : 4) + (c.frac >= 0 ? 2 : 0) + (c.unit ? 1 : 0);
}

export class NavHud {
  /** The radar's range now (eased), and the one it is going to. */
  range = 0; goal = 0;
  /** The block's size in cells as last painted (0: not painted), the right margin included: the target's marker keeps
   *  out of it. `x`: its box's left column. */
  cols = 0; rows = 0; x = 0;
  /** Whether the legend line was painted, and the glyph size used. */
  legendShown = false; small = false;
  private toTarget = -1; private toTargetEdge = 0; private closeSpeed = 0;
  private toActive = 0; private auto = 0;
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
      // a ship under way: the closing speed is the player's against its own
      const ship = shipSlot(v, t);
      if (ship >= 0 && v.traffic) { const tr = v.traffic, f = tr.fwd[ship], sp = tr.speed[ship], d = Math.hypot(dx, dy, dz) || 1; this.closeSpeed -= sp * (f.x * dx + f.y * dy + f.z * dz) / d; }
    } else { this.toTarget = -1; this.toTargetEdge = 0; this.closeSpeed = 0; }
    let foe = -1;
    const fs = v.foes;
    if (fs && fs.enabled) for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i] || fs.side[i] !== 0) continue;
      const c = fs.rel[i], d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z);
      if (foe < 0 || d < foe) foe = d;
    }
    this.auto = rangeFor(this.toActive, v.radii[v.active] ?? 1, far, this.toTarget, foe);
    this.goal = zoomed(this.auto, v.zoom ?? 0, niceRange);
    if (!(this.range > 0) || !(dt > 0) || dt > 1) this.range = this.goal;
    else {
      this.range += (this.goal - this.range) * (1 - Math.exp(-3 * dt));
      if (Math.abs(this.goal - this.range) < this.goal * 1e-3) this.range = this.goal;
    }
  }

  get distance(): number { return this.toTargetEdge; }
  get closingSpeed(): number { return this.closeSpeed; }
  /** A key step of the manual range: -1 closer in, +1 farther out; false at the end of the steps. */
  zoomBy(by: number): boolean {
    const v = this.view, z = v.zoom ?? 0, n = stepZoom(z, by);
    v.zoom = n;
    return n !== z;
  }

  /** Writes the cluster at the bottom right, the small one when `small` or when the full one has no room beside a
   *  block of `reserve` columns at the bottom left. Nothing when not even that fits. Sets `cols`, `rows` and `x`. */
  paint(canvas: CellCanvas, small = false, reserve = 0, mini = false, thin = false): void {
    this.cols = 0; this.rows = 0; this.legendShown = false;
    let s = mini ? MINI : small ? SMALL : FULL;
    if (!fits(canvas, s, reserve)) { s = SMALL; if (!fits(canvas, s, reserve)) return; }
    const v = this.view, legend = !!v.legend && s.big && canvas.rows >= heightOf(s, true);
    this.legendShown = legend; this.small = s === SMALL || s === MINI;
    const w = s.w, h = heightOf(s, legend), x0 = canvas.cols - w - MARGIN;
    this.cols = w + MARGIN; this.rows = h; this.x = x0;
    const big = s.big;
    // words on the top border, written before the box so that its cells are not the border's
    if (big) {
      canvas.gap(x0 + 1, h - 1, P, R, FLAGS);
      canvas.text(x0 + 2, h - 1, 'RANGE', P, R, STYLE.title, 1, FLAGS);
      canvas.gap(x0 + 7, h - 1, P, R, FLAGS);
      const n = metric(canvas, x0 + 8, h - 1, this.goal, STYLE.title, 1);
      const zoom = v.zoom ?? 0;
      canvas.gap(x0 + 8 + n, h - 1, P, R, FLAGS);
      canvas.text(x0 + 9 + n, h - 1, zoom === 0 ? 'AUTO' : 'SET', P, R, zoom === 0 ? STYLE.text : STYLE.sel, 1, FLAGS);
      canvas.gap(x0 + 9 + n + (zoom === 0 ? 4 : 3), h - 1, P, R, FLAGS);
      const keys = '[ ] SCALE  V LEGEND', kx = x0 + w - 2 - keys.length;
      canvas.text(kx, h - 1, keys, P, R, STYLE.text, 0.8, FLAGS);
      for (let i = -1; i <= keys.length; i++) canvas.gap(kx + i, h - 1, P, R, FLAGS);
    } else {
      // the small one: the range alone
      canvas.gap(x0 + 1, h - 1, P, R, FLAGS);
      const n = metric(canvas, x0 + 2, h - 1, this.goal, STYLE.title, 1);
      canvas.gap(x0 + 2 + n, h - 1, P, R, FLAGS);
    }
    // the scan's line on the bottom border, likewise
    // and, at its right end, TRAFFIC and the ships in range (the radar's blips are tiny at a system's range)
    const tn = v.traffic && v.traffic.enabled ? v.traffic.shown : 0, tt = tn > 0 && big ? `TRAFFIC ${tn}` : '';
    const sp = v.scanPrompt;
    if (big && sp) {
      const room = w - 6 - (tt ? tt.length + 3 : 0), t = sp.length > room ? sp.slice(0, room) : sp;
      canvas.text(x0 + 2, 0, t, P, R, v.scanProgress > 0 ? STYLE.sel : STYLE.title, 1, FLAGS);
      for (let i = 1; i <= t.length + 2; i++) canvas.gap(x0 + i, 0, P, R, FLAGS);
    }
    let right = x0 + w - 2;
    if (tt) {
      const tx = right - tt.length;
      canvas.text(tx, 0, tt, P, R, RELATION_RGB[v.relation ?? 0] as Rgb, 1, FLAGS);
      for (let i = -1; i <= tt.length; i++) canvas.gap(tx + i, 0, P, R, FLAGS);
      right = tx - 2;
    }
    // the threat beside it: the hostiles near and the nearest's distance, in red
    const fs = v.foes, hn = fs && fs.enabled ? Math.min(fs.hostiles, FOE_CAP) : 0;
    if (hn > 0 && big && Number.isFinite(fs!.nearest)) {
      const word = HOSTILE_TEXT[hn], dw = metricWidth(fs!.nearest), tx = right - word.length - 1 - dw;
      if (tx > x0 + 2) {
        canvas.text(tx, 0, word, P, R, RELATION_RGB[1] as Rgb, 1.1, FLAGS);
        metric(canvas, tx + word.length + 1, 0, fs!.nearest, RELATION_RGB[1] as Rgb, 1);
        for (let i = -1; i <= word.length + 1 + dw; i++) canvas.gap(tx + i, 0, P, R, FLAGS);
      }
    }
    paintBox(canvas, x0, w, h, s === MINI || (thin && s !== FULL));
    const cx = x0 + (w >> 1), cy = s.text + (legend ? 1 : 0) + 1 + s.ry, range = this.range > 0 ? this.range : this.goal || 1;
    // the radar's own cells first (the box's cells below them are gaps filled at the end)
    this.radar(canvas, s, cx, cy, range);
    this.lines(canvas, s, x0, legend);
    // every empty cell inside the box is a solid gap, so nothing of the world shows through
    for (let yy = 1; yy < h - 1; yy++) for (let xx = x0 + 1; xx < x0 + w - 1; xx++) canvas.gap(xx, yy, P, R, FLAGS);
  }

  /** What the target is, as its type line says: a body's kind, a site's name, the station. */
  private typeOf(t: number): string {
    const v = this.view, n = v.rel.length;
    const fo = foeSlot(v, t);
    if (fo >= 0) return FOES[v.foes!.kind[fo]].name;
    if (t < n) return v.labels?.[t] ?? 'WORLD';
    const s = v.sites, k = s ? s.count : 0;
    const ship = shipSlot(v, t);
    if (ship >= 0) return v.traffic ? ROLES[v.traffic.role[ship]].name : 'SHIP';
    return t - n < k ? (s!.list[t - n].kind === 0 ? siteTag(0, s!.list[t - n].seed) : POI_NAME[s!.list[t - n].kind] ?? 'SITE') : v.station?.def ? STATION_TYPE[v.station.def.type] ?? 'STATION' : 'STATION';
  }
  private glyphOf(t: number): string {
    const v = this.view, n = v.rel.length, s = v.sites, k = s ? s.count : 0;
    if (shipSlot(v, t) >= 0) return GLYPH.neutral;
    if (foeSlot(v, t) >= 0) return '◆';
    return t < n ? GLYPH.world : t - n < k ? siteGlyph(s!.list[t - n].kind) : v.station?.def ? lookOf(v.station.def.type).glyph : GLYPH.station;
  }
  private rgbOf(t: number): Rgb {
    const v = this.view, n = v.rel.length, s = v.sites, k = s ? s.count : 0;
    if (shipSlot(v, t) >= 0) return RELATION_RGB[v.relation ?? 0] as Rgb;
    const fo = foeSlot(v, t);
    if (fo >= 0) return RELATION_RGB[v.foes!.side[fo] === 0 ? 1 : 2] as Rgb;
    return t < n ? GROUP_RGB.world : t - n < k ? siteRgb(s!.list[t - n].kind, s!.list[t - n].seed) : GROUP_RGB.station;
  }

  /** The readout under the radar: the legend, then the target in labelled lines and the system. */
  private lines(canvas: CellCanvas, s: Size, x0: number, legend: boolean): void {
    const v = this.view, w = s.w, t = v.target, has = t >= 0 && t < v.names.length, tx = x0 + 2, text = COLOUR.hud, y = s.text;
    const name = has ? v.names[t] : '--';
    if (!s.big) {
      canvas.text(tx, y, 'TGT', P, R, text, 0.8, FLAGS);
      canvas.text(tx + 4, y, name.length > w - 8 ? name.slice(0, w - 8) : name, P, R, has ? STYLE.sel : text, 1, FLAGS);
      canvas.text(tx, y - 1, 'DIST', P, R, text, 0.8, FLAGS);
      if (has) {
        const n = metric(canvas, tx + 5, y - 1, this.toTargetEdge, text, 1);
        this.bearing(canvas, tx + 6 + n, y - 1, false);
      } else canvas.text(tx + 5, y - 1, '--', P, R, text, 1, FLAGS);
      return;
    }
    const max = w - 4 - LABEL;
    if (legend) {
      const items: readonly LegendItem[] = legendFor(w - 4);
      let x = tx;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        canvas.put(x, y + 1, it.glyph, P, R, GROUP_RGB[it.group], 1, 0, FLAGS);
        canvas.text(x + 1, y + 1, it.word, P, R, STYLE.text, 0.9, FLAGS);
        x += it.word.length + 2;
      }
    }
    canvas.text(tx, y, 'TARGET', P, R, text, 0.8, FLAGS);
    canvas.text(tx, y - 1, 'TYPE', P, R, text, 0.8, FLAGS);
    canvas.text(tx, y - 2, 'DIST', P, R, text, 0.8, FLAGS);
    canvas.text(tx, y - 3, 'BEARING', P, R, text, 0.8, FLAGS);
    if (has) {
      const rgb = this.rgbOf(t);
      canvas.put(tx + LABEL, y, this.glyphOf(t), P, R, rgb, 1, 0, FLAGS);
      canvas.text(tx + LABEL + 2, y, name.length > max - 2 ? name.slice(0, max - 2) : name, P, R, STYLE.sel, 1, FLAGS);
      const type = this.typeOf(t);
      canvas.text(tx + LABEL, y - 1, type.length > max ? type.slice(0, max) : type, P, R, rgb, 1, FLAGS);
      metric(canvas, tx + LABEL, y - 2, this.toTargetEdge, text, 1);
      const closes = this.closeSpeed >= 0;
      canvas.text(tx + 17, y - 2, closes ? 'CLOSING' : 'OPENING', P, R, text, 0.8, FLAGS);
      metric(canvas, tx + 25, y - 2, Math.abs(this.closeSpeed), closes ? text : STYLE.sel, 1);
      this.bearing(canvas, tx + LABEL, y - 3, true);
    } else {
      canvas.text(tx + LABEL, y, '--', P, R, text, 1, FLAGS); canvas.text(tx + LABEL, y - 1, '--', P, R, text, 1, FLAGS);
      canvas.text(tx + LABEL, y - 2, '--', P, R, text, 1, FLAGS); canvas.text(tx + LABEL, y - 3, '--', P, R, text, 1, FLAGS);
    }
    // the system and its star, one line
    const sys = v.system.length > max ? v.system.slice(0, max) : v.system;
    canvas.text(tx, y - 4, sys, P, R, STYLE.title, 1, FLAGS);
    const sx = tx + sys.length;
    if (sx + 5 < x0 + w - 2) {
      canvas.text(sx, y - 4, ' - ', P, R, text, 0.6, FLAGS);
      const star = v.star, room = x0 + w - 2 - (sx + 3);
      canvas.text(sx + 3, y - 4, star.length > room ? star.slice(0, room) : star, P, R, text, 0.8, FLAGS);
    }
  }

  /** The target's bearing from the nose: the arrow, the angle off the nose, and (with `long`) UP or DOWN. */
  private bearing(canvas: CellCanvas, x: number, y: number, long: boolean): void {
    const v = this.view, c = targetAt(v);
    if (!c) return;
    const p = v.pos;
    toRadar(plot, c.x - p.x, c.y - p.y, c.z - p.z, v.q);
    const b = bearingOf(brg, plot.x, plot.y, plot.h);
    canvas.put(x, y, arrowOf(plot.x, plot.y), P, R, STYLE.sel, 1, 0, FLAGS);
    if (!long) return;
    const n = canvas.digits(x + 2, y, b.deg, P, R, COLOUR.hud, 1, FLAGS);
    canvas.put(x + 2 + n, y, '°', P, R, COLOUR.hud, 1, 0, FLAGS);
    if (b.vert !== 0) canvas.text(x + 4 + n, y, b.vert > 0 ? 'UP' : 'DOWN', P, R, STYLE.sel, 1, FLAGS);
  }

  /** The disc: rims, cone, arcs, blips, stalks, the target and the ship. */
  private radar(canvas: CellCanvas, s: Size, cx: number, cy: number, range: number): void {
    const v = this.view, p = v.pos, q = v.q, rx = s.rx, ry = s.ry;
    for (let i = 0; i < s.rim.dx.length; i++) canvas.put(cx + s.rim.dx[i], cy + s.rim.dy[i], '·', P, R, RIM_RGB, 1, D_RIM, FLAGS);
    if (s.big) {
      for (let i = 0; i < s.half.dx.length; i++) canvas.put(cx + s.half.dx[i], cy + s.half.dy[i], '·', P, R, HALF_RGB, 1, D_RIM, FLAGS);
      // the ring scale: what each ring is, on its bottom, behind the ship
      this.ringLabel(canvas, cx, cy - ry, this.goal || range);   // the header's figure, not the easing one (B9)
      this.ringLabel(canvas, cx, cy - (ry >> 1), (this.goal || range) / 2);
    }
    // the forward cone: the edges of what is ahead
    for (let i = 0; i < s.cone.dx.length; i++) canvas.put(cx + s.cone.dx[i], cy + s.cone.dy[i], s.cone.left[i] ? '╲' : '╱', P, R, CONE_RGB, 0.7, D_CONE, FLAGS);
    if (v.orbit) this.arc(canvas, v.orbit, '°', ORBIT_RGB, D_ARC, cx, cy, rx, ry, range);
    if (v.ring) this.arc(canvas, v.ring, '•', RING_RGB, D_ARC, cx, cy, rx, ry, range);
    // the star, the bodies, the moon
    if (v.sun) this.blip(canvas, v.sun.x - p.x, v.sun.y - p.y, v.sun.z - p.z, q, GLYPH.star, GROUP_RGB.star, D_BLIP, cx, cy, rx, ry, range, 0, 1);
    for (let i = 0; i < v.rel.length; i++) {
      if (i === v.target) continue;
      this.blip(canvas, v.rel[i].x - p.x, v.rel[i].y - p.y, v.rel[i].z - p.z, q, GLYPH.world, GROUP_RGB.world, D_BLIP, cx, cy, rx, ry, range, 0, 1);
    }
    if (v.moon) this.blip(canvas, v.moon.center.x - p.x, v.moon.center.y - p.y, v.moon.center.z - p.z, q, GLYPH.moon, GROUP_RGB.moon, D_BLIP, cx, cy, rx, ry, range, 0, 1);
    // the sites known: each kind's glyph in its group's colour, dimmer once scanned and once resolved
    const st = v.sites, n = v.rel.length;
    if (st && st.enabled) for (let i = 0; i < st.count; i++) {
      if (!st.shown(i) || n + i === v.target) continue;
      const k = st.list[i].kind, c = st.rel[i], state = st.list[i].state;
      this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, siteGlyph(k), siteRgb(k, st.list[i].seed), D_BLIP, cx, cy, rx, ry, range, 0,
        state === 'resolved' ? 0.45 : state === 'scanned' ? 0.7 : 1);
    }
    // the station
    const sn = v.station, si = n + (st ? st.count : 0);
    if (sn && sn.shown && si !== v.target) this.blip(canvas, sn.rel.x - p.x, sn.rel.y - p.y, sn.rel.z - p.z, q, sn.def ? lookOf(sn.def.type).glyph : GLYPH.station, GROUP_RGB.station, D_BLIP, cx, cy, rx, ry, range, 0, 1);
    // the surface signals in sight: a wreck or a detected marker, near
    const sg = v.signals;
    if (sg && sg.enabled) for (let i = 0; i < sg.list.length; i++) {
      if (!sg.shown(i)) continue;
      const c = sg.list[i].pos;
      this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, sg.list[i].kind === 1 ? '%' : '+', GROUP_RGB.salvage, D_BLIP, cx, cy, rx, ry, range, 0, 1);
    }
    // ambient ships: grey, or the faction's standing's colour
    const nu = v.neutral, trgb = RELATION_RGB[v.relation ?? 0] as Rgb;
    if (nu) for (let i = 0; i < nu.count; i++) {
      const c = nu.rel[i];
      this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, GLYPH.neutral, trgb, D_BLIP, cx, cy, rx, ry, range, 0, 1);
    }
    // hostiles red, allies green, over the rest
    const fs = v.foes;
    if (fs && fs.enabled) for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i]) continue;
      const c = fs.rel[i];
      this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, '◆', RELATION_RGB[fs.side[i] === 0 ? 1 : 2] as Rgb, D_BLIP, cx, cy, rx, ry, range, 0, 1.3);
    }
    const t = v.target, c = targetAt(v);
    if (c) this.blip(canvas, c.x - p.x, c.y - p.y, c.z - p.z, q, t < n ? GLYPH.target : this.glyphOf(t), STYLE.sel, D_TARGET, cx, cy, rx, ry, range, 1, 1);
    // the scan's ring: the rim fills clockwise from the top
    const f = v.scanProgress;
    if (f > 0) for (let i = 0; i < s.rim.dx.length; i++) if (s.turn[i] < f) canvas.put(cx + s.rim.dx[i], cy + s.rim.dy[i], '●', P, R, STYLE.sel, 1, -1, FLAGS);
    canvas.put(cx, cy, GLYPH.ship, P, R, COLOUR.hudSel, 1, D_SHIP, FLAGS);
  }

  /** A ring's distance, centred on (x, y). */
  private ringLabel(canvas: CellCanvas, x: number, y: number, v: number): void {
    const n = metricWidth(v);
    metric(canvas, x - (n >> 1), y, v, SCALE_RGB, 0.85, D_LABEL);
  }

  /** One blip. `kind` 0: a plain one (past the range it is dimmed on the rim); 1: the target (bracketed in range, an arrow
   *  on the rim with its distance past it). */
  private blip(canvas: CellCanvas, dx: number, dy: number, dz: number, q: Quat, glyph: string, rgb: Rgb, depth: number,
    cx: number, cy: number, rx: number, ry: number, range: number, kind: number, dim: number): void {
    toRadar(plot, dx, dy, dz, q);
    const h = plot.h, far = onDisc(plot, range), r = Math.hypot(plot.x, plot.y);
    const col = cx + Math.round(plot.x * rx), base = cy + Math.round(plot.y * ry);
    const n = far ? 0 : stalkOf(h, range, ry), top = base + n;
    if (kind === 1) {
      if (far) {
        // off the radar: an arrow on the rim toward it, and its distance beside the arrow
        const a = rimPoint(rimAt, plot.x, plot.y, rx, ry), mx = cx + a.x, my = cy + a.y;
        canvas.put(mx, my, arrowOf(plot.x, plot.y), P, R, STYLE.sel, 1, D_TARGET, FLAGS);
        const len = metricWidth(this.toTargetEdge);
        metric(canvas, labelAt(mx, cx, len), my, this.toTargetEdge, STYLE.sel, 1, D_TARGET);
        return;
      }
      canvas.put(col - 1, top, '[', P, R, STYLE.sel, 1, D_TARGET, FLAGS);
      canvas.put(col + 1, top, ']', P, R, STYLE.sel, 1, D_TARGET, FLAGS);
    }
    // a stalk: a foot tick on the plane and a line up or down to the body; dimmer the farther out it stands
    if (n !== 0) {
      const k = (0.9 - 0.45 * Math.min(1, r)) * dim;
      canvas.put(col, base, n > 0 ? '┴' : '┬', P, R, rgb, k, D_STALK, FLAGS);
      const step = n > 0 ? 1 : -1;
      for (let y = base + step; y !== top; y += step) canvas.put(col, y, '│', P, R, rgb, k * 0.85, D_STALK, FLAGS);
    }
    // past the range a body keeps its glyph, dimmed, on the rim
    canvas.put(col, top, glyph, P, R, rgb, far && kind === 0 ? FAR_BODY_K * dim : dim, depth, FLAGS);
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
  const ship = shipSlot(v, t);
  if (ship >= 0) return v.traffic && v.traffic.isShown(ship) ? v.traffic.rel[ship] : null;
  const fo = foeSlot(v, t);
  if (fo >= 0) return v.foes!.enabled && v.foes!.live[fo] ? v.foes!.rel[fo] : null;
  return v.station && v.station.shown && t === n + k ? v.station.rel : null;
}

/** The slot of an ambient ship when the target `t` is one (they come after the station), else -1. */
export function shipSlot(v: Readonly<NavView>, t: number): number {
  if (!v.traffic) return -1;
  const s = t - (v.rel.length + (v.sites ? v.sites.count : 0) + 1);
  return s >= 0 && s < v.traffic.ship.length ? s : -1;
}

/** The slot of a foe when the target `t` is one (they come after the ambient ships), else -1. */
export function foeSlot(v: Readonly<NavView>, t: number): number {
  if (!v.foes) return -1;
  const s = t - (v.rel.length + (v.sites ? v.sites.count : 0) + 1 + TRAFFIC_CAP);
  return s >= 0 && s < FOE_CAP ? s : -1;
}
const HOSTILE_TEXT = Array.from({ length: FOE_CAP + 1 }, (_, n) => `HOSTILE ${n}`);

function fits(canvas: CellCanvas, z: Size, reserve: number): boolean { return canvas.cols >= z.w + MARGIN + reserve + 2 && canvas.rows >= heightOf(z); }
