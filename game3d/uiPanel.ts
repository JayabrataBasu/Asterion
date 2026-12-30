/** Menu panels in characters (blueprint A13), in the style of src/gfx/menu.ts `panel()`: a double-line box, a cyan
 *  title, rows with the selected one amber, a footer. Pure: no DOM, no graphics.
 *
 *  A panel is data. `layoutPanel` fits it to a grid of cells (screen coordinates: x from the left, y from the TOP);
 *  `paintPanel` writes that layout into a CellCanvas above everything else; `press`, `hover`, `click` and `wheel`
 *  take the layout on screen and give the next state. Lay out again when the panel, the state or the grid changes;
 *  painting alone makes nothing, so it can run every frame. */
import type { NebulaSpec } from './nebula';
import { paintNebulaBack } from './panelNebula';
import { CRISP, type CellCanvas, DARK, NEVER_HIDDEN, Pri, type Rgb, Role, SOLID } from './dogCells';
import { ROOM } from './dogTypes';
import { logoRows, paintLogo } from './logo';

export type { Rgb };

/** One row. `text` cannot be selected: a heading, help (line breaks kept) or, empty, a blank line. The others have
 *  ids, unique in their panel. */
export type Row =
  | { readonly kind: 'text'; readonly text: string;
      /** Its own colour (an emblem, a header line) and centred in the panel (M5b F4). */ readonly rgb?: Rgb; readonly centre?: boolean }
  | { readonly kind: 'action'; readonly id: string; readonly label: string;
      /** A glyph before the label, the row's colour while not selected, and a line said under the list while it is
       *  selected (M5b F4: the station screen's categories). */ readonly glyph?: string; readonly rgb?: Rgb; readonly desc?: string }
  | { readonly kind: 'choice'; readonly id: string; readonly label: string; readonly value: string;
      /** [value, what is shown] */ readonly values: readonly (readonly [string, string])[] }
  | { readonly kind: 'toggle'; readonly id: string; readonly label: string; readonly on: boolean };

export interface Panel { readonly title: string; readonly rows: readonly Row[]; readonly footer?: string;
  /** 'left': at the left edge, below `top` rows (the title's logo), instead of centred (the title shows a ship and a planet behind).
   *  'dock': at the left edge, centred up and down, without the logo (the hangar: a hull turns in the bay on the right). */ readonly side?: 'left' | 'dock' }

/** What a panel remembers between layouts. `sel`: the selected row's id. `top`: the first body line shown. `free`:
 *  the view stays where it is, even with the selected row outside it (after scrolling by hand). */
export interface PanelState { readonly sel: string; readonly top: number; readonly free: boolean }

export type PanelKey = 'up' | 'down' | 'left' | 'right' | 'enter' | 'back';
export type PanelEvent =
  | { readonly type: 'action'; readonly id: string }
  | { readonly type: 'set'; readonly id: string; readonly value: string }
  | { readonly type: 'toggle'; readonly id: string; readonly on: boolean }
  | { readonly type: 'back' };
export interface PanelResult { state: PanelState; event: PanelEvent | null }

export interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** What the mouse can be on: a selectable row, a choice's arrows, or a scroll arrow (`id` empty). */
export interface Hit extends Box { readonly id: string; readonly part: 'row' | 'prev' | 'next' | 'up' | 'down' }
/** A string to paint from (x, y) rightward. */
export interface Run { readonly x: number; readonly y: number; readonly text: string; readonly rgb: Rgb }

/** What `paintPanel` draws: a box and the strings in it. The system map (systemMap.ts) is one too. */
export interface Painted { readonly box: Box; readonly runs: readonly Run[];
  /** The title's logo is painted from this row (counted from the top) at column 3, when set. */ readonly logo?: number }

export interface Layout extends Painted {
  readonly panel: Panel;
  readonly cols: number; readonly rows: number;
  /** The state as laid out: `sel` is a row that exists, `top` is in range. */
  readonly state: PanelState;
  /** Body lines in all, and how many of them show. */
  readonly lines: number; readonly view: number;
  /** The body lines `from` .. `to` - 1 of each selectable row. */
  readonly spans: readonly { readonly id: string; readonly from: number; readonly to: number }[];
  /** Arrows come before the row they are on. */
  readonly hits: readonly Hit[];
}

/** `maxCells`: no panel is larger, so that it and a busy HUD fit in ROOM.cells together (a longer one scrolls). */
export const UI = { maxWidth: 72, maxCells: ROOM.cells / 2 } as const;
/** The colours of menu.ts `panel()`. */
export const STYLE: Readonly<Record<'border' | 'title' | 'sel' | 'row' | 'text' | 'footer', Rgb>> = Object.freeze({
  border: [0.25, 0.5, 0.65], title: [0.9, 2.0, 2.6], sel: [1.6, 1.5, 0.5], row: [0.5, 0.75, 0.85],
  text: [0.45, 0.6, 0.7], footer: [0.45, 0.6, 0.7],
});

/** The colour of the selected row's description. */
const DESC: Rgb = [0.75, 0.9, 1.0];

export function newState(sel = ''): PanelState { return { sel, top: 0, free: false }; }

/** The key (KeyboardEvent.code) as the panels read it, or null. */
export function keyOf(code: string): PanelKey | null {
  switch (code) {
    case 'ArrowUp': case 'KeyW': return 'up';
    case 'ArrowDown': case 'KeyS': return 'down';
    case 'ArrowLeft': case 'KeyA': return 'left';
    case 'ArrowRight': case 'KeyD': return 'right';
    case 'Enter': case 'NumpadEnter': return 'enter';
    case 'Escape': return 'back';
    default: return null;
  }
}

// ------------------------------------------------------------------ layout

/** `s` broken at spaces into lines of at most `width`; line breaks kept, longer words cut. */
function wrap(s: string, width: number): string[] {
  const out: string[] = [], w = Math.max(1, width);
  for (let part of s.split('\n')) {
    while (part.length > w) {
      let cut = part.lastIndexOf(' ', w);
      if (part.slice(0, Math.max(0, cut)).trim() === '') cut = w;
      out.push(part.slice(0, cut).trimEnd());
      part = part.slice(cut).trimStart();
    }
    out.push(part);
  }
  return out;
}

/** The widest value of a choice or toggle row, and the one it shows. */
function valueOf(row: Extract<Row, { kind: 'choice' | 'toggle' }>): { text: string; width: number } {
  if (row.kind === 'toggle') return { text: row.on ? ' on' : 'off', width: 3 };
  let width = 0;
  for (const [, shown] of row.values) width = Math.max(width, shown.length);
  const text = row.values.find(v => v[0] === row.value)?.[1] ?? row.value;
  return { text, width };
}

/** The cells a row wants on one line. */
function wanted(row: Row): number {
  if (row.kind === 'text') return Math.max(...row.text.split('\n').map(l => l.length));
  if (row.kind === 'action') return row.label.length + (row.glyph ? 2 : 0);
  const v = valueOf(row).width;
  return row.label.length + 2 + v + (row.kind === 'choice' ? 4 : 2);
}

/** One body line: its row, its label, and the value at its end; `glyph` on the first line of a row that has one. */
interface Line { row: Row; label: string; value: string | null; glyph?: string }

function linesOf(row: Row, width: number): Line[] {
  if (row.kind === 'text') return wrap(row.text, width).map(label => ({ row, label, value: null }));
  if (row.kind === 'action' && row.glyph) return wrap(row.label, Math.max(1, width - 2)).map((label, i) => ({ row, label, value: null, glyph: i === 0 ? row.glyph : ' ' }));
  const labels: Line[] = wrap(row.label, width).map(label => ({ row, label, value: null }));
  if (row.kind === 'action') return labels;
  // the value's field is as wide as the widest value, so the arrows stay put while it changes
  const { text, width: widest } = valueOf(row), arrows = row.kind === 'choice' ? 4 : 2;
  const room = Math.max(1, Math.min(widest, width - arrows)), shown = text.slice(0, room);
  const field = shown.padStart(shown.length + ((room - shown.length) >> 1)).padEnd(room);
  const value = row.kind === 'choice' ? `< ${field} >` : `[${field}]`;
  const last = labels[labels.length - 1];
  if (labels.length === 1 && last.label.length + 1 + value.length <= width) last.value = value;
  else labels.push({ row, label: '', value });
  return labels;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** The `top` nearest to the given one that shows the lines from..to-1 (their start, if they are too many). */
const reveal = (top: number, from: number, to: number, view: number): number => Math.min(from, Math.max(top, to - view));

/** `panel` fitted to a grid of `cols` x `rows` cells: centred, as wide as its content needs, and scrolling when it
 *  is taller than the screen. Narrow screens lose the side margins and put values under their labels; low ones lose
 *  the blank lines, then the footer. */
export function layoutPanel(panel: Panel, state: PanelState, cols: number, rows: number): Layout {
  cols = Math.max(0, Math.floor(cols) || 0); rows = Math.max(0, Math.floor(rows) || 0);
  const footer = panel.footer ?? '';
  const content = Math.max(0, ...panel.rows.map(wanted));
  const outer = Math.max(panel.title.length, footer.length) + 6;
  const maxW = Math.min(cols, UI.maxWidth);
  // as menu.ts: the marker 3 cells in, the text 5, and 4 to spare on the right
  const narrow = Math.max(outer, content + 10) > maxW;
  const w = Math.min(maxW, narrow ? Math.max(outer - 2, content + 5) : Math.max(outer, content + 10));
  const textAt = narrow ? 3 : 5, width = Math.max(1, w - (narrow ? 5 : 10));

  const body = panel.rows.flatMap(row => linesOf(row, width));
  const n = body.length;
  let foot = footer ? wrap(footer, Math.max(1, w - 4)) : [];
  const maxH = Math.min(rows, Math.floor(UI.maxCells / Math.max(1, w)));
  // the selected row's description: as many lines as the longest wants (at most 2), so the panel does not jump
  let descH = 0;
  for (const r of panel.rows) if (r.kind === 'action' && r.desc) descH = Math.max(descH, Math.min(2, wrap(r.desc, width).length));
  // roomy: border, title, blank, body, blank, description, footer, border
  const roomy = 4 + (descH ? descH + 1 : 0) + (foot.length ? 1 + foot.length : 0) + n <= maxH;
  if (!roomy && maxH - 3 - foot.length - descH < Math.min(3, n)) descH = 0;
  if (!roomy && maxH - 3 - foot.length < Math.min(3, n)) foot = [];
  const bodyAt = roomy ? 3 : 2;
  const chrome = bodyAt + (descH ? descH + (roomy ? 1 : 0) : 0) + (foot.length ? foot.length + (roomy ? 1 : 0) : 0) + 1;
  const view = clamp(maxH - chrome, 0, n);
  const h = Math.min(maxH, chrome + view);
  const left = panel.side === 'left' || panel.side === 'dock', clear = panel.side === 'left' ? Math.min(logoRows(cols, rows), Math.max(0, rows - h)) : 0;
  const box: Box = panel.side === 'dock' ? { x: Math.min(3, Math.max(0, cols - w)), y: (rows - h) >> 1, w, h } : left ? { x: Math.min(3, Math.max(0, cols - w)), y: Math.max(clear, Math.min(clear + 1, rows - h)), w, h } : { x: (cols - w) >> 1, y: (rows - h) >> 1, w, h };

  const spans: { id: string; from: number; to: number }[] = [];
  body.forEach((line, i) => {
    if (line.row.kind === 'text') return;
    const last = spans[spans.length - 1];
    if (last && last.id === line.row.id) last.to = i + 1;
    else spans.push({ id: line.row.id, from: i, to: i + 1 });
  });
  const found = spans.find(s => s.id === state.sel);
  const span = found ?? spans[0];
  // a row asked for is shown; a first row taken for want of one leaves the view at its top
  const free = state.free || (!found && !!span && span.to > view);
  let top = state.top;
  if (!free && span && view > 0) top = reveal(top, span.from, span.to, view);
  top = clamp(Math.floor(top) || 0, 0, n - view);
  const sel = span?.id ?? '';

  const runs: Run[] = [], hits: Hit[] = [];
  const put = (x: number, y: number, text: string, rgb: Rgb): void => { if (text) runs.push({ x: box.x + x, y: box.y + y, text, rgb }); };
  /** Text kept inside the border. */
  const centred = (y: number, text: string, rgb: Rgb): void => {
    const t = text.slice(0, Math.max(0, w - 2));
    put((w - t.length) >> 1, y, t, rgb);
  };
  // the scroll arrows sit in the right border: written before it, as the first put in a cell stays
  const arrow = (part: 'up' | 'down', y: number): void => {
    put(w - 1, y, part === 'up' ? '▲' : '▼', STYLE.title);
    hits.unshift({ id: '', part, x: box.x + w - 2, y: box.y + y, w: 2, h: 1 });
  };
  if (view > 0 && top > 0) arrow('up', bodyAt);
  if (view > 0 && top < n - view) arrow('down', bodyAt + view - 1);

  if (w >= 2 && h >= 2) {
    const across = '═'.repeat(w - 2);
    put(0, 0, `╔${across}╗`, STYLE.border);
    for (let y = 1; y < h - 1; y++) { put(0, y, '║', STYLE.border); put(w - 1, y, '║', STYLE.border); }
    put(0, h - 1, `╚${across}╝`, STYLE.border);
  }
  if (h > 2) centred(1, panel.title, STYLE.title);

  for (let i = 0; i < view; i++) {
    const line = body[top + i], y = bodyAt + i, row = line.row;
    const on = row.kind !== 'text' && row.id === sel;
    const own = row.kind === 'text' || row.kind === 'action' ? row.rgb : undefined;
    const rgb = on ? STYLE.sel : own ?? (row.kind === 'text' ? STYLE.text : STYLE.row);
    if (on && (i === 0 || top + i === span!.from)) put(textAt - 2, y, '>', rgb);
    if (row.kind === 'text' && row.centre) { centred(y, line.label, rgb); continue; }
    if (line.glyph) {
      put(textAt, y, line.glyph.trim(), own ?? STYLE.row);
      put(textAt + 2, y, line.label.slice(0, Math.max(0, w - 3 - textAt)), rgb);
    } else put(textAt, y, line.label.slice(0, Math.max(0, w - 1 - textAt)), rgb);
    if (row.kind === 'text') continue;
    if (line.value !== null) {
      const at = Math.max(textAt, textAt + width - line.value.length);
      put(at, y, line.value.slice(0, Math.max(0, w - 1 - at)), rgb);
      if (row.kind === 'choice') {
        const end = at + line.value.length;
        hits.push({ id: row.id, part: 'prev', x: box.x + at, y: box.y + y, w: 2, h: 1 });
        hits.push({ id: row.id, part: 'next', x: box.x + end - 2, y: box.y + y, w: 2, h: 1 });
      }
    }
    hits.push({ id: row.id, part: 'row', x: box.x + 1, y: box.y + y, w: Math.max(0, w - 2), h: 1 });
  }
  foot.forEach((text, i) => { const y = h - 1 - foot.length + i; if (y > 1) centred(y, text, STYLE.footer); });
  if (descH) {
    const r = panel.rows.find(x => x.kind === 'action' && x.id === sel), d = r && r.kind === 'action' ? r.desc ?? '' : '';
    const at0 = h - 1 - foot.length - (foot.length && roomy ? 1 : 0) - descH;
    wrap(d, width).slice(0, descH).forEach((t, i) => { if (at0 + i > 1) put(textAt, at0 + i, t, DESC); });
  }

  return { panel, cols, rows, box, state: { sel, top, free }, lines: n, view, spans, runs, hits, logo: panel.side === 'left' && clear > 0 ? 2 : undefined };
}

// ------------------------------------------------------------------ painting

const FLAGS = NEVER_HIDDEN | CRISP | DARK | SOLID;

/** Writes the panel over whatever the canvas holds (begun at the layout's size): its characters, then an empty dark
 *  cell everywhere else in the box. Makes nothing. */
export function paintPanel(canvas: CellCanvas, layout: Painted, back?: { readonly spec: NebulaSpec; readonly seed: number }): void {
  const { runs, box } = layout, up = canvas.rows - 1;
  if (layout.logo !== undefined) paintLogo(canvas, 3, layout.logo);
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    canvas.text(r.x, up - r.y, r.text, Pri.Panel, Role.Panel, r.rgb, 1, FLAGS);
  }
  if (back) { paintNebulaBack(canvas, box, runs, up, back.spec, back.seed, FLAGS, true); return; }   // P6b: the map's and the chart's backdrop
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) canvas.gap(x, up - y, Pri.Panel, Role.Panel, FLAGS);
  }
}

// ------------------------------------------------------------------ input

export function hitAt(layout: Layout, col: number, row: number): Hit | null {
  for (const h of layout.hits) if (col >= h.x && col < h.x + h.w && row >= h.y && row < h.y + h.h) return h;
  return null;
}

/** Scrolls one line up (-1) or down (1). */
export function wheel(layout: Layout, dir: -1 | 1): PanelState {
  const { state, lines, view } = layout, top = clamp(state.top + dir, 0, lines - view);
  return top === state.top ? state : { sel: state.sel, top, free: true };
}

/** Up or down: to the next selectable row; where that is more than a line out of view, or there is none and there is
 *  more to read, the view scrolls a line instead; past the last, round to the first. */
function move(layout: Layout, dir: -1 | 1): PanelState {
  const { state, spans, lines, view } = layout, { top } = state;
  if (spans.length === 0) return wheel(layout, dir);
  const at = spans.findIndex(s => s.id === state.sel);
  // the next one that way which has not been scrolled past
  let next = dir > 0
    ? spans.find((s, i) => i > at && s.to > top)
    : spans.filter((s, i) => i < at && s.from < top + view).pop();
  if (next && (dir > 0 ? next.from > top + view : next.to < top)) next = undefined;
  if (!next) {
    if (dir > 0 ? top < lines - view : top > 0) return wheel(layout, dir);
    next = spans[dir > 0 ? 0 : spans.length - 1];
    return { sel: next.id, top: reveal(dir > 0 ? 0 : lines - view, next.from, next.to, view), free: false };
  }
  return { sel: next.id, top: reveal(top, next.from, next.to, view), free: false };
}

/** What `dir` (-1 left, 1 right, 0 Enter) does to a row. */
function act(row: Row, dir: -1 | 0 | 1): PanelEvent | null {
  switch (row.kind) {
    case 'action': return dir === 0 ? { type: 'action', id: row.id } : null;
    case 'toggle': return { type: 'toggle', id: row.id, on: !row.on };
    case 'choice': {
      const n = row.values.length;
      if (n === 0) return null;
      const now = row.values.findIndex(v => v[0] === row.value), step = dir || 1;
      // a value not among them: the first onward, the last backward
      const i = now < 0 ? (step > 0 ? 0 : n - 1) : (now + step + n) % n;
      return { type: 'set', id: row.id, value: row.values[i][0] };
    }
    default: return null;
  }
}

const rowOf = (panel: Panel, id: string): Row | undefined => panel.rows.find(r => r.kind !== 'text' && r.id === id);

/** A key on the panel as laid out. */
export function press(layout: Layout, key: PanelKey): PanelResult {
  const { state } = layout;
  if (key === 'back') return { state, event: { type: 'back' } };
  if (key === 'up' || key === 'down') return { state: move(layout, key === 'up' ? -1 : 1), event: null };
  const span = layout.spans.find(s => s.id === state.sel), row = rowOf(layout.panel, state.sel);
  if (!span || !row) return { state, event: null };
  // nothing acts unseen: a row scrolled away is first brought back
  if (span.to <= state.top || span.from >= state.top + layout.view) return { state: { ...state, free: false }, event: null };
  return { state, event: act(row, key === 'left' ? -1 : key === 'right' ? 1 : 0) };
}

/** The mouse at a cell: selects the row there. Never scrolls. */
export function hover(layout: Layout, col: number, row: number): PanelState {
  const hit = hitAt(layout, col, row), { state, view } = layout;
  if (!hit || !hit.id) return state;
  const span = layout.spans.find(s => s.id === hit.id)!;
  const whole = span.from >= state.top && span.to <= state.top + view;
  return { sel: hit.id, top: state.top, free: !whole };
}

/** A click at a cell: a row is selected and acted on (a choice steps on, back on its left arrow); the scroll arrows
 *  scroll. */
export function click(layout: Layout, col: number, row: number): PanelResult {
  const hit = hitAt(layout, col, row);
  if (!hit) return { state: layout.state, event: null };
  if (hit.part === 'up' || hit.part === 'down') return { state: wheel(layout, hit.part === 'up' ? -1 : 1), event: null };
  const target = rowOf(layout.panel, hit.id)!;
  return { state: hover(layout, col, row), event: act(target, hit.part === 'prev' ? -1 : hit.part === 'next' ? 1 : 0) };
}

/** The renderer's grid (render.ts Renderer3 has these): rows, canvas height, cell size, and the grid's offset from
 *  the canvas's left and BOTTOM edges, all in device pixels. */
export interface Grid { readonly rows: number; readonly H: number; readonly cwPx: number; readonly chPx: number; readonly ox: number; readonly oy: number }

/** The cell (row from the top) under a point of the window given in CSS pixels; outside the grid, outside it too.
 *  Takes the picture as flat (settings.curve 0, as the 3D game has it). */
export function cellAt(clientX: number, clientY: number, dpr: number, g: Grid): { col: number; row: number } {
  const fromBottom = Math.floor((g.H - clientY * dpr - 0.5 - g.oy) / g.chPx);
  return { col: Math.floor((clientX * dpr - g.ox) / g.cwPx), row: g.rows - 1 - fromBottom };
}
