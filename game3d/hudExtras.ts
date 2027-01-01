/** The flight HUD's small helpers (blueprint A13, M3b B3): the key hints (one line at the top centre, each fading once
 *  its key has been used), the warnings (one line above the status block: low or critical hull and fuel, a jump
 *  charging) and the switch that hides the HUD (H). Pure model first; `HudExtras.paint` writes cells above the world
 *  and below the menu panels as the status block does. Text says it first and colour second; nothing flashes.
 *  Makes nothing per frame while the figures and the used keys are as they were. */
import { touch, touchText } from './mobile';
import { COLOUR, type CellCanvas, Pri, Role } from './dogCells';
import { FLAGS, type FlightHudInput, MARGIN, HUD_RGB, LEVELS, type Level, levelOf, newFlightHudInput } from './flightHud';
import { STYLE } from './uiPanel';
import type { Guide } from './onboard';
import { type HudTier, lookNow } from './hudTier';
import { type BannerLanes, Lane, Prio, Src, topRow } from './bannerLanes';

export type HintMode = 'voyage' | 'free' | 'fight';
/** The seconds a hint takes to fade out once its key has been used. */
export const FADE_S = 1.5;
const VOYAGE = 1, FREE = 2, FIGHT = 4, ALL = 7;

interface Def { code: string; key: string; label: string; modes: number; text: string }
const def = (code: string, key: string, label: string, modes: number): Def => ({ code, key, label, modes, text: `${key} ${label}` });
/** In the order they are read. The keys of a mode are the keys that exist in it (controls.ts). */
const DEFS: readonly Def[] = [
  def('Space', 'Space', 'fire', ALL),
  def('Tab', 'Tab', 'map', VOYAGE | FREE),
  def('KeyM', 'M', 'chart', VOYAGE),
  def('KeyT', 'T', 'target', ALL),
  def('KeyY', 'Y', 'cruise', VOYAGE | FREE),
  def('KeyF', 'F', 'fight', VOYAGE | FREE),
  def('KeyF', 'F', 'end fight', FIGHT),
  def('KeyH', 'H', 'hide HUD', ALL),
  def('F1', 'F1', 'help', ALL),
  def('Escape', 'Esc', 'menu', ALL),
];
const BIT: Record<HintMode, number> = { voyage: VOYAGE, free: FREE, fight: FIGHT };
const GAP = 2;

export class KeyHints {
  /** Seconds since each hint's key was first used; -1 while it has not been. */
  private readonly age = new Float64Array(DEFS.length).fill(-1);

  /** `used`: the keys (KeyboardEvent.code) used in earlier sessions; their hints are gone at once. */
  constructor(used: Iterable<string> = []) { for (const c of used) this.mark(c, FADE_S); }

  private mark(code: string, age: number): boolean {
    let any = false;
    for (let i = 0; i < DEFS.length; i++) if (DEFS[i].code === code && this.age[i] < 0) { this.age[i] = age; any = true; }
    return any;
  }
  /** A key pressed in flight; true the first time it is one with a hint. */
  use(code: string): boolean { return this.mark(code, 0); }
  update(dt: number): void { for (let i = 0; i < this.age.length; i++) if (this.age[i] >= 0 && this.age[i] < FADE_S) this.age[i] += dt; }
  reset(): void { this.age.fill(-1); }
  /** The keys used so far, to be remembered. */
  usedCodes(): string[] {
    const out: string[] = [];
    for (let i = 0; i < DEFS.length; i++) if (this.age[i] >= 0 && !out.includes(DEFS[i].code)) out.push(DEFS[i].code);
    return out;
  }
  /** Whether hint `i` shows in `mode`, and how brightly (1 to 0 while it fades). */
  brightness(i: number, mode: HintMode): number {
    if (!(DEFS[i].modes & BIT[mode])) return 0;
    const a = this.age[i];
    return a < 0 ? 1 : a >= FADE_S ? 0 : 1 - a / FADE_S;
  }
  /** The line as text. */
  line(mode: HintMode): string {
    let s = '';
    for (let i = 0; i < DEFS.length; i++) if (this.brightness(i, mode) > 0) s += (s ? ' '.repeat(GAP) : '') + DEFS[i].text;
    return s;
  }
}

/** The hints of `mode` as text and brightness (for tests and tools; the painter does not make it). */
export function hintSpec(h: KeyHints, mode: HintMode): { code: string; text: string; k: number }[] {
  const out: { code: string; text: string; k: number }[] = [];
  for (let i = 0; i < DEFS.length; i++) { const k = h.brightness(i, mode); if (k > 0) out.push({ code: DEFS[i].code, text: DEFS[i].text, k }); }
  return out;
}

// ------------------------------------------------------------------ warnings

export interface Warning { text: string; level: Level }
export class Warnings {
  list: readonly Warning[] = [];
  private kAlert = '\u0000'; private kLevel = ''; private kHull = ''; private kFuel = ''; private kCharge = -2;

  /** Reads the figures; the list is made anew only when a warning appears, goes or changes its words. */
  update(i: Readonly<FlightHudInput>): void {
    const hull = i.hullMax > 0 ? levelOf(i.hull / i.hullMax, LEVELS.hull[0], LEVELS.hull[1]) : 'ok';
    const fuel = i.fuelMax > 0 ? levelOf(i.fuel / i.fuelMax, LEVELS.fuel[0], LEVELS.fuel[1]) : 'ok';
    const charge = i.charge < 0 ? -1 : Math.ceil(i.charge);
    const alert = i.alert;
    if (alert === this.kAlert && i.alertLevel === this.kLevel && hull === this.kHull && fuel === this.kFuel && charge === this.kCharge) return;
    this.kAlert = alert; this.kLevel = i.alertLevel; this.kHull = hull; this.kFuel = fuel; this.kCharge = charge;
    const out: Warning[] = [];
    if (alert) out.push({ text: alert, level: i.alertLevel });
    if (hull !== 'ok') out.push({ text: `${hull === 'critical' ? 'CRITICAL' : 'LOW'} HULL`, level: hull });
    if (fuel !== 'ok') out.push({ text: `${fuel === 'critical' ? 'CRITICAL' : 'LOW'} FUEL`, level: fuel });
    if (charge >= 0) out.push({ text: `JUMP CHARGING ${charge}s`, level: 'low' });
    this.list = out;
  }
}

// ------------------------------------------------------------------ the guide's lines

/** Words cut to rows of at most `w` cells (at a space), at most `n` rows; the last row ends in '...' if more is left. Cold: used when the text or the width changes. */
export function wrapWords(text: string, w: number, n: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest && out.length < n) {
    if (rest.length <= w) { out.push(rest); rest = ''; break; }
    let cut = rest.lastIndexOf(' ', w); if (cut < w / 2) cut = w;
    out.push(rest.slice(0, cut).trimEnd()); rest = rest.slice(cut).trimStart();
  }
  if (rest && out.length) { const l = out[out.length - 1]; out[out.length - 1] = (l.length > w - 3 ? l.slice(0, w - 3) : l) + '...'; }
  return out;
}
/** The guide's text kept as rows for one width: made again only when the text or the width changes, so a frame makes nothing. */
class Rows {
  private text = '\u0000'; private w = -1; rows: string[] = [];
  of(text: string, w: number, n: number): string[] {
    if (text !== this.text || w !== this.w) { this.text = text; this.w = w; this.rows = text ? wrapWords(touch.on ? touchText(text) : text, w, n) : []; }
    return this.rows;
  }
}
const NEXT = 'NEXT  ';

// ------------------------------------------------------------------ the painter

export class HudExtras {
  /** H: false hides the status block, the navigation cluster and the hints; the warnings stay, in the corner. */
  visible = true;
  /** The page's: the density tier was changed with H (it remembers it). */
  onTier: ((t: HudTier) => void) | null = null;
  /** P15a: the banner lanes (bannerLanes.ts): the warnings are the WARN lane's, the guide's NEXT line and tips the TOP lane's. */
  lanes: BannerLanes | null = null;
  /** The option "Show key hints". */
  showHints = true;
  /** The radar's legend line (V; remembered by the page). */
  legend = true;
  /** P12 phone: the guide's column (its left cell and width) between the status block and the radar; 0 width: the desktop's. */
  touchX = 0; touchW = 0;
  /** P12b: the cluster's height in rows from the top: a guide too wide for its band goes below it. */
  touchBelow = 0;
  readonly hints: KeyHints;
  readonly warn = new Warnings();
  /** The first-hour guide (a Voyage only: Free flight and the dogfight have none, so `paint` draws it for mode 'voyage' alone). */
  guide: Guide | null = null;
  private readonly objRows = new Rows(); private readonly tipRows = new Rows();

  /** `input`: the status block's figures, which the warnings read. */
  constructor(public input: FlightHudInput = newFlightHudInput(), used: Iterable<string> = []) { this.hints = new KeyHints(used); }

  update(dt: number): void { this.hints.update(dt); }

  /** Writes the hints (top centre) and the warnings (above the status block, `blockRows` high; in the corner when the
   *  HUD is hidden). `covered`: a full-screen panel is up, nothing is written. `right`: the radar's block at the bottom
   *  right and `box`: the approach panel (cells, rows from the bottom): a warning is cut with an ellipsis before them. */
  paint(canvas: CellCanvas, mode: HintMode, blockRows: number, covered = false, right?: { cols: number; rows: number },
    box?: { x: number; y: number; w: number; h: number }): void {
    if (covered) return;
    const P = Pri.Hud, R = Role.Hud, { cols, rows } = canvas;
    this.warn.update(this.input);
    const W = this.warn.list, L = this.lanes;
    if (L && W.length) { let worst = Prio.Objective; for (let n = 0; n < W.length; n++) if (W[n].level === 'critical') worst = Prio.Danger; L.post(Lane.Warn, Src.Warnings, worst, 0.5); }
    else if (L) L.drop(Src.Warnings);
    if (W.length && (!L || L.shows(Lane.Warn, Src.Warnings))) {
      const y = this.visible ? blockRows : 0;
      let x = MARGIN, end = cols - MARGIN;
      if (right && y < right.rows) end = Math.min(end, cols - right.cols - 2);
      if (box && box.w > 0 && y >= box.y && y < box.y + box.h && box.x > x) end = Math.min(end, box.x - 1);
      for (let n = 0; n < W.length && y < rows; n++) {
        const w = W[n], room = end - x;
        if (room < 4) break;
        const text = w.text.length <= room ? w.text : w.text.slice(0, room - 3) + '...';
        canvas.text(x, y, text, P, R, HUD_RGB[w.level], 1, FLAGS);
        for (let j = 0; j < text.length + (n < W.length - 1 ? GAP : 0); j++) canvas.gap(x + j, y, P, R, FLAGS);
        x += text.length + GAP;
      }
    }
    const gd = this.guide;
    if (L && gd && mode === 'voyage' && this.visible && !gd.off && (gd.line || (gd.tip && gd.tipK > 0))) L.post(Lane.Top, Src.Guide, gd.line ? Prio.Objective : Prio.Tip, 0.5);
    else L?.drop(Src.Guide);
    if (gd && mode === 'voyage' && this.visible && !gd.off && rows >= 14 && (!L || L.shows(Lane.Top, Src.Guide))) {
      const tw = touch.on && this.touchW >= 40, narrow = touch.on && !tw && this.touchBelow > 0;
      const w = tw ? this.touchW : narrow ? Math.max(20, cols - 34) : Math.min(cols - 6, 96), cx0 = tw ? this.touchX : narrow ? 17 : 0, span = tw ? w : narrow ? w : cols;
      const top = narrow ? rows - this.touchBelow - 5 : rows - 1 - topRow(rows);   // narrow: under the block (the news lines are above)
      if (gd.line) {
        const L = this.objRows.of(NEXT + gd.line, w, 2);
        for (let n = 0; n < L.length; n++) {
          const t = L[n], x = cx0 + ((span - t.length) >> 1), y = top - n;
          if (n === 0) { canvas.text(x, y, NEXT, P, R, STYLE.title, 1, FLAGS); canvas.text(x + NEXT.length, y, t.slice(NEXT.length), P, R, STYLE.sel, 1, FLAGS); }
          else canvas.text(x, y, t, P, R, STYLE.sel, 1, FLAGS);
          for (let j = -1; j <= t.length; j++) canvas.gap(x + j, y, P, R, FLAGS);
        }
      }
      if (gd.tip && gd.tipK > 0 && !narrow) {
        const L = this.tipRows.of(gd.tip, w, 2), y0 = top - (gd.line ? this.objRows.rows.length : 0) - 1;
        for (let n = 0; n < L.length; n++) {
          const t = L[n], x = cx0 + ((span - t.length) >> 1), y = y0 - n;
          canvas.text(x, y, t, P, R, COLOUR.hud, gd.tipK * 0.9, FLAGS);
          for (let j = -1; j <= t.length; j++) canvas.gap(x + j, y, P, R, FLAGS);
        }
      }
    }
    if (!this.visible || !this.showHints || rows < 3 || !lookNow().hints) return;
    const h = this.hints, y = rows - 1;
    // the hints that fit, in order; width without the last gap
    let width = 0, fits = 0;
    for (let i = 0; i < DEFS.length; i++) {
      if (h.brightness(i, mode) <= 0) continue;
      const w = DEFS[i].text.length + (width ? GAP : 0);
      if (width + w > cols - 2) continue;
      width += w; fits |= 1 << i;
    }
    let x = (cols - width) >> 1, first = true;
    for (let i = 0; i < DEFS.length; i++) {
      if (!(fits & (1 << i))) continue;
      const d = DEFS[i], k = h.brightness(i, mode);
      if (!first) { for (let j = 0; j < GAP; j++) canvas.gap(x + j, y, P, R, FLAGS); x += GAP; }
      first = false;
      canvas.text(x, y, d.key, P, R, STYLE.sel, k, FLAGS);
      canvas.text(x + d.key.length + 1, y, d.label, P, R, COLOUR.hud, k * 0.8, FLAGS);
      for (let j = 0; j < d.text.length; j++) canvas.gap(x + j, y, P, R, FLAGS);
      x += d.text.length;
    }
  }
}
