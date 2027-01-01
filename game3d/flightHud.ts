/** The flight HUD's status block (blueprint A13, A14, M3b B1): bottom left, in every flight mode. Rows HULL, SHIELD,
 *  BOOST and FUEL (label, 10-cell bar, value), under FUEL a line with the cost of the selected jump, the scoop's gain
 *  and the charge; then SPEED and ALTITUDE. Only the systems that exist are shown: a row whose maximum is 0 is left
 *  out (free flight has no hull or shield; only a Voyage has fuel). In a double-line box, the panels' style.
 *
 *  Amber is low, red critical; the words LOW and CRITICAL say it too, and nothing flashes (steady colours only).
 *  Pure model first (`FlightHud.update` builds the lines, and only when a rounded figure changed); `paint` writes
 *  them into a CellCanvas above the world and below the menu panels. Makes nothing per frame once the lines are built. */
import { touch } from './mobile';
import { frameK } from './holo';
import { COLOUR, CRISP, type CellCanvas, DARK, NEVER_HIDDEN, Pri, type Rgb, Role, SOLID } from './dogCells';
import type { ShipState } from './flight';
import { len } from './math';
import { STYLE } from './uiPanel';
import { MODS, PACE, SHIP } from './shipMods';
import { FLIGHT, WREN } from '../src/sim/ships';
import { PRIMARY_NAMES } from './weaponTable';
import { lookNow } from './hudTier';
import { GAUGE_RGB, type Gauge, ICON, type Level, type MRgb, type Mood, barGlyph, barK, borderRgb, gaugeRgb, labelOn, worse } from './hudLook';

export type { Level };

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
  /** Ore held (a Voyage's stock: its figure shows beside SCRAP), and whether this system's rocks are spent (M6 I1). */
  ore: number; depleted: boolean;
  /** The gun's heat 0 to 1, whether it is overheated, and whether it exists in this flight (a small bar beside ALTITUDE; the
   *  fight has its own HUD). */
  heat: number; heatLocked: boolean; gunOn: boolean;
  /** The selected primary (0 pulse, 1 spread, 2 beam; weaponTable.ts), the missiles in the magazine (-1: none opened) and the lock
   *  (0 none, 1 seeking, 2 locked): the weapons row (M6 I3). */
  weapon: number; missiles: number; lock: number;
  speed: number; alt: number;
  /** The ship's name and role (the block's header), the speed the bar is full at, and whether the drive is cruising. */
  ship: string; speedMax: number; cruise: boolean;
  /** P7a: how the hull handles (hulls.ts handlingOf: AGILE, BALANCED, HEAVY ...), its thrust (acceleration) and turn rate: a row under the speed. '' none. */
  handling: string; thrust: number; turn: number;
  /** A hazard site's warning line (hazards.ts ALERT; '' none) and how loud it is: the warnings line shows it first. */
  alert: string; alertLevel: 'low' | 'critical';
  /** Hostiles within 5 km (M6 I4, foeTable.ts dangerState): the border goes red and the header says DANGER. */
  danger: boolean;
}
export function newFlightHudInput(): FlightHudInput {
  return {
    hull: 0, hullMax: 0, shield: 0, shieldMax: 0, boost: 0, boostMax: 0,
    fuel: 0, fuelMax: 0, jump: -1, scoop: 0, charge: -1, reserve: false, data: 0, scrap: 0, parts: 0, cargo: 0, cargoCap: 0, ore: 0, depleted: false, heat: 0, heatLocked: false, gunOn: false, weapon: 0, missiles: -1, lock: 0, speed: 0, alt: 0, ship: `${WREN.name} - ${WREN.role}`, speedMax: 0, cruise: false, handling: '', thrust: 0, turn: 0, alert: '', alertLevel: 'low', danger: false,
  };
}

/** Boost, speed and altitude from the ship (every flight mode has them). */
export function fromShip(i: FlightHudInput, s: Readonly<Pick<ShipState, 'boostE' | 'vel' | 'alt'> & { cruising?: boolean }>): void {
  i.boost = Math.max(0, s.boostE); i.boostMax = MODS.boostCap; i.speed = len(s.vel); i.alt = s.alt;
  i.speedMax = SHIP.maxSpeed * MODS.top * PACE.k * FLIGHT.BOOST_TOP_K; i.cruise = !!s.cruising;
}

export const BAR_CELLS = 10;
/** Fractions of the maximum under which a bar is low (amber) and critical (red). */
export const LEVELS = Object.freeze({
  hull: [0.5, 0.3], shield: [0.35, 0.15], boost: [0.25, 0.1], fuel: [0.3, 0.15],
} as const);
const LABEL = 8;
/** The phone's block (P13b): the bar's cells, and the block's width (icon, space, bar, space, a four-letter word). */
export const LIGHT_BAR = 8, LIGHT_COLS = 2 + LIGHT_BAR + 5;
const THIN_ON = '═', THIN_OFF = '─', CALM_K = 0.8;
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
  /** Which gauge it is (its icon and colour; '' for the note line). */
  gauge: Gauge | '';
  /** A second field on the same row (ORE beside SCRAP, GUN beside ALTITUDE): the block keeps its size. */
  second?: Second;
}
/** `col`: its first cell from the row's first (the icon); `bar`: filled cells of an 8-cell bar (-1 none). */
export interface Second { gauge: Gauge; label: string; value: string; col: number; bar: number; level: Level }
export const GUN_CELLS = 4, ORE_COL = 19, GUN_COL = 20;
/** The weapons row (M6 I3) beside ALTITUDE: icon, the weapon's name (up to six letters, HOT when overheated), a heat bar that starts
 *  GUN_BAR cells after the icon, and three cells for the missiles: `▪4` the magazine, then `~` while a lock builds and `!` when held. */
export const GUN_BAR = 8;
/** The missile text of the row: '' when the Missiles module is not open. */
export const missileText = (missiles: number, lock: number): string => (missiles < 0 ? '' : `▪${Math.min(9, missiles)}${lock === 2 ? '!' : lock === 1 ? '~' : ''}`);

/** The colours: the game's mint, the panels' amber, and a red. */
export const HUD_RGB: Readonly<Record<Level, Rgb>> = Object.freeze({
  ok: COLOUR.hud, low: STYLE.sel, critical: [2.2, 0.3, 0.25],
});
export const FLAGS = NEVER_HIDDEN | CRISP | DARK | SOLID;
const WORD: Record<Level, string> = { ok: '', low: ' LOW', critical: ' CRITICAL' };

const speedText = (i: Readonly<FlightHudInput>): string => String(Math.round(i.speed)) + (i.cruise ? ' CRUISE' : '');

/** The phone's lighter block (P12): four bars, speed, and the altitude row with the gun; the rest is in the menus. */
const lightHud = (): boolean => (touch.on && touch.prefs.compact) || lookNow().light;
/** P15a: MINIMAL keeps only the rows that are not fine (the hull always). */
const sparseHud = (): boolean => lookNow().sparse;

/** The lines of one frame's input. */
export function linesOf(i: Readonly<FlightHudInput>): HudLine[] {
  const out: HudLine[] = [];
  const bar = (g: Gauge, label: string, v: number, max: number, [low, crit]: readonly [number, number]): void => {
    if (!(max > 0)) return;
    const level = levelOf(v / max, low, crit);
    out.push({ label, gauge: g, bar: filled(v, max), level, value: `${Math.max(0, Math.round(v))}/${Math.round(max)}${WORD[level]}`, note: '' });
  };
  bar('hull', 'HULL', i.hull, i.hullMax, LEVELS.hull);
  bar('shield', 'SHIELD', i.shield, i.shieldMax, LEVELS.shield);
  bar('boost', 'BOOST', i.boost, i.boostMax, LEVELS.boost);
  bar('fuel', 'FUEL', i.fuel, i.fuelMax, LEVELS.fuel);
  if (i.fuelMax > 0) {
    const parts = lightHud() ? [] : [`JUMP COST ${i.jump >= 0 ? Math.round(i.jump) : '--'}`];
    if (i.scoop > 0 && !lightHud()) parts.push(`SCOOP +${Math.round(i.scoop)}/s`);
    if (i.charge >= 0) parts.push(`${i.reserve ? 'RESERVE ' : ''}CHARGING ${Math.ceil(i.charge)}s${lightHud() ? '' : `  ${touch.on ? 'STOP JUMP' : 'J'} cancels`}`);
    if (parts.length) out.push({ label: '', gauge: '', bar: -1, level: 'ok', value: '', note: parts.join('  ') });
  }
  if (i.fuelMax > 0 || i.data > 0) out.push({ label: 'DATA', gauge: 'data', bar: -1, level: 'ok', value: String(Math.round(i.data)), note: '' });
  const oreShown = i.fuelMax > 0 || i.ore > 0, oreAt: Second = { gauge: 'ore', label: 'ORE', value: String(Math.round(i.ore)) + (i.depleted ? ' DEPLETED' : ''), col: ORE_COL, bar: -1, level: 'ok' };
  if (i.fuelMax > 0 || i.scrap > 0) out.push({ label: 'SCRAP', gauge: 'scrap', bar: -1, level: 'ok', value: String(Math.round(i.scrap)), note: '', second: oreShown ? oreAt : undefined });
  else if (oreShown) out.push({ label: 'ORE', gauge: 'ore', bar: -1, level: 'ok', value: oreAt.value, note: '' });
  if (i.fuelMax > 0 || i.parts > 0) out.push({ label: 'RELICS', gauge: 'relics', bar: -1, level: 'ok', value: String(Math.round(i.parts)), note: '' });
  if (i.cargoCap > 0) out.push({ label: 'CARGO', gauge: 'cargo', bar: filled(i.cargo, i.cargoCap), level: 'ok', value: `${Math.round(i.cargo)}/${Math.round(i.cargoCap)}`, note: '' });
  if (i.handling) out.push({ label: 'HANDLING', gauge: 'speed', bar: -1, level: 'ok', value: `${i.handling}  THRUST ${Math.round(i.thrust)}  TURN ${i.turn.toFixed(1)}`, note: '' });
  out.push({ label: 'SPEED', gauge: 'speed', bar: i.speedMax > 0 ? 0 : -1, level: 'ok', value: speedText(i), note: '' });
  const hot = i.heatLocked || i.heat >= 0.85, level: Level = hot ? 'critical' : i.heat >= 0.6 ? 'low' : 'ok';
  out.push({ label: 'ALTITUDE', gauge: 'alt', bar: -1, level: 'ok', value: String(Math.round(i.alt)), note: '',
    second: i.gunOn ? { gauge: 'gun', label: i.heatLocked ? 'HOT' : (PRIMARY_NAMES[i.weapon] ?? 'GUN'), value: missileText(i.missiles, i.lock), col: GUN_COL, bar: Math.round(Math.min(1, Math.max(0, i.heat)) * GUN_CELLS), level } : undefined });
  return lightHud() ? lighten(out, i) : out;
}

/** The phone's block (P12b): short labels, bars with a word only when they are not fine, speed, BOOST only while it is not full,
 *  the gun's heat only when it is warm, the jump's charge. No altitude, no totals (the menus have them). */
const SHORT: Partial<Record<Gauge, string>> = { hull: 'HULL', shield: 'SHLD', boost: 'BOOST', fuel: 'FUEL', speed: 'SPD' };
function lighten(all: readonly HudLine[], i: Readonly<FlightHudInput>): HudLine[] {
  const out: HudLine[] = [];
  for (const l of all) {
    const g = l.gauge;
    const sparse = sparseHud() && g !== 'hull' && l.level === 'ok';
    if (!sparse && (g === 'hull' || g === 'shield' || g === 'fuel' || (g === 'boost' && i.boost < i.boostMax - 0.5))) {
      out.push({ ...l, label: SHORT[g] ?? l.label, value: l.level === 'ok' ? '' : l.level === 'low' ? 'LOW' : 'CRIT' });
    } else if (g === '' && l.note.includes('CHARGING')) out.push(l);
  }
  const hot = i.heatLocked || i.heat >= 0.6;
  if (hot && i.gunOn) out.push({ label: i.heatLocked ? 'HOT' : 'GUN', gauge: 'gun', bar: Math.round(Math.min(1, Math.max(0, i.heat)) * BAR_CELLS), level: i.heatLocked || i.heat >= 0.85 ? 'critical' : 'low', value: '', note: '' });
  for (const l of all) if (l.label === 'SPEED') out.push({ ...l, label: 'SPD' });
  return out;
}

/** The double-line box of the cluster blocks: columns x to x + w - 1, rows 0 to h - 1 from the bottom (border only;
 *  the caller fills the inside, with `gap` for its empty cells). */
/** Columns left empty at the screen's left and right edges, so that no box or line of text starts or ends on the edge. */
export const MARGIN = 1;

/** The boxes' border colour now (by the ship's state; every cluster box takes it, so the block, the radar, the
 *  approach panel and the scan card agree). Written by `FlightHud.paint`; calm teal until it has. */
export const border: MRgb = [STYLE.border[0], STYLE.border[1], STYLE.border[2]];
const corner: MRgb = [0, 0, 0];

export function paintBox(canvas: CellCanvas, x: number, w: number, h: number, thin = false): void {
  if (thin) {   // P13b: the phone's radar: a single hairline, faint while the ship is fine
    const b = border, P = Pri.Hud, R = Role.Hud, k = b[0] > 0.9 || b[1] > 0.7 ? 1 : 0.7;
    canvas.put(x, h - 1, '┌', P, R, b, k, 0, FLAGS); canvas.put(x + w - 1, h - 1, '┐', P, R, b, k, 0, FLAGS);
    canvas.put(x, 0, '└', P, R, b, k, 0, FLAGS); canvas.put(x + w - 1, 0, '┘', P, R, b, k, 0, FLAGS);
    for (let i = 1; i < w - 1; i++) { canvas.put(x + i, h - 1, '─', P, R, b, k, 0, FLAGS); canvas.put(x + i, 0, '─', P, R, b, k, 0, FLAGS); }
    for (let y = 1; y < h - 1; y++) { canvas.put(x, y, '│', P, R, b, k, 0, FLAGS); canvas.put(x + w - 1, y, '│', P, R, b, k, 0, FLAGS); }
    return;
  }
  const b = border, P = Pri.Hud, R = Role.Hud;
  corner[0] = b[0] * 1.8; corner[1] = b[1] * 1.8; corner[2] = b[2] * 1.8;
  const c = corner;
  const kt = frameK(h - 1, h), kb = frameK(0, h);   // P6b: a faint band of light down the frame (holo.ts)
  canvas.put(x, h - 1, '╔', P, R, c, kt, 0, FLAGS); canvas.put(x + w - 1, h - 1, '╗', P, R, c, kt, 0, FLAGS);
  canvas.put(x, 0, '╚', P, R, c, kb, 0, FLAGS); canvas.put(x + w - 1, 0, '╝', P, R, c, kb, 0, FLAGS);
  // the corners' arms: the border brightens over two cells either way, like a bracket
  for (let i = 1; i < w - 1; i++) {
    const arm = i <= 2 || i >= w - 3;
    canvas.put(x + i, h - 1, '═', P, R, arm ? c : b, kt, 0, FLAGS); canvas.put(x + i, 0, '═', P, R, arm ? c : b, kb, 0, FLAGS);
  }
  for (let y = 1; y < h - 1; y++) {
    const arm = y <= 1 || y >= h - 2;
    const ky = frameK(y, h);
    canvas.put(x, y, '║', P, R, arm ? c : b, ky, 0, FLAGS); canvas.put(x + w - 1, y, '║', P, R, arm ? c : b, ky, 0, FLAGS);
  }
}

/** A whole number as text, the common ones made once (the speed and altitude rows change nearly every frame). */
const DIGITS: string[] = [];
function digits(n: number): string {
  if (n < 0 || n >= 8192 || !Number.isInteger(n)) return String(n);
  return DIGITS[n] ??= String(n);
}

/** True when the player prefers reduced motion: nothing blinks, pulses or breathes then (steady colours only). */
export const motion = { calm: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches };

const FLASH_S = 0.5, BOOST_HOLD_S = 0.25;

export class FlightHud {
  readonly input = newFlightHudInput();
  private lines: HudLine[] = [];
  private readonly key = new Float64Array(31).fill(NaN);
  private readonly now = new Float64Array(31);
  /** The block's size in cells, box included. */
  cols = 0; rows = 0;
  /** The header strip (in the top border): the ship, and the state word at its right ('' calm). */
  header = ''; state: Level = 'ok';
  // what the last paint saw, to tell a hit from a refill and a burn from a rest (raw figures: no rounding)
  private lastShield = NaN; private lastHull = NaN; private lastBoost = NaN;
  private hitUntil = -1; private hurtUntil = -1; private burnUntil = -1;
  private readonly rgb: MRgb = [0, 0, 0];
  private readonly mood: Mood = { level: 'ok', hit: false, boosting: false, down: false, t: 0, calm: false };

  /** Rebuilds the lines when a rounded figure differs from the last build; false when nothing did. */
  update(): boolean {
    const i = this.input, k = this.key, n = this.now;
    n[0] = Math.round(i.hull); n[1] = Math.round(i.hullMax); n[2] = Math.round(i.shield); n[3] = Math.round(i.shieldMax);
    n[4] = Math.round(i.boost); n[5] = Math.round(i.boostMax); n[6] = Math.round(i.fuel); n[7] = Math.round(i.fuelMax);
    n[8] = Math.round(i.jump); n[9] = Math.round(i.scoop); n[10] = i.charge < 0 ? -1 : Math.ceil(i.charge);
    n[11] = i.reserve ? 1 : 0; n[12] = Math.round(i.speed); n[13] = Math.round(i.alt);
    n[14] = Math.round(i.data); n[15] = Math.round(i.scrap); n[16] = Math.round(i.parts); n[17] = Math.round(i.cargo); n[18] = Math.round(i.cargoCap);
    n[19] = i.cruise ? 1 : 0;
    n[20] = Math.round(i.ore); n[21] = Math.round(Math.min(1, Math.max(0, i.heat)) * GUN_CELLS); n[22] = (i.heatLocked ? 1 : 0) | (i.depleted ? 2 : 0); n[23] = i.gunOn ? 1 : 0; n[24] = i.weapon; n[25] = i.missiles; n[26] = i.lock;
    n[27] = Math.round(i.thrust); n[28] = Math.round(i.turn * 10); n[29] = i.handling.length * 31 + (i.handling.charCodeAt(0) || 0); n[30] = (lightHud() ? 1 : 0) | (sparseHud() ? 2 : 0);
    let same = true, shape = false;
    for (let j = 0; j < 31; j++) if (k[j] !== n[j]) { same = false; if (j !== 12 && j !== 13) shape = true; k[j] = n[j]; }
    if (same) return false;
    if (shape || this.lines.length < 2) {
      this.lines = linesOf(i);
      let st: Level = 'ok';
      for (const l of this.lines) if (l.gauge === 'hull' || l.gauge === 'fuel') st = worse(st, l.level); else if (l.gauge === 'shield' && l.level !== 'ok') st = worse(st, 'low');
      this.state = st;
      this.header = ` ${i.ship} `;
    } else {   // only speed and altitude moved (every frame in flight): the last two rows take new words in place
      const L = this.lines;
      for (let q = L.length - 1; q >= 0 && q >= L.length - 4; q--) { const lb = L[q].label; if (lb === 'SPEED' || lb === 'SPD') L[q].value = digits(n[12]); else if (lb === 'ALTITUDE') L[q].value = digits(n[13]); }
    }
    if (lightHud()) {   // P13b: no box, no header: a slim stack of thin bars (icon, bar; a word only when not fine)
      let lw = LIGHT_COLS;
      for (const l of this.lines) if (l.bar < 0 && l.label !== 'SPD') lw = Math.max(lw, 2 + l.note.length);
      this.cols = lw + MARGIN + 1; this.rows = this.lines.length + 1;   // a cell in from the left and a row down from the top edge
      return true;
    }
    const lab = LABEL;
    let w = MIN_WIDTH;
    for (const l of this.lines) {
      w = Math.max(w, l.bar >= 0 ? lab + 1 + BAR_CELLS + 1 + l.value.length : l.label ? lab + 3 + l.value.length : lab + 1 + l.note.length);
      const s = l.second;
      if (s) w = Math.max(w, s.bar >= 0 ? s.col + GUN_BAR + GUN_CELLS + 2 + 3 : s.col + 2 + s.label.length + 1 + s.value.length);
    }
    this.cols = w + 4 + MARGIN; this.rows = this.lines.length + 2;
    return true;
  }

  get text(): readonly HudLine[] { return this.lines; }

  /** Notes a hit (shield or hull lost since the last paint) and a burn (boost falling). */
  private watch(t: number): void {
    const i = this.input;
    if (i.shield < this.lastShield - 1e-6) this.hitUntil = t + FLASH_S;
    if (i.hull < this.lastHull - 1e-6) this.hurtUntil = t + FLASH_S;
    if (i.boost < this.lastBoost - 1e-6) this.burnUntil = t + BOOST_HOLD_S;
    this.lastShield = i.shield; this.lastHull = i.hull; this.lastBoost = i.boost;
  }

  /** The phone's block (P13b): rows from the top, each an icon and a thin bar of LIGHT_BAR cells, faint while the gauge is fine; a hit
   *  flashes the row, and a low or critical one brightens and says LOW or CRIT beside its bar. Speed is a small number. */
  private paintLight(canvas: CellCanvas, t: number): void {
    const L = this.lines, h = this.rows, m = MARGIN, P = Pri.Hud, R = Role.Hud, calm = motion.calm, mood = this.mood, rgb = this.rgb, inp = this.input;
    if (!L.length || LIGHT_COLS + m + 1 > canvas.cols || h > canvas.rows) return;
    borderRgb(border, inp.danger && this.state !== 'critical' ? 'critical' : this.state, t, calm);   // the radar's frame follows the ship's state
    for (let j = 0; j < L.length; j++) {
      const l = L[j], y = h - 2 - j, g = l.gauge, x0 = m + 1;
      if (!g) { canvas.text(x0, y, l.note, P, R, COLOUR.hud, 0.8, FLAGS); continue; }
      mood.level = l.level; mood.t = t; mood.calm = calm;
      mood.hit = g === 'shield' ? t < this.hitUntil : g === 'hull' && t < this.hurtUntil;
      mood.boosting = g === 'boost' && t < this.burnUntil;
      mood.down = g === 'shield' && inp.shield <= 0;
      gaugeRgb(rgb, g, mood);
      const loud = l.level !== 'ok' || mood.hit, k = loud ? 1.1 : CALM_K;
      if (g === 'speed') {
        canvas.put(x0, y, ICON[g], P, R, rgb, k, 0, FLAGS);
        canvas.text(x0 + 2, y, l.value, P, R, COLOUR.hud, 0.75, FLAGS);
        continue;
      }
      if (labelOn(g === 'shield' && mood.down ? 'critical' : l.level, t, calm)) canvas.put(x0, y, ICON[g], P, R, rgb, k, 0, FLAGS);
      const cells = Math.round(l.bar * LIGHT_BAR / BAR_CELLS);
      const bx = x0 + 2;
      for (let c = 0; c < LIGHT_BAR; c++) {
        const on = c < cells;
        canvas.put(bx + c, y, on ? THIN_ON : THIN_OFF, P, R, on ? rgb : GAP_RGB, on ? k : 0.5, 0, FLAGS);
      }
      if (l.level !== 'ok') canvas.text(bx + LIGHT_BAR + 1, y, l.level === 'low' ? 'LOW' : 'CRIT', P, R, HUD_RGB[l.level], 1, FLAGS);
      else if (mood.hit) canvas.text(bx + LIGHT_BAR + 1, y, g === 'shield' ? 'HIT' : 'HULL', P, R, HUD_RGB.low, 1, FLAGS);
    }
  }

  /** Writes the block at the bottom left. Rows from the bottom; the first line is the top one. `t`: seconds (the
   *  blinks and pulses; the clock when not given). */
  paint(canvas: CellCanvas, t: number = performance.now() / 1000): void {
    this.update();
    const L = this.lines, w = this.cols - MARGIN, h = this.rows, m = MARGIN;
    if (!L.length || w > canvas.cols || h > canvas.rows) return;
    this.watch(t);
    if (lightHud()) { this.paintLight(canvas, t); return; }
    const lab = LABEL, P = Pri.Hud, R = Role.Hud, calm = motion.calm, mood = this.mood, rgb = this.rgb, inp = this.input;
    const danger = inp.danger && this.state !== 'critical';
    borderRgb(border, danger ? 'critical' : this.state, t, calm);
    // the header strip, in the top border: written first, so that the border does not cover it
    const head = this.header, hx = m + 3;
    if (head.length + 6 < w) {
      strip(canvas, hx, h - 1, head, STYLE.title);
      const word = this.state === 'critical' ? ' CRITICAL ' : danger ? ' DANGER ' : this.state === 'low' ? ' ALERT ' : ' SYSTEMS OK ';
      if (word.length + head.length + 8 < w) strip(canvas, m + w - 3 - word.length, h - 1, word, danger ? HUD_RGB.critical : this.state === 'ok' ? border : this.state === 'low' ? HUD_RGB.low : HUD_RGB.critical);
    }
    paintBox(canvas, m, w, h);
    for (let j = 0; j < L.length; j++) {
      const l = L[j], y = h - 2 - j, x0 = 2 + m, g = l.gauge;
      if (g) {
        mood.level = l.level; mood.t = t; mood.calm = calm;
        mood.hit = g === 'shield' ? t < this.hitUntil : g === 'hull' && t < this.hurtUntil;
        mood.boosting = g === 'boost' && t < this.burnUntil;
        mood.down = g === 'shield' && inp.shield <= 0;
        gaugeRgb(rgb, g, mood);
        canvas.put(x0, y, ICON[g], P, R, rgb, 1, 0, FLAGS);
        if (labelOn(g === 'shield' && mood.down ? 'critical' : l.level, t, calm)) canvas.text(x0 + 2, y, l.label, P, R, l.bar >= 0 || g === 'speed' || g === 'alt' ? COLOUR.hud : rgb, 0.85, FLAGS);
      }
      if (l.bar >= 0) {
        const n = g === 'speed' ? filled(inp.speed, inp.speedMax) : l.bar, cruising = g === 'speed' && inp.cruise;
        const bx = x0 + lab + 1;
        canvas.put(bx - 1, y, '▐', P, R, border, 1.4, 0, FLAGS);
        for (let c = 0; c < BAR_CELLS; c++) {
          const full = cruising || c < n;
          canvas.put(bx + c, y, barGlyph(c, cruising ? BAR_CELLS : n, BAR_CELLS), P, R, full ? rgb : GAP_RGB, barK(c, cruising ? BAR_CELLS : n, BAR_CELLS), 0, FLAGS);
        }
        canvas.put(bx + BAR_CELLS, y, '▌', P, R, border, 1.4, 0, FLAGS);
        canvas.text(bx + BAR_CELLS + 1, y, l.value, P, R, l.level === 'ok' ? rgb : HUD_RGB[l.level], 1, FLAGS);
      } else if (l.label) canvas.text(x0 + lab + 3, y, l.value, P, R, g === 'alt' ? COLOUR.hud : rgb, 1, FLAGS);
      else canvas.text(x0 + lab + 1, y, l.note, P, R, COLOUR.hud, 0.8, FLAGS);
      const sd = l.second;
      if (sd) {
        const x2 = x0 + sd.col;
        mood.level = sd.level; mood.t = t; mood.calm = calm; mood.hit = false; mood.boosting = false; mood.down = false;
        gaugeRgb(rgb, sd.gauge, mood);
        canvas.put(x2, y, ICON[sd.gauge], P, R, rgb, 1, 0, FLAGS);
        if (labelOn(sd.level, t, calm)) canvas.text(x2 + 2, y, sd.label, P, R, sd.bar >= 0 ? COLOUR.hud : rgb, 0.85, FLAGS);
        if (sd.bar >= 0) {
          const bx = x2 + GUN_BAR;
          canvas.put(bx, y, '▐', P, R, border, 1.4, 0, FLAGS);
          for (let c = 0; c < GUN_CELLS; c++) canvas.put(bx + 1 + c, y, barGlyph(c, sd.bar, GUN_CELLS), P, R, c < sd.bar ? rgb : GAP_RGB, barK(c, sd.bar, GUN_CELLS), 0, FLAGS);
          canvas.put(bx + 1 + GUN_CELLS, y, '▌', P, R, border, 1.4, 0, FLAGS);
          if (sd.value) canvas.text(bx + 2 + GUN_CELLS, y, sd.value, P, R, sd.value.length > 2 ? HUD_RGB.low : GAUGE_RGB.missile, 1, FLAGS);
        } else canvas.text(x2 + 2 + sd.label.length + 1, y, sd.value, P, R, sd.value.endsWith('DEPLETED') ? HUD_RGB.low : rgb, 1, FLAGS);
      }
      for (let x = 1; x < w - 1; x++) canvas.gap(m + x, y, P, R, FLAGS);
    }
  }
}
/** Text in the border: its spaces are empty cells, so that the border does not show through. */
function strip(canvas: CellCanvas, x: number, y: number, s: string, rgb: Rgb): void {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ' ') canvas.gap(x + i, y, Pri.Hud, Role.Hud, FLAGS); else canvas.put(x + i, y, s[i], Pri.Hud, Role.Hud, rgb, 1, 0, FLAGS);
  }
}
const GAP_RGB: Rgb = [0.4, 0.5, 0.55];
