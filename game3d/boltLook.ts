/** The look of a bolt, shared by the Voyage gun (weaponDraw.ts) and the dogfight (dogMarks.ts, dogFx.ts, dogHud.ts) so
 *  there is one bolt: a long bright tracer of blocks with a hot head, a short thin trail behind it, a muzzle flash, impact
 *  sparks cooling from white-yellow to orange, and a hit marker of four slashes round the crosshair. Colours above 1 glow.
 *  Pure data and painters over a CellCanvas; nothing here allocates per call (the colour of a spark is mixed into a
 *  scratch tuple that is reused). The player's fire is warm white-yellow; an enemy's is the dogfight's magenta, so a bolt
 *  is told by its hue as before. */
import { CRISP, type CellCanvas, NEVER_HIDDEN, Pri, Role, type Rgb } from './dogCells';

export interface BoltLook {
  readonly tracer: Rgb; readonly trail: Rgb; readonly head: Rgb; readonly flash: Rgb; readonly sparkHot: Rgb; readonly sparkCool: Rgb;
}

/** The player's pulse (the Voyage's gun). */
export const PULSE_LOOK: BoltLook = {
  tracer: [3.6, 3.2, 1.7], trail: [2.4, 1.3, 0.45], head: [4.0, 3.9, 3.2], flash: [3.8, 3.4, 2.0],
  sparkHot: [3.6, 3.0, 1.6], sparkCool: [2.2, 0.8, 0.3],
};

/** An enemy's bolt: the same shapes in the dogfight's enemy-fire hue (magenta). */
export const FOE_LOOK: BoltLook = {
  tracer: [3.3, 0.7, 3.0], trail: [2.1, 0.35, 1.9], head: [4.0, 2.4, 3.8], flash: [3.9, 1.6, 3.5],
  sparkHot: [3.8, 2.2, 3.4], sparkCool: [2.4, 0.4, 1.9],
};

/** Seconds a muzzle flash lasts (the Voyage's GUN.flash is this too). */
export const FLASH_LIFE = 0.07;

/** Brightness of the tracer from its head to its tail, and of the trail behind it. */
export const BOLT_K = Object.freeze({ head: 4.2, tracer0: 3.4, tracer1: 2.0, trail0: 1.5, trail1: 0.15 });

/** The hit marker's colours: white, and red for a kill. */
export const MARK_RGB: Rgb = [3.0, 3.0, 3.0], MARK_KILL_RGB: Rgb = [3.4, 1.0, 0.6];

/** The character of the tracer's cell `s` counting back from the head: full block, shaded block, alternating. */
export function tracerGlyph(s: number): '█' | '▓' { return s & 1 ? '▓' : '█'; }
/** The character of the trail's cell `s`. */
export function trailGlyph(s: number): '*' | '·' { return s & 1 ? '·' : '*'; }

/** A spark `f` (1 new .. 0 gone): its character, its brightness, and its colour mixed into `out`. */
export function sparkGlyph(f: number): '*' | '·' { return f > 0.5 ? '*' : '·'; }
export function sparkBright(f: number): number { return 0.6 + 2.4 * f; }
export function sparkRgb(look: BoltLook, f: number, out: [number, number, number]): void {
  const h = look.sparkHot, c = look.sparkCool;
  out[0] = c[0] + (h[0] - c[0]) * f; out[1] = c[1] + (h[1] - c[1]) * f; out[2] = c[2] + (h[2] - c[2]) * f;
}

/** The pulse's muzzle flash at cell (x, y): a star with a cross of sparks round it; `k` 1 new .. 0 gone. Five cells. */
export function paintMuzzleFlash(c: CellCanvas, x: number, y: number, depth: number, k: number, look: BoltLook,
  pri: Pri, role: Role, flags: number): void {
  c.put(x, y, '✦', pri, role, look.flash, 4.5 * k + 0.5, depth, flags);
  c.put(x - 1, y, '*', pri, role, look.flash, 2.2 * k, depth, flags); c.put(x + 1, y, '*', pri, role, look.flash, 2.2 * k, depth, flags);
  c.put(x, y - 1, '·', pri, role, look.flash, 1.8 * k, depth, flags); c.put(x, y + 1, '·', pri, role, look.flash, 1.8 * k, depth, flags);
}

/** The hit marker round the cell (x, y), whole cells: four slashes that shrink away (`k` 1 new .. 0 gone); a kill is red
 *  and wider while young. */
export function paintHitMarker(ui: CellCanvas, x: number, y: number, k: number, kill: boolean, flags = NEVER_HIDDEN | CRISP): void {
  const rgb = kill ? MARK_KILL_RGB : MARK_RGB, o = kill && k > 0.5 ? 2 : 1, b = 0.8 + k;
  ui.put(x - o * 2, y + o, '╲', Pri.Hud, Role.Hit, rgb, b, 0, flags); ui.put(x + o * 2, y + o, '╱', Pri.Hud, Role.Hit, rgb, b, 0, flags);
  ui.put(x - o * 2, y - o, '╱', Pri.Hud, Role.Hit, rgb, b, 0, flags); ui.put(x + o * 2, y - o, '╲', Pri.Hud, Role.Hit, rgb, b, 0, flags);
}
