import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/sim';
import { GLYPH_FLOATS } from './combatDraw';
import { createAi } from './dogAi';
import { BOTS, blankInput } from './dogBots';
import { CRISP, CellCanvas, DARK, NEVER_HIDDEN, Pri, Projector, Role, SOLID } from './dogCells';
import { DOG } from './dogConfig';
import { paintDust } from './dogDust';
import { DogFx } from './dogFx';
import { newHudState, paintHud } from './dogHud';
import { newMarkState, paintMarks } from './dogMarks';
import { DogSim } from './dogSim';
import { placeDogStart } from './dogStart';
import { ROOM, newView } from './dogTypes';
import { newShip, stepShip } from './flight';
import { DESTS, DEST_IDS, START_LABELS } from './gameDest';
import { CHOICES } from './gameOptions';
import { qRotate, v3 } from './math';
import { makePlanet } from './planet';
import {
  type Layout, type Panel, type PanelState, type Row, STYLE, UI,
  cellAt, click, hitAt, hover, keyOf, layoutPanel, newState, paintPanel, press, wheel,
} from './uiPanel';

const SMALL: Panel = {
  title: 'PAUSED',
  rows: [
    { kind: 'text', text: 'Home planet' },
    { kind: 'action', id: 'resume', label: 'Resume' },
    { kind: 'text', text: '' },
    { kind: 'choice', id: 'foes', label: 'Enemies', value: '4', values: [['3', '3'], ['4', '4'], ['5', 'five of them']] },
    { kind: 'toggle', id: 'sound', label: 'Sound', on: true },
    { kind: 'action', id: 'menu', label: 'Main menu' },
  ],
  footer: 'Enter select   Esc back',
};

/** As large as the menus T4 builds: every place, start, option, action and a block of help. */
const FULL: Panel = {
  title: 'ASTERION',
  rows: [
    { kind: 'choice', id: 'dest', label: 'Where', value: 'home', values: DEST_IDS.map(d => [d, DESTS[d].name] as const) },
    { kind: 'choice', id: 'start', label: 'Start', value: 'orbit', values: DESTS.home.starts.map(s => [s, START_LABELS[s]] as const) },
    { kind: 'action', id: 'fly', label: 'Fly' },
    { kind: 'action', id: 'fight', label: 'Play dogfight' },
    { kind: 'text', text: '' },
    ...CHOICES.map((c): Row => ({
      kind: 'choice', id: c.field, label: `${c.label}${c.note ? ` (${c.note})` : ''}`, value: c.choices[0][0], values: c.choices,
    })),
    { kind: 'text', text: 'First click captures the mouse. Esc pauses.\nW / S thrust and brake. Shift boost. Left mouse or Space fire.' },
    { kind: 'action', id: 'back', label: 'Back' },
  ],
  footer: 'Arrows or WASD move   Enter select   Esc back',
};
const IDS = FULL.rows.flatMap(r => r.kind === 'text' ? [] : [r.id]);
const SIZES: readonly (readonly [number, number])[] = [[40, 20], [45, 40], [80, 22], [100, 37], [160, 45], [240, 67], [384, 108]];

function painted(l: Layout, c = new CellCanvas()): CellCanvas {
  c.begin(l.cols, l.rows); paintPanel(c, l);
  return c;
}
/** Screen row y (from the top) as text, '.' where the canvas has nothing. */
function line(c: CellCanvas, y: number, x0 = 0, x1 = c.cols - 1): string {
  let s = '';
  for (let x = x0; x <= x1; x++) s += c.at(x, c.rows - 1 - y)?.glyph ?? '.';
  return s;
}
const screen = (l: Layout): string[] => {
  const c = painted(l);
  return Array.from({ length: l.box.h }, (_, i) => line(c, l.box.y + i, l.box.x, l.box.x + l.box.w - 1));
};
/** Where `s` first shows on screen. */
function find(l: Layout, s: string): { x: number; y: number } {
  const c = painted(l);
  for (let y = 0; y < l.rows; y++) { const x = line(c, y).indexOf(s); if (x >= 0) return { x, y }; }
  throw new Error(`not on screen: ${s}\n${screen(l).join('\n')}`);
}
/** The colour finish() gives the cell at screen (x, y). */
function colour(l: Layout, x: number, y: number): number[] {
  const f = painted(l).finish(), n = f.hideable + f.overShip + f.free;
  for (let i = 0; i < n; i++) {
    const o = i * GLYPH_FLOATS;
    if (f.data[o] === x && f.data[o + 1] === l.rows - 1 - y) return [...f.data.slice(o + 4, o + 7)];
  }
  throw new Error('no instance');
}
const near = (rgb: readonly number[]) => rgb.map(v => expect.closeTo(v, 5));
/** The panel's cells that do not show on the canvas. */
function missing(c: CellCanvas, l: Layout): number {
  let n = 0;
  for (let y = l.box.y; y < l.box.y + l.box.h; y++) for (let x = l.box.x; x < l.box.x + l.box.w; x++) {
    if (c.at(x, c.rows - 1 - y)?.pri !== Pri.Panel) n++;
  }
  return n;
}
/** Whether every line of the selected row is inside the view. */
function shown(l: Layout): boolean {
  const s = l.spans.find(s => s.id === l.state.sel)!;
  return s.from >= l.state.top && s.to <= l.state.top + l.view;
}

describe('the box', () => {
  const l = layoutPanel(SMALL, newState(), 100, 37), { x, y, w, h } = l.box;

  it('is a centred double-line box with the title near the top and the footer near the bottom', () => {
    const s = screen(l);
    expect(s[0]).toBe(`╔${'═'.repeat(w - 2)}╗`);
    expect(s[h - 1]).toBe(`╚${'═'.repeat(w - 2)}╝`);
    for (const row of s.slice(1, -1)) { expect(row[0]).toBe('║'); expect(row[w - 1]).toBe('║'); }
    expect(s[1]).toContain('PAUSED');
    expect(s[h - 2]).toContain('Enter select   Esc back');
    expect(Math.abs(x - (100 - x - w))).toBeLessThanOrEqual(1);
    expect(Math.abs(y - (37 - y - h))).toBeLessThanOrEqual(1);
  });

  it('covers every cell inside it, over the world and over the HUD, never hidden', () => {
    const c = new CellCanvas();
    c.begin(100, 37);
    for (let col = 0; col < 100; col++) for (let row = 0; row < 37; row++) c.put(col, row, '#', Pri.Hud, Role.Hud, [1, 1, 1], 1, 0, NEVER_HIDDEN);
    paintPanel(c, l);
    expect(missing(c, l)).toBe(0);
    expect(c.count(Role.Panel)).toBe(w * h);
    expect(c.at(x + 1, 36 - (y + 2))).toMatchObject({ glyph: ' ', flags: NEVER_HIDDEN | CRISP | DARK | SOLID });
    expect(c.at(x - 1, 36 - y)!.glyph).toBe('#'); // outside it the HUD stays
  });

  it('has a cyan title, an amber selected row with a > and the other rows blue', () => {
    const t = find(l, 'PAUSED'), on = find(l, 'Resume'), off = find(l, 'Main menu');
    expect(colour(l, t.x, t.y)).toEqual(near(STYLE.title));
    expect(colour(l, on.x, on.y)).toEqual(near(STYLE.sel));
    expect(colour(l, off.x, off.y)).toEqual(near(STYLE.row));
    expect(line(painted(l), on.y, on.x - 2, on.x - 1)).toBe('> ');
    expect(line(painted(l), off.y, off.x - 2, off.x - 1)).toBe('  ');
    expect(colour(l, x, y)).toEqual(near(STYLE.border));
  });
});

describe('rows', () => {
  it('shows a choice between arrows that stay put while the value changes, and a toggle on or off', () => {
    let l = layoutPanel(SMALL, newState('foes'), 100, 37);
    const row = find(l, 'Enemies').y, at = (l: Layout) => { const s = line(painted(l), row); return [s.indexOf('<'), s.lastIndexOf('>')]; };
    const before = at(l), box = l.box;
    expect(line(painted(l), row)).toMatch(/Enemies +< +4 +>/);
    expect(line(painted(l), find(l, 'Sound').y)).toContain('[ on]');
    const rows = SMALL.rows.map(r => r.kind === 'choice' ? { ...r, value: '5' } : r.kind === 'toggle' ? { ...r, on: false } : r);
    l = layoutPanel({ ...SMALL, rows }, l.state, 100, 37);
    expect(line(painted(l), row)).toContain('< five of them >');
    expect(at(l)).toEqual(before);
    expect(l.box).toEqual(box);
    expect(line(painted(l), find(l, 'Sound').y)).toContain('[off]');
  });

  it('puts a choice on two lines when the screen is too narrow for one', () => {
    const l = layoutPanel(FULL, newState('lag'), 40, 60);
    const label = find(l, 'Camera in turns'), value = find(l, 'eases');
    expect(value.y).toBe(label.y + 1);
    expect(line(painted(l), value.y)).toMatch(/< +eases +>/);
    const s = l.spans.find(s => s.id === 'lag')!;
    expect(s.to - s.from).toBe(2);
  });

  it('wraps text by words and keeps its line breaks', () => {
    const p: Panel = { title: 'KEYS', rows: [{ kind: 'text', text: 'alpha bravo charlie delta echo foxtrot golf hotel\nindia' }] };
    const l = layoutPanel(p, newState(), 24, 20), s = screen(l).join('\n');
    for (const word of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india']) expect(s).toContain(word);
    expect(find(l, 'india').y).toBeGreaterThan(find(l, 'hotel').y);
  });
});

describe('keys', () => {
  const step = (p: Panel, s: PanelState, ...keys: Parameters<typeof press>[1][]) => {
    let r = { state: s, event: null as ReturnType<typeof press>['event'] };
    for (const k of keys) r = press(layoutPanel(p, r.state, 100, 37), k);
    return r;
  };

  it('are arrows or WASD, Enter and Esc', () => {
    expect(['ArrowUp', 'KeyW', 'ArrowDown', 'KeyS', 'ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD', 'Enter', 'NumpadEnter', 'Escape'].map(keyOf))
      .toEqual(['up', 'up', 'down', 'down', 'left', 'left', 'right', 'right', 'enter', 'enter', 'back']);
    expect(keyOf('Space')).toBeNull();
    expect(keyOf('KeyF')).toBeNull();
  });

  it('start on the first row that can be selected', () => {
    expect(layoutPanel(SMALL, newState(), 100, 37).state.sel).toBe('resume');
    expect(layoutPanel(SMALL, newState('sound'), 100, 37).state.sel).toBe('sound');
    expect(layoutPanel(SMALL, newState('gone'), 100, 37).state.sel).toBe('resume');
  });

  it('up and down skip text and wrap round', () => {
    expect(step(SMALL, newState(), 'down').state.sel).toBe('foes');
    expect(step(SMALL, newState(), 'down', 'down', 'down').state.sel).toBe('menu');
    expect(step(SMALL, newState(), 'down', 'down', 'down', 'down').state.sel).toBe('resume');
    expect(step(SMALL, newState(), 'up').state.sel).toBe('menu');
  });

  it('keep the selection by id when rows come and go', () => {
    const s = step(SMALL, newState(), 'down').state;
    const fewer: Panel = { ...SMALL, rows: SMALL.rows.slice(2) };
    expect(layoutPanel(fewer, s, 100, 37).state.sel).toBe('foes');
  });

  it('Enter runs an action; left and right do not', () => {
    expect(step(SMALL, newState(), 'enter').event).toEqual({ type: 'action', id: 'resume' });
    expect(step(SMALL, newState(), 'left').event).toBeNull();
    expect(step(SMALL, newState(), 'right').event).toBeNull();
  });

  it('left, right and Enter step through a choice, round at the ends', () => {
    const set = (value: string) => ({ type: 'set', id: 'foes', value });
    expect(step(SMALL, newState('foes'), 'right').event).toEqual(set('5'));
    expect(step(SMALL, newState('foes'), 'left').event).toEqual(set('3'));
    expect(step(SMALL, newState('foes'), 'enter').event).toEqual(set('5'));
    const at = (value: string): Panel => ({ title: 't', rows: [{ ...SMALL.rows[3] as Extract<Row, { kind: 'choice' }>, value }] });
    expect(step(at('5'), newState(), 'right').event).toEqual(set('3'));
    expect(step(at('3'), newState(), 'left').event).toEqual(set('5'));
    expect(step(at('nonsense'), newState(), 'right').event).toEqual(set('3'));
    expect(step(at('nonsense'), newState(), 'left').event).toEqual(set('5'));
  });

  it('left, right and Enter flip a toggle', () => {
    for (const key of ['left', 'right', 'enter'] as const) {
      expect(step(SMALL, newState('sound'), key).event).toEqual({ type: 'toggle', id: 'sound', on: false });
    }
  });

  it('Esc asks to go back and leaves the selection', () => {
    expect(step(SMALL, newState('sound'), 'back')).toMatchObject({ event: { type: 'back' }, state: { sel: 'sound' } });
  });

  it('change neither the panel nor the state given', () => {
    const state = Object.freeze(newState()), panel = JSON.stringify(SMALL);
    press(layoutPanel(SMALL, state, 100, 37), 'down');
    expect(JSON.stringify(SMALL)).toBe(panel);
    expect(state).toEqual(newState());
  });
});

describe('mouse', () => {
  const l = layoutPanel(SMALL, newState(), 100, 37);

  it('selects the row under it anywhere across the box, and nothing on text or outside', () => {
    const { y } = find(l, 'Main menu');
    for (const x of [l.box.x + 1, l.box.x + l.box.w - 2]) expect(hover(l, x, y).sel).toBe('menu');
    expect(hover(l, 0, y).sel).toBe('resume');
    expect(hover(l, l.box.x, y).sel).toBe('resume'); // the border
    const t = find(l, 'Home planet');
    expect(hover(l, t.x, t.y).sel).toBe('resume');
    expect(hitAt(l, t.x, t.y)).toBeNull();
  });

  it('click runs an action, flips a toggle and selects it', () => {
    const m = find(l, 'Main menu'), s = find(l, 'Sound');
    expect(click(l, m.x, m.y)).toMatchObject({ event: { type: 'action', id: 'menu' }, state: { sel: 'menu' } });
    expect(click(l, s.x, s.y)).toMatchObject({ event: { type: 'toggle', id: 'sound', on: false }, state: { sel: 'sound' } });
    expect(click(l, 0, 0)).toEqual({ state: l.state, event: null });
  });

  it('click on a choice steps back on its left arrow and on otherwise', () => {
    const { y } = find(l, 'Enemies'), s = line(painted(l), y), left = s.indexOf('<'), right = s.lastIndexOf('>');
    for (const x of [left, left + 1]) expect(click(l, x, y).event).toEqual({ type: 'set', id: 'foes', value: '3' });
    for (const x of [right, right - 1, find(l, 'Enemies').x]) expect(click(l, x, y).event).toEqual({ type: 'set', id: 'foes', value: '5' });
  });

  it('turns window pixels into cells as the renderer lays its grid out', () => {
    // 1920x1080: 240 x 67 cells of 8 x 16, 4 pixels over at the top and at the bottom
    const grid = { rows: 67, H: 1080, cwPx: 8, chPx: 16, ox: 0, oy: 4 };
    expect(cellAt(0, 4, 1, grid)).toEqual({ col: 0, row: 0 });
    expect(cellAt(15.9, 19, 1, grid)).toEqual({ col: 1, row: 0 });
    expect(cellAt(16, 20, 1, grid)).toEqual({ col: 2, row: 1 });
    expect(cellAt(8, 3, 1, grid).row).toBe(-1);
    // a display scale of 2: CSS pixels are two device pixels
    expect(cellAt(8, 10, 2, grid)).toEqual({ col: 2, row: 1 });
  });
});

describe('small and large screens', () => {
  for (const [cols, rows] of SIZES) {
    it(`${cols}x${rows}: inside the screen, within the cell limit, every row reachable and in view`, () => {
      let state = newState();
      const seen = new Set<string>();
      for (let n = 0; n < 200; n++) {
        const l = layoutPanel(FULL, state, cols, rows), { x, y, w, h } = l.box;
        expect(x >= 0 && y >= 0 && x + w <= cols && y + h <= rows, `box ${x},${y} ${w}x${h}`).toBe(true);
        expect(w * h).toBeLessThanOrEqual(UI.maxCells);
        // while the selection moves (not while only the view scrolls) the selected row is in view
        if (!l.state.free) { expect(shown(l), l.state.sel).toBe(true); seen.add(l.state.sel); }
        state = press(l, 'down').state;
      }
      expect([...seen].sort()).toEqual([...IDS].sort());
    });
  }

  it('shows scroll arrows only for what is hidden, and they and the wheel scroll', () => {
    let l = layoutPanel(FULL, newState(), 60, 16);
    expect(l.lines).toBeGreaterThan(l.view);
    expect(screen(l).join('')).toContain('▼');
    expect(screen(l).join('')).not.toContain('▲');
    const down = find(l, '▼');
    l = layoutPanel(FULL, click(l, down.x, down.y).state, 60, 16);
    expect(l.state.top).toBe(1);
    const up = find(l, '▲');
    l = layoutPanel(FULL, click(l, up.x, up.y).state, 60, 16);
    expect(l.state.top).toBe(0);
    for (let n = 0; n < 100; n++) l = layoutPanel(FULL, wheel(l, 1), 60, 16);
    expect(l.state.top).toBe(l.lines - l.view);
    expect(screen(l).join('')).not.toContain('▼');
    find(l, 'Back');
    for (let n = 0; n < 100; n++) l = layoutPanel(FULL, wheel(l, -1), 60, 16);
    expect(l.state.top).toBe(0);
  });

  it('never scrolls because the mouse moved', () => {
    let l = layoutPanel(FULL, newState(), 40, 17);
    for (let n = 0; n < 5; n++) l = layoutPanel(FULL, wheel(l, 1), 40, 17);
    const top = l.state.top;
    for (let y = 0; y < 17; y++) {
      l = layoutPanel(FULL, hover(l, 20, y), 40, 17);
      expect(l.state.top).toBe(top);
    }
  });

  it('brings the selected row back into view when the window shrinks', () => {
    const big = layoutPanel(FULL, newState('sound'), 160, 45);
    expect(shown(layoutPanel(FULL, big.state, 60, 14))).toBe(true);
  });

  it('Enter does not act on a row scrolled out of sight: it shows it first', () => {
    let l = layoutPanel(FULL, newState(), 60, 14);
    for (let n = 0; n < 100; n++) l = layoutPanel(FULL, wheel(l, 1), 60, 14);
    const r = press(l, 'enter');
    expect(r.event).toBeNull();
    expect(shown(layoutPanel(FULL, r.state, 60, 14))).toBe(true);
  });

  it('a help panel taller than the screen reads from its top to its end and back by keys', () => {
    const help: Panel = {
      title: 'KEYS',
      rows: [{ kind: 'text', text: Array.from({ length: 30 }, (_, i) => `line ${i}.`).join('\n') }, { kind: 'action', id: 'back', label: 'Back' }],
    };
    let l = layoutPanel(help, newState(), 60, 14);
    expect(l.state.top).toBe(0);
    find(l, 'line 0.');
    const walk = (key: 'up' | 'down', goal: string) => {
      const seen = new Set<number>();
      for (let n = 0; n < 40; n++) {
        l = layoutPanel(help, press(l, key).state, 60, 14);
        seen.add(l.state.top);
        if (screen(l).join('\n').includes(goal)) return seen.size;
      }
      throw new Error(`${key} never showed ${goal}`);
    };
    expect(walk('down', 'Back')).toBeGreaterThan(10); // line by line, not one leap
    expect(walk('up', 'line 0.')).toBeGreaterThan(10);
  });

  it('a screen of any size, even 8x4 or none, neither throws nor spills', () => {
    for (const [cols, rows] of [[8, 4], [12, 6], [1, 1], [0, 0]]) {
      const l = layoutPanel(FULL, newState(), cols, rows);
      expect(l.box.w).toBeLessThanOrEqual(cols);
      expect(l.box.h).toBeLessThanOrEqual(rows);
      painted(l);
      press(l, 'down'); press(l, 'enter'); hover(l, 0, 0); click(l, 0, 0); wheel(l, 1);
    }
    expect(screen(layoutPanel(FULL, newState(), 12, 6)).join('')).toContain('>');
  });
});

describe('room in the cell canvas (ROOM.cells)', () => {
  /** Larger than any screen and any menu: as large as a panel gets. */
  const HUGE: Panel = {
    title: 'T'.repeat(300), footer: 'f',
    rows: Array.from({ length: 300 }, (_, i): Row => ({ kind: 'action', id: `a${i}`, label: 'x'.repeat(200) })),
  };

  it('the largest panel is as large as the limit lets it be', () => {
    const l = layoutPanel(HUGE, newState(), 384, 216);
    expect(l.box.w * l.box.h).toBeLessThanOrEqual(UI.maxCells);
    expect(l.box.w * l.box.h).toBeGreaterThan(UI.maxCells - UI.maxWidth);
  });

  it('the check for lost cells sees a full canvas', () => {
    const c = new CellCanvas(), l = layoutPanel(SMALL, newState(), 240, 67);
    c.begin(240, 67);
    for (let i = 0; i < ROOM.cells; i++) c.put(i % 240, i / 240, '#', Pri.Hud, Role.Hud, [1, 1, 1], 1, 0, NEVER_HIDDEN);
    paintPanel(c, l);
    expect(missing(c, l)).toBeGreaterThan(0);
  });

  // a fight with the most enemies, painted as dogFlying.ts paints it, on the common screen and on a 4K one
  for (const [cols, rows] of [[240, 67], [384, 108]]) {
    it(`holds a busy HUD and the largest panel together at ${cols}x${rows}`, () => {
      const planet = makePlanet(1), bot = BOTS.human(), sim = new DogSim(planet, createAi(planet), 1, { foes: ROOM.enemies, assist: true });
      const ship = newShip(), input = blankInput(), v = newView(), proj = new Projector(), c = new CellCanvas();
      const fx = new DogFx(1), marks = newMarkState(), hud = newHudState();
      const largest = layoutPanel(HUGE, newState(), cols, rows), full = layoutPanel(FULL, newState(), cols, rows);
      placeDogStart(ship, planet, v3(0.3, 0.2, 1));
      sim.reset(ship);
      let peak = 0, lost = 0, deadAt = -1;
      for (let n = 0, end = Math.round(30 / DT); n < end; n++) {
        sim.view(v, ship, 1, sim.t);
        let trigger = bot.act(v, input);
        if (!sim.player.alive) { input.thrust = false; input.mx = 0; input.my = 0; trigger = false; }
        stepShip(ship, input, planet, DT);
        sim.step(ship, trigger, DT);
        if (!sim.player.alive) { if (deadAt < 0) deadAt = sim.t; else if (sim.t - deadAt > 1.5) { sim.restart(ship); deadAt = -1; } }
        if (n % 4) continue;
        sim.view(v, ship, 1, sim.t);
        const off = qRotate(v3(), v.shipQ, v3(0, DOG.camUp, DOG.camBack));
        proj.set(v3(v.shipPos.x + off.x, v.shipPos.y + off.y, v.shipPos.z + off.z), v.shipQ, cols, rows, DOG.screenTanY);
        for (const l of [largest, full]) {
          c.begin(cols, rows);
          paintDust(c, proj, v); fx.paint(c, proj, v); paintMarks(c, proj, v, marks); paintHud(c, proj, v, hud, 'full');
          peak = Math.max(peak, c.used);
          paintPanel(c, l);
          lost += missing(c, l);
        }
      }
      expect(peak).toBeGreaterThan(100); // the fight did paint
      expect(lost).toBe(0);
      // and the HUD at its busiest leaves room for a panel of any size beside it
      expect(peak, `busiest HUD ${peak} cells`).toBeLessThanOrEqual(ROOM.cells - UI.maxCells);
      console.log(`busiest HUD at ${cols}x${rows}: ${peak} cells; panel ${full.box.w * full.box.h}, limit ${UI.maxCells}, room ${ROOM.cells}`);
    }, 60000);
  }
});
