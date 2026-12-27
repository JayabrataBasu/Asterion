/** The title's logo (P1): ASTERION in block letters of '#' cells, about 40% of the screen's width, top left over the menu.
 *  Pure layout plus a painter: no DOM. */
import { CRISP, type CellCanvas, DARK, NEVER_HIDDEN, Pri, type Rgb, Role } from './dogCells';

const FONT: Readonly<Record<string, readonly string[]>> = {
  A: ['  ###  ', ' ## ## ', '##   ##', '#######', '##   ##'],
  S: [' ######', '##     ', ' ##### ', '     ##', '###### '],
  T: ['#######', '  ###  ', '  ###  ', '  ###  ', '  ###  '],
  E: ['#######', '##     ', '#####  ', '##     ', '#######'],
  R: ['###### ', '##   ##', '###### ', '## ##  ', '##  ###'],
  I: ['#######', '  ###  ', '  ###  ', '  ###  ', '#######'],
  O: [' ##### ', '##   ##', '##   ##', '##   ##', ' ##### '],
  N: ['##   ##', '###  ##', '## # ##', '##  ###', '##   ##'],
};
const WORD = 'ASTERION', LETTER_W = 7, GAP = 2;
/** The logo's width in cells and its height for a grid `rows` tall (doubled when there is room). */
export const LOGO_W = WORD.length * (LETTER_W + GAP) - GAP;
export const logoHeight = (rows: number): number => (rows >= 40 ? 10 : rows >= 28 ? 5 : 0);
/** Rows the logo takes at the top, with its margin (0: none fits or the grid is too narrow). */
export function logoRows(cols: number, rows: number): number { return cols >= LOGO_W + 8 ? logoHeight(rows) + 3 : 0; }

/** The logo's cells: [x, y] with y from the top of the logo, for a given height (5 or 10). */
export function logoCells(height: number): [number, number][] {
  const out: [number, number][] = [], k = height / 5;
  for (let li = 0; li < WORD.length; li++) {
    const g = FONT[WORD[li]];
    for (let r = 0; r < 5; r++) for (let c = 0; c < LETTER_W; c++) if (g[r][c] === '#') for (let q = 0; q < k; q++) out.push([li * (LETTER_W + GAP) + c, r * k + q]);
  }
  return out;
}

const FLAGS = NEVER_HIDDEN | CRISP | DARK;
const TOP: Rgb = [0.9, 2.0, 2.6], BOTTOM: Rgb = [0.35, 0.8, 1.6];
/** Paints the logo at (x0, y0) from the top left of the grid. */
export function paintLogo(canvas: CellCanvas, x0: number, y0: number): void {
  const h = logoHeight(canvas.rows), up = canvas.rows - 1;
  if (!h) return;
  for (const [x, y] of logoCells(h)) {
    const t = y / Math.max(1, h - 1), rgb: Rgb = [TOP[0] + (BOTTOM[0] - TOP[0]) * t, TOP[1] + (BOTTOM[1] - TOP[1]) * t, TOP[2] + (BOTTOM[2] - TOP[2]) * t];
    canvas.put(x0 + x, up - (y0 + y), '#', Pri.Panel, Role.Panel, rgb, 1, 0, FLAGS);
  }
}
