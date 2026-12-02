/** The large sites' staging (D7), painted as character cells into the page's cell canvas (as hazardDraw.ts): the
 *  wormhole (spiral arms of cells winding into a bright eye, turning, seen from far), the megastructure (a broken ring
 *  arc: two edge lines, a dotted spine and ribs across, a huge landmark crossing the sky). Painted only for sites in
 *  range (largeSites.ts `live`), from the same cell budget as the hazards'; nothing is made per frame. The rogue planet
 *  is a body: the renderer draws it. */
import { Poi } from '../src/sim/galaxy';
import { CRISP, Pri, Role, type Rgb } from './dogCells';
import { type Large, MEGA_HALF, MEGA_THICK, WORM_ARMS, WORM_EYE, megaPieces, megaPoint, swirlIn } from './largeSites';
import { SitePainter } from './siteDraw';
import { v3 } from './math';

const ARM_A: Rgb = [1.5, 0.45, 2.2], ARM_B: Rgb = [0.6, 0.5, 2.4], EYE: Rgb = [2.6, 1.8, 3.0];
const EDGE: Rgb = [1.35, 1.25, 0.95], SPINE: Rgb = [0.9, 0.85, 0.7], RIB: Rgb = [0.75, 0.7, 0.6];
/** Segments of a swirl's arm, and of a megastructure's piece per radian. */
const ARM_STEPS = 28, MEGA_STEPS = 40;
const at = { x: 0, y: 0, depth: 0 };

export class LargePainter extends SitePainter {
  private readonly p0 = v3(); private readonly p1 = v3(); private readonly q0 = v3(); private readonly q1 = v3();

  /** Paints the large sites in range, at the Voyage clock `t`, after paintAll (the same frame's projector). */
  paintLarge(lg: Large, t: number): void {
    if (!this.c) return;
    const sites = lg.sites;
    for (let i = 0; i < sites.count; i++) {
      if (!lg.live[i]) continue;
      const kind = sites.list[i].kind;
      if (kind === Poi.Wormhole) this.wormhole(lg, i, t);
      else if (kind === Poi.Mega) this.mega(lg, i, sites.list[i].state === 'resolved' ? 0.75 : 1);
    }
  }

  private wormhole(lg: Large, i: number, t: number): void {
    const r = lg.sites.rel[i], a = this.p0, b = this.p1, u1 = this.q0, u2 = this.q1;
    // the swirl's plane faces the camera (at the projector's origin), so its spiral is always seen whole
    const c0 = this.p.camPos, wx = r.x - c0.x, wy = r.y - c0.y, wz = r.z - c0.z;
    const d = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1, vx = wx / d, vy = wy / d, vz = wz / d;
    if (Math.abs(vy) < 0.9) { u1.x = vz; u1.y = 0; u1.z = -vx; } else { u1.x = 0; u1.y = -vz; u1.z = vy; }
    const l1 = Math.sqrt(u1.x * u1.x + u1.y * u1.y + u1.z * u1.z) || 1; u1.x /= l1; u1.y /= l1; u1.z /= l1;
    u2.x = vy * u1.z - vz * u1.y; u2.y = vz * u1.x - vx * u1.z; u2.z = vx * u1.y - vy * u1.x;
    for (let arm = 0; arm < WORM_ARMS; arm++) {
      const rgb = arm & 1 ? ARM_B : ARM_A;
      swirlIn(u1, u2, arm, 0, t, a);
      for (let k = 1; k <= ARM_STEPS; k++) {
        const u = k / ARM_STEPS;
        swirlIn(u1, u2, arm, u, t, b);
        // bright at the eye, fading to the rim; a slow pulse runs out along the arms
        const pulse = 0.5 + 0.5 * Math.sin(u * 9 - t * 3 + arm);
        const k0 = (1.9 - 1.5 * (u - 1 / ARM_STEPS)) * (0.7 + 0.3 * pulse), k1 = (1.9 - 1.5 * u) * (0.7 + 0.3 * pulse);
        this.line(r.x + a.x, r.y + a.y, r.z + a.z, r.x + b.x, r.y + b.y, r.z + b.z, u < 0.35 ? '@' : u < 0.7 ? '*' : '·', u < 0.5 ? '*' : '·', rgb,
          k0, k1, Pri.Trail, Role.Flare, CRISP, u < 0.6);
        a.x = b.x; a.y = b.y; a.z = b.z;
      }
    }
    // the eye: a bright ring turning the other way, and its core
    const N = 20;
    for (let j = 0; j < N; j++) {
      const th = j / N * 6.2832 - t * 2.2, c = Math.cos(th) * WORM_EYE, s = Math.sin(th) * WORM_EYE;
      b.x = r.x + u1.x * c + u2.x * s; b.y = r.y + u1.y * c + u2.y * s; b.z = r.z + u1.z * c + u2.z * s;
      if (this.p.project(b, at)) this.put(at.x, at.y, j & 1 ? 'o' : 'O', EYE, 1.6 + 0.6 * Math.sin(t * 4 + j), at.depth, Pri.Hull, Role.Flare, CRISP);
    }
    this.blob(r, WORM_EYE * 0.45, 4, '█', '▓', EYE, 0.9, Pri.Hull, Role.Flare, CRISP);
  }

  private mega(lg: Large, i: number, dim: number): void {
    const r = lg.sites.rel[i], seed = lg.sites.list[i].seed, pieces = megaPieces(seed);
    const a = this.p0, b = this.p1, c = this.q0, d = this.q1;
    for (let k = 0; k < pieces.length; k += 2) {
      const a0 = pieces[k], a1 = pieces[k + 1], n = Math.max(2, Math.ceil((a1 - a0) * MEGA_STEPS));
      for (let s = 0; s < n; s++) {
        const u0 = a0 + (a1 - a0) * s / n, u1 = a0 + (a1 - a0) * (s + 1) / n;
        // the two edges of the band
        for (let e = -1; e <= 1; e += 2) {
          megaPoint(seed, u0, MEGA_HALF * e, 0, a); megaPoint(seed, u1, MEGA_HALF * e, 0, b);
          this.line(r.x + a.x, r.y + a.y, r.z + a.z, r.x + b.x, r.y + b.y, r.z + b.z, '=', '-', EDGE, 1.1 * dim, 1.1 * dim, Pri.Trail, Role.Smoke, CRISP, false);
        }
        // the spine along the top, dotted
        megaPoint(seed, u0, 0, MEGA_THICK, c); megaPoint(seed, u1, 0, MEGA_THICK, d);
        this.line(r.x + c.x, r.y + c.y, r.z + c.z, r.x + d.x, r.y + d.y, r.z + d.z, '·', ' ', SPINE, 0.7 * dim, 0.7 * dim, Pri.Trail, Role.Smoke, CRISP, false);
        // a rib across every few segments, and at the torn ends
        if (s % 3 === 0) {
          megaPoint(seed, u0, -MEGA_HALF, 0, a); megaPoint(seed, u0, MEGA_HALF, 0, b);
          this.line(r.x + a.x, r.y + a.y, r.z + a.z, r.x + b.x, r.y + b.y, r.z + b.z, '#', '+', RIB, 0.8 * dim, 0.8 * dim, Pri.Trail, Role.Smoke, CRISP, false);
        }
      }
      megaPoint(seed, a1, -MEGA_HALF * 1.6, -MEGA_THICK, a); megaPoint(seed, a1, MEGA_HALF * 1.2, MEGA_THICK * 2, b);
      this.line(r.x + a.x, r.y + a.y, r.z + a.z, r.x + b.x, r.y + b.y, r.z + b.z, '%', '/', EDGE, 1.0 * dim, 0.6 * dim, Pri.Trail, Role.Smoke, CRISP, false);
    }
  }
}
