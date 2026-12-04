/** The gun's staging (M6 I1), painted as character cells in the world cell canvas like the sites' (hazardDraw.ts): the
 *  bolt as a long bright tracer with a short trail behind it, the muzzle flash, impact sparks, a flash on the rock that was
 *  hit, and the rock fragments. The hit marker on the crosshair is the interface's (`paintMarker`). Painted from the sites'
 *  cell budget; nothing is made per frame. */
import { CRISP, type CellCanvas, NEVER_HIDDEN, Pri, type Projector, Role, type Rgb } from './dogCells';
import { SignalPainter } from './signalDraw';
import type { Shatter } from './shatter';
import { GUN, MAX_SPARKS, type Weapon } from './weapon';

const TRACER: Rgb = [3.6, 3.2, 1.7], TRAIL: Rgb = [2.4, 1.3, 0.45], FLASH: Rgb = [3.8, 3.4, 2.0], HEAD: Rgb = [4.0, 3.9, 3.2];
const SPARK_HOT: Rgb = [3.6, 3.0, 1.6], SPARK_COOL: Rgb = [2.2, 0.8, 0.3];
const FRAG: Rgb = [1.45, 1.0, 0.58], HITFLASH: Rgb = [3.2, 2.7, 1.8];
const MARK: Rgb = [3.0, 3.0, 3.0], MARK_KILL: Rgb = [3.4, 1.0, 0.6];
/** Cells the gun may take over the sites' budget. */
export const WEAPON_CELLS = 600;
const at = { x: 0, y: 0, depth: 0 };
const spk: [number, number, number] = [0, 0, 0], sp: Rgb = spk;
const UI_FLAGS = NEVER_HIDDEN | CRISP;
const PT = { x: 0, y: 0, z: 0 };

export class WeaponPainter extends SignalPainter {
  /** The same on its own, for a flight without sites (Free flight): sets the painter up for this frame first. */
  paintWeaponAlone(canvas: CellCanvas, proj: Projector, w: Weapon, sh: Shatter): void {
    this.c = canvas; this.p = proj; this.used = 0; this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    this.paintWeapon(w, sh);
  }

  /** The gun's bolts, flash, sparks and the rocks' fragments and flashes, after paintSignals (the same frame's projector). */
  paintWeapon(w: Weapon, sh: Shatter): void {
    if (!this.c) return;
    // the gun has cells of its own beyond the sites' budget: a belt that has used them all still shows the bolts
    const keep = this.budget;
    this.budget = Math.max(keep, this.used) + WEAPON_CELLS;
    this.draw(w, sh);
    this.budget = keep;
  }

  private draw(w: Weapon, sh: Shatter): void {
    const T = GUN.tracer;
    for (let i = 0; i < w.count; i++) {
      const vx = w.vx[i], vy = w.vy[i], vz = w.vz[i], hx = w.x[i], hy = w.y[i], hz = w.z[i];
      // the tracer: the bright head and a long body; behind it a short thinner trail
      this.line(hx, hy, hz, hx - vx * T, hy - vy * T, hz - vz * T, '█', '▓', TRACER, 3.4, 2.0, Pri.Blast, Role.Flare, CRISP, true);
      this.line(hx - vx * T, hy - vy * T, hz - vz * T, hx - vx * T * 2.6, hy - vy * T * 2.6, hz - vz * T * 2.6, '*', '·', TRAIL, 1.5, 0.15, Pri.Trail, Role.Trail, CRISP, false);
      PT.x = hx; PT.y = hy; PT.z = hz;
      if (this.p.project(PT, at)) this.put(at.x, at.y, '●', HEAD, 4.2, at.depth * 0.98, Pri.Blast, Role.Flare, CRISP);
    }
    if (w.flashT > 0) {
      const k = w.flashT / GUN.flash;
      if (this.p.project(w.muzzle, at)) {
        const x = at.x, y = at.y, d = at.depth;
        this.put(x, y, '✦', FLASH, 4.5 * k + 0.5, d, Pri.Blast, Role.Flare, CRISP);
        this.put(x - 1, y, '*', FLASH, 2.2 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x + 1, y, '*', FLASH, 2.2 * k, d, Pri.Blast, Role.Flare, CRISP);
        this.put(x, y - 1, '·', FLASH, 1.8 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x, y + 1, '·', FLASH, 1.8 * k, d, Pri.Blast, Role.Flare, CRISP);
      }
    }
    if (w.sparks > 0) {
      for (let i = 0; i < MAX_SPARKS; i++) {
        const life = w.slife[i];
        if (life <= 0) continue;
        PT.x = w.sx[i]; PT.y = w.sy[i]; PT.z = w.sz[i];
        if (!this.p.project(PT, at)) continue;
        const f = Math.min(1, life / 0.5);   // 1 new, 0 gone: white-yellow cooling to orange
        spk[0] = SPARK_COOL[0] + (SPARK_HOT[0] - SPARK_COOL[0]) * f; spk[1] = SPARK_COOL[1] + (SPARK_HOT[1] - SPARK_COOL[1]) * f; spk[2] = SPARK_COOL[2] + (SPARK_HOT[2] - SPARK_COOL[2]) * f;
        this.put(at.x, at.y, f > 0.5 ? '*' : '·', sp, 0.6 + 2.4 * f, at.depth, Pri.Blast, Role.Flare, CRISP);
      }
    }
    for (let f = 0; f < sh.count; f++) {
      PT.x = sh.x[f]; PT.y = sh.y[f]; PT.z = sh.z[f];
      this.blob(PT, sh.r[f], 4, '▓', 'O', FRAG, 0.95, Pri.Trail, Role.Smoke, CRISP);
    }
    for (let i = 0; i < sh.ft.length; i++) {
      if (sh.ft[i] <= 0) continue;
      PT.x = sh.fx[i]; PT.y = sh.fy[i]; PT.z = sh.fz[i];
      this.blob(PT, sh.fr[i], 5, '█', '▓', HITFLASH, 1.0 + 2.2 * (sh.ft[i] / 0.14), Pri.Hull, Role.Flare, CRISP);
    }
  }
}

/** The hit marker on the crosshair into the interface's cells: a cross of four slashes that shrinks away, red and wider for
 *  a destroyed rock. `proj` is set for the interface's grid; `aim` is a point far down the nose. */
export function paintMarker(ui: CellCanvas, proj: Projector, w: Weapon, aim: { x: number; y: number; z: number }): void {
  if (w.markT <= 0) return;
  if (!proj.project(aim, at)) return;
  const x = Math.floor(at.x), y = Math.floor(at.y), k = Math.min(1, w.markT / GUN.marker), rgb = w.markKill ? MARK_KILL : MARK, o = w.markKill && k > 0.5 ? 2 : 1;
  ui.put(x - o * 2, y + o, '╲', Pri.Hud, Role.Hit, rgb, 0.8 + k, 0, UI_FLAGS); ui.put(x + o * 2, y + o, '╱', Pri.Hud, Role.Hit, rgb, 0.8 + k, 0, UI_FLAGS);
  ui.put(x - o * 2, y - o, '╱', Pri.Hud, Role.Hit, rgb, 0.8 + k, 0, UI_FLAGS); ui.put(x + o * 2, y - o, '╲', Pri.Hud, Role.Hit, rgb, 0.8 + k, 0, UI_FLAGS);
}
