/** How the status block looks (M5d H2): one colour per gauge, a gradient bar with end caps and tick marks, a blink for
 *  low levels, and the state colour of the boxes' borders. Pure and allocation-free: colours are written into
 *  caller-owned tuples, nothing is made per call. Painting is in flightHud.ts. */
import { type Rgb } from './dogCells';

/** A colour that can be written to. */
export type MRgb = [number, number, number];
export type Level = 'ok' | 'low' | 'critical';
export type Gauge = 'hull' | 'shield' | 'boost' | 'fuel' | 'cargo' | 'data' | 'scrap' | 'ore' | 'relics' | 'gun' | 'missile' | 'speed' | 'alt';

/** Each gauge's own colour (the pickups' own where they have one: scrap is the gold diamond of siteDraw.ts). Hull and
 *  fuel turn amber then red with their level; the others keep their hue and say the level in words and by blinking. */
export const GAUGE_RGB: Readonly<Record<Gauge, Rgb>> = Object.freeze({
  hull: [0.5, 2.0, 0.8], shield: [0.35, 1.25, 2.6], boost: [2.4, 1.35, 0.3], fuel: [1.6, 0.8, 2.5], cargo: [1.0, 1.05, 1.1],
  data: [0.5, 1.9, 2.2], scrap: [2.0, 1.6, 0.35], ore: [2.2, 0.95, 0.45], gun: [1.2, 1.7, 2.3], missile: [2.3, 1.5, 0.7], relics: [2.2, 0.7, 1.6], speed: [0.45, 1.45, 1.0], alt: [0.4, 1.0, 0.8],
});
export const AMBER: Rgb = [2.2, 1.5, 0.3], RED: Rgb = [2.2, 0.3, 0.25], GREY: Rgb = [0.5, 0.5, 0.55];
/** The mini icon of each gauge (atlas characters; the atlas has no hearts or bolts). */
export const ICON: Readonly<Record<Gauge, string>> = Object.freeze({
  hull: '╬', shield: '◉', boost: '»', fuel: '▼', cargo: '□', data: '≡', scrap: '◆', ore: '◇', gun: '×', missile: '▪', relics: '✦', speed: '▶', alt: '▲',
});

/** What a gauge is doing now: `hit` a recent loss (a flash), `boosting` (a pulse), `down` (shield at 0). */
export interface Mood { level: Level; hit: boolean; boosting: boolean; down: boolean; t: number; calm: boolean }

/** The bar's colour into `out`. */
export function gaugeRgb(out: MRgb, g: Gauge, m: Mood): void {
  let c = GAUGE_RGB[g], k = 1;
  if ((g === 'hull' || g === 'fuel' || g === 'gun' || g === 'missile') && m.level !== 'ok') c = m.level === 'low' ? AMBER : RED;
  if (g === 'shield') {
    if (m.down) { c = GREY; k = 0.8; } else if (m.hit) k = 1.7;
  } else if (g === 'boost') {
    if (m.boosting) k = m.calm ? 1.4 : 1.15 + 0.35 * Math.sin(m.t * 12);
    else if (m.level === 'critical') k = 0.55;          // cooling down
    else if (m.level === 'low') k = 0.8;
  }
  out[0] = c[0] * k; out[1] = c[1] * k; out[2] = c[2] * k;
}

/** Whether a label shows now: steady when fine, a slow blink when low (1.4 s, on for 1 s) and critical (1.0 s, on for
 *  0.6 s); steady when the player prefers reduced motion. */
export function labelOn(level: Level, t: number, calm: boolean): boolean {
  if (calm || level === 'ok') return true;
  const p = level === 'low' ? 1.4 : 1.0, on = level === 'low' ? 1.0 : 0.6;
  return t - Math.floor(t / p) * p < on;
}

/** The boxes' border by state: calm teal, amber alert, red critical (it breathes slowly unless `calm`). */
export const BORDER: Readonly<Record<Level, Rgb>> = Object.freeze({ ok: [0.25, 0.5, 0.65], low: [1.3, 0.9, 0.2], critical: [1.7, 0.25, 0.2] });
export function borderRgb(out: MRgb, level: Level, t: number, calm: boolean): void {
  const c = BORDER[level], k = level === 'critical' && !calm ? 0.8 + 0.3 * Math.sin(t * 4) : 1;
  out[0] = c[0] * k; out[1] = c[1] * k; out[2] = c[2] * k;
}

/** The worst of two levels. */
export const worse = (a: Level, b: Level): Level => a === 'critical' || b === 'critical' ? 'critical' : a === 'low' || b === 'low' ? 'low' : 'ok';

/** The cells of a bar at 25, 50 and 75 %: the cell in which each fraction falls (for 10 cells: 2, 5 and 7). */
export function tickCells(cells: number): readonly [number, number, number] {
  return [Math.floor(cells * 0.25), Math.floor(cells * 0.5), Math.floor(cells * 0.75)];
}
const isTick = (c: number, cells: number): boolean => c === Math.floor(cells * 0.25) || c === Math.floor(cells * 0.5) || c === Math.floor(cells * 0.75);

/** The character of cell `c` of a bar with `n` cells filled: full blocks (a darker one at a tick), a light shade in
 *  the empty part with a broken bar at each tick. */
export function barGlyph(c: number, n: number, cells: number): string {
  const tick = isTick(c, cells);
  return c < n ? (tick ? '▓' : '█') : tick ? '¦' : '░';
}
/** Its brightness: the filled part runs from a dim tail to a bright leading edge; the empty part is faint. */
export function barK(c: number, n: number, cells: number): number {
  if (c >= n) return isTick(c, cells) ? 0.7 : 0.4;
  return c === n - 1 ? 1.35 : 0.5 + 0.5 * (c + 1) / Math.max(1, n);
}
