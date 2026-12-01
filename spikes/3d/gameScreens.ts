/** The joined game's menu (blueprint A13): the title, the pause screen, the jumps, the options and the controls as
 *  character panels (uiPanel.ts), and what keys and the mouse do on them. Pure: gamePage.ts gives it what the game
 *  is at (`MenuView`) and carries out the commands it gives back. */
import type { DogParams } from './dogConfig';
import { DOG_LEGEND } from './dogFlying';
import { DESTS, DEST_IDS, type DestId, START_LABELS, type StartId, parseDest, parseStartId } from './gameDest';
import { CHOICES, type Choice, choiceOf, withChoice } from './gameOptions';
import {
  type Layout, type Panel, type PanelEvent, type PanelState, type Row, click, hitAt, hover, keyOf, layoutPanel,
  newState, press, wheel,
} from './uiPanel';

export type Screen = 'title' | 'pause' | 'places' | 'options' | 'help';
/** The screen under the others: the title, or the pause screen of a flight. */
export type Root = 'title' | 'pause';

export interface Place { readonly dest: DestId; readonly start: StartId }

export interface MenuView {
  /** Where the flight is. */
  here: Place;
  /** The title's choice of where to fly (remembered). */
  pick: Place;
  options: DogParams;
  fighting: boolean;
  /** The browser refused the last request for the mouse. */
  refused: boolean;
}

export type Command =
  /** From the title: fly from here; `fight`: with a dogfight on. */
  | { type: 'launch'; dest: DestId; start: StartId; fight: boolean }
  /** The title's choice changed. */
  | { type: 'pick'; dest: DestId; start: StartId }
  | { type: 'resume' } | { type: 'fight' } | { type: 'restart' } | { type: 'title' }
  | { type: 'jump'; dest: DestId; start: StartId }
  | { type: 'options'; options: DogParams };

/** Whether the menu used a key or click (then it must not reach the game), and what it asks for. */
export interface Taken { taken: boolean; command: Command | null }

/** The pause screen ignores Esc this long after it opens: the Esc that freed the mouse may still arrive. */
export const ESC_GUARD_MS = 400;

const FLIGHT_HELP = `Mouse   steer: move the + away from the centre and the ship
        turns that way; bring it back to fly straight
W / S   thrust / brake         A / D   roll left / right
Z / C   strafe left / right    R / G   strafe up / down
Shift   boost (while thrusting)
H       level horizon on / off (acts inside the atmosphere)
1 2 3   stability mode: dithered, plain, held (the start)
P       show / hide the figures
Esc     free the mouse and pause

7 8 9   jump: home planet, ringed planet, gas giant
K       next start place here`;

const FREE_KEYS = `T       choose a body to fly to: first the one nearest the nose,
        then round the others, then none
F       start a dogfight here
B       back to the start place
Y       cruise on / off: fast travel high above a planet or the
        moon, ends by itself near it`;

const FIGHT_KEYS = `F       end the dogfight
B       restart the fight, while flying: press twice within a
        second (once when destroyed)
Left mouse or Space (hold)   fire
T or middle click   next target       M   sound off / on
Ship follows your aim (steering option): move the ○ where the
nose should go.`;

const LEGEND = DOG_LEGEND.replace('start menu', 'Options');

const HELP = {
  title: `Fly: Enter or a click. The mouse is then captured and steers.

${FLIGHT_HELP}
${FREE_KEYS}

In a dogfight
${FIGHT_KEYS}

${LEGEND}`,
  free: `${FLIGHT_HELP}\n${FREE_KEYS}`,
  fight: `${FLIGHT_HELP}\n${FIGHT_KEYS}\n\n${LEGEND}`,
};

const REFUSED = 'The browser did not capture the mouse. Press Enter on Resume, or click it.\n' +
  '(Just after Esc it refuses for about a second.)';

const text = (s: string): Row => ({ kind: 'text', text: s });
const action = (id: string, label: string): Row => ({ kind: 'action', id, label });
const BLANK = text('');
const BACK = action('back', 'Back');

const MOVE = 'Arrows or WASD move   Enter select';

/** A screen as it now reads. `root`: what is under it (the controls differ). */
export function panelOf(screen: Screen, view: MenuView, root: Root = 'pause'): Panel {
  const { here, pick, options, fighting } = view;
  switch (screen) {
    case 'title': return {
      title: 'ASTERION',
      rows: [
        ...(view.refused ? [text(REFUSED), BLANK] : []),
        action('fly', 'Fly'),
        action('dogfight', 'Dogfight (open space)'),
        BLANK,
        { kind: 'choice', id: 'dest', label: 'Where', value: pick.dest, values: DEST_IDS.map(id => [id, DESTS[id].name] as const) },
        { kind: 'choice', id: 'start', label: 'Start (free flight)', value: pick.start,
          values: DESTS[pick.dest].starts.map(id => [id, START_LABELS[id]] as const) },
        BLANK,
        action('options', 'Options'),
        action('help', 'Controls'),
      ],
      footer: MOVE,
    };
    case 'pause': return {
      title: 'PAUSED',
      rows: [
        text(`${DESTS[here.dest].name}: ${fighting ? 'dogfight' : 'free flight'}`),
        ...(view.refused ? [text(REFUSED)] : []),
        BLANK,
        action('resume', 'Resume'),
        action('fight', fighting ? 'End the dogfight (F)' : 'Start a dogfight here (F)'),
        // paused, a fight cannot restart (dogFlying.ts act)
        fighting ? text('Restart a fight with B while flying.') : action('restart', 'Restart at this place (B)'),
        action('places', 'Jump to a place'),
        action('options', 'Options'),
        action('help', 'Controls'),
        action('menu', 'Main menu'),
      ],
      footer: `${MOVE}   Esc fly`,
    };
    case 'places': return {
      title: 'JUMP TO',
      rows: [
        ...DEST_IDS.flatMap(dest => [
          text(DESTS[dest].key ? `${DESTS[dest].name} (key ${DESTS[dest].key})` : DESTS[dest].name),
          ...DESTS[dest].starts.map(start => action(`go:${dest}:${start}`,
            `  ${START_LABELS[start]}${dest === here.dest && start === here.start ? ' (here)' : ''}`)),
          BLANK,
        ]),
        BACK,
      ],
      footer: `${MOVE}   Esc back`,
    };
    case 'options': return {
      title: 'OPTIONS',
      rows: [
        ...CHOICES.map((c): Row => ({ kind: 'choice', id: c.field, label: c.note ? `${c.label} (${c.note})` : c.label,
          value: choiceOf(options, c.field), values: c.choices })),
        BLANK,
        BACK,
      ],
      footer: 'Arrows or WASD move and change   Esc back',
    };
    case 'help': return {
      title: 'CONTROLS',
      rows: [text(root === 'title' ? HELP.title : fighting ? HELP.fight : HELP.free), BLANK, BACK],
      footer: 'Up and down read on   Esc back',
    };
  }
}

/** The screens open, the root first, and what keys and the mouse do on the top one. */
export class Menu {
  private stack: { screen: Screen; state: PanelState }[] = [];
  private shown: Layout | null = null;
  private cols = 80;
  private rows = 24;
  private openedAt = 0;

  constructor(private readonly view: () => MenuView, root: Root, now: number) { this.open(root, now); }

  get root(): Root { return this.stack[0].screen as Root; }
  get screen(): Screen { return this.top.screen; }
  private get top(): { screen: Screen; state: PanelState } { return this.stack[this.stack.length - 1]; }

  /** A root screen anew, its first action selected. `now`: the page's clock in ms. */
  open(root: Root, now: number): void {
    this.stack = [{ screen: root, state: newState(root === 'title' ? 'fly' : 'resume') }];
    this.openedAt = now;
    this.invalidate();
  }

  /** What the screens read from has changed. */
  invalidate(): void { this.shown = null; }

  /** The top screen for a grid of this size: made anew only after a change. */
  layout(cols = this.cols, rows = this.rows): Layout {
    if (!this.shown || cols !== this.cols || rows !== this.rows) {
      this.cols = cols; this.rows = rows;
      const top = this.top;
      this.shown = layoutPanel(panelOf(top.screen, this.view(), this.root), top.state, cols, rows);
      top.state = this.shown.state;
    }
    return this.shown;
  }

  /** A key (KeyboardEvent.code). `modified`: Ctrl, Alt or Meta is down. `locked`: the mouse was captured. */
  key(code: string, repeat: boolean, modified: boolean, locked: boolean, now: number): Taken {
    const key = modified ? null : keyOf(code);
    if (!key) return { taken: false, command: null };
    const taken = (command: Command | null = null): Taken => ({ taken: true, command });
    // held down, only the arrows run on: a letter held for thrust when the flight paused must not
    if (repeat && (key === 'enter' || key === 'back' || !code.startsWith('Arrow'))) return taken();
    if (key === 'back' && this.stack.length === 1 && (locked || now - this.openedAt < ESC_GUARD_MS)) return taken();
    const { state, event } = press(this.layout(), key);
    return taken(this.take(state, event));
  }

  /** The mouse over a cell. */
  hover(col: number, row: number): void { this.move(hover(this.layout(), col, row)); }

  wheel(dir: -1 | 1): void { this.move(wheel(this.layout(), dir)); }

  /** A click at a cell. Not taken: one on the picture beside the pause screen, which is a click to fly. */
  click(col: number, row: number): Taken {
    const layout = this.layout(), { x, y, w, h } = layout.box;
    const inside = (col >= x && col < x + w && row >= y && row < y + h) || !!hitAt(layout, col, row);
    if (!inside) return { taken: !(this.stack.length === 1 && this.root === 'pause'), command: null };
    const { state, event } = click(layout, col, row);
    return { taken: true, command: this.take(state, event) };
  }

  private move(state: PanelState): void {
    const now = this.top.state;
    if (state.sel === now.sel && state.top === now.top && state.free === now.free) return;
    this.top.state = state;
    this.invalidate();
  }

  /** Keeps the panel's new state, then does what the event means: another screen, or a command. */
  private take(state: PanelState, event: PanelEvent | null): Command | null {
    this.move(state);
    if (!event) return null;
    const view = this.view();
    if (event.type === 'set') {
      this.invalidate();
      if (event.id === 'dest') {
        const dest = parseDest(event.value);
        return { type: 'pick', dest, start: parseStartId(dest, view.pick.start) };
      }
      if (event.id === 'start') return { type: 'pick', dest: view.pick.dest, start: parseStartId(view.pick.dest, event.value) };
      return { type: 'options', options: withChoice(view.options, event.id as Choice['field'], event.value) };
    }
    if (event.type === 'toggle') return null; // no screen has one
    if (event.type === 'back' || event.id === 'back') {
      if (this.stack.length > 1) { this.stack.pop(); this.invalidate(); return null; }
      return this.root === 'pause' ? { type: 'resume' } : null;
    }
    const id = event.id;
    switch (id) {
      case 'fly': return { type: 'launch', ...view.pick, fight: false };
      // the fight starts in open space; F starts one anywhere else
      case 'dogfight': return { type: 'launch', dest: view.pick.dest, start: 'space', fight: true };
      case 'resume': case 'fight': case 'restart': return { type: id };
      case 'menu': return { type: 'title' };
      case 'options': case 'help': case 'places': {
        const sel = id === 'places' ? `go:${view.here.dest}:${view.here.start}` : '';
        this.stack.push({ screen: id, state: newState(sel) });
        this.invalidate();
        return null;
      }
    }
    const [, dest, start] = id.split(':');
    this.stack = [{ screen: this.root, state: newState('resume') }];
    this.invalidate();
    return { type: 'jump', dest: parseDest(dest), start: parseStartId(parseDest(dest), start) };
  }
}
