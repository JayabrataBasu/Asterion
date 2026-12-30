/** The ambient ships' cells (M5b F5; in M5c G2 the hulls became meshes: shipShapes.ts, props.ts, propLayer.ts), painted
 *  into the page's cell canvas as the sites' and the station's are (hazardDraw.ts). For each shown ship: its running
 *  lights, set just off the hull and turning with it (a drifter tumbles): red to port, green to starboard, a white strobe;
 *  a short faint exhaust behind the engine, longer the faster it goes. From far away, under SHIP_MIN_PX cells, a ship is
 *  a blinking speck (the mesh takes over above that). A frame makes nothing and takes at most TRAFFIC_BUDGET cells. */
import { CRISP, type CellCanvas, Pri, type Projector, Role as CellRole, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { LIMITS } from './npcPose';
import { burnOf, shipBasis, thrustOf } from './props';
import { FACTION_RGB, lengthOf, shipShape } from './shipShapes';
import { TRAFFIC_CAP, type Traffic } from './traffic';

export { FACTION_RGB };
/** The most cells a frame's traffic takes (the scene canvas holds 8192). */
export const TRAFFIC_BUDGET = 1_600;
/** A trail is at most this many rows long on screen, drawn only for a ship within TRAIL_RANGE and slower than TRAIL_MAX_SPEED (not cruising in or out). */
export const TRAIL_CELLS = 6, TRAIL_RANGE = 10_000, TRAIL_MAX_SPEED = 450;
const ENGINE: readonly Rgb[] = [[3.0, 1.7, 0.6], [0.8, 2.4, 3.1], [1.8, 2.4, 3.4], [1.0, 1.8, 3.4]];
/** The streak out of cruise (or into it), the retro thrusters' and side jets' gas, and the light a ship flashes when it gives way or flees. */
const STREAK: Rgb = [1.6, 2.4, 3.6], GAS: Rgb = [2.0, 2.3, 2.6], AMBER: Rgb = [3.4, 2.0, 0.3];
export const STREAK_LEN = 2_600;
/** A lander's trail (P2b): this many rows of white vapour. */
export const AIR_CELLS = 26; const VAPOUR: Rgb = [1.5, 1.55, 1.65];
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
      this.ship(c, tr.fwd[k], dist, role, tr.len[k], tr.speed[k], tr.state[k], t, seed, k, tr);
      this.drawn++;
    }
  }

  private ship(c: Vec3, f: Vec3, dist: number, role: number, length: number, speed: number, state: number, t: number, seed: number, slot: number, tr: Traffic): void {
    const fade = tr.fade[slot]; if (fade < 0.01) return;   // out of sight
    const boost = tr.boost[slot], L = length * boost, px = boost > 0 ? L * this.rows / (Math.max(dist, 1) * 2 * this.tanY) : 0, eng = ENGINE[role];
    // a strobe's blink: a short flash every 1.4 s, each ship out of step
    const ph = ((t + (seed % 97) * 0.0151 + slot * 0.37) % 1.4) / 1.4, strobe = ph < 0.1 ? 1 : 0;
    const w = tr.warp[slot];
    if (w > 0 && dist < 40_000) {   // out of cruise: a short bright streak along its way, gone in under a second
      const l = STREAK_LEN * w, o = this.o; o.x = c.x - f.x * l; o.y = c.y - f.y * l; o.z = c.z - f.z * l;
      this.line(c.x, c.y, c.z, o.x, o.y, o.z, '*', '·', STREAK, 2.4 * w, 0.2 * w, Pri.Trail, CellRole.Trail, CRISP, false);
      if (this.p.project(c, at)) this.put(at.x, at.y, '✦', STREAK, 3 * w, at.depth, Pri.Hull, CellRole.Flare, CRISP);
    }
    // a speck: a blinking light only
    if (boost <= 0) {
      if (!this.p.project(c, at)) return;
      // P6b: a far ship's signature: the white strobe, between flashes a red or green nav light (a slow alternation, each ship out of step)
      // and, when it is under way, the engine's glint a cell behind it in the engine's colour
      const nav = ((t * 0.7 + slot * 0.37 + (seed % 89) * 0.011) % 1) < 0.5 ? RED : GREEN;
      this.put(at.x, at.y, strobe ? '✦' : '·', strobe ? WHITE : nav, (strobe ? 2.6 : 1.1) * fade, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      if (speed > 8 && !strobe) { const q = this.o; q.x = c.x - f.x * dist * 0.004; q.y = c.y - f.y * dist * 0.004; q.z = c.z - f.z * dist * 0.004; if (this.p.project(q, at)) this.put(at.x, at.y, '·', eng, 0.8 * fade * Math.min(1, speed / 60), at.depth, Pri.Trail, CellRole.Flare, CRISP); }
      return;
    }
    const F = this.F, U = this.U, R = this.R, o = this.o, shape = shipShape(role, seed), k = L / lengthOf(shape);
    shipBasis(f, role, seed, t, F, U, R, this.t1, this.t2, tr.bank[slot] + tr.roll[slot], tr.upv[slot]);
    const thrust = thrustOf(speed), launch = tr.launch[slot], burning = 1 + 0.6 * burnOf(launch);
    // the engine's light: a bright point just behind the stern, on every ship that is big enough to see (the mesh has the rest)
    const rx = c.x - F.x * L * 0.58, ry = c.y - F.y * L * 0.58, rz = c.z - F.z * L * 0.58;   // just clear of the hull, so the mesh does not hide it
    const dot = Math.min(1, Math.max(0, (28 - px) / 6)) * Math.min(1, px / 4);   // it comes and goes with the size, never at once
    if (dot > 0.05) {   // far: a bright point at the stern, always lit (a ship at 10k is still found by its engine)
      o.x = rx; o.y = ry; o.z = rz;
      if (this.p.project(o, at)) this.put(at.x, at.y, '●', eng, (2.2 + 1.4 * thrust) * burning * dot * fade, at.depth, Pri.Hull, CellRole.Flare, CRISP);
    }
    // the trail: the places the ship has been, joined, fading with age and stretched with the hull's blow-up
    // only a ship that is moving under its own power (not cruising in or out) and near: short, thin, one colour (M6 J2)
    if (state === 1 && speed > 3 && speed < TRAIL_MAX_SPEED && dist < TRAIL_RANGE && px >= 1.2) this.trail(c, F, rx, ry, rz, boost, eng, thrust, Math.min(1, speed / 30, (TRAIL_MAX_SPEED - speed) / 120, (TRAIL_RANGE - dist) / 1_500), slot, tr, 2 * dist * this.tanY / this.rows);
    if (launch >= 0 && dist < TRAIL_RANGE) this.burst(rx, ry, rz, launch, seed, eng);
    if (px < 2.5) return;   // a few cells: the mesh alone reads better than lights over it
    const Lp = shape.lights, Lk = shape.lightKind, acc = tr.acc[slot], lim = LIMITS[tr.def(slot)?.kin ?? role];
    // gives way or flees: an amber light flashing fast, over the hull
    if (tr.alert[slot] > 0.3 && (t * 3 + slot * 0.3) % 1 < 0.5) { o.x = c.x + U.x * L * 0.14; o.y = c.y + U.y * L * 0.14; o.z = c.z + U.z * L * 0.14; if (this.p.project(o, at)) this.put(at.x, at.y, '◆', AMBER, 2.8, at.depth, Pri.Hull, CellRole.Flare, CRISP); }
    if (px >= 6) {
      // braking: two puffs ahead of the bow, thrown forward; turning: a jet at the bow on the outer side, one at the stern on the inner
      const brake = Math.min(1, -acc / lim.aBrake), tn = tr.turn[slot], jet = Math.min(1, Math.abs(tn) * Math.max(speed, 40) / lim.aLat), ph2 = (t * 5 + slot * 0.21) % 1;
      if (brake > 0.2) for (let s = -1; s <= 1; s += 2) {
        const a = L * (0.5 + 0.10 * ph2), b = L * (0.09 + 0.05 * ph2) * s; o.x = c.x + F.x * a + R.x * b; o.y = c.y + F.y * a + R.y * b; o.z = c.z + F.z * a + R.z * b;
        if (this.p.project(o, at)) this.put(at.x, at.y, ph2 < 0.5 ? '*' : '·', GAS, 1.9 * brake * (1.2 - ph2), at.depth, Pri.Trail, CellRole.Flare, CRISP);
      }
      if (jet > 0.35) for (let s = -1; s <= 1; s += 2) {
        const a = 0.38 * L * s, b = L * (0.12 + 0.08 * ph2) * s * Math.sign(tn); o.x = c.x + F.x * a + R.x * b; o.y = c.y + F.y * a + R.y * b; o.z = c.z + F.z * a + R.z * b;
        if (this.p.project(o, at)) this.put(at.x, at.y, ph2 < 0.5 ? '*' : '·', GAS, 1.6 * jet * (1.2 - ph2), at.depth, Pri.Trail, CellRole.Flare, CRISP);
      }
    }
    for (let i = 0; i < Lk.length; i++) {
      const x = Lp[i * 3] * k, y = Lp[i * 3 + 1] * k, z = Lp[i * 3 + 2] * k, kind = Lk[i];
      o.x = c.x + F.x * x + U.x * y + R.x * z; o.y = c.y + F.y * x + U.y * y + R.y * z; o.z = c.z + F.z * x + U.z * y + R.z * z;
      if (!this.p.project(o, at)) continue;
      if (kind === 3) {
        // the exhaust: a short faint line behind the engine
        if (px >= 6) {
          // longer as it speeds up, almost out as it brakes
          const push = Math.max(-1, Math.min(1, acc / lim.aFwd)), l = Math.min((0.14 + 0.36 * thrust + 0.4 * Math.max(0, push)) * (1 + 0.8 * Math.min(0, push)) * L, TRAIL_CELLS * (2 + 1.5 * Math.max(0, push)) * (Math.max(1, Math.hypot(o.x - this.p.camPos.x, o.y - this.p.camPos.y, o.z - this.p.camPos.z)) * this.tanY / this.rows)), bx = o.x - F.x * l, by = o.y - F.y * l, bz = o.z - F.z * l;
          this.line(o.x, o.y, o.z, bx, by, bz, '*', '·', eng, (1.8 + 1.3 * Math.max(0, push)) * thrust, 0.1, Pri.Trail, CellRole.Trail, CRISP, false);
        }
      } else if (kind === 2) {
        if (strobe) this.put(at.x, at.y, '✦', WHITE, 2.6, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      } else if (px >= 5) {
        // the running lights flicker a little, each out of step
        const fl = 1;   // steady: no flicker
        this.put(at.x, at.y, '•', kind === 0 ? RED : GREEN, 1.7 * fl, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      }
    }
  }

  /** The engine trail of slot `slot`: from the stern (rx, ry, rz) back through the ring's places, one colour, fading with
   *  its length, never longer than TRAIL_CELLS rows on screen (`row` is the units a row spans at the ship). */
  private trail(c: Vec3, F: Vec3, rx: number, ry: number, rz: number, boost: number, eng: Rgb, thrust: number, show: number, slot: number, tr: Traffic, row: number): void {
    const T = tr.trails, org = tr.org, n = T.count(slot);
    if (n === 0) return;
    const air = tr.def(slot)?.lander === true, cap = (air ? AIR_CELLS : TRAIL_CELLS) * row; if (air) eng = VAPOUR;   // a lander's white trail in the air
    const bright = (0.8 + 0.8 * thrust) * show;   // it fades in and out at the edges of when it is shown
    let qx = rx, qy = ry, qz = rz, run = 0;
    for (let i = 0; i < n && run < cap; i++) {
      const o = T.at(slot, i);
      let x = c.x + (T.pts[o] - org.x - c.x) * boost, y = c.y + (T.pts[o + 1] - org.y - c.y) * boost, z = c.z + (T.pts[o + 2] - org.z - c.z) * boost;
      if ((x - rx) * F.x + (y - ry) * F.y + (z - rz) * F.z > 0) continue;   // still inside the hull: joined, the line ran forward and back and blinked with each new place
      const seg = Math.hypot(x - qx, y - qy, z - qz);
      if (seg < 1e-6) continue;
      if (run + seg > cap) { const f = (cap - run) / seg; x = qx + (x - qx) * f; y = qy + (y - qy) * f; z = qz + (z - qz) * f; }
      const l = Math.min(seg, cap - run);
      this.line(qx, qy, qz, x, y, z, air ? '=' : '·', air ? '-' : ' ', eng, bright * (1 - run / cap), bright * (1 - (run + l) / cap), Pri.Trail, CellRole.Trail, air ? 0 : CRISP, false);
      qx = x; qy = y; qz = z; run += l;
    }
  }

  /** A launch burst at the stern: sparks flying out of it in a ring for the first seconds. */
  private burst(rx: number, ry: number, rz: number, age: number, seed: number, eng: Rgb): void {
    const o = this.o; o.x = rx; o.y = ry; o.z = rz;
    if (!this.p.project(o, at)) return;
    const cx = at.x, cy = at.y, depth = at.depth, fade = 1 - age / 4, rad = 1 + age * 2.2;
    for (let i = 0; i < 12; i++) {
      const a = i * (Math.PI / 6) + (seed % 7) * 0.4 + age * 0.8;
      this.put(cx + Math.cos(a) * rad * 2, cy + Math.sin(a) * rad, i % 3 === 0 ? '✦' : i % 3 === 1 ? '*' : '·', eng, 2.4 * fade, depth, Pri.Trail, CellRole.Flare, CRISP);
    }
  }
}
