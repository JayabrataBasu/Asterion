/** The surface signals' staging (M4 D8), painted as character cells into the page's cell canvas (as hazardDraw.ts): a
 *  detected marker (a faint mast with a pulsing light and a small ring on the ground) and a wreck (a broken hull lying
 *  on the ground: a body, a torn nose, a snapped fin, a wing and some scattered pieces). Only those in sight
 *  (surfaceSignals.ts `near`) are painted, from the same cell budget as the hazards'; nothing is made per frame. */
import { CRISP, Pri, Role, type Rgb } from './dogCells';
import { LargePainter } from './largeDraw';
import { type Vec3, v3 } from './math';
import { SignalKind, type Signals } from './surfaceSignals';

const MARK: Rgb = [0.5, 1.5, 1.3], RING: Rgb = [0.3, 0.9, 0.8], WRECK: Rgb = [0.78, 0.82, 0.95], SCORCH: Rgb = [1.3, 0.7, 0.35], LAMP: Rgb = [1.9, 1.5, 0.6];
const at = { x: 0, y: 0, depth: 0 };

export class SignalPainter extends LargePainter {
  private readonly t1 = v3(); private readonly t2 = v3(); private readonly o = v3();

  /** The signals in sight of the ship, after paintLarge (the same frame's projector). `off`: the active body's centre
   *  from the origin of this frame's cells is already in `pos`; `t`: the Voyage clock. */
  paintSignals(sg: Signals, t: number): void {
    if (!this.c || !sg.enabled) return;
    for (let i = 0; i < sg.list.length; i++) {
      if (!sg.near[i]) continue;
      const s = sg.list[i];
      this.tangents(s.up, s.seed);
      if (s.kind === SignalKind.Wreck) this.wreck(s.pos, s.up, s.seed, t, sg.found[i] ? 0.45 : 1);
      else this.marker(s.pos, s.up, t, i);
    }
  }

  /** Two unit vectors along the ground at `up`, turned about it by the signal's seed. */
  private tangents(up: Vec3, seed: number): void {
    const a = this.t1, b = this.t2;
    if (Math.abs(up.y) < 0.9) { a.x = up.z; a.y = 0; a.z = -up.x; } else { a.x = 0; a.y = -up.z; a.z = up.y; }
    const l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z) || 1; a.x /= l; a.y /= l; a.z /= l;
    b.x = up.y * a.z - up.z * a.y; b.y = up.z * a.x - up.x * a.z; b.z = up.x * a.y - up.y * a.x;
    const th = seed * 6.2832, c = Math.cos(th), s = Math.sin(th), ax = a.x, ay = a.y, az = a.z;
    a.x = ax * c + b.x * s; a.y = ay * c + b.y * s; a.z = az * c + b.z * s;
    b.x = b.x * c - ax * s; b.y = b.y * c - ay * s; b.z = b.z * c - az * s;
  }

  private marker(p: Vec3, up: Vec3, t: number, n: number): void {
    const k = 0.55 + 0.45 * Math.sin(t * 2.4 + n * 1.7), e1 = this.t1, e2 = this.t2, o = this.o;
    this.line(p.x, p.y, p.z, p.x + up.x * 110, p.y + up.y * 110, p.z + up.z * 110, '│', '·', MARK, 0.5, 0.8 * k, Pri.Trail, Role.Flare, CRISP, false);
    o.x = p.x + up.x * 120; o.y = p.y + up.y * 120; o.z = p.z + up.z * 120;
    if (this.p.project(o, at)) this.put(at.x, at.y, '+', MARK, 0.9 + 1.4 * k, at.depth, Pri.Hull, Role.Flare, CRISP);
    for (let j = 0; j < 6; j++) {
      const th = j / 6 * 6.2832, c = Math.cos(th) * 70, s = Math.sin(th) * 70;
      o.x = p.x + e1.x * c + e2.x * s; o.y = p.y + e1.y * c + e2.y * s; o.z = p.z + e1.z * c + e2.z * s;
      if (this.p.project(o, at)) this.put(at.x, at.y, '·', RING, 0.6 * k + 0.2, at.depth, Pri.Trail, Role.Flare, CRISP);
    }
  }

  private wreck(p: Vec3, up: Vec3, seed: number, t: number, dim: number): void {
    const e1 = this.t1, e2 = this.t2, o = this.o;
    const L = (a: number, b: number, c: number, h: number, a2: number, b2: number, c2: number, h2: number, g: string, g2: string, rgb: Rgb, k: number): void =>
      this.line(p.x + e1.x * a + e2.x * b + up.x * (h + c), p.y + e1.y * a + e2.y * b + up.y * (h + c), p.z + e1.z * a + e2.z * b + up.z * (h + c),
        p.x + e1.x * a2 + e2.x * b2 + up.x * (h2 + c2), p.y + e1.y * a2 + e2.y * b2 + up.y * (h2 + c2), p.z + e1.z * a2 + e2.z * b2 + up.z * (h2 + c2),
        g, g2, rgb, k * dim, k * 0.7 * dim, Pri.Trail, Role.Smoke, CRISP, true);
    // the body lying along the ground, a torn nose bent off to one side, a snapped fin, a wing, a scorched patch
    L(-170, 0, 0, 14, 130, 0, 0, 14, '▒', '░', WRECK, 1);
    L(130, 0, 0, 14, 230, 60, 0, 6, '▓', '▒', WRECK, 0.9);
    L(-150, 0, 0, 20, -120, 0, 100, 20, '▐', '|', WRECK, 0.9);
    L(-20, -120, 0, 8, -50, 0, 0, 12, '░', '·', WRECK, 0.7);
    L(-20, 120, 0, 8, -60, 0, 0, 12, '░', '·', WRECK, 0.7);
    L(-240, 40, 0, 2, -120, -20, 0, 2, '·', ' ', SCORCH, 0.6);
    // the cockpit's lump, and a lamp that is still on (a flicker), seen from far as a mark
    o.x = p.x + e1.x * 60 + up.x * 28; o.y = p.y + e1.y * 60 + up.y * 28; o.z = p.z + e1.z * 60 + up.z * 28;
    this.blob(o, 55, 3, '▓', '▒', WRECK, 0.8 * dim, Pri.Trail, Role.Smoke, CRISP);
    o.x += up.x * 70; o.y += up.y * 70; o.z += up.z * 70;
    const lit = Math.sin(t * 3.1 + seed * 40) > -0.3;
    if (this.p.project(o, at)) this.put(at.x, at.y, lit ? '%' : '·', LAMP, (lit ? 1.1 : 0.5) * dim, at.depth, Pri.Hull, Role.Flare, CRISP);
  }
}
