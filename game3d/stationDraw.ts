/** A station's cells (M5 E2, redrawn in M5b F4; in M5c G2 the hull itself became a mesh: stationShape.ts, props.ts,
 *  propLayer.ts). Painted into the page's cell canvas (as hazardDraw.ts) each frame: the approach lane's guide rings and
 *  lights leading into the slot (they do not turn), pulsing in (out when launching) and brighter with the bay's `glow`,
 *  and the blinking running lights set a little off the hull (hidden by it from behind). From afar, when the hull is
 *  under STATION_MIN_PX cells, a lit knot in the type's colours; the page's marker glyph stands for it farther still.
 *  Painted within STATION_LIVE. Nothing is made per frame. */
import { CRISP, type CellCanvas, Pri, type Projector, Role } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { type StationLook, lookOfDef } from './stationLook';
import type { Shape } from './stationShape';
import { shapeOfDef } from './baseShape';
import { DOCK_RANGE, type Station } from './stations';

/** The most cells a frame's station takes (the scene canvas holds 8192; hazard sites are kept 90k away). */
export const STATION_BUDGET = 3_600;
/** Painted this near; farther it is the marker glyph only. */
export const STATION_LIVE = 400_000;
/** The Depot ring's turn, radians a second. */
export const SPIN = 0.12;
/** Guide rings on the lane and dots in each. */
export const LANE_RINGS = 5, RING_DOTS = 14;
/** Under this many cells across, the knot stands for the hull (props.ts STATION_MIN_PX draws the mesh from here). */
const KNOT_PX = 1.2;
const at = { x: 0, y: 0, depth: 0 };

export class StationPainter extends HazardPainter {
  private readonly A = v3(); private readonly U = v3(); private readonly V = v3(); private readonly ctr = v3();
  private readonly o = v3();

  constructor() { super(); this.budget = STATION_BUDGET; }

  /** Local (x along the axis, y up, z side) to world (into `o`). */
  private toWorld(x: number, y: number, z: number, o: Vec3): Vec3 {
    const c = this.ctr, A = this.A, U = this.U, V = this.V;
    o.x = c.x + A.x * x + U.x * y + V.x * z; o.y = c.y + A.y * x + U.y * y + V.y * z; o.z = c.z + A.z * x + U.z * y + V.z * z;
    return o;
  }

  /** Paints the station `st`'s cells (shown, within STATION_LIVE) at clock `t` (seconds), the projector set for this
   *  frame. `sun` is unused (the mesh is lit by the renderer), kept for the call; `glow` 0..1 the bay's lights;
   *  `launch` the lane runs out. */
  paintStation(canvas: CellCanvas, proj: Projector, st: Station, t: number, _sun: Readonly<Vec3> | null = null, glow = 0, launch = false): void {
    this.used = 0;
    const d = st.def;
    if (!d || !st.shown) return;
    const c = this.ctr, cam = proj.camPos;
    c.x = st.rel.x; c.y = st.rel.y; c.z = st.rel.z;
    const dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
    if (dist > STATION_LIVE) return;
    this.c = canvas; this.p = proj; this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    const A = this.A, U = this.U, V = this.V, S = shapeOfDef(d), L = lookOfDef(d);
    A.x = d.axis.x; A.y = d.axis.y; A.z = d.axis.z; U.x = d.up.x; U.y = d.up.y; U.z = d.up.z;
    V.x = A.y * U.z - A.z * U.y; V.y = A.z * U.x - A.x * U.z; V.z = A.x * U.y - A.y * U.x;
    // tiny on screen: a lit knot in the type's colours, the marker glyph does the rest
    const px = S.reach * this.rows / (Math.max(dist, 1) * 2 * this.tanY);
    if (px < KNOT_PX) {
      if (proj.project(c, at)) {
        this.put(at.x, at.y, '◆', L.tag, 1.6, at.depth, Pri.Hull, Role.Flare, CRISP);
        this.put(at.x + 1, at.y, '·', L.edge, 0.9, at.depth, Pri.Trail, Role.Smoke, CRISP);
        this.put(at.x - 1, at.y, '·', L.edge, 0.9, at.depth, Pri.Trail, Role.Smoke, CRISP);
      }
      return;
    }
    this.lane(S, L, t, glow, launch);
    if (px > 6) this.lights(S, L, t);
  }

  /** The approach lane: guide rings out along the axis from the slot, a pulse running in (out when launching), and a
   *  light at each ring's centre. */
  private lane(S: Shape, L: StationLook, t: number, glow: number, launch: boolean): void {
    const o = this.o, s = S.slot, from = s.x + 380, step = (DOCK_RANGE + 700 - from) / (LANE_RINGS - 1), r = s.hz * 1.3;
    for (let j = 0; j < LANE_RINGS; j++) {
      const ph = ((launch ? -t * 2.4 : t * 1.2) + (launch ? -j : j) / LANE_RINGS) % 1, u = ph < 0 ? ph + 1 : ph;
      const k = 0.45 + 1.5 * (u < 0.22 ? 1 - u / 0.22 : 0) + 0.6 * glow, x = from + j * step;
      for (let i = 0; i < RING_DOTS; i++) {
        const a = i / RING_DOTS * 6.2832, cardinal = i % (RING_DOTS / 2 | 0) === 0;
        this.toWorld(x, Math.cos(a) * r * 0.55, Math.sin(a) * r, o);
        if (this.p.project(o, at)) this.put(at.x, at.y, cardinal ? '◆' : '•', L.lane, cardinal ? k * 1.2 : k * 0.8, at.depth, Pri.Hull, Role.Flare, CRISP);
      }
      this.toWorld(x, 0, 0, o);
      if (this.p.project(o, at)) this.put(at.x, at.y, '+', L.lane, k * 0.7, at.depth, Pri.Trail, Role.Flare, CRISP);
    }
  }

  /** Running lights, blinking in turn. */
  private lights(S: Shape, L: StationLook, t: number): void {
    const o = this.o, n = S.lights.length / 3;
    for (let i = 0; i < n; i++) {
      const on = ((t * 0.9 + i * 0.37) % 1.2) < 0.4;
      this.toWorld(S.lights[i * 3], S.lights[i * 3 + 1], S.lights[i * 3 + 2], o);
      if (this.p.project(o, at)) this.put(at.x, at.y, on ? '●' : '•', S.lightSide[i] ? L.lightB : L.lightA, on ? 2.4 : 0.7, at.depth, Pri.Hull, Role.Flare, CRISP);
    }
  }
}
