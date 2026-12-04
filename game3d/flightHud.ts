/** The flight HUD's status block (blueprint A13, A14, M3b B1): bottom left, in every flight mode. Rows HULL, SHIELD,
 *  BOOST and FUEL (label, 10-cell bar, value), under FUEL a line with the cost of the selected jump, the scoop's gain
 *  and the charge; then SPEED and ALTITUDE. Only the systems that exist are shown: a row whose maximum is 0 is left
 *  out (free flight has no hull or shield; only a Voyage has fuel). In a double-line box, the panels' style.
 *
 *  Amber is low, red critical; the words LOW and CRITICAL say it too, and nothing flashes (steady colours only).
 *  Pure model first (`FlightHud.update` builds the lines, and only when a rounded figure changed); `paint` writes
 *  them into a CellCanvas above the world and below the menu panels. Makes nothing per frame once the lines are built. */
import { COLOUR, CRISP, type CellCanvas, DARK, NEVER_HIDDEN, Pri, type Rgb, Role, SOLID } from './dogCells';
import type { ShipState } from './flight';
import { len } from './math';
import { STYLE } from './uiPanel';
import { MODS } from './shipMods';

/** What the block shows. A maximum of 0 leaves the row out. Fuel: `jump` is the selected system's cost (-1: none),
 *  `scoop` the fuel a second a scoop is taking in (0: not scooping), `charge` the seconds left of a charging
 *  hyperdrive (-1: none). */
export interface FlightHudInput {
  hull: number; hullMax: number;
  shield: number; shieldMax: number;
  boost: number; boostMax: number;
  fuel: number; fuelMax: number; jump: number; scoop: number; charge: number; reserve: boolean;
  /** Unsold survey data and scrap (a Voyage's stocks): the rows show in a Voyage (fuelMax > 0), or when above 0. */
  data: number; scrap: number;
  /** Salvage parts held (M5 E4): the row shows in a Voyage or when above 0. */
  parts: number;
  /** Units in the hold and the hold's size (M5 E5): the row shows in a Voyage (cargoCap above 0). */
  cargo: number; cargoCap: number;
  speed: number; alt: number;
  /** A hazard site's warning line (hazards.ts ALERT; '' none) and how loud it is: the warnings line shows it first. */
  alert: string; alertLevel: 'low' | 'critical';
}
export function newFlightHudInput(): FlightHudInput {
  return {
    hull: 0, hullMax: 0, shield: 0, shieldMax: 0, boost: 0, boostMax: 0,
    fuel: 0, fuelMax: 0, jump: -1, scoop: 0, charge: -1, reserve: false, data: 0, scrap: 0, parts: 0, cargo: 0, cargoCap: 0, speed: 0, alt: 0, alert: '', alertLevel: 'low',
  };
}

/** Boost, speed and altitude from the ship (every flight mode has them). */
export function fromShip(i: FlightHudInput, s: Readonly<Pick<ShipState, 'boostE' | 'vel' | 'alt'>>): void {
  i.boost = Math.max(0, s.boostE); i.boostMax = MODS.boostCap; i.speed = len(s.vel); i.alt = s.alt;
}

export type Level = 'ok' | 'low' | 'critical';
export const BAR_CELLS = 10;
/** Fractions of the maximum under which a bar is low (amber) and critical (red). */
export const LEVELS = Object.freeze({
  hull: [0.5, 0.3], shield: [0.35, 0.15], boost: [0.25, 0.1], fuel: [0.3, 0.15],
} as const);
const LABEL = 8;
const MIN_WIDTH = 38;

export function levelOf(frac: number, low: number, critical: number): Level {
  return frac <= critical ? 'critical' : frac <= low ? 'low' : 'ok';
}
/** Filled cells of a bar: at least 1 while there is any, and not all while there is any missing. */
export function filled(value: number, max: number, cells = BAR_CELLS): number {
  if (!(max > 0) || !(value > 0)) return 0;
  const n = Math.round(Math.min(1, value / max) * cells);
  // full whenever the text reads full: 99.6 prints as 100/100, so its bar must not stop one cell short
  return Math.round(value) >= Math.round(max) ? cells : Math.max(1, Math.min(cells - 1, n));
}

export interface HudLine {
  /** Text from the block's inner left; `bar` filled cells of the bar at column LABEL + 1 (-1: no bar). */
  label: string; bar: number; level: Level; value: string; note: string;
}

/** The colours: the game's mint, the panels' amber, and a red. */
export const HUD_RGB: Readonly<Record<Level, Rgb>> = Object.freeze({
  ok: COLOUR.hud, low: STYLE.sel, critical: [2.2, 0.3, 0.25],
});
export const FLAGS = NEVER_HIDDEN | CRISP | DARK | SOLID;
const WORD: Record<Level, string> = { ok: '', low: ' LOW', critical: ' CRITICAL' };

/** The lines of one frame's input. */
export function linesOf(i: Readonly<FlightHudInput>): HudLine[] {
  const out: HudLine[] = [];
  const bar = (label: string, v: number, max: number, [low, crit]: readonly [number, number]): void => {
    if (!(max > 0)) return;
    const level = levelOf(v / max, low, crit);
    out.push({ label, bar: filled(v, max), level, value: `${Math.max(0, Math.round(v))}/${Math.round(max)}${WORD[level]}`, note: '' });
  };
  bar('HULL', i.hull, i.hullMax, LEVELS.hull);
  bar('SHIELD', i.shield, i.shieldMax, LEVELS.shield);
  bar('BOOST', i.boost, i.boostMax, LEVELS.boost);
  bar('FUEL', i.fuel, i.fuelMax, LEVELS.fuel);
  if (i.fuelMax > 0) {
    const parts = [`JUMP COST ${i.jump >= 0 ? Math.round(i.jump) : '--'}`];
    if (i.scoop > 0) parts.push(`SCOOP +${Math.round(i.scoop)}/s`);
    if (i.charge >= 0) parts.push(`${i.reserve ? 'RESERVE ' : ''}CHARGING ${Math.ceil(i.charge)}s  J cancels`);
    out.push({ label: '', bar: -1, level: 'ok', value: '', note: parts.join('  ') });
  }
  if (i.fuelMax > 0 || i.data > 0) out.push({ label: 'DATA', bar: -1, level: 'ok', value: String(Math.round(i.data)), note: '' });
  if (i.fuelMax > 0 || i.scrap > 0) out.push({ label: 'SCRAP', bar: -1, level: 'ok', value: String(Math.round(i.scrap)), note: '' });
  if (i.fuelMax > 0 || i.parts > 0) out.push({ label: 'RELICS', bar: -1, level: 'ok', value: String(Math.round(i.parts)), note: '' });
  if (i.cargoCap > 0) out.push({ label: 'CARGO', bar: -1, level: 'ok', value: `${Math.round(i.cargo)}/${Math.round(i.cargoCap)}`, note: '' });
  out.push({ label: 'SPEED', bar: -1, level: 'ok', value: String(Math.round(i.speed)), note: '' });
  out.push({ label: 'ALTITUDE', bar: -1, level: 'ok', value: String(Math.round(i.alt)), note: '' });
  return out;
}

/** The double-line box of the cluster blocks: columns x to x + w - 1, rows 0 to h - 1 from the bottom (border only;
 *  the caller fills the inside, with `gap` for its empty cells). */
/** Columns left empty at the screen's left and right edges, so that no box or line of text starts or ends on the edge. */
export const MARGIN = 1;

export function paintBox(canvas: CellCanvas, x: number, w: number, h: number): void {
  const b = STYLE.border, P = Pri.Hud, R = Role.Hud;
  canvas.put(x, h - 1, '╔', P, R, b, 1, 0, FLAGS); canvas.put(x + w - 1, h - 1, '╗', P, R, b, 1, 0, FLAGS);
  canvas.put(x, 0, '╚', P, R, b, 1, 0, FLAGS); canvas.put(x + w - 1, 0, '╝', P, R, b, 1, 0, FLAGS);
  for (let i = 1; i < w - 1; i++) { canvas.put(x + i, h - 1, '═', P, R, b, 1, 0, FLAGS); canvas.put(x + i, 0, '═', P, R, b, 1, 0, FLAGS); }
  for (let y = 1; y < h - 1; y++) { canvas.put(x, y, '║', P, R, b, 1, 0, FLAGS); canvas.put(x + w - 1, y, '║', P, R, b, 1, 0, FLAGS); }
}

/** A whole number as text, the common ones made once (the speed and altitude rows change nearly every frame). */
const DIGITS: string[] = [];
function digits(n: number): string {
  if (n < 0 || n >= 8192 || !Number.isInteger(n)) return String(n);
  return DIGITS[n] ??= String(n);
}

export class FlightHud {
  readonly input = newFlightHudInput();
  private lines: HudLine[] = [];
  private readonly key = new Float64Array(19).fill(NaN);
  private readonly now = new Float64Array(19);
  /** The block's size in cells, box included. */
  cols = 0; rows = 0;

  /** Rebuilds the lines when a rounded figure differs from the last build; false when nothing did. */
  update(): boolean {
    const i = this.input, k = this.key, n = this.now;
    n[0] = Math.round(i.hull); n[1] = Math.round(i.hullMax); n[2] = Math.round(i.shield); n[3] = Math.round(i.shieldMax);
    n[4] = Math.round(i.boost); n[5] = Math.round(i.boostMax); n[6] = Math.round(i.fuel); n[7] = Math.round(i.fuelMax);
    n[8] = Math.round(i.jump); n[9] = Math.round(i.scoop); n[10] = i.charge < 0 ? -1 : Math.ceil(i.charge);
    n[11] = i.reserve ? 1 : 0; n[12] = Math.round(i.speed); n[13] = Math.round(i.alt);
    n[14] = Math.round(i.data); n[15] = Math.round(i.scrap); n[16] = Math.round(i.parts); n[17] = Math.round(i.cargo); n[18] = Math.round(i.cargoCap);
    let same = true, shape = false;
    for (let j = 0; j < 19; j++) if (k[j] !== n[j]) { same = false; if (j !== 12 && j !== 13) shape = true; k[j] = n[j]; }
    if (same) return false;
    if (shape || this.lines.length < 2) this.lines = linesOf(i);
    else {   // only speed and altitude moved (every frame in flight): the last two rows take new words in place
      const L = this.lines;
      L[L.length - 2].value = digits(n[12]); L[L.length - 1].value = digits(n[13]);
    }
    let w = MIN_WIDTH;
    for (const l of this.lines) w = Math.max(w, l.bar >= 0 ? LABEL + 1 + BAR_CELLS + 1 + l.value.length : l.label ? LABEL + 1 + l.value.length : LABEL + 1 + l.note.length);
    this.cols = w + 4 + MARGIN; this.rows = this.lines.length + 2;
    return true;
  }

  get text(): readonly HudLine[] { return this.lines; }

  /** Writes the block at the bottom left. Rows from the bottom; the first line is the top one. */
  paint(canvas: CellCanvas): void {
    this.update();
    const L = this.lines, w = this.cols - MARGIN, h = this.rows, m = MARGIN;
    if (!L.length || w > canvas.cols || h > canvas.rows) return;
    const P = Pri.Hud, R = Role.Hud;
    paintBox(canvas, m, w, h);
    for (let j = 0; j < L.length; j++) {
      const l = L[j], y = h - 2 - j, rgb = HUD_RGB[l.level], x0 = 2 + m;
      if (l.label) canvas.text(x0, y, l.label, P, R, COLOUR.hud, 0.8, FLAGS);
      if (l.bar >= 0) {
        for (let c = 0; c < BAR_CELLS; c++) canvas.put(x0 + LABEL + 1 + c, y, c < l.bar ? '█' : '░', P, R, rgb, c < l.bar ? 1 : 0.5, 0, FLAGS);
        canvas.text(x0 + LABEL + 1 + BAR_CELLS + 1, y, l.value, P, R, rgb, 1, FLAGS);
      } else if (l.label) canvas.text(x0 + LABEL + 1, y, l.value, P, R, COLOUR.hud, 1, FLAGS);
      else canvas.text(x0 + LABEL + 1, y, l.note, P, R, COLOUR.hud, 0.8, FLAGS);
      for (let x = 1; x < w - 1; x++) canvas.gap(m + x, y, P, R, FLAGS);
    }
  }
}
