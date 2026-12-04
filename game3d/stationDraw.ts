/** A station (M5 E2, redrawn in M5b F4), painted as character cells into the page's cell canvas (as hazardDraw.ts). Each
 *  type has its own hull (stationShape.ts: the Depot's turning cuboctahedron, the Armory's spiked keep, the Black market's
 *  patchwork of boxes) and colour code (stationLook.ts). Drawn each frame, most important first so a full budget loses
 *  the least: the lit rectangular slot on the bay face, the approach lane's guide rings and lights leading to it (they
 *  do not turn), the running lights, the hull's edges in line glyphs (only those of faces turned to the camera), spikes
 *  and masts, lit windows and panel insets, then the faces shaded by the star (sparser when they are large on screen).
 *
 *  `glow` (0..1) brightens the bay: the docking glide raises it, docked it is full, the launch lets it go; `launch` runs
 *  the lane's pulse outward. Painted within STATION_LIVE; farther, the page's marker glyph stands for it. Nothing is made
 *  per frame. */
import { CRISP, type CellCanvas, Pri, type Projector, Role, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { type StationLook, lookOf } from './stationLook';
import { type Shape, Tone, shapeOf } from './stationShape';
import { DOCK_RANGE, type Station } from './stations';

/** The most cells a frame's station takes (the scene canvas holds 8192; hazard sites are kept 90k away). */
export const STATION_BUDGET = 3_600;
/** Painted this near; farther it is the marker glyph only. */
export const STATION_LIVE = 400_000;
/** The hull's turn, radians a second. */
export const SPIN = 0.12;
/** Guide rings on the lane and dots in each. */
export const LANE_RINGS = 5, RING_DOTS = 14;
const MAXV = 64, MAXF = 32;
const at = { x: 0, y: 0, depth: 0 }, at2 = { x: 0, y: 0, depth: 0 };
const WINDOW: Rgb = [2.2, 1.8, 0.9], RUST: Rgb = [1.05, 0.6, 0.35];
const SHADE = ['·', '░', '▒', '▓'] as const;

export class StationPainter extends HazardPainter {
  private readonly A = v3(); private readonly U = v3(); private readonly V = v3(); private readonly ctr = v3();
  private readonly o = v3(); private readonly sunDir = v3();
  private readonly wv = new Float64Array(MAXV * 3);
  private readonly sx = new Float64Array(MAXV); private readonly sy = new Float64Array(MAXV); private readonly ok = new Uint8Array(MAXV);
  private readonly front = new Uint8Array(MAXF);
  private readonly px = new Float64Array(8); private readonly py = new Float64Array(8);
  private cs = 1; private sn = 0;
  private look!: StationLook;

  constructor() { super(); this.budget = STATION_BUDGET; }

  /** Local (x along the axis, y up, z side), turned by the hull's spin, to world (into `o`). */
  private toWorld(x: number, y: number, z: number, o: Vec3, spin = true): Vec3 {
    const c = this.ctr, A = this.A, U = this.U, V = this.V;
    const yy = spin ? y * this.cs - z * this.sn : y, zz = spin ? y * this.sn + z * this.cs : z;
    o.x = c.x + A.x * x + U.x * yy + V.x * zz; o.y = c.y + A.y * x + U.y * yy + V.y * zz; o.z = c.z + A.z * x + U.z * yy + V.z * zz;
    return o;
  }

  private tone(t: number): Rgb {
    const l = this.look;
    return t === Tone.Accent ? l.accent : t === Tone.Accent2 ? l.accent2 : t === Tone.Rust ? RUST : l.hull;
  }

  /** A line glyph for the screen direction from (x0, y0) to (x1, y1) (y up; a cell is twice as tall as wide). */
  private static slope(dx: number, dy: number): string {
    const ax = Math.abs(dx), ay = Math.abs(dy) * 2;
    if (ay < ax * 0.45) return '─';
    if (ax < ay * 0.45) return '│';
    return (dx > 0) === (dy > 0) ? '╱' : '╲';
  }

  /** A world segment drawn in line glyphs that follow its slope on screen. */
  private edge(ax: number, ay: number, az: number, bx: number, by: number, bz: number, rgb: Rgb, k: number, pri: Pri): void {
    const p = this.p, A = this.o;
    A.x = ax; A.y = ay; A.z = az;
    const okA = p.project(A, at);
    A.x = bx; A.y = by; A.z = bz;
    const okB = p.project(A, at2);
    const g = okA && okB ? StationPainter.slope(at2.x - at.x, at2.y - at.y) : '█';
    this.line(ax, ay, az, bx, by, bz, g, g, rgb, k, k, pri, Role.Smoke, CRISP, false);
  }

  /** Paints the station `st` (shown, within STATION_LIVE) at clock `t` (seconds), the projector set for this frame.
   *  `sun`: the star's position in the same coordinates (shading); `glow` 0..1 the bay's lights; `launch` the lane runs out. */
  paintStation(canvas: CellCanvas, proj: Projector, st: Station, t: number, sun: Readonly<Vec3> | null = null, glow = 0, launch = false): void {
    this.used = 0;
    const d = st.def;
    if (!d || !st.shown) return;
    const c = this.ctr, cam = proj.camPos;
    c.x = st.rel.x; c.y = st.rel.y; c.z = st.rel.z;
    const dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
    if (dist > STATION_LIVE) return;
    this.c = canvas; this.p = proj; this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    const A = this.A, U = this.U, V = this.V, S = shapeOf(d.type), L = this.look = lookOf(d.type);
    A.x = d.axis.x; A.y = d.axis.y; A.z = d.axis.z; U.x = d.up.x; U.y = d.up.y; U.z = d.up.z;
    V.x = A.y * U.z - A.z * U.y; V.y = A.z * U.x - A.x * U.z; V.z = A.x * U.y - A.y * U.x;
    const th = t * SPIN; this.cs = Math.cos(th); this.sn = Math.sin(th);
    // the star's direction from the station, for the shading
    const sd = this.sunDir;
    if (sun) { sd.x = sun.x - c.x; sd.y = sun.y - c.y; sd.z = sun.z - c.z; } else { sd.x = U.x + A.x * 0.5; sd.y = U.y + A.y * 0.5; sd.z = U.z + A.z * 0.5; }
    const sl = Math.hypot(sd.x, sd.y, sd.z) || 1; sd.x /= sl; sd.y /= sl; sd.z /= sl;
    // tiny on screen: a lit knot in the type's colours, the marker glyph does the rest
    const px = S.reach * this.rows / (dist * 2 * this.tanY);
    if (px < 1.2) {
      if (proj.project(c, at)) {
        this.put(at.x, at.y, '◆', L.tag, 1.6, at.depth, Pri.Hull, Role.Flare, CRISP);
        this.put(at.x + 1, at.y, '·', L.edge, 0.9, at.depth, Pri.Trail, Role.Smoke, CRISP);
        this.put(at.x - 1, at.y, '·', L.edge, 0.9, at.depth, Pri.Trail, Role.Smoke, CRISP);
      }
      return;
    }
    this.place(S);
    this.slot(S, L, glow);
    this.lane(S, L, t, glow, launch);
    this.lights(S, L, t);
    this.edges(S, L);
    this.extras(S, L, glow);
    this.fills(S);
  }

  /** World corners, screen points and which faces look at the camera. */
  private place(S: Shape): void {
    const n = Math.min(MAXV, S.verts.length / 3), wv = this.wv, o = this.o, cam = this.p.camPos;
    for (let i = 0; i < n; i++) {
      this.toWorld(S.verts[i * 3], S.verts[i * 3 + 1], S.verts[i * 3 + 2], o);
      wv[i * 3] = o.x; wv[i * 3 + 1] = o.y; wv[i * 3 + 2] = o.z;
      this.ok[i] = this.p.project(o, at) ? 1 : 0; this.sx[i] = at.x; this.sy[i] = at.y;
    }
    for (let f = 0; f < S.faces.length && f < MAXF; f++) {
      const F = S.faces[f];
      this.toWorld(F.cx, F.cy, F.cz, o);
      const cx = o.x, cy = o.y, cz = o.z;
      this.normal(F.nx, F.ny, F.nz);
      this.front[f] = this.n.x * (cam.x - cx) + this.n.y * (cam.y - cy) + this.n.z * (cam.z - cz) > 0 ? 1 : 0;
    }
  }

  /** A local direction turned to world, into `n`. */
  private normal(x: number, y: number, z: number): void {
    const A = this.A, U = this.U, V = this.V, n = this.n;
    const yy = y * this.cs - z * this.sn, zz = y * this.sn + z * this.cs;
    n.x = A.x * x + U.x * yy + V.x * zz; n.y = A.y * x + U.y * yy + V.y * zz; n.z = A.z * x + U.z * yy + V.z * zz;
  }

  /** The lit slot: a filled rectangle and its frame, on the bay face while that face looks at the camera. */
  private slot(S: Shape, L: StationLook, glow: number): void {
    if (!this.front[S.slot.face]) return;
    const s = S.slot, o = this.o, k = 1.25 + 1.4 * glow;
    let n = 0;
    for (let j = 0; j < 4; j++) {
      const y = s.y + (j === 0 || j === 3 ? -s.hy : s.hy), z = s.z + (j < 2 ? -s.hz : s.hz);
      this.toWorld(s.x + 4, y, z, o);
      if (!this.p.project(o, at)) return;
      this.px[n] = at.x; this.py[n] = at.y; n++;
    }
    this.toWorld(s.x, s.y, s.z, o);
    this.p.project(o, at);
    this.poly(n, '█', L.slot, k, at.depth * 0.995, Pri.Hull, 1);
    // the frame: the edge colour round it
    for (let j = 0; j < 4; j++) {
      const j2 = (j + 1) & 3;
      const y0 = s.y + (j === 0 || j === 3 ? -s.hy : s.hy) * 1.18, z0 = s.z + (j < 2 ? -s.hz : s.hz) * 1.08;
      const y1 = s.y + (j2 === 0 || j2 === 3 ? -s.hy : s.hy) * 1.18, z1 = s.z + (j2 < 2 ? -s.hz : s.hz) * 1.08;
      const a = this.e1, b = this.e2;
      this.toWorld(s.x + 6, y0, z0, a); this.toWorld(s.x + 6, y1, z1, b);
      this.edge(a.x, a.y, a.z, b.x, b.y, b.z, L.edge, 1.3, Pri.Hull);
    }
  }

  /** The approach lane: guide rings (not turning) out along the axis from the slot, a pulse running in (out when
   *  launching), and a light at each ring's centre. */
  private lane(S: Shape, L: StationLook, t: number, glow: number, launch: boolean): void {
    const o = this.o, s = S.slot, from = s.x + 380, step = (DOCK_RANGE + 700 - from) / (LANE_RINGS - 1), r = s.hz * 1.15;
    for (let j = 0; j < LANE_RINGS; j++) {
      const ph = ((launch ? -t * 2.4 : t * 1.2) + (launch ? -j : j) / LANE_RINGS) % 1, u = ph < 0 ? ph + 1 : ph;
      const k = 0.45 + 1.5 * (u < 0.22 ? 1 - u / 0.22 : 0) + 0.6 * glow, x = from + j * step;
      for (let i = 0; i < RING_DOTS; i++) {
        const a = i / RING_DOTS * 6.2832, cardinal = i % (RING_DOTS / 2 | 0) === 0;
        this.toWorld(x, Math.cos(a) * r * 0.55, Math.sin(a) * r, o, false);
        if (this.p.project(o, at)) this.put(at.x, at.y, cardinal ? '◆' : '•', L.lane, cardinal ? k * 1.2 : k * 0.8, at.depth, Pri.Hull, Role.Flare, CRISP);
      }
      this.toWorld(x, 0, 0, o, false);
      if (this.p.project(o, at)) this.put(at.x, at.y, '+', L.lane, k * 0.7, at.depth, Pri.Trail, Role.Flare, CRISP);
    }
  }

  /** Running lights, blinking in turn. */
  private lights(S: Shape, L: StationLook, t: number): void {
    const o = this.o, n = S.lights.length / 3;
    for (let i = 0; i < n; i++) {
      const on = ((t * 0.9 + i * 0.37) % 1.2) < 0.4;
      this.toWorld(S.lights[i * 3], S.lights[i * 3 + 1], S.lights[i * 3 + 2], o);
      if (this.p.project(o, at)) this.put(at.x, at.y, '●', S.lightSide[i] ? L.lightB : L.lightA, on ? 2.4 : 0.6, at.depth, Pri.Hull, Role.Flare, CRISP);
    }
  }

  /** The edges of the faces that look at the camera: the outline brighter. */
  private edges(S: Shape, L: StationLook): void {
    const E = S.edges, wv = this.wv;
    for (let e = 0; e < E.length; e += 4) {
      const f0 = this.front[E[e + 2]], f1 = E[e + 3] >= 0 ? this.front[E[e + 3]] : 0;
      if (!f0 && !f1) continue;
      const a = E[e] * 3, b = E[e + 1] * 3;
      this.edge(wv[a], wv[a + 1], wv[a + 2], wv[b], wv[b + 1], wv[b + 2], L.edge, f0 !== f1 ? 1.25 : 0.85, Pri.Trail);
    }
  }

  /** Spikes, barrels and masts; windows and panel insets on the faces that look at the camera; tanks. */
  private extras(S: Shape, L: StationLook, glow: number): void {
    const a = this.e1, b = this.e2, o = this.o;
    for (let i = 0; i < S.segTone.length; i++) {
      const q = i * 6;
      this.toWorld(S.segs[q], S.segs[q + 1], S.segs[q + 2], a); this.toWorld(S.segs[q + 3], S.segs[q + 4], S.segs[q + 5], b);
      this.edge(a.x, a.y, a.z, b.x, b.y, b.z, this.tone(S.segTone[i]), 1.2, Pri.Trail);
    }
    const W = S.windows;
    for (let i = 0; i < W.length; i += 4) {
      if (!this.front[W[i + 3]]) continue;
      this.toWorld(W[i], W[i + 1], W[i + 2], o);
      if (this.p.project(o, at)) this.put(at.x, at.y, '•', WINDOW, 1.2 + 0.6 * glow, at.depth, Pri.Trail, Role.Flare, CRISP);
    }
    for (let f = 0; f < S.faces.length; f++) {
      const F = S.faces[f];
      if (!this.front[f] || F.inset <= 0) continue;
      const m = F.v.length, r = F.inset, rgb = this.tone(F.tone);
      for (let j = 0; j < m; j++) {
        const p0 = F.v[j] * 3, p1 = F.v[(j + 1) % m] * 3;
        this.toWorld(F.cx + (S.verts[p0] - F.cx) * r, F.cy + (S.verts[p0 + 1] - F.cy) * r, F.cz + (S.verts[p0 + 2] - F.cz) * r, a);
        this.toWorld(F.cx + (S.verts[p1] - F.cx) * r, F.cy + (S.verts[p1 + 1] - F.cy) * r, F.cz + (S.verts[p1 + 2] - F.cz) * r, b);
        this.edge(a.x, a.y, a.z, b.x, b.y, b.z, rgb, 0.6, Pri.Trail);
      }
    }
    const T = S.tanks;
    for (let i = 0; i < T.length; i += 4) {
      this.toWorld(T[i], T[i + 1], T[i + 2], o);
      this.blob(o, T[i + 3], 6, '▒', '░', L.accent2, 0.8, Pri.Dust, Role.Smoke, CRISP);
    }
  }

  /** The faces that look at the camera, shaded by the star; large on screen, only every few cells (the budget left). */
  private fills(S: Shape): void {
    const o = this.o, sd = this.sunDir;
    let area = 0;
    for (let f = 0; f < S.faces.length; f++) if (this.front[f]) area += this.area(S, f);
    const left = this.budget - this.used;
    if (left <= 0 || area <= 0) return;
    const step = area <= left ? 1 : Math.ceil(Math.sqrt(area / left) + 0.01);
    for (let f = 0; f < S.faces.length; f++) {
      if (!this.front[f]) continue;
      const F = S.faces[f], m = F.v.length;
      let n = 0, all = true;
      for (let j = 0; j < m && n < 8; j++) { const k = F.v[j]; if (!this.ok[k]) { all = false; break; } this.px[n] = this.sx[k]; this.py[n] = this.sy[k]; n++; }
      if (!all) continue;
      this.normal(F.nx, F.ny, F.nz);
      const lit = Math.max(0, this.n.x * sd.x + this.n.y * sd.y + this.n.z * sd.z), k = 0.28 + 0.72 * lit;
      this.toWorld(F.cx, F.cy, F.cz, o);
      if (!this.p.project(o, at)) continue;
      const g = SHADE[Math.min(3, Math.floor(k * 3.6))];
      this.poly(n, g, this.tone(F.tone), 0.35 + 0.55 * k, at.depth, Pri.Dust, step);
    }
  }

  /** The screen area (cells) of face `f`, 0 when a corner is behind the camera. */
  private area(S: Shape, f: number): number {
    const v = S.faces[f].v;
    let a = 0;
    for (let j = 0; j < v.length; j++) {
      const p = v[j], q = v[(j + 1) % v.length];
      if (!this.ok[p] || !this.ok[q]) return 0;
      a += this.sx[p] * this.sy[q] - this.sx[q] * this.sy[p];
    }
    return Math.min(this.cols * this.rows, Math.abs(a) / 2);
  }

  /** A convex polygon (this.px/py, n corners) filled with `g`, every `step`-th cell in both directions. */
  private poly(n: number, g: string, rgb: Rgb, k: number, depth: number, pri: Pri, step: number): void {
    const X = this.px, Y = this.py;
    let y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; }
    const ya = Math.max(0, Math.ceil(y0 - 0.5)), yb = Math.min(this.rows - 1, Math.floor(y1 - 0.5));
    for (let y = ya; y <= yb; y++) {
      if (step > 1 && y % step) continue;
      const yc = y + 0.5;
      let xl = Infinity, xr = -Infinity;
      for (let i = 0; i < n; i++) {
        const j = i + 1 === n ? 0 : i + 1, ay = Y[i], by = Y[j];
        if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) {
          const x = X[i] + (yc - ay) / (by - ay) * (X[j] - X[i]);
          if (x < xl) xl = x; if (x > xr) xr = x;
        }
      }
      if (xl > xr) continue;
      const xa = Math.max(0, Math.ceil(xl - 0.5)), xb = Math.min(this.cols - 1, Math.floor(xr - 0.5));
      for (let x = xa; x <= xb; x++) {
        if (step > 1 && (x + (y / step | 0)) % step) continue;
        if (this.used >= this.budget) return;
        this.put(x, y, g, rgb, k, depth, pri, Role.Smoke, CRISP);
      }
    }
  }
}
