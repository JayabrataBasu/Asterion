/** The front page's chooser (chooser.ts): where everything goes on a grid of character cells, how a key or the mouse
 *  moves the choice, and the cells of the two big labels, 2D (flat) and 3D (an extrusion that sways). Pure: no DOM, no
 *  graphics. Screen coordinates: x from the left, y from the TOP, as uiPanel.ts. */
import { LOGO_W, logoHeight } from './logo';

export interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export interface Entry { readonly word: string; readonly heading: string; readonly desc: string; readonly href: string; readonly key: string }
export const ENTRIES: readonly [Entry, Entry] = [
  { word: '2D', heading: 'TOP-DOWN', desc: 'Chart a route, trade, fight and upgrade your ship.', href: 'play2d.html', key: '1' },
  { word: '3D', heading: 'FIRST-PERSON', desc: 'Voyage, free flight and dogfights over real planets.', href: 'game3d/play.html', key: '2' },
];

export interface ChooserLayout {
  readonly cols: number; readonly rows: number;
  /** The logo's top left, or null: it does not fit (the title is then a line of text at `titleY`). */
  readonly logo: { readonly x: number; readonly y: number } | null;
  readonly titleY: number;
  readonly boxes: readonly [Box, Box];
  /** Label scale (1, 2) or 0: no label (the panel is too small). */
  readonly k: 0 | 1 | 2;
  /** Top left of each label's art, the heading's row, the description's first row and the key line's row. */
  readonly label: readonly [{ x: number; y: number }, { x: number; y: number }];
  readonly headingY: number; readonly descY: number; readonly descRows: number; readonly keyY: number;
  readonly footerY: number;
  /** The description of each, wrapped to the panel. */
  readonly desc: readonly [readonly string[], readonly string[]];
}

/** Wraps text to lines of at most `width` characters, at spaces. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

/** Width and height of a word's art, in cells at scale k. */
export const WORD_W = 16, WORD_H = 5;
export const artW = (k: number): number => WORD_W * k;
export const artH = (k: number): number => WORD_H * k;
/** Layers of extrusion at a scale. */
export const layers = (k: number): number => 4 * k + 2;

/** Rows a label takes with its extrusion hanging below. */
export const artRows = (k: number): number => (k ? artH(k) + k + 2 : 0);
const PAD = 1;
/** Rows a panel needs, inside its border, for a plan: label (with its depth), heading, description and key lines. */
function innerRows(k: number, descRows: number): number {
  return PAD + artRows(k) + 1 + (descRows ? descRows + 1 : 0) + 1 + PAD;
}

export function chooserLayout(cols: number, rows: number): ChooserLayout {
  cols = Math.max(8, cols | 0); rows = Math.max(4, rows | 0);
  const lh = logoHeight(rows), hasLogo = lh > 0 && cols >= LOGO_W + 8;
  const top = hasLogo ? 1 + lh + 2 : 4;
  const footerRows = rows >= 14 ? 2 : 1;
  const avail = rows - top - footerRows - 1;
  const side = cols >= 72;
  const gap = 4, wanted = 46;
  const w = side ? Math.min(wanted, Math.floor((cols - gap - 4) / 2)) : Math.min(wanted, cols - 4);
  const inner = w - 2;
  const per = side ? avail : Math.floor((avail - 1) / 2);
  // the richest plan that fits: big label, label, no description, no label
  let k: 0 | 1 | 2 = 0, descRows = 0, h = 0;
  const plans: [0 | 1 | 2, number][] = [[2, 2], [1, 2], [1, 1], [1, 0], [0, 1], [0, 0]];
  const lines = Math.max(...ENTRIES.map(e => wrap(e.desc, inner - 4).length));
  for (const [pk, pd] of plans) {
    if (pk && inner < artW(pk) + 2) continue;
    if (pd > 0 && pd < lines) continue;   // P12b: a description cut in the middle of the sentence is worse than none
    const need = innerRows(pk, pd) + 2;
    if (need <= per || (pk === 0 && pd === 0)) { k = pk; descRows = pd; h = need; break; }
  }
  h = Math.max(3, Math.min(Math.max(3, per), h));
  const total = side ? 2 * w + gap : w;
  const x0 = (cols - total) >> 1;
  const bodyH = side ? h : 2 * h + 1;
  const y0 = top + Math.max(0, (avail - bodyH) >> 1);
  const boxes: [Box, Box] = side
    ? [{ x: x0, y: y0, w, h }, { x: x0 + w + gap, y: y0, w, h }]
    : [{ x: x0, y: y0, w, h }, { x: x0, y: y0 + h + 1, w, h }];
  const b = boxes[0];
  // inside a box, from the top: pad, label, heading, description, key line (spare rows go round the label)
  const spare = Math.max(0, h - 2 - innerRows(k, descRows));
  const labelY = 1 + PAD + (spare >> 1);
  const headingY = labelY + artRows(k) + (spare - (spare >> 1) > 0 ? 1 : 0);
  const descY = headingY + 1;
  const keyY = Math.min(h - 2, descY + (descRows ? descRows + 1 : 0) + (spare > 3 ? 1 : 0));
  const lx = (box: Box): number => box.x + ((box.w - artW(k)) >> 1) - (k ? layers(k) >> 2 : 0);
  const descLines = ENTRIES.map(e => wrap(e.desc, inner - 4).slice(0, descRows)) as unknown as [string[], string[]];
  return {
    cols, rows, logo: hasLogo ? { x: (cols - LOGO_W) >> 1, y: 1 } : null, titleY: 1, boxes, k,
    label: [{ x: lx(boxes[0]), y: b.y + labelY }, { x: lx(boxes[1]), y: boxes[1].y + labelY }],
    headingY, descY, descRows, keyY, footerY: rows - footerRows, desc: descLines,
  };
}

/** The panel under a cell, or -1. */
export function entryAt(l: ChooserLayout, col: number, row: number): number {
  for (let i = 0; i < 2; i++) {
    const b = l.boxes[i];
    if (col >= b.x && col < b.x + b.w && row >= b.y && row < b.y + b.h) return i;
  }
  return -1;
}

// ------------------------------------------------------------------ keys

/** What a key does: the new choice, and which entry to open (-1: none). */
export interface KeyResult { sel: number; go: number }
/** The key (KeyboardEvent.code) read as the chooser does: arrows and WASD move, Enter and Space open, 1 and 2 open at once.
 *  null: not ours (the page leaves it alone). */
export function chooserKey(sel: number, code: string): KeyResult | null {
  switch (code) {
    case 'ArrowLeft': case 'ArrowUp': case 'KeyA': case 'KeyW': return { sel: sel === 0 ? 1 : 0, go: -1 };
    case 'ArrowRight': case 'ArrowDown': case 'KeyD': case 'KeyS': case 'Tab': return { sel: sel === 0 ? 1 : 0, go: -1 };
    case 'Enter': case 'NumpadEnter': case 'Space': return { sel, go: sel };
    case 'Digit1': case 'Numpad1': return { sel: 0, go: 0 };
    case 'Digit2': case 'Numpad2': return { sel: 1, go: 1 };
    default: return null;
  }
}

// ------------------------------------------------------------------ the labels

const GLYPH: Readonly<Record<string, readonly string[]>> = {
  '2': [' ##### ', '##   ##', '   ##  ', ' ##    ', '#######'],
  '3': ['###### ', '     ##', ' ##### ', '     ##', '###### '],
  D: ['###### ', '##   ##', '##   ##', '##   ##', '###### '],
};
const cache = new Map<string, Int16Array>();
/** The cells of a two-letter word at scale k, as x, y pairs from its top left (made once per word and scale). */
export function wordCells(word: string, k: number): Int16Array {
  const key = `${word}${k}`, hit = cache.get(key);
  if (hit) return hit;
  const out: number[] = [];
  for (let li = 0; li < word.length; li++) {
    const g = GLYPH[word[li]];
    for (let r = 0; r < WORD_H; r++) for (let c = 0; c < 7; c++) if (g[r][c] === '#')
      for (let qy = 0; qy < k; qy++) for (let qx = 0; qx < k; qx++) out.push((li * 9 + c) * k + qx, r * k + qy);
  }
  const a = Int16Array.from(out);
  cache.set(key, a);
  return a;
}

/** How far each layer of the 3D label's extrusion lies from the face, in cells (x, y; down positive) at time t seconds:
 *  it sways slowly from one side to the other, as if the label turned a little each way. */
export function sway(t: number, out: { x: number; y: number }): void {
  out.x = 1.0 * Math.sin(t * 0.55); out.y = 0.6 + 0.15 * Math.sin(t * 0.37 + 1);
}
