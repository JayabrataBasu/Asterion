/** The hazard sites' staging (D5), painted as character cells into the page's cell canvas (dogCells.ts), so there is no
 *  new shader: the pulsar's sweeping beam (two jets of bright dots, with a faint cone), the ion storm's cloud (lit blobs,
 *  flickering), the comet's head and its long tail, the belt's rocks. Painted only for sites in range (hazards.ts `live`).
 *  A frame takes at most BUDGET cells so the HUD never loses its own; nothing is made per frame. */
import { BEAM_FULL, type Hazards, PULSAR_JET, STORM_POINTS, STORM_RANGE, COMET_HEAD, COMET_TAIL, jetAt, axes } from './hazards';
import { Poi } from '../src/sim/galaxy';
import { CRISP, type CellCanvas, Pri, type Projector, Role, type Rgb } from './dogCells';
import { type Vec3, v3 } from './math';

/** Most cells a frame's hazards take (the canvas holds 8192; the HUD and the markers need theirs). */
export const BUDGET = 3200;
const NEAR = 0.5;
const BEAM: Rgb = [1.3, 1.9, 3.2], CONE: Rgb = [0.7, 1.1, 2.2];
const STORM_A: Rgb = [0.4, 0.6, 2.2], STORM_B: Rgb = [1.1, 0.45, 2.1], BOLT: Rgb = [2.6, 2.8, 3.2];
const HEAD: Rgb = [2.6, 3.0, 3.2], TAIL: Rgb = [0.9, 1.7, 2.7], ROCK: Rgb = [1.25, 0.85, 0.48];

const at = { x: 0, y: 0, depth: 0 }, at2 = { x: 0, y: 0, depth: 0 };

/** P8: the pulsar's beam throbs: a steady pulse (about 1.5 Hz, its own phase) between 0.55 and 1.15 of its brightness. Pure. */
export const pulsarPulse = (t: number, seed: number): number => 0.85 + 0.3 * Math.sin(t * 9.4 + (seed % 97) * 0.37);

export class HazardPainter {
  protected used = 0;
  /** The most cells a frame takes (a station's painter has its own, stationDraw.ts). */
  protected budget = BUDGET;
  protected cols = 1; protected rows = 1; protected tanY = 1;
  protected c!: CellCanvas; protected p!: Projector;
  protected readonly a = v3(); protected readonly b = v3(); protected readonly e1 = v3(); protected readonly e2 = v3();
  protected readonly side = v3(); protected readonly n = v3();

  /** Cells taken this frame (for the check). */
  get taken(): number { return this.used; }

  /** Paints the live hazards of `hz` at the Voyage clock `t`; `proj` is set for this frame's camera. */
  paint(canvas: CellCanvas, proj: Projector, hz: Hazards, t: number): void {
    this.c = canvas; this.p = proj; this.used = 0;
    this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    const sites = hz.sites;
    for (let i = 0; i < sites.count; i++) {
      if (!hz.live[i]) continue;
      switch (sites.list[i].kind) {
        case Poi.Pulsar: this.pulsar(hz, i, t); break;
        case Poi.IonStorm: this.storm(hz, i, t); break;
        case Poi.Comet: this.comet(hz, i); break;
        case Poi.OreBelt: this.belt(hz, i); break;
      }
    }
  }

  protected put(x: number, y: number, g: string, rgb: Rgb, k: number, depth: number, pri: Pri, role: Role, flags: number): void {
    if (this.used >= this.budget) return;
    this.used++;
    const c = this.c;
    c.sk = k; c.sd = depth;
    c.putS(Math.floor(x), Math.floor(y), g, pri, role, rgb, flags);
  }

  /** A world blob of `radius` at `p`, as a filled ellipse of cells. */
  protected blob(p: Vec3, radius: number, hmax: number, inner: string, edge: string, rgb: Rgb, k: number, pri: Pri, role: Role, flags: number): boolean {
    if (!this.p.project(p, at)) return false;
    const h = Math.min(hmax, radius * this.rows / (at.depth * 2 * this.tanY));
    if (at.x < -hmax * 3 || at.x > this.cols + hmax * 3 || at.y < -hmax || at.y > this.rows + hmax) return true;
    if (h < 0.5) { this.put(at.x, at.y, h < 0.25 ? '·' : edge, rgb, k, at.depth, pri, role, flags); return true; }
    const hr = Math.ceil(h), wr = Math.ceil(2 * h);
    for (let dy = -hr; dy <= hr; dy++) {
      for (let dx = -wr; dx <= wr; dx++) {
        const f = (dx * dx) / (4 * h * h) + (dy * dy) / (h * h);
        if (f > 1) continue;
        this.put(at.x + dx, at.y + dy, f < 0.45 ? inner : edge, rgb, k * (1 - 0.4 * f), at.depth, pri, role, flags);
      }
    }
    return true;
  }

  private s0 = 0; private s1 = 1;
  /** One edge of the Liang-Barsky clip, narrowing s0..s1; false when nothing is left. */
  private clip(pp: number, q: number): boolean {
    if (pp === 0) return q >= 0;
    const r = q / pp;
    if (pp < 0) { if (r > this.s1) return false; if (r > this.s0) this.s0 = r; } else { if (r < this.s0) return false; if (r < this.s1) this.s1 = r; }
    return true;
  }

  /** A world line of cells from A to B (the near plane clips it, the screen's edges too), `k0` bright at A to `k1` at B;
   *  every other cell takes `g2`. */
  protected line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, g: string, g2: string, rgb: Rgb, k0: number, k1: number,
    pri: Pri, role: Role, flags: number, thick: boolean): void {
    const A = this.a, B = this.b;
    A.x = ax; A.y = ay; A.z = az; B.x = bx; B.y = by; B.z = bz;
    this.lineAB(g, g2, rgb, k0, k1, pri, role, flags, thick);
  }

  /** As `line`, from `this.a` to `this.b` set by the caller: a hot painter fills them in place, so no coordinate is passed (V8
   *  boxes each number argument of a call it does not inline: about 0.07 MB/s with a dozen bolts in flight). */
  protected lineAB(g: string, g2: string, rgb: Rgb, k0: number, k1: number, pri: Pri, role: Role, flags: number, thick: boolean): void {
    const p = this.p, A = this.a, B = this.b;
    const ax = A.x, ay = A.y, az = A.z, bx = B.x, by = B.y, bz = B.z;
    p.project(A, at); const da = at.depth;
    p.project(B, at2); const db = at2.depth;
    if (da < NEAR && db < NEAR) return;
    let sa = 0, sb = 1;   // the part of A..B in front of the near plane
    if (da < NEAR) sa = (NEAR * 1.01 - da) / (db - da);
    else if (db < NEAR) sb = (da - NEAR * 1.01) / (da - db);
    A.x = ax + (bx - ax) * sa; A.y = ay + (by - ay) * sa; A.z = az + (bz - az) * sa;
    B.x = ax + (bx - ax) * sb; B.y = ay + (by - ay) * sb; B.z = az + (bz - az) * sb;
    if (!p.project(A, at) || !p.project(B, at2)) return;
    const x0 = at.x, y0 = at.y, x1 = at2.x, y1 = at2.y, i0 = 1 / at.depth, i1 = 1 / at2.depth;
    // Liang-Barsky against the screen, on the screen line's own parameter
    this.s0 = 0; this.s1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    if (!(this.clip(-dx, x0) && this.clip(dx, this.cols - 1e-3 - x0) && this.clip(-dy, y0) && this.clip(dy, this.rows - 1e-3 - y0))) return;
    const s0 = this.s0, s1 = this.s1;
    const n = Math.min(500, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * (s1 - s0)) + 1);
    for (let s = 0; s <= n; s++) {
      const u = s0 + (s1 - s0) * (s / n), x = x0 + dx * u, y = y0 + dy * u, iz = i0 + (i1 - i0) * u;
      const k = k0 + (k1 - k0) * (sa + (sb - sa) * u);
      this.put(x, y, s & 1 ? g2 : g, rgb, k, 1 / iz, pri, role, flags);
      if (thick) this.put(x, y + 1, '·', rgb, k * 0.5, 1 / iz, pri, role, flags);
    }
  }

  private pulsar(hz: Hazards, i: number, t: number): void {
    const r = hz.sites.rel[i], seed = hz.sites.list[i].seed, j = jetAt(seed, t, this.side);
    axes(seed, 1, this.e1, this.e2);
    const n = this.n;   // the plane's normal: the cone's thickness
    n.x = this.e1.y * this.e2.z - this.e1.z * this.e2.y; n.y = this.e1.z * this.e2.x - this.e1.x * this.e2.z; n.z = this.e1.x * this.e2.y - this.e1.y * this.e2.x;
    const c = Math.cos(BEAM_FULL), s = Math.sin(BEAM_FULL), L = PULSAR_JET, pulse = pulsarPulse(t, seed);
    for (let sign = -1; sign <= 1; sign += 2) {
      const jx = j.x * sign, jy = j.y * sign, jz = j.z * sign;
      this.line(r.x, r.y, r.z, r.x + jx * L, r.y + jy * L, r.z + jz * L, '*', '·', BEAM, 1.3 * pulse, 0.35 * pulse, Pri.Trail, Role.Flare, CRISP, true);
      for (let side = -1; side <= 1; side += 2) {
        this.line(r.x, r.y, r.z, r.x + (jx * c + n.x * s * side) * L, r.y + (jy * c + n.y * s * side) * L, r.z + (jz * c + n.z * s * side) * L,
          '·', ' ', CONE, 0.55, 0.12, Pri.Trail, Role.Flare, CRISP, false);
      }
    }
    if (this.p.project(r, at)) this.put(at.x, at.y, '✦', BEAM, 2.4 * (0.75 + 0.25 * pulse), at.depth, Pri.Hull, Role.Flare, CRISP);
  }

  private storm(hz: Hazards, i: number, t: number): void {
    const pts = hz.points[i];
    if (!pts) return;
    const r = hz.sites.rel[i], p = this.a, blobR = STORM_RANGE * 0.07;
    for (let k = 0; k < STORM_POINTS; k++) {
      p.x = r.x + pts[k * 3]; p.y = r.y + pts[k * 3 + 1]; p.z = r.z + pts[k * 3 + 2];
      const flick = 0.5 + 0.5 * Math.sin(t * (1.3 + (k % 5) * 0.45) + k * 1.7);
      // a bolt now and then: a pulse of light in a slow share of the points
      const bolt = Math.sin(t * 2.1 + k * 12.9898) > 0.992;
      if (bolt) this.blob(p, blobR * 0.4, 2, '▓', '▒', BOLT, 0.8, Pri.Trail, Role.Flare, 0);
      else this.blob(p, blobR, 2.5, '▒', '░', k & 1 ? STORM_A : STORM_B, 0.15 + 0.3 * flick, Pri.Dust, Role.Smoke, 0);
    }
  }

  private comet(hz: Hazards, i: number): void {
    const h = hz.heads[i], tl = hz.tails[i];
    // the tail: a centre line and two flanks, fading out (it points away from the star)
    const side = this.side;
    if (Math.abs(tl.y) < 0.9) { side.x = tl.z; side.y = 0; side.z = -tl.x; } else { side.x = 0; side.y = -tl.z; side.z = tl.y; }
    const sl = Math.hypot(side.x, side.y, side.z) || 1, w = COMET_TAIL * 0.1 / sl, L = COMET_TAIL;
    this.line(h.x, h.y, h.z, h.x + tl.x * L, h.y + tl.y * L, h.z + tl.z * L, '*', '·', TAIL, 1.8, 0.25, Pri.Trail, Role.Trail, CRISP, true);
    for (let s = -1; s <= 1; s += 2) {
      this.line(h.x, h.y, h.z, h.x + tl.x * L * 0.85 + side.x * w * s, h.y + tl.y * L * 0.85 + side.y * w * s, h.z + tl.z * L * 0.85 + side.z * w * s,
        '·', ' ', TAIL, 0.9, 0.15, Pri.Trail, Role.Trail, CRISP, false);
    }
    if (!this.blob(h, COMET_HEAD, 3, '█', '●', HEAD, 0.8, Pri.Hull, Role.Flare, CRISP)) return;
  }

  private belt(hz: Hazards, i: number): void {
    const rocks = hz.rocks[i];
    if (!rocks) return;
    const r = hz.sites.rel[i], p = this.a, n = hz.rockCount[i];
    for (let k = 0; k < n; k++) {
      p.x = r.x + rocks[k * 4]; p.y = r.y + rocks[k * 4 + 1]; p.z = r.z + rocks[k * 4 + 2];
      const rad = rocks[k * 4 + 3];
      if (rad <= 0) continue;   // shot to pieces
      this.blob(p, rad, 5, '▓', 'O', ROCK, 0.9, Pri.Trail, Role.Smoke, CRISP);
    }
  }
}
