/** The gun's staging (M6 I1), painted as character cells in the world cell canvas like the sites' (hazardDraw.ts): the
 *  bolt as a long bright tracer with a short trail behind it, the muzzle flash, impact sparks, a flash on the rock that was
 *  hit, and the rock fragments. The hit marker on the crosshair is the interface's (`paintMarker`). Painted from the sites'
 *  cell budget; nothing is made per frame. */
import { BOLT_K, PULSE_LOOK, paintHitMarker, paintMuzzleFlash, sparkBright, sparkGlyph, sparkRgb, tracerGlyph, trailGlyph } from './boltLook';
import { CRISP, type CellCanvas, NEVER_HIDDEN, Pri, type Projector, Role, type Rgb } from './dogCells';
import { SignalPainter } from './signalDraw';
import type { Shatter } from './shatter';
import { BOOM_T, GUN, MAX_BOOMS, MAX_SMOKE, MAX_SPARKS, type Weapon } from './weapon';

const { tracer: TRACER, trail: TRAIL, flash: FLASH, head: HEAD } = PULSE_LOOK;   // the bolt's look is shared with the dogfight (boltLook.ts)
const FRAG: Rgb = [1.45, 1.0, 0.58], HITFLASH: Rgb = [3.2, 2.7, 1.8];
/** Cells the gun may take over the sites' budget. */
export const WEAPON_CELLS = 900;
const PELLET: Rgb = [3.4, 2.1, 0.9], BEAMC: Rgb = [1.3, 3.1, 3.8], BEAMH: Rgb = [3.0, 3.8, 4.0], MSL: Rgb = [3.8, 3.2, 2.2], EXH: Rgb = [3.0, 1.4, 0.4];
const SMOKE_HOT: Rgb = [2.4, 1.5, 0.7], SMOKE_COOL: Rgb = [0.55, 0.55, 0.6];
const BOOM_IN: Rgb = [4.0, 3.6, 2.6], BOOM_OUT: Rgb = [3.0, 1.2, 0.35];
const LOCK_SEEK: Rgb = [2.4, 1.8, 0.4], LOCK_ON: Rgb = [3.0, 0.7, 0.4];
const smk: [number, number, number] = [0, 0, 0], smkRgb: Rgb = smk;
const at = { x: 0, y: 0, depth: 0 };
const spk: [number, number, number] = [0, 0, 0], sp: Rgb = spk;
const UI_FLAGS = NEVER_HIDDEN | CRISP;
const PT = { x: 0, y: 0, z: 0 };
/** 16 fixed unit directions (a Fibonacci sphere), for the pieces of an explosion. */
const D6: [number, number, number][] = Array.from({ length: 16 }, (_, k) => { const y = 1 - (k + 0.5) / 8, r = Math.sqrt(Math.max(0, 1 - y * y)), a = k * 2.399963; return [Math.cos(a) * r, y, Math.sin(a) * r]; });

export class WeaponPainter extends SignalPainter {
  private beamPhase = 0;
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
    this.bolts(w); this.flash(w); this.beam(w); this.missiles(w); this.smoke(w); this.booms(w); this.sparks(w); this.frags(sh);
  }

  private bolts(w: Weapon): void {
    const T = GUN.tracer;
    for (let i = 0; i < w.count; i++) {
      const vx = w.vx[i], vy = w.vy[i], vz = w.vz[i], hx = w.x[i], hy = w.y[i], hz = w.z[i];
      if (w.kind[i] === 1) {   // a spread pellet: a short orange streak
        this.line(hx, hy, hz, hx - vx * T * 0.55, hy - vy * T * 0.55, hz - vz * T * 0.55, '▓', '*', PELLET, 3.0, 1.2, Pri.Blast, Role.Flare, CRISP, false);
        PT.x = hx; PT.y = hy; PT.z = hz;
        if (this.p.project(PT, at)) this.put(at.x, at.y, '•', PELLET, 3.6, at.depth * 0.98, Pri.Blast, Role.Flare, CRISP);
        continue;
      }
      // the tracer: the bright head and a long body; behind it a short thinner trail (ends set in place: lineAB)
      const A = this.a, B = this.b;
      A.x = hx; A.y = hy; A.z = hz; B.x = hx - vx * T; B.y = hy - vy * T; B.z = hz - vz * T;
      this.lineAB(tracerGlyph(0), tracerGlyph(1), TRACER, BOLT_K.tracer0, BOLT_K.tracer1, Pri.Blast, Role.Flare, CRISP, true);
      A.x = hx - vx * T; A.y = hy - vy * T; A.z = hz - vz * T; B.x = hx - vx * T * 2.6; B.y = hy - vy * T * 2.6; B.z = hz - vz * T * 2.6;
      this.lineAB(trailGlyph(0), trailGlyph(1), TRAIL, BOLT_K.trail0, BOLT_K.trail1, Pri.Trail, Role.Trail, CRISP, false);
      PT.x = hx; PT.y = hy; PT.z = hz;
      if (this.p.project(PT, at)) this.put(at.x, at.y, '●', HEAD, BOLT_K.head, at.depth * 0.98, Pri.Blast, Role.Flare, CRISP);
    }
  }

  private flash(w: Weapon): void {
    if (w.flashT > 0) {
      const k = w.flashT / GUN.flash;
      if (this.p.project(w.muzzle, at)) {
        const x = at.x, y = at.y, d = at.depth;
        if (w.flashKind === 1) {   // the spread: a cone of flashes opening forward
          this.put(x, y, '✦', FLASH, 4.5 * k + 0.5, d, Pri.Blast, Role.Flare, CRISP);
          this.put(x - 2, y - 1, '╲', PELLET, 3 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x + 2, y - 1, '╱', PELLET, 3 * k, d, Pri.Blast, Role.Flare, CRISP);
          this.put(x - 4, y - 2, '╲', PELLET, 2 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x + 4, y - 2, '╱', PELLET, 2 * k, d, Pri.Blast, Role.Flare, CRISP);
          this.put(x, y - 2, '*', FLASH, 2.5 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x - 1, y, '▄', PELLET, 2 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x + 1, y, '▄', PELLET, 2 * k, d, Pri.Blast, Role.Flare, CRISP);
        } else if (w.flashKind === 2) {   // a missile leaving: a fat puff
          this.put(x, y, '◉', MSL, 4.5 * k + 0.5, d, Pri.Blast, Role.Flare, CRISP);
          this.put(x - 1, y, '▓', EXH, 3 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x + 1, y, '▓', EXH, 3 * k, d, Pri.Blast, Role.Flare, CRISP);
          this.put(x, y + 1, '▒', EXH, 2.4 * k, d, Pri.Blast, Role.Flare, CRISP); this.put(x, y - 1, '▒', EXH, 2.4 * k, d, Pri.Blast, Role.Flare, CRISP);
        } else {
        if (this.used + 5 <= this.budget) { this.used += 5; paintMuzzleFlash(this.c!, Math.floor(x), Math.floor(y), d, k, PULSE_LOOK, Pri.Blast, Role.Flare, CRISP); }
        }
      }
    }
  }

  private beam(w: Weapon): void {
    if (w.beamOn) {   // the beam: a thick line from the muzzle to where it ends, a glow there
      const m = w.muzzle, e = w.beamEnd, fl = 0.85 + 0.15 * Math.sin(this.beamPhase += 1.7);
      this.line(m.x, m.y, m.z, e.x, e.y, e.z, '█', '▓', BEAMC, 3.2 * fl, 2.2 * fl, Pri.Blast, Role.Flare, CRISP, true);
      this.line(m.x, m.y, m.z, e.x, e.y, e.z, '║', '│', BEAMH, 1.2, 1.2, Pri.Blast, Role.Flare, CRISP, false);
      if (this.p.project(m, at)) this.put(at.x, at.y, '◉', BEAMH, 4.0 * fl, at.depth, Pri.Blast, Role.Flare, CRISP);
      if (w.beamHit) this.blob(e, 40, 3, '█', '▓', BEAMH, 3.0 * fl, Pri.Blast, Role.Flare, CRISP);
    }
  }

  private missiles(w: Weapon): void {
    for (let i = 0; i < w.mc; i++) {   // missiles: a hot head and a short exhaust
      const vx = w.mvx[i], vy = w.mvy[i], vz = w.mvz[i], hx = w.mx[i], hy = w.my[i], hz = w.mz[i];
      this.line(hx, hy, hz, hx - vx * 0.05, hy - vy * 0.05, hz - vz * 0.05, '█', '▓', EXH, 3.4, 1.6, Pri.Blast, Role.Flare, CRISP, true);
      PT.x = hx; PT.y = hy; PT.z = hz;
      if (this.p.project(PT, at)) this.put(at.x, at.y, '◆', MSL, 4.2, at.depth * 0.98, Pri.Blast, Role.Flare, CRISP);
    }
  }

  private smoke(w: Weapon): void {
    for (let i = 0; i < MAX_SMOKE; i++) {   // smoke: hot orange for the first moment, then grey fading away
      const t = w.smt[i];
      if (t <= 0) continue;
      PT.x = w.smx[i]; PT.y = w.smy[i]; PT.z = w.smz[i];
      if (!this.p.project(PT, at)) continue;
      const f = t / w.smt0[i], h = Math.max(0, f - 0.75) * 4;   // 1 new .. 0 gone; h the hot start
      smk[0] = SMOKE_COOL[0] + (SMOKE_HOT[0] - SMOKE_COOL[0]) * h; smk[1] = SMOKE_COOL[1] + (SMOKE_HOT[1] - SMOKE_COOL[1]) * h; smk[2] = SMOKE_COOL[2] + (SMOKE_HOT[2] - SMOKE_COOL[2]) * h;
      this.put(at.x, at.y, f > 0.6 ? '▒' : f > 0.3 ? '░' : '·', smkRgb, 0.5 + 0.9 * f, at.depth, Pri.Trail, Role.Smoke, CRISP);
    }
  }

  private booms(w: Weapon): void {
    for (let i = 0; i < MAX_BOOMS; i++) {   // P6 staged: white flash, broken fireball, debris, smoke ring, embers
      const bt = w.bt[i];
      if (bt <= 0) continue;
      const a = BOOM_T - bt, r = w.br[i];
      PT.x = w.bx[i]; PT.y = w.by[i]; PT.z = w.bz[i];
      if (a < 0.12) {   // the flash: one white core, quick
        const k = a / 0.12;
        this.blob(PT, r * (0.2 + 0.35 * k), 6, '█', '▓', BOOM_IN, 4.5 - 2 * k, Pri.Blast, Role.Flare, CRISP);
      }
      if (a < 0.6) {   // the fireball: many lumps of different sizes that swell apart, white-orange to red, ragged at the rim (not a disc)
        const k = a / 0.6, sw = 0.3 + 0.7 * Math.sqrt(k), fade = 1 - k * k;
        const bx = PT.x, by = PT.y, bz = PT.z;
        for (let j = 0; j < 9; j++) {
          const o = D6[(i * 3 + j * 5) % 16], q = D6[(j * 7 + i + 3) % 16];
          const lump = 0.6 + 0.7 * Math.abs(q[1]) + 0.3 * Math.abs(q[0]);   // 0.6 .. 1.6 of a lump's radius, fixed per lump
          const m = r * 0.8 * sw * (j ? 0.45 + 0.55 * Math.abs(q[2]) : 0);
          PT.x = bx + o[0] * m; PT.y = by + o[1] * m * 0.8; PT.z = bz + o[2] * m;
          this.blob(PT, r * 0.3 * lump * sw, 6, j && j < 6 ? '▓' : '▒', j < 6 ? '▒' : '░', j < 2 ? BOOM_IN : BOOM_OUT, (j < 3 ? 1.0 : 0.6 + 0.3 * Math.abs(q[0])) + 2.2 * fade, Pri.Blast, Role.Flare, CRISP);
        }
        PT.x = bx; PT.y = by; PT.z = bz;
      }
      if (a > 0.08 && a < 1.15) {   // debris: pieces fly out, slowing, and cool
        const t = a - 0.08, k = t / 1.07, dist = r * 1.6 * (1 - Math.exp(-3 * t));
        const bx = PT.x, by = PT.y, bz = PT.z;
        for (let j = 0; j < 7; j++) {
          const o = D6[(i * 5 + j * 2 + 1) % 16];
          PT.x = bx + o[0] * dist; PT.y = by + o[1] * dist - 0.0; PT.z = bz + o[2] * dist;
          this.blob(PT, r * 0.09, 3, j & 1 ? '▓' : 'O', '▒', FRAG, 1.1 * (1 - k) + 0.1, Pri.Trail, Role.Smoke, CRISP);
        }
        PT.x = bx; PT.y = by; PT.z = bz;
      }
      if (a > 0.25 && a < 1.2) {   // the smoke: soft dim puffs on a widening ring, dark and thin, never block glyphs
        const t = a - 0.25, k = t / 0.95, rad = r * (0.5 + 1.3 * Math.sqrt(k));
        const bx = PT.x, by = PT.y, bz = PT.z;
        for (let j = 0; j < 12; j++) {
          const ang = j * 0.5236 + i * 0.7, ca = Math.cos(ang), sa = Math.sin(ang), q = D6[(j * 3 + i) % 16], jit = 1 + 0.25 * q[0];
          PT.x = bx + ca * rad * jit; PT.y = by + sa * rad * 0.35 + q[1] * r * 0.1; PT.z = bz + sa * rad * 0.94 * jit;
          smk[0] = 0.42 - 0.12 * k; smk[1] = 0.36 - 0.1 * k; smk[2] = 0.32 - 0.04 * k;
          this.blob(PT, r * 0.16 * (1 + 1.2 * k), 3, '░', '·', smkRgb, 0.5 * (1 - k) + 0.04, Pri.Trail, Role.Smoke, CRISP);
        }
        PT.x = bx; PT.y = by; PT.z = bz;
      }
    }
  }

  private sparks(w: Weapon): void {
    if (w.sparks > 0) {
      for (let i = 0; i < MAX_SPARKS; i++) {
        const life = w.slife[i];
        if (life <= 0) continue;
        PT.x = w.sx[i]; PT.y = w.sy[i]; PT.z = w.sz[i];
        if (!this.p.project(PT, at)) continue;
        const f = Math.min(1, life / 0.5);   // 1 new, 0 gone: white-yellow cooling to orange
        sparkRgb(PULSE_LOOK, f, spk);
        this.put(at.x, at.y, sparkGlyph(f), sp, sparkBright(f), at.depth, Pri.Blast, Role.Flare, CRISP);
      }
    }
  }

  private frags(sh: Shatter): void {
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
  paintHitMarker(ui, Math.floor(at.x), Math.floor(at.y), Math.min(1, w.markT / GUN.marker), w.markKill, UI_FLAGS);
}

/** The missile lock's bracket on the rock it follows, in the interface's cells: four amber corners closing in while the lock builds,
 *  red double-line corners with a cross once held. `proj` is set for the interface's grid. */
export function paintLock(ui: CellCanvas, proj: Projector, w: Weapon): void {
  const L = w.lock;
  if (L.state === 0) return;
  PT.x = L.x; PT.y = L.y; PT.z = L.z;
  if (!proj.project(PT, at)) return;
  const x = Math.floor(at.x), y = Math.floor(at.y), locked = L.state === 2, rgb = locked ? LOCK_ON : LOCK_SEEK;
  const hw = locked ? 3 : Math.round(7 - 4 * L.progress), hh = locked ? 1 : Math.max(1, Math.round(3 - 2 * L.progress));
  ui.put(x - hw, y - hh, locked ? '╔' : '┌', Pri.Hud, Role.Hit, rgb, 1.6, 0, UI_FLAGS); ui.put(x + hw, y - hh, locked ? '╗' : '┐', Pri.Hud, Role.Hit, rgb, 1.6, 0, UI_FLAGS);
  ui.put(x - hw, y + hh, locked ? '╚' : '└', Pri.Hud, Role.Hit, rgb, 1.6, 0, UI_FLAGS); ui.put(x + hw, y + hh, locked ? '╝' : '┘', Pri.Hud, Role.Hit, rgb, 1.6, 0, UI_FLAGS);
  if (locked) ui.put(x, y, '+', Pri.Hud, Role.Hit, rgb, 1.8, 0, UI_FLAGS);
}
