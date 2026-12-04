/** The ambient ships' cells (M5b F5; in M5c G2 the hulls became meshes: shipShapes.ts, props.ts, propLayer.ts), painted
 *  into the page's cell canvas as the sites' and the station's are (hazardDraw.ts). For each shown ship: its running
 *  lights, set just off the hull and turning with it (a drifter tumbles): red to port, green to starboard, a white strobe;
 *  a short faint exhaust behind the engine, longer the faster it goes. From far away, under SHIP_MIN_PX cells, a ship is
 *  a blinking speck (the mesh takes over above that). A frame makes nothing and takes at most TRAFFIC_BUDGET cells. */
import { CRISP, type CellCanvas, Pri, type Projector, Role as CellRole, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { SHIP_MIN_PX, shipBasis } from './props';
import { FACTION_RGB, lengthOf, shipShape } from './shipShapes';
import { ROLES, TRAFFIC_CAP, type Traffic } from './traffic';

export { FACTION_RGB };
/** The most cells a frame's traffic takes (the scene canvas holds 8192). */
export const TRAFFIC_BUDGET = 2_400;
const ENGINE: readonly Rgb[] = [[2.4, 1.3, 0.5], [0.6, 1.8, 2.4], [1.4, 1.8, 2.8], [0.8, 1.4, 3.0]];
const RED: Rgb = [3.0, 0.4, 0.35], GREEN: Rgb = [0.4, 2.8, 0.7], WHITE: Rgb = [3.2, 3.2, 3.0];
const at = { x: 0, y: 0, depth: 0 };

export class TrafficPainter extends HazardPainter {
  private readonly F = v3(); private readonly U = v3(); private readonly R = v3(); private readonly o = v3();
  private readonly t1 = v3(); private readonly t2 = v3();
  /** Ships painted in the last frame (the harness reads it). */
  drawn = 0;

  constructor() { super(); this.budget = TRAFFIC_BUDGET; }

  /** Paints every shown ship of `tr` (the ships' `rel` and `fwd` are set) for the camera `proj` holds, at the page's clock `t`. */
  paintTraffic(canvas: CellCanvas, proj: Projector, tr: Traffic, t: number): void {
    this.c = canvas; this.p = proj; this.used = 0; this.drawn = 0;
    this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    if (!tr.enabled) return;
    const cam = proj.camPos;
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!tr.isShown(k)) continue;
      const c = tr.rel[k], dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z), role = tr.role[k], seed = tr.def(k)?.seed ?? k;
      this.ship(c, tr.fwd[k], dist, role, ROLES[role].length, tr.speed[k], tr.state[k], t, seed, k);
      this.drawn++;
    }
  }

  private ship(c: Vec3, f: Vec3, dist: number, role: number, length: number, speed: number, state: number, t: number, seed: number, slot: number): void {
    const px = length * this.rows / (Math.max(dist, 1) * 2 * this.tanY), eng = ENGINE[role];
    // a strobe's blink: a short flash every 1.4 s, each ship out of step
    const ph = ((t + (seed % 97) * 0.0151 + slot * 0.37) % 1.4) / 1.4, strobe = ph < 0.1 ? 1 : 0;
    // a speck: a blinking light only
    if (px < SHIP_MIN_PX) {
      if (!this.p.project(c, at)) return;
      this.put(at.x, at.y, strobe ? '✦' : '·', strobe ? WHITE : eng, strobe ? 2.6 : 0.9, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      return;
    }
    if (px < 2.5) return;   // a few cells: the mesh alone reads better than lights over it
    const F = this.F, U = this.U, R = this.R, o = this.o, shape = shipShape(role, seed), k = length / lengthOf(shape);
    shipBasis(f, role, seed, t, F, U, R, this.t1, this.t2);
    const thrust = state === 2 ? 0.25 : Math.min(1, 0.35 + speed / 160), Lp = shape.lights, Lk = shape.lightKind;
    for (let i = 0; i < Lk.length; i++) {
      const x = Lp[i * 3] * k, y = Lp[i * 3 + 1] * k, z = Lp[i * 3 + 2] * k, kind = Lk[i];
      o.x = c.x + F.x * x + U.x * y + R.x * z; o.y = c.y + F.y * x + U.y * y + R.y * z; o.z = c.z + F.z * x + U.z * y + R.z * z;
      if (!this.p.project(o, at)) continue;
      if (kind === 3) {
        // the exhaust: a short faint line behind the engine
        if (px >= 6) {
          const l = (30 + 120 * thrust) * k, bx = o.x - F.x * l, by = o.y - F.y * l, bz = o.z - F.z * l;
          this.line(o.x, o.y, o.z, bx, by, bz, '·', ' ', eng, 0.7 * thrust, 0.05, Pri.Trail, CellRole.Trail, CRISP, false);
        }
      } else if (kind === 2) {
        if (strobe) this.put(at.x, at.y, '✦', WHITE, 2.6, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      } else if (px >= 5) this.put(at.x, at.y, '•', kind === 0 ? RED : GREEN, 1.5, at.depth, Pri.Hull, CellRole.Flare, CRISP);
    }
  }
}
