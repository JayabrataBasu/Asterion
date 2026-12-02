/** A station (M5 E2), painted as character cells into the page's cell canvas (as hazardDraw.ts): a turning ring (two
 *  edge circles, ribs across and lit windows that go round with it), four spokes to the hub, the spindle along the axis,
 *  the lit docking bay at its front end in a square frame, red and green running lights blinking, and the approach lane:
 *  lights out from the bay that run in toward it. No shader, no mesh: one more painter on its own cell budget, so the
 *  hazards' is untouched. Painted within STATION_LIVE; farther, the page's marker glyph stands for it. Nothing is made
 *  per frame. */
import { CRISP, type CellCanvas, Pri, type Projector, Role, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { v3 } from './math';
import { DOCK_RANGE, RING_HALF, SPINDLE_HALF, STATION_RING, type Station } from './stations';

/** The most cells a frame's station takes. */
export const STATION_BUDGET = 1_800;
/** Painted this near; farther it is the marker glyph only. */
export const STATION_LIVE = 400_000;
/** The ring's turn, radians a second. */
export const SPIN = 0.12;
const RING_STEPS = 40, RIBS = 10, WINDOWS = 24, SPOKES = 4, LANE = 6;
const HULL: Rgb = [0.8, 0.9, 1.15], RIB: Rgb = [1.05, 1.1, 1.3], WINDOW: Rgb = [2.2, 1.8, 0.9], BAY: Rgb = [2.6, 2.1, 1.0];
const FRAME: Rgb = [1.3, 1.3, 1.5], RED: Rgb = [2.6, 0.4, 0.3], GREEN: Rgb = [0.4, 2.4, 0.6], LANE_RGB: Rgb = [0.6, 1.6, 2.4];
const at = { x: 0, y: 0, depth: 0 };

export class StationPainter extends HazardPainter {
  private readonly u1 = v3(); private readonly u2 = v3(); private readonly ctr = v3(); private readonly o = v3();

  protected override put(x: number, y: number, g: string, rgb: Rgb, k: number, depth: number, pri: Pri, role: Role, flags: number): void {
    if (this.used >= STATION_BUDGET) return;
    super.put(x, y, g, rgb, k, depth, pri, role, flags);
  }

  /** Paints the station `st` (shown, within STATION_LIVE) at clock `t` (seconds), the projector set for this frame. */
  paintStation(canvas: CellCanvas, proj: Projector, st: Station, t: number): void {
    this.used = 0;
    const d = st.def;
    if (!d || !st.shown) return;
    const c = this.ctr, cam = proj.camPos;
    c.x = st.rel.x; c.y = st.rel.y; c.z = st.rel.z;
    if (Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z) > STATION_LIVE) return;
    this.c = canvas; this.p = proj; this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    const A = d.axis, u1 = this.u1, u2 = this.u2;
    u1.x = d.up.x; u1.y = d.up.y; u1.z = d.up.z;
    u2.x = A.y * u1.z - A.z * u1.y; u2.y = A.z * u1.x - A.x * u1.z; u2.z = A.x * u1.y - A.y * u1.x;
    const th0 = t * SPIN, R = STATION_RING;
    // the ring: two edge circles
    for (let e = -1; e <= 1; e += 2) {
      const h = RING_HALF * e;
      for (let k = 0; k < RING_STEPS; k++) {
        const a0 = th0 + k / RING_STEPS * 6.2832, a1 = th0 + (k + 1) / RING_STEPS * 6.2832;
        const c0 = Math.cos(a0) * R, s0 = Math.sin(a0) * R, c1 = Math.cos(a1) * R, s1 = Math.sin(a1) * R;
        this.line(c.x + A.x * h + u1.x * c0 + u2.x * s0, c.y + A.y * h + u1.y * c0 + u2.y * s0, c.z + A.z * h + u1.z * c0 + u2.z * s0,
          c.x + A.x * h + u1.x * c1 + u2.x * s1, c.y + A.y * h + u1.y * c1 + u2.y * s1, c.z + A.z * h + u1.z * c1 + u2.z * s1,
          '▒', '░', HULL, 0.9, 0.9, Pri.Trail, Role.Smoke, CRISP, false);
      }
    }
    // ribs across the band, turning with it
    for (let k = 0; k < RIBS; k++) {
      const a = th0 + k / RIBS * 6.2832, cs = Math.cos(a) * R, sn = Math.sin(a) * R;
      const x = c.x + u1.x * cs + u2.x * sn, y = c.y + u1.y * cs + u2.y * sn, z = c.z + u1.z * cs + u2.z * sn;
      this.line(x - A.x * RING_HALF, y - A.y * RING_HALF, z - A.z * RING_HALF, x + A.x * RING_HALF, y + A.y * RING_HALF, z + A.z * RING_HALF,
        '█', '▓', RIB, 1.1, 1.1, Pri.Trail, Role.Smoke, CRISP, false);
    }
    // lit windows round the middle of the band
    for (let k = 0; k < WINDOWS; k++) {
      const a = th0 + (k + 0.5) / WINDOWS * 6.2832, o = this.o;
      o.x = c.x + (u1.x * Math.cos(a) + u2.x * Math.sin(a)) * R; o.y = c.y + (u1.y * Math.cos(a) + u2.y * Math.sin(a)) * R;
      o.z = c.z + (u1.z * Math.cos(a) + u2.z * Math.sin(a)) * R;
      if (proj.project(o, at)) this.put(at.x, at.y, '•', WINDOW, 1.4, at.depth, Pri.Hull, Role.Flare, CRISP);
    }
    // spokes to the hub
    for (let k = 0; k < SPOKES; k++) {
      const a = th0 + k / SPOKES * 6.2832 + 0.3, cs = Math.cos(a) * R, sn = Math.sin(a) * R;
      this.line(c.x, c.y, c.z, c.x + u1.x * cs + u2.x * sn, c.y + u1.y * cs + u2.y * sn, c.z + u1.z * cs + u2.z * sn,
        '│', '·', HULL, 0.7, 0.8, Pri.Trail, Role.Smoke, CRISP, false);
    }
    // the spindle and its hub
    const S = SPINDLE_HALF;
    this.line(c.x - A.x * S, c.y - A.y * S, c.z - A.z * S, c.x + A.x * S, c.y + A.y * S, c.z + A.z * S, '█', '▓', RIB, 1.0, 1.0, Pri.Trail, Role.Smoke, CRISP, true);
    this.blob(c, 320, 4, '▓', '▒', HULL, 0.9, Pri.Trail, Role.Smoke, CRISP);
    // the docking bay: a lit mouth in a square frame at the front end
    const b = this.o, F = 300;
    b.x = c.x + A.x * S; b.y = c.y + A.y * S; b.z = c.z + A.z * S;
    for (let k = 0; k < 4; k++) {
      const p0 = k & 1 ? 1 : -1, q0 = k & 2 ? 1 : -1, p1 = k === 0 || k === 3 ? -p0 : p0, q1 = k === 0 || k === 3 ? q0 : -q0;
      this.line(b.x + (u1.x * p0 + u2.x * q0) * F, b.y + (u1.y * p0 + u2.y * q0) * F, b.z + (u1.z * p0 + u2.z * q0) * F,
        b.x + (u1.x * p1 + u2.x * q1) * F, b.y + (u1.y * p1 + u2.y * q1) * F, b.z + (u1.z * p1 + u2.z * q1) * F,
        '█', '▓', FRAME, 1.2, 1.2, Pri.Hull, Role.Smoke, CRISP, false);
    }
    this.blob(b, 200, 3, '█', '▓', BAY, 1.6, Pri.Hull, Role.Flare, CRISP);
    // running lights: red at the stern, red and green on the ring, blinking
    const blink = (t % 1.2) < 0.35 ? 1 : 0.25, o = this.o;
    o.x = c.x - A.x * S; o.y = c.y - A.y * S; o.z = c.z - A.z * S;
    if (proj.project(o, at)) this.put(at.x, at.y, '●', RED, 2.2 * blink, at.depth, Pri.Hull, Role.Flare, CRISP);
    for (let k = 0; k < 4; k++) {
      const a = th0 + k / 4 * 6.2832 + 0.785, cs = Math.cos(a) * (R + 60), sn = Math.sin(a) * (R + 60);
      o.x = c.x + u1.x * cs + u2.x * sn; o.y = c.y + u1.y * cs + u2.y * sn; o.z = c.z + u1.z * cs + u2.z * sn;
      if (proj.project(o, at)) this.put(at.x, at.y, '●', k & 1 ? GREEN : RED, 2.2 * ((k & 1) ? 1.25 - blink : blink), at.depth, Pri.Hull, Role.Flare, CRISP);
    }
    // the approach lane: lights out along the axis, a pulse running in toward the bay
    for (let j = 0; j < LANE; j++) {
      const out = S + 500 + j * (DOCK_RANGE - S) / LANE, ph = (t * 1.5 + j / LANE) % 1;
      o.x = c.x + A.x * out; o.y = c.y + A.y * out; o.z = c.z + A.z * out;
      if (proj.project(o, at)) this.put(at.x, at.y, '◆', LANE_RGB, 0.5 + 1.6 * (ph < 0.25 ? 1 - ph * 4 : 0), at.depth, Pri.Hull, Role.Flare, CRISP);
    }
  }
}
