/** The UI SIZE option: how large the interface is drawn (every panel, the status block, the radar, the scan card, the
 *  hints, the station, modules, trade, contracts, codex, chart and system map screens, warnings and the page's own
 *  text). The scene's character grid keeps its cell; the interface has a grid of its own whose cell is a multiple of
 *  it (renderer: `uiCwPx`, `uiChPx`), drawn over the scene with a font of the same face at that size. Pure: no DOM. */

export type UiLevel = 'normal' | 'large' | 'xl';
export const UI_LEVELS: readonly UiLevel[] = ['normal', 'large', 'xl'];
export const DEFAULT_UI: UiLevel = 'large';
/** The cell of each level, as a multiple of the scene's cell (a cell is always twice as tall as wide). */
export const UI_K: Readonly<Record<UiLevel, number>> = { normal: 1, large: 1.25, xl: 1.75 };
export const UI_LABEL: Readonly<Record<UiLevel, string>> = { normal: 'normal', large: 'large', xl: 'extra large' };

/** An address or stored value as a level; anything else (also nothing: an old saved option) is the default, Large. */
export function parseUi(v: string | null | undefined): UiLevel {
  const s = (v ?? '').trim().toLowerCase();
  return s === 'normal' || s === 'large' || s === 'xl' ? s : s === 'extra' || s === 'extralarge' ? 'xl' : DEFAULT_UI;
}

/** The interface cell in device pixels for a scene cell `cw` wide (never smaller than the scene's). */
/** P13b, phone only: when above 0 the interface's cell is this multiple of the scene's (smaller allowed: the Text size), not a level's. */
export const touchCell = { k: 0 };
export function uiCell(cw: number, level: UiLevel): { cw: number; ch: number } {
  const w = touchCell.k > 0 ? Math.max(3, Math.round(cw * touchCell.k)) : Math.max(cw, Math.round(cw * UI_K[level]));
  return { cw: w, ch: 2 * w };
}

/** The atlas's font size (src/gfx/atlas.ts buildAtlas: 0.78 of the cell height) in device pixels. */
export const fontPx = (ch: number): number => Math.round(ch * 0.78);

export interface UiGrid { cols: number; rows: number; ox: number; oy: number; cw: number; ch: number }
/** The interface grid on a canvas of W x H device pixels: as the scene's (render.ts resize), centred. */
export function uiGrid(W: number, H: number, cw: number, level: UiLevel): UiGrid {
  const c = uiCell(cw, level);
  const cols = Math.max(8, Math.floor(W / c.cw)), rows = Math.max(4, Math.floor(H / c.ch));
  return { cols, rows, ox: Math.floor((W - cols * c.cw) / 2), oy: Math.floor((H - rows * c.ch) / 2), cw: c.cw, ch: c.ch };
}

/** The sizes from `level` down to Normal. */
export function stepsFrom(level: UiLevel): readonly UiLevel[] { return UI_LEVELS.slice(0, UI_LEVELS.indexOf(level) + 1).reverse(); }

/** The largest level, not above `chosen`, whose grid holds `need` cells (columns x rows); Normal if none does. */
export function levelFor(chosen: UiLevel, W: number, H: number, cw: number, need: { cols: number; rows: number }): UiLevel {
  for (const l of stepsFrom(chosen)) {
    const g = uiGrid(W, H, cw, l);
    if (g.cols >= need.cols && g.rows >= need.rows) return l;
  }
  return 'normal';
}

/** The grid the interface needs at least, by screen kind: the chart and the system map want a map to read, a panel its
 *  natural size (up to 24 rows: longer ones scroll). */
/** The flight HUD's: the status block and the cluster side by side, the cluster's height and the lines over it. */
export const NEED_HUD = Object.freeze({ cols: 72, rows: 28 });
export const NEED = Object.freeze({ chart: { cols: 76, rows: 26 }, map: { cols: 64, rows: 26 }, panelRows: 24, panelCols: 72 });

/** What the screen says when the size chosen did not fit. */
export const shrunkNote = (from: UiLevel, to: UiLevel): string => `UI SIZE ${UI_LABEL[from].toUpperCase()} does not fit here: showing ${UI_LABEL[to].toUpperCase()}`;

/** The phone's: what a screen asks of the grid is cut down (a long list scrolls, a swipe moves it), so the cells stay large
 *  enough for a finger. Flight asks for nothing: the light HUD is drawn at Normal (P12). */
export const touchNeed = (need: { cols: number; rows: number }): { cols: number; rows: number } => ({ cols: Math.min(need.cols, 56), rows: Math.min(need.rows, 12) });
