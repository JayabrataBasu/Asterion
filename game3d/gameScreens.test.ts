import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { Controls } from './controls';
import { parseDog } from './dogConfig';
import { DESTS, DEST_IDS, START_LABELS } from './gameDest';
import { bindInput } from './gameInput';
import { CHOICES, choiceOf } from './gameOptions';
import { type Command, ESC_GUARD_MS, Menu, type MenuView, type PanelScreen, pauseHeader, panelOf, visitedPlaces } from './gameScreens';
import { Galaxy } from '../src/sim/galaxy';
import { makeSystem } from './system';
import { SystemFlight } from './systemFlight';
import { galaxyChartOf } from './chart';
import { planRoute } from './chartRoute';
import { chartOf } from './systemMap';
import { newVoyage } from './voyage';
import { moduleRows } from './modules';
import { codexOf, givenNames } from './codex';
import { Scanner, finishScan } from './scan';
import { resolveSite } from './sites';

const SCREENS: readonly PanelScreen[] = ['title', 'pause', 'places', 'options', 'help'];
const ALL_SCREENS: readonly PanelScreen[] = [...SCREENS, 'erase', 'nochart', 'destroyed', 'docked', 'sell', 'modules', 'modbuy', 'trade', 'tradegood', 'jobs', 'jobview', 'codex', 'entry', 'naming', 'nocodex', 'lore'];
const LATE = ESC_GUARD_MS + 1;
const FLIGHT = new SystemFlight(makeSystem(), 'home', 'valley');
const chart = () => chartOf(FLIGHT, -1);

/** A menu over a view the test changes as the page would. */
function setup(root: 'title' | 'pause' | 'destroyed' | 'docked' = 'title') {
  const view: MenuView = {
    here: { dest: 'home', start: 'orbit' }, pick: { dest: 'home', start: 'orbit' },
    options: parseDog(new URLSearchParams('scene=dogfight'))!, fighting: false, refused: false, chart,
  };
  const menu = new Menu(() => view, root, 0);
  const at = () => menu.layout(160, 45);
  /** A key, long after the menu opened; a pick or new options go into the view, as the page does it. */
  const key = (code: string, repeat = false, now = LATE): Command | null => {
    at();
    const { command } = menu.key(code, repeat, false, false, now);
    if (command?.type === 'pick') view.pick = { dest: command.dest, start: command.start };
    if (command?.type === 'options') view.options = command.options;
    menu.invalidate();
    return command;
  };
  /** Moves the selection to `id` with the down key. */
  const select = (id: string): void => {
    for (let i = 0; i < 80; i++) {
      if (at().state.sel === id) return;
      key('ArrowDown');
    }
    throw new Error(`no row ${id} on ${menu.screen}`);
  };
  const enter = (id: string): Command | null => { select(id); return key('Enter'); };
  /** A mode choice (P15a): the row asks first; Enter on the confirm's Launch row (its default) gives the command. */
  const launch = (id: string): Command | null => {
    expect(enter(id)).toBeNull(); expect(menu.screen).toBe('modeask'); expect(at().state.sel).toBe('modego');
    return key('Enter');
  };
  const ids = (): string[] => at().panel.rows.flatMap(r => r.kind === 'text' ? [] : [r.id]);
  const words = (): string => at().panel.rows.map(r => r.kind === 'text' ? r.text : r.label).join('\n');
  return { view, menu, at, key, select, enter, launch, ids, words };
}

describe('the title screen', () => {
  it('offers a new voyage, free flying, the dogfight, the place, the options and the controls, the voyage selected', () => {
    const t = setup();
    expect(t.menu.screen).toBe('title');
    expect(t.at().panel.title).toBe('ASTERION');
    expect(t.ids()).toEqual(['new', 'sortie', 'fly', 'dogfight', 'dest', 'start', 'options', 'help']);
    expect(t.at().state.sel).toBe('new');
    expect(t.words()).toContain('FREE FLIGHT (nothing is saved)');
  });

  it('shows the seed of the next voyage and takes a typed one (B4)', () => {
    const t = setup();
    t.view.voyage = { saved: true, note: null, seed: 1, next: 482913 }; t.menu.open('title', 0);
    expect(t.words()).toContain('galaxy seed 482913');
    expect(t.words()).toContain('saved voyage: 1');
    expect(t.enter('seed')).toBeNull();
    expect(t.menu.typing).toBe('');
    for (const c of ['Digit4', 'Digit2']) t.key(c);
    expect(t.key('Enter')).toEqual({ type: 'seed', text: '42' });
    expect(t.menu.screen).toBe('title');
  });

  it('begins a voyage at once when there is no save', () => {
    const t = setup();
    expect(t.enter('new')).toEqual({ type: 'voyage', mode: 'new' });
  });

  it('with a save offers Continue first and selected, and asks before a new voyage erases it', () => {
    const t = setup();
    t.view.voyage = { saved: true, note: null }; t.menu.open('title', 0);
    expect(t.ids()).toEqual(['continue', 'new', 'sortie', 'fly', 'dogfight', 'dest', 'start', 'options', 'help']);
    expect(t.at().state.sel).toBe('continue');
    expect(t.key('Enter')).toEqual({ type: 'voyage', mode: 'continue' });
    expect(t.enter('new')).toBeNull();
    expect(t.menu.screen).toBe('erase');
    expect(t.at().state.sel).toBe('back'); // the safe choice is the one selected
    expect(t.words()).toContain('erased');
    // Esc and Keep return to the title with the save untouched
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.screen).toBe('title');
    t.enter('new');
    expect(t.enter('back')).toBeNull();
    expect(t.menu.screen).toBe('title');
    t.enter('new');
    expect(t.enter('erase')).toEqual({ type: 'voyage', mode: 'new' });
    expect(t.menu.screen).toBe('title');
  });

  it('says what became of a save that could not be used, and offers a new voyage', () => {
    const t = setup();
    t.view.voyage = { saved: false, note: 'The saved voyage could not be read; a copy is kept.' }; t.menu.open('title', 0);
    expect(t.words()).toContain('a copy is kept');
    expect(t.ids()).not.toContain('continue');
    expect(t.ids()).toContain('new');
  });

  it('asks before a new voyage replaces a save that could not be read, and says when no copy exists', () => {
    const t = setup();
    t.view.voyage = { saved: false, note: 'x', aside: true, uncopied: false }; t.menu.open('title', 0);
    expect(t.enter('new')).toBeNull();
    expect(t.menu.screen).toBe('erase');
    expect(t.words()).toContain('a copy stays');
    t.key('Escape');
    t.view.voyage = { saved: false, note: 'x', aside: true, uncopied: true }; t.menu.open('title', 0);
    expect(t.enter('new')).toBeNull();
    expect(t.words()).toContain('lost for good');
    expect(t.enter('erase')).toEqual({ type: 'voyage', mode: 'new' });
  });

  it('shows no continue without a save, and the erase screen uses atlas characters', () => {
    const p = panelOf('erase', setup().view);
    for (const ch of p.rows.map(r => r.kind === 'text' ? r.text : r.kind === 'action' ? r.label : '').join('') + p.title + (p.footer ?? '')) {
      expect(CHARSET.includes(ch), ch).toBe(true);
    }
    const v = setup().view; v.voyage = { saved: true, note: 'x y' };
    for (const ch of panelOf('title', v).rows.map(r => r.kind === 'text' ? r.text : r.kind === 'action' ? r.label : '').join('')) {
      expect(CHARSET.includes(ch), ch).toBe(true);
    }
  });

  it('flies from every start of every destination, with keys alone', () => {
    for (const dest of DEST_IDS) {
      for (const start of DESTS[dest].starts) {
        const t = setup();
        t.select('dest');
        for (let i = 0; t.view.pick.dest !== dest; i++) { expect(i).toBeLessThan(5); t.key('ArrowRight'); }
        t.select('start');
        for (let i = 0; t.view.pick.start !== start; i++) { expect(i).toBeLessThan(9); t.key('KeyD'); }
        for (let i = 0; i < 9; i++) t.key('ArrowUp');
        expect(t.launch('fly')).toEqual({ type: 'launch', dest, start, fight: false });
      }
    }
  });

  it('keeps a start the new destination has, else takes its first', () => {
    const t = setup();
    t.view.pick = { dest: 'home', start: 'coast' };
    t.select('dest');
    expect(t.key('ArrowRight')).toEqual({ type: 'pick', dest: 'ringed', start: 'coast' });
    expect(t.key('ArrowRight')).toEqual({ type: 'pick', dest: 'gas', start: 'arrive' });
  });

  it('starts the dogfight in open space at the chosen destination', () => {
    const t = setup();
    t.view.pick = { dest: 'gas', start: 'arrive' };
    expect(t.launch('dogfight')).toEqual({ type: 'launch', dest: 'gas', start: 'space', fight: true });
  });

  it('opens the options and the controls, and Esc or Back returns to the same row', () => {
    for (const id of ['options', 'help'] as const) {
      const t = setup();
      expect(t.enter(id)).toBeNull();
      expect(t.menu.screen).toBe(id);
      expect(t.key('Escape')).toBeNull();
      expect(t.menu.screen).toBe('title');
      expect(t.at().state.sel).toBe(id);
      t.key('Enter');
      expect(t.enter('back')).toBeNull();
      // on a screen longer than the grid, the first Enter brings Back into sight
      if (t.menu.screen === id) t.key('Enter');
      expect(t.menu.screen).toBe('title');
    }
  });

  it('has nowhere to go back to', () => {
    const t = setup();
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.screen).toBe('title');
  });
});

describe('the pause screen', () => {
  it('in free flight offers resuming, a fight, a restart, jumps, options, controls and the title', () => {
    const t = setup('pause');
    // Free flight: no Voyage-only rows (no chart, no save)
    expect(t.ids()).toEqual(['resume', 'fight', 'restart', 'map', 'places', 'options', 'help', 'menu']);
    expect(t.words()).toContain(`${DESTS.home.name}: free flight`);
    expect(t.words()).not.toContain('Voyage');
    expect(t.words()).toContain('Start a dogfight here (F)');
    expect(t.launch('fight')).toEqual({ type: 'fight' });
    expect(t.enter('restart')).toEqual({ type: 'restart' });
    expect(t.enter('menu')).toEqual({ type: 'title' });
  });

  it('in a fight cannot restart, and says how', () => {
    const t = setup('pause');
    t.view.fighting = true; t.menu.invalidate();
    expect(t.ids()).toEqual(['resume', 'fight', 'places', 'options', 'help', 'menu']);
    t.view.voyaging = true; t.menu.invalidate();
    expect(t.ids()).toEqual(['resume', 'fight', 'codex', 'places', 'options', 'help', 'savequit']);
    t.view.voyaging = false; t.menu.invalidate();
    expect(t.words()).toContain('End the dogfight (F)');
    expect(t.words()).toContain('Restart a fight with B while flying');
  });

  it('resumes by Enter, and by Esc once the pause has stood a moment with the mouse free', () => {
    const t = setup('pause');
    expect(t.key('Enter')).toEqual({ type: 'resume' });
    t.menu.open('pause', 1000);
    t.at();
    // the Esc that freed the mouse may still arrive: it must not resume
    expect(t.menu.key('Escape', false, false, true, 5000)).toEqual({ taken: true, command: null });
    expect(t.menu.key('Escape', false, false, false, 1000 + ESC_GUARD_MS - 1)).toEqual({ taken: true, command: null });
    expect(t.menu.key('Escape', true, false, false, 5000)).toEqual({ taken: true, command: null });
    expect(t.menu.key('Escape', false, false, false, 1000 + ESC_GUARD_MS)).toEqual({ taken: true, command: { type: 'resume' } });
  });

  it('says when the browser did not capture the mouse, with Resume still selected', () => {
    const t = setup('pause');
    expect(t.words()).not.toContain('did not capture');
    t.view.refused = true; t.menu.invalidate();
    expect(t.words()).toContain('did not capture the mouse');
    expect(t.at().state.sel).toBe('resume');
  });

  it('jumps to every start of every destination, and returns to the pause screen', () => {
    for (const dest of DEST_IDS) {
      for (const start of DESTS[dest].starts) {
        const t = setup('pause');
        t.enter('places');
        expect(t.menu.screen).toBe('places');
        expect(t.enter(`go:${dest}:${start}`)).toEqual({ type: 'jump', dest, start });
        expect(t.menu.screen).toBe('pause');
      }
    }
  });

  it('in another system lists its bodies, opens on the one flown and jumps to a body by index', async () => {
    const { Galaxy } = await import('../src/sim/galaxy');
    const { placesOf } = await import('./gameScreens');
    const sys = makeSystem(new Galaxy(1).systems[3], 1);
    expect(placesOf(makeSystem(), 0, 'orbit')).toBeUndefined();
    const t = setup('pause');
    t.view.system = placesOf(sys, 1, sys.bodies[1].starts[0]);
    t.view.voyaging = true;
    expect(t.words()).toContain(`Voyage, ${sys.name}: ${sys.bodies[1].name}`);
    t.enter('places');
    expect(t.at().state.sel).toBe(`go:1:${sys.bodies[1].starts[0]}`);
    for (const b of sys.bodies) expect(t.words()).toContain(`${b.name} ${b.label}`);
    expect(t.words()).not.toContain(DESTS.home.name);
    expect(t.words().match(/\(here\)/g)).toHaveLength(1);
    const last = sys.bodies.length - 1, st = sys.bodies[last].starts.at(-1)!;
    expect(t.enter(`go:${last}:${st}`)).toEqual({ type: 'jump', dest: last, start: st });
  });

  it('opens the jumps on the place being flown, and marks it', () => {
    const t = setup('pause');
    t.view.here = { dest: 'ringed', start: 'coast' };
    t.enter('places');
    expect(t.at().state.sel).toBe('go:ringed:coast');
    expect(t.words()).toContain(`${START_LABELS.coast} (here)`);
    expect(t.words().match(/\(here\)/g)).toHaveLength(1);
  });

  it('opens anew on Resume, wherever it was', () => {
    const t = setup('pause');
    t.enter('options');
    t.menu.open('pause', 0);
    expect(t.menu.screen).toBe('pause');
    expect(t.at().state.sel).toBe('resume');
  });
});

describe('the options screen', () => {
  it('sets every choice of every option, from the title and from the pause screen', () => {
    for (const root of ['title', 'pause'] as const) {
      const t = setup(root);
      t.enter('options');
      for (const c of CHOICES) {
        t.select(c.field);
        const seen = new Set<string>();
        for (let i = 0; i < c.choices.length; i++) {
          const command = t.key('ArrowRight');
          expect(command?.type).toBe('options');
          seen.add(choiceOf(t.view.options, c.field));
        }
        expect([...seen].sort()).toEqual(c.choices.map(v => v[0]).sort());
      }
      expect(t.enter('back')).toBeNull();
      expect(t.menu.screen).toBe(root);
    }
  });
});

describe('keys the menu takes', () => {
  it('moves with arrows and WASD; a held letter does not run on, a held arrow does', () => {
    const t = setup();
    t.key('KeyS');
    expect(t.at().state.sel).toBe('sortie');
    t.key('KeyS', true);
    expect(t.at().state.sel).toBe('sortie');
    t.key('ArrowDown', true);
    expect(t.at().state.sel).toBe('fly');
    expect(t.menu.key('Enter', true, false, false, LATE)).toEqual({ taken: true, command: null });
  });

  it('leaves the game its keys, and the browser its shortcuts', () => {
    const t = setup('pause');
    for (const code of ['KeyF', 'KeyB', 'KeyK', 'Digit7', 'KeyP', 'KeyH', 'Digit1', 'Space']) {
      expect(t.menu.key(code, false, false, false, LATE).taken, code).toBe(false);
    }
    expect(t.menu.key('KeyW', false, true, false, LATE).taken).toBe(false);
  });
});

describe('the mouse on the menu', () => {
  it('selects and acts on the row under it', () => {
    const t = setup('pause'), hit = t.at().hits.find(h => h.id === 'places')!;
    t.menu.hover(hit.x + 2, hit.y);   // the first move over a new screen only notes where the pointer is (P15a)
    expect(t.at().state.sel).toBe('resume');
    t.menu.hover(hit.x + 3, hit.y);
    expect(t.at().state.sel).toBe('places');
    expect(t.menu.click(hit.x + 3, hit.y)).toEqual({ taken: true, command: null });
    expect(t.menu.screen).toBe('places');
  });

  it('takes every click but one on the picture beside the pause screen, which flies', () => {
    const pause = setup('pause');
    const { box } = pause.at();
    expect(pause.menu.click(box.x + 1, box.y + 1).taken).toBe(true);
    expect(pause.menu.click(0, 0).taken).toBe(false);
    pause.enter('options'); pause.at();
    expect(pause.menu.click(0, 0).taken).toBe(true);
    const title = setup();
    title.at();
    expect(title.menu.click(0, 0)).toEqual({ taken: true, command: null });
  });

  it('scrolls a long screen with the wheel', () => {
    const t = setup();
    t.enter('help');
    const before = t.menu.layout(80, 20).state.top;
    t.menu.wheel(1);
    expect(t.menu.layout(80, 20).state.top).toBe(before + 1);
  });
});

describe('the system map', () => {
  const map = (t: ReturnType<typeof setup>) => t.menu.map(160, 45);
  /** A key on the map. */
  const on = (t: ReturnType<typeof setup>, code: string, repeat = false) => {
    map(t);
    return t.menu.key(code, repeat, false, false, LATE);
  };

  it('F6: + and - zoom, I J K L pan, C centres, 0 shows the whole system; the keys are the map\'s and the view resets on opening', () => {
    const t = setup('pause');
    t.enter('map');
    expect(map(t).view.zoom).toBe(0);
    expect(on(t, 'Equal')).toEqual({ taken: true, command: null });
    expect(map(t).view.zoom).toBe(1);
    const sel = map(t).selected, b = map(t).chart.bodies[sel];
    expect([map(t).view.fx, map(t).view.fz]).toEqual([b.x, b.z]);
    on(t, 'KeyL'); expect(map(t).view.fx).toBeGreaterThan(b.x);
    on(t, 'KeyJ'); on(t, 'KeyJ'); expect(map(t).view.fx).toBeLessThan(b.x);
    on(t, 'KeyC'); expect(map(t).view.fx).toBe(b.x);
    on(t, 'Equal', true); expect(map(t).view.zoom).toBe(2); // held, it runs on
    on(t, 'KeyC', true); // held, centre does not repeat (harmless)
    on(t, 'ArrowDown'); // the view follows the cursor
    const next = map(t).chart.bodies[map(t).selected];
    expect([map(t).view.fx, map(t).view.fz]).toEqual([next.x, next.z]);
    on(t, 'Digit0'); expect(map(t).view.zoom).toBe(0);
    on(t, 'Equal'); on(t, 'Minus'); expect(map(t).view.zoom).toBe(0);
    on(t, 'Equal'); on(t, 'Escape');
    t.enter('map'); expect(map(t).view.zoom).toBe(0);
    // the map keys are not the chart's, and the pause screen does not take them
    const u = setup('pause'); u.menu.picture(160, 45);
    expect(u.menu.key('Equal', false, false, false, LATE).taken).toBe(false);
  });

  it('opens from the pause screen by its row and by Tab, and both Esc and Tab go back there', () => {
    for (const close of ['Escape', 'Tab']) {
      const t = setup('pause');
      expect(t.enter('map')).toBeNull();
      expect(t.menu.screen).toBe('map');
      expect(on(t, close)).toEqual({ taken: true, command: null });
      expect(t.menu.screen).toBe('pause');
      expect(t.at().state.sel).toBe('map');
      expect(on(t, 'Tab')).toEqual({ taken: true, command: null });
      expect(t.menu.screen).toBe('map');
    }
  });

  it('opened from flight, Tab closes it back into the flight', () => {
    const t = setup('pause');
    t.menu.openMap(0);
    expect(t.menu.screen).toBe('map');
    // at once, too: the guard of the pause screen's Esc is not the map's
    expect(t.menu.key('Tab', false, false, false, 1)).toEqual({ taken: true, command: { type: 'resume' } });
    expect(t.menu.screen).toBe('pause');
    // the next opening from the pause screen stays paused
    t.menu.key('Tab', false, false, false, LATE);
    expect(on(t, 'Tab').command).toBeNull();
  });

  // Esc is not a user action to a browser: it could not give the mouse back
  it('opened from flight, Esc goes to the pause screen and asks for nothing', () => {
    const t = setup('pause');
    t.menu.openMap(0);
    expect(t.menu.key('Escape', false, false, false, 1)).toEqual({ taken: true, command: null });
    expect(t.menu.screen).toBe('pause');
    expect(t.at().state.sel).toBe('resume');
    // the same press, held or arriving twice at once, goes no further
    expect(t.menu.key('Escape', true, false, false, LATE).command).toBeNull();
    expect(t.menu.key('Escape', false, false, false, 2).command).toBeNull();
    // and the map opened again from there stays paused
    t.menu.key('Tab', false, false, false, LATE);
    expect(on(t, 'Tab').command).toBeNull();
  });

  it('a held Tab does not open and close it again and again', () => {
    const t = setup('pause');
    t.menu.openMap(0);
    expect(on(t, 'Tab', true)).toEqual({ taken: true, command: null });
    expect(t.menu.screen).toBe('map');
  });

  it('keeps from the flight the keys that would change it under the map', () => {
    const t = setup('pause');
    t.menu.openMap(0);
    for (const code of ['KeyF', 'KeyB', 'KeyK']) {
      expect(on(t, code), code).toEqual({ taken: true, command: null });
      expect(t.menu.key(code, false, true, false, LATE).taken, code).toBe(false); // Ctrl+F stays the browser's
    }
    expect(on(t, 'F5').taken).toBe(false);
  });

  it('starts at the course, else where the ship is; arrows or WASD choose and Enter sets the course', () => {
    const t = setup('pause');
    t.menu.openMap(0);
    expect(map(t).selected).toBe(0);
    expect(on(t, 'Enter').command).toBeNull(); // here
    on(t, 'ArrowDown');
    expect(map(t).selected).toBe(1);
    on(t, 'KeyA', true); // a letter held on does not run
    expect(map(t).selected).toBe(1);
    on(t, 'KeyA');
    expect(map(t).selected).toBe(2);
    expect(on(t, 'Enter').command).toEqual({ type: 'course', body: 2 });
    expect(t.menu.screen).toBe('map');
    t.view.chart = () => chartOf(FLIGHT, 4);
    t.menu.openMap(0);
    expect(map(t).selected).toBe(4);
    expect(map(t).chart.course).toBe(4);
  });

  it('takes the mouse: a click selects, another sets the course, hovering and the wheel do nothing', () => {
    const t = setup('pause');
    t.menu.openMap(0);
    const { x, y } = map(t).bodies[3];
    t.menu.hover(x, y); t.menu.wheel(1);
    expect(map(t).selected).toBe(0);
    expect(t.menu.click(x, y)).toEqual({ taken: true, command: null });
    expect(map(t).selected).toBe(3);
    expect(t.menu.click(x, y)).toEqual({ taken: true, command: { type: 'course', body: 3 } });
    expect(t.menu.click(0, 0)).toEqual({ taken: true, command: null });
    expect(t.menu.screen).toBe('map');
  });

  it('is laid out anew only after a change, and is what the page paints', () => {
    const t = setup('pause');
    expect(t.menu.picture(160, 45)).toBe(t.menu.layout(160, 45));
    t.menu.openMap(0);
    const a = t.menu.picture(160, 45);
    expect(t.menu.picture(160, 45)).toBe(a);
    expect(t.menu.map(160, 45)).toBe(a);
    expect(t.menu.picture(80, 22)).not.toBe(a);
    t.menu.invalidate();
    expect(t.menu.picture(160, 45)).not.toBe(a);
  });

  it('is not opened in a fight, which the pause screen says, nor from the title or another screen', () => {
    const t = setup('pause');
    t.view.fighting = true; t.menu.invalidate();
    expect(t.ids()).not.toContain('map');
    expect(t.words()).toContain('No system map in a dogfight');
    expect(on(t, 'Tab')).toEqual({ taken: true, command: null });
    expect(t.menu.screen).toBe('pause');
    const title = setup();
    expect(title.menu.key('Tab', false, false, false, LATE).command).toBeNull();
    expect(title.menu.screen).toBe('title');
    const options = setup('pause');
    options.enter('options');
    expect(options.menu.key('Tab', false, false, false, LATE)).toEqual({ taken: true, command: null });
    expect(options.menu.screen).toBe('options');
    // Alt+Tab and Ctrl+Tab stay the browser's
    expect(options.menu.key('Tab', false, true, false, LATE).taken).toBe(false);
  });

  it('is named in the controls, which no longer name keys that jump', () => {
    for (const [root, fighting] of [['title', false], ['pause', false]] as const) {
      const t = setup(root);
      t.view.fighting = fighting; t.enter('help');
      expect(t.words()).toContain('Tab     system map');
      expect(t.words()).toContain('Tab flies on, Esc goes to the pause screen');
      expect(t.words()).not.toContain('7 8 9');
    }
    const t = setup('pause');
    t.enter('places');
    expect(t.words()).not.toMatch(/\(key \d\)/);
  });
});

describe('every screen', () => {
  const view = (fighting: boolean): MenuView => ({
    here: { dest: 'home', start: 'orbit' }, pick: { dest: 'home', start: 'space' },
    options: parseDog(new URLSearchParams('scene=dogfight'))!, fighting, refused: true, chart,
  });

  it('uses only characters the atlas has', () => {
    for (const screen of ALL_SCREENS) {
      for (const fighting of [false, true]) {
        const p = panelOf(screen, view(fighting));
        const texts = [p.title, p.footer ?? '', ...p.rows.flatMap(r => r.kind === 'text' ? [r.text]
          : r.kind === 'choice' ? [r.label, ...r.values.map(v => v[1])] : [r.label])];
        for (const ch of texts.join('').replaceAll('\n', '')) expect(CHARSET.includes(ch), `${screen}: "${ch}"`).toBe(true);
      }
    }
  });

  it('fits large and small grids, with a way on from it', () => {
    for (const screen of SCREENS) {
      const v = view(false);
      for (const [cols, rows] of [[240, 67], [80, 25], [40, 15]]) {
        const menu = new Menu(() => v, screen === 'title' ? 'title' : 'pause', 0);
        if (screen !== 'title' && screen !== 'pause') {
          menu.layout(160, 45);
          for (let i = 0; i < 20 && menu.layout(160, 45).state.sel !== screen; i++) menu.key('ArrowDown', false, false, false, LATE);
          menu.layout(160, 45);
          menu.key('Enter', false, false, false, LATE);
        }
        expect(menu.screen).toBe(screen);
        const l = menu.layout(cols, rows);
        expect(l.box.x >= 0 && l.box.y >= 0 && l.box.x + l.box.w <= cols && l.box.y + l.box.h <= rows).toBe(true);
        expect(l.spans.length).toBeGreaterThan(0);
      }
    }
  });

  it('lays out anew only when something changed', () => {
    const v = view(false), menu = new Menu(() => v, 'title', 0);
    const a = menu.layout(160, 45);
    expect(menu.layout(160, 45)).toBe(a);
    expect(menu.layout(120, 45)).not.toBe(a);
    const b = menu.layout(120, 45);
    menu.invalidate();
    expect(menu.layout(120, 45)).not.toBe(b);
  });
});

describe('the page input with a menu', () => {
  afterEach(() => vi.unstubAllGlobals());

  function page(takes: boolean) {
    const log = { captures: 0, keys: [] as [string, boolean][], clicks: 0, actions: [] as string[], halts: 0 };
    const doc = Object.assign(new EventTarget(), { pointerLockElement: null as unknown, hidden: false, exitPointerLock() { doc.pointerLockElement = null; } });
    const win = new EventTarget();
    const canvas = Object.assign(new EventTarget(), { requestPointerLock: () => { log.captures++; return undefined; } });
    vi.stubGlobal('document', doc);
    vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
    const controls = new Controls();
    controls.gameKeys = true;
    bindInput({
      canvas: canvas as unknown as HTMLCanvasElement, note: { textContent: '' }, controls, buttons: true,
      act: a => log.actions.push(a), halt: () => { log.halts++; controls.pause(); }, clicked: () => {}, lost: () => false,
      panel: {
        key: (e, locked) => { log.keys.push([e.code, locked]); return takes && e.code !== 'KeyF'; },
        click: () => { log.clicks++; return takes; },
      },
    });
    const down = (code: string): void => { win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false })); };
    return { log, doc, canvas, controls, down };
  }

  it('gives the menu clicks and keys first: nothing it takes reaches the game', () => {
    const p = page(true);
    p.canvas.dispatchEvent(new Event('click'));
    p.down('KeyK');
    expect(p.log).toMatchObject({ clicks: 1, captures: 0, actions: [] });
    p.down('KeyF'); // one the menu leaves
    expect(p.log.actions).toEqual(['fight']);
  });

  it('passes on what the menu does not take', () => {
    const p = page(false);
    p.canvas.dispatchEvent(new Event('click'));
    p.down('KeyK');
    expect(p.log).toMatchObject({ clicks: 1, captures: 1, actions: ['place'] });
  });

  it('pauses on Esc and tells the menu whether the mouse was held', () => {
    const p = page(true);
    p.doc.pointerLockElement = p.canvas;
    p.down('Escape');
    expect(p.log.halts).toBe(1);
    expect(p.log.keys).toEqual([['Escape', true]]);
    p.down('Escape');
    expect(p.log.keys[1]).toEqual(['Escape', false]);
  });
});

describe('the other bodies in the menu', () => {
  it('lists all six, and names the one a flight has reached', () => {
    const t = setup('pause');
    t.enter('places');
    for (const id of DEST_IDS) expect(t.ids()).toContain(`go:${id}:${DESTS[id].starts[0]}`);
    expect(t.words()).toContain('Lava world');
    expect(t.words()).toContain('at a lava river');
    expect(t.words()).not.toContain('plain land');
    expect(t.words()).not.toContain('undefined');
  });
  it('tells of T in the controls', () => {
    for (const root of ['title', 'pause'] as const) {
      const t = setup(root);
      t.enter('help');
      const rows = panelOf('help', t.view, root).rows;
      expect(JSON.stringify(rows)).toContain('T       choose a body to fly to');
    }
  });
  it('lists the M5b keys in the controls: radar scale and legend, chart and map keys, X, ship scan', () => {
    for (const root of ['title', 'pause'] as const) {
      const t = setup(root);
      t.enter('help');
      const all = JSON.stringify(panelOf('help', t.view, root).rows);
      for (const s of ['[ ]', 'V       radar legend', 'Chart keys', '1-4', 'R plot', 'G go', 'Map keys', 'I J K L', 'X       hold within 6 km', 'a ship you have picked']) expect(all, s).toContain(s);
    }
  });
  it('K2: lists every M6 key in the controls: fire, U, O, J, hostiles first for T and the lock, a hostile\'s scan', () => {
    for (const root of ['title', 'pause'] as const) {
      const t = setup(root);
      const all = JSON.stringify(panelOf('help', t.view, root).rows);
      for (const s of ['Space / left mouse', 'U       next weapon', 'O       launch a homing missile', 'J       cancel a hyperdrive charge', 'hostiles within 8 km first', 'Hostile ships are locked', 'threat and weakness']) expect(all, s).toContain(s);
    }
  });
});


describe('the galaxy chart', () => {
  const voyage = newVoyage(1);
  const galaxy = () => galaxyChartOf(voyage);
  const withVoyage = (root: 'pause' = 'pause') => { const t = setup(root); t.view.galaxy = galaxy; t.view.voyaging = true; return t; };
  const on = (t: ReturnType<typeof setup>, code: string, repeat = false) => {
    t.menu.picture(160, 45);
    return t.menu.key(code, repeat, false, false, LATE);
  };
  const inRange = galaxy().systems.find(s => s.id !== 0 && s.fog > 0 && s.inRange)!.id;
  const outOfRange = galaxy().systems.find(s => s.fog === 1 && !s.inRange)!.id;

  it('F6: 1-4 set the filter, N and P cycle the known systems, R plots a route, G begins its first hop, Home returns to here', () => {
    const t = withVoyage();
    t.enter('chart');
    const txt = () => JSON.stringify(t.menu.galaxy(160, 45).runs);
    expect(t.menu.galaxy(160, 45).filter).toBe('all');
    on(t, 'Digit2'); expect(t.menu.galaxy(160, 45).filter).toBe('stations');
    on(t, 'Digit4'); expect(t.menu.galaxy(160, 45).filter).toBe('danger');
    on(t, 'Digit1'); expect(t.menu.galaxy(160, 45).filter).toBe('all');
    // N is the next known system (not the codex), P goes back, and both are taken by the chart
    expect(on(t, 'KeyN')).toEqual({ taken: true, command: null });
    const first = t.menu.galaxy(160, 45).selected;
    expect(first).not.toBe(0); expect(galaxy().systems[first].fog).toBeGreaterThan(0);
    on(t, 'KeyP'); expect(t.menu.galaxy(160, 45).selected).toBe(0);
    on(t, 'KeyN'); on(t, 'KeyN', true);
    on(t, 'Home'); expect(t.menu.galaxy(160, 45).selected).toBe(0);
    // R on a system out of range plots the route (an out-of-range one that a chain reaches), R again clears it
    const far = galaxy().systems.filter(s => s.fog > 0 && !s.inRange).map(s => s.id).find(id => planRoute(galaxy(), id));
    if (far !== undefined) {
      while (t.menu.galaxy(160, 45).selected !== far) on(t, 'KeyN');
      expect(t.menu.galaxy(160, 45).route).toBeNull();
      on(t, 'KeyR');
      const r = t.menu.galaxy(160, 45).route!;
      expect(r.path[r.path.length - 1]).toBe(far);
      expect(txt()).toContain('ROUTE');
      const go = on(t, 'KeyG').command;
      expect(go).toEqual({ type: 'engage', system: r.path[1], reserve: false });
      expect(t.menu.galaxy(160, 45).route?.path[r.path.length - 1]).toBe(far); // the plan outlasts the first hop
      while (t.menu.galaxy(160, 45).selected !== far) on(t, 'KeyN');
      on(t, 'KeyR'); expect(t.menu.galaxy(160, 45).route).toBeNull(); // R on its end clears it
    }
  });

  it('F6: G with nothing plotted goes to the selected system; a system without a way says so; the chart keys are the chart\'s only', () => {
    const t = withVoyage();
    t.enter('chart');
    while (t.menu.galaxy(160, 45).selected !== inRange) on(t, 'KeyN');
    expect(on(t, 'KeyG').command).toEqual({ type: 'engage', system: inRange, reserve: false });
    // on the pause screen N still opens the codex screen's note and 1-4 do nothing to the chart
    const u = withVoyage();
    u.menu.picture(160, 45);
    expect(u.menu.key('Digit3', false, false, false, LATE).command).toBeNull();
  });

  it('opens from the pause screen by its row and by M, and Esc, M and Tab close it back to the pause screen', () => {
    for (const close of ['Escape', 'KeyM', 'Tab']) {
      const t = withVoyage();
      expect(t.enter('chart')).toBeNull();
      expect(t.menu.screen).toBe('chart');
      expect(on(t, close)).toEqual({ taken: true, command: null });
      expect(t.menu.screen).toBe('pause');
      expect(t.at().state.sel).toBe('chart');
      expect(on(t, 'KeyM')).toEqual({ taken: true, command: null });
      expect(t.menu.screen).toBe('chart');
    }
  });

  it('F7: a new or continued voyage forgets the route and filter of the last one', () => {
    const t = withVoyage();
    t.enter('chart');
    const id = galaxy().systems.find(s => s.id !== 0 && s.fog > 0 && planRoute(galaxy(), s.id))!.id;
    while (t.menu.galaxy(160, 45).selected !== id) on(t, 'KeyN');
    on(t, 'KeyR'); on(t, 'Digit2');
    expect(t.menu.galaxy(160, 45).route).not.toBeNull();
    t.menu.forget();
    expect(t.menu.galaxy(160, 45).route).toBeNull();
    expect(t.menu.galaxy(160, 45).filter).toBe('all');
  });

  it('opened from flight, M closes it and flies on, Esc goes to the pause screen', () => {
    const t = withVoyage();
    t.menu.openChart(0);
    expect(t.menu.screen).toBe('chart');
    expect(on(t, 'KeyM')).toEqual({ taken: true, command: { type: 'resume' } });
    t.menu.openChart(0);
    expect(on(t, 'Escape')).toEqual({ taken: true, command: null });
    expect(t.menu.screen).toBe('pause');
  });

  it('starts on the current system and arrows move the selection among known systems', () => {
    const t = withVoyage();
    t.enter('chart');
    expect(t.menu.galaxy(160, 45).selected).toBe(0);
    on(t, 'ArrowRight'); on(t, 'ArrowUp');
    const sel = t.menu.galaxy(160, 45).selected;
    expect(galaxy().systems[sel].fog).toBeGreaterThan(0);
  });

  it('refuses a second ENGAGE while charging and says so', () => {
    const t = withVoyage();
    t.view.charging = true;
    t.enter('chart');
    const c = t.menu.galaxy(160, 45).cells[inRange]!;
    t.menu.click(c.x, c.y);
    expect(on(t, 'Enter')).toEqual({ taken: true, command: null });
    expect(JSON.stringify(t.menu.galaxy(160, 45).runs)).toContain('ALREADY CHARGING');
    t.view.charging = false;
  });

  it('ENGAGE gives the command only in range with fuel, and says what is not built', () => {
    const t = withVoyage();
    t.enter('chart');
    // select by click on the system's cell, then Enter
    const cell = (id: number) => t.menu.galaxy(160, 45).cells[id]!;
    let c = cell(inRange);
    t.menu.click(c.x, c.y);
    expect(t.menu.galaxy(160, 45).selected).toBe(inRange);
    expect(on(t, 'Enter')).toEqual({ taken: true, command: { type: 'engage', system: inRange, reserve: false } });
    expect(JSON.stringify(t.menu.galaxy(160, 45).runs)).toContain('CHARGING');
    c = cell(outOfRange);
    t.menu.click(c.x, c.y);
    expect(on(t, 'Enter')).toEqual({ taken: true, command: null });
    expect(JSON.stringify(t.menu.galaxy(160, 45).runs)).toContain('OUT OF RANGE');
    voyage.fuel = 0;
    c = cell(inRange);
    t.menu.click(c.x, c.y);
    // an empty tank: the nearest signal is offered as the reserve jump (slow, free); any other is refused
    const cmd = on(t, 'Enter').command as { reserve?: boolean } | null;
    if (cmd) { expect(cmd.reserve).toBe(true); expect(JSON.stringify(t.menu.galaxy(160, 45).runs)).toContain('RESERVE JUMP'); }
    else expect(JSON.stringify(t.menu.galaxy(160, 45).runs)).toContain('NOT ENOUGH FUEL');
    voyage.fuel = 100;
  });

  it('in Free flight there is no chart row; M says there is none, and closes the same ways', () => {
    const t = setup('pause'); // no voyage
    expect(t.ids()).not.toContain('chart');
    expect(on(t, 'KeyM').taken).toBe(true);
    expect(t.menu.screen).toBe('nochart');
    expect(t.words()).toContain('Free flight has no chart');
    expect(on(t, 'KeyM').taken).toBe(true);
    expect(t.menu.screen).toBe('pause');
    t.menu.openChart(0);
    expect(t.menu.screen).toBe('nochart');
    expect(on(t, 'Escape').taken).toBe(true);
    expect(t.menu.screen).toBe('pause');
  });

  it('in a dogfight there is no chart and M is left to the sound', () => {
    const t = withVoyage();
    t.view.fighting = true;
    t.menu.open('pause', 0);
    t.menu.picture(160, 45);
    expect(t.ids()).not.toContain('chart');
    expect(t.menu.key('KeyM', false, false, false, LATE)).toEqual({ taken: false, command: null });
  });
});


describe('the Voyage pause screen and the visited places of Free flight', () => {
  const galaxy = new Galaxy(1);
  const visited = visitedPlaces([0, 3, 5], id => makeSystem(galaxy.systems[id], 1));

  it('has CHART and SAVE AND QUIT, which gives the savequit command (and no Main menu)', () => {
    const t = setup('pause');
    t.view.voyaging = true; t.view.galaxy = () => galaxyChartOf(newVoyage(1)); t.menu.invalidate();
    expect(t.ids()).toEqual(['resume', 'fight', 'restart', 'map', 'chart', 'codex', 'places', 'options', 'help', 'savequit']);
    expect(t.words()).toContain('Save and quit');
    expect(t.enter('savequit')).toEqual({ type: 'savequit' });
  });

  it('lists the visited systems other than HELIX, each once and in order', () => {
    expect(visited.map(v => v.id)).toEqual([3, 5]);
    expect(visitedPlaces([0], () => { throw new Error('HELIX is not asked for'); })).toEqual([]);
  });

  it('offers HELIX six and the visited bodies in Free flight, and jumps to one with its system', () => {
    const t = setup('pause');
    t.view.visited = visited; t.menu.invalidate();
    t.enter('places');
    for (const d of DEST_IDS) expect(t.words()).toContain(DESTS[d].name);
    for (const v of visited) for (const b of v.bodies) expect(t.words()).toContain(b.name);
    const b = visited[1].bodies[1], st = b.starts.at(-1)!;
    expect(t.enter(`go:5.1:${st.id}`)).toEqual({ type: 'jump', dest: 1, system: 5, start: st.id });
    expect(t.menu.screen).toBe('pause');
  });

  it('marks and opens on the place flown in a visited system, and HELIX is then not "here"', () => {
    const t = setup('pause');
    t.view.visited = visited;
    t.view.system = visited[0];
    t.view.system = { ...visited[0], body: 2, start: visited[0].bodies[2].starts[0].id };
    t.menu.invalidate();
    t.enter('places');
    expect(t.at().state.sel).toBe(`go:3.2:${t.view.system.start}`);
    expect(t.words().match(/\(here\)/g)).toHaveLength(1);
  });

  it('with no save, the places are HELIX only; a Voyage never lists other systems', () => {
    const t = setup('pause');
    t.enter('places');
    expect(t.ids().every(id => /^(back|go:[a-z]+:[a-z]+)$/.test(id))).toBe(true);
    const v = setup('pause');
    v.view.voyaging = true; v.view.visited = visited; v.menu.invalidate();
    v.enter('places');
    expect(v.ids().some(id => id.includes('.'))).toBe(false);
  });

  it('the title Where choice lists the visited bodies; Fly launches there, and the pick writes nothing', () => {
    const t = setup();
    expect(t.words()).not.toContain('More places');
    t.view.visited = visited; t.menu.invalidate();
    const dest = t.at().panel.rows.find(r => r.kind === 'choice' && r.id === 'dest');
    const values = dest && dest.kind === 'choice' ? dest.values : [];
    expect(values.slice(0, DEST_IDS.length).map(v => v[0])).toEqual([...DEST_IDS]);
    const far = values.slice(DEST_IDS.length);
    expect(far.length).toBe(visited.reduce((a, s) => a + s.bodies.length, 0));
    expect(far[0][0]).toBe(`${visited[0].id}.0`);
    expect(far[0][1]).toContain(visited[0].name);
    // choosing it: pickFar with the body's first start; Fly and Dogfight go there
    t.select('dest');
    let cmd: Command | null = null;
    for (let i = 0; i < DEST_IDS.length && cmd?.type !== 'pickFar'; i++) cmd = t.key('ArrowRight');
    expect(cmd).toEqual({ type: 'pickFar', system: visited[0].id, dest: 0, start: visited[0].bodies[0].starts[0].id });
    t.view.far = { system: visited[0].id, dest: 0, start: visited[0].bodies[0].starts[0].id }; t.menu.invalidate();
    expect(t.launch('fly')).toEqual({ type: 'launch', dest: 0, system: visited[0].id, start: visited[0].bodies[0].starts[0].id, fight: false });
    expect(t.launch('dogfight')).toEqual({ type: 'launch', dest: 0, system: visited[0].id, start: 'space', fight: true });
    // a stale far pick (system gone) falls back to HELIX's pick
    t.view.pick = { dest: 'home', start: 'orbit' };
    t.view.far = { system: 9999, dest: 0, start: 'orbit' }; t.menu.invalidate();
    expect(t.launch('fly')).toEqual({ type: 'launch', dest: 'home', start: 'orbit', fight: false });
  });

  it('the pause screen names the Voyage and its system; Free flight keeps its wording', () => {
    const t = setup('pause');
    t.view.voyaging = true; t.view.system = { ...visited[0], body: 0 }; t.menu.invalidate();
    expect(pauseHeader(t.view)).toBe(`Voyage, ${visited[0].name}: ${visited[0].bodies[0].name}`);
    expect(t.words()).not.toContain('free flight');
    t.view.system = undefined; t.menu.invalidate();
    expect(pauseHeader(t.view)).toBe(`Voyage, HELIX: ${DESTS.home.name}`);
    t.view.voyaging = false; t.menu.invalidate();
    expect(pauseHeader(t.view)).toBe(`${DESTS.home.name}: free flight`);
  });
});

describe('the DESTROYED screen (M4 D1)', () => {
  it('says what was lost, has Relaunch selected, and Esc does not fly on', () => {
    const t = setup('destroyed');
    t.view.voyaging = true; t.view.lost = { data: 41 };
    t.menu.invalidate();
    expect(t.at().panel.title).toBe('DESTROYED');
    expect(t.words()).toContain('41 of unsold survey data');
    expect(t.words()).toContain('Scrap');
    expect(t.ids()).toEqual(['relaunch', 'savequit']);
    expect(t.at().state.sel).toBe('relaunch');
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.root).toBe('destroyed');
    expect(t.key('Enter')).toEqual({ type: 'relaunch' });
  });
  it('can save and quit', () => {
    const t = setup('destroyed');
    expect(t.enter('savequit')).toEqual({ type: 'savequit' });
  });
  it('fits a small grid', () => {
    const t = setup('destroyed');
    for (const [c, r] of [[240, 67], [80, 25], [40, 15]]) {
      const l = t.menu.layout(c, r);
      expect(l.box.w).toBeLessThanOrEqual(c); expect(l.box.h).toBeLessThanOrEqual(r);
    }
  });
});

describe('the trade screens (M5 E5)', () => {
  const good = (com: number, o: object = {}): NonNullable<NonNullable<MenuView['docked']>['trade']>['goods'][number] => ({
    com, name: ['FOOD', 'ORE', 'FUEL CELLS', 'MEDICINE', 'PARTS', 'LUXURIES'][com], buy: 14, sell: 11, have: 0, avg: 0,
    buy1: { n: 1, total: 14 }, buy10: { n: 10, total: 150 }, buyMax: { n: 20, total: 300 }, sell1: { n: 0, total: 0 }, sell10: { n: 0, total: 0 }, sellAll: { n: 0, total: 0 }, ...o });
  const dv = (goods = [good(0), good(1), good(2), good(3), good(4), good(5)], used = 0): NonNullable<MenuView['docked']> => ({
    name: 'HALCYON DEPOT', repaired: true, scrap: 412, note: '', sell: { units: 0, scrap: 0 },
    rows: [{ id: 'trade', label: 'TRADE  6 goods  HOLD 0/20' }, { id: 'undock', label: 'UNDOCK' }], trade: { used, cap: 20, goods } });
  it('TRADE lists six goods with prices and the hold; a good offers 1, 10, max; a buy returns the command and stays', () => {
    const t = setup('docked'); t.view.voyaging = true; t.view.docked = dv(); t.menu.invalidate();
    expect(t.enter('trade')).toBeNull(); expect(t.at().panel.title).toBe('TRADE   SCRAP 412   HOLD 0/20');
    expect(t.ids().filter(x => x.startsWith('good:'))).toHaveLength(6);
    expect(t.words()).toContain('FUEL CELLS');
    expect(t.enter('good:3')).toBeNull();
    expect(t.ids()).toEqual(['tb:3:1', 'tb:3:10', 'tb:3:-1', 'back']);
    expect(t.enter('tb:3:10')).toEqual({ type: 'trade', com: 3, buy: true, qty: 10 });
    expect(t.menu.screen).toBe('tradegood');
    expect(t.enter('tb:3:-1')).toEqual({ type: 'trade', com: 3, buy: true, qty: -1 });
  });
  it('selling shows only when something is held; Esc goes back through the screens', () => {
    const t = setup('docked'); t.view.voyaging = true; t.view.docked = dv([good(0, { have: 4, avg: 12, sell1: { n: 1, total: 11 }, sell10: { n: 4, total: 40 }, sellAll: { n: 4, total: 40 } })], 4); t.menu.invalidate();
    t.enter('trade'); t.enter('good:0');
    expect(t.ids()).toContain('ts:0:-1');
    expect(t.enter('ts:0:-1')).toEqual({ type: 'trade', com: 0, buy: false, qty: -1 });
    t.key('Escape'); expect(t.menu.screen).toBe('trade'); t.key('Escape'); expect(t.menu.screen).toBe('docked');
  });
  it('a full hold or no scrap shows why instead of a buy', () => {
    const t = setup('docked'); t.view.voyaging = true; t.view.docked = dv([good(0, { buy1: { n: 0, total: 0 }, buy10: { n: 0, total: 0 }, buyMax: { n: 0, total: 0 } })], 20); t.menu.invalidate();
    t.enter('trade'); t.enter('good:0');
    expect(t.ids().some(x => x.startsWith('tb:'))).toBe(false); expect(t.words()).toContain('HOLD FULL');
  });
});

describe('the station screen (M5 E3)', () => {
  const dv = (o: Partial<NonNullable<MenuView['docked']>> = {}): NonNullable<MenuView['docked']> => ({
    name: 'HALCYON DEPOT', repaired: true, scrap: 412, note: '', sell: { units: 240, scrap: 156 },
    rows: [{ id: 'sell', label: 'SELL DATA  240 -> 156 scrap' }, { id: 'refuel', label: 'REFUEL  18 units  7 scrap' }, { id: 'undock', label: 'UNDOCK' }], ...o,
  });
  it('shows the name with the scrap, says what docking did, has Undock selected, and Esc stays docked', () => {
    const t = setup('docked');
    t.view.voyaging = true; t.view.docked = dv();
    t.menu.invalidate();
    expect(t.at().panel.title).toBe('HALCYON DEPOT   SCRAP 412');
    expect(t.words()).toContain('repaired');
    expect(t.ids()).toEqual(['sell', 'refuel', 'undock', 'options', 'help', 'savequit']);
    expect(t.at().state.sel).toBe('undock');
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.root).toBe('docked');
    expect(t.key('Enter')).toEqual({ type: 'undock' });
  });
  it('sell data asks first (Esc keeps it), then sells', () => {
    const t = setup('docked');
    t.view.voyaging = true; t.view.docked = dv(); t.menu.invalidate();
    expect(t.enter('sell')).toBeNull();
    expect(t.menu.screen).toBe('sell');
    expect(t.words()).toContain('240 units of survey data for 156 scrap');
    t.key('Escape');
    expect(t.menu.screen).toBe('docked');
    t.enter('sell');
    expect(t.enter('sellyes')).toEqual({ type: 'sell' });
    expect(t.menu.screen).toBe('docked');
  });
  it('sell with no data does nothing; refuel is asked for only when it buys units', () => {
    const t = setup('docked');
    t.view.voyaging = true;
    t.view.docked = dv({ sell: { units: 0, scrap: 0 }, rows: [{ id: 'sell', label: 'x' }, { id: 'refuel', label: 'REFUEL  TANK FULL' }, { id: 'undock', label: 'UNDOCK' }] });
    t.menu.invalidate();
    expect(t.enter('sell')).toBeNull(); expect(t.menu.screen).toBe('docked');
    expect(t.enter('refuel')).toBeNull();
    t.view.docked = dv(); t.menu.invalidate();
    expect(t.enter('refuel')).toEqual({ type: 'refuel' });
    expect(t.menu.screen).toBe('docked');
  });
  it('the last thing done is shown', () => {
    const t = setup('docked');
    t.view.voyaging = true; t.view.docked = dv({ note: 'SOLD 240 DATA FOR 156 SCRAP' }); t.menu.invalidate();
    expect(t.words()).toContain('SOLD 240 DATA');
  });
  it('opens the controls over it and comes back; can save and quit', () => {
    const t = setup('docked');
    expect(t.enter('help')).toBeNull();
    expect(t.menu.screen).toBe('help');
    t.key('Escape');
    expect(t.menu.screen).toBe('docked');
    expect(t.enter('savequit')).toEqual({ type: 'savequit' });
  });
});

describe('the codex (M4 D3)', () => {
  const helix = makeSystem();
  const voyaging = (scans: number[] = [0, 2]) => {
    const t = setup('pause');
    const v = newVoyage(1);
    for (const i of scans) {
      const r = finishScan(v, new Scanner(helix), i);
      if (r) v.noteScan(0);
    }
    t.view.voyaging = true; t.view.codex = () => codexOf(v);
    t.menu.invalidate();
    return { ...t, v };
  };
  /** Types `text` as the page does: the key and the code of each character. */
  const type = (t: ReturnType<typeof voyaging>, text: string): void => {
    for (const c of text) {
      const code = c === ' ' ? 'Space' : c === '-' ? 'Minus' : /\d/.test(c) ? `Digit${c}` : `Key${c.toUpperCase()}`;
      t.at(); t.menu.key(code, false, false, false, LATE, c);
      t.menu.invalidate();
    }
  };
  const openEntry = (t: ReturnType<typeof voyaging>) => { t.enter('codex'); t.enter(t.at().state.sel); };

  it('has a pause row in a Voyage only, and Free flight gets a note instead', () => {
    const t = setup('pause');
    expect(t.ids()).not.toContain('codex');
    t.menu.openCodex(0);
    expect(t.menu.screen).toBe('nocodex');
    expect(t.words()).toContain('Free flight has no codex.');
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.screen).toBe('pause');
  });

  it('says so when nothing is scanned', () => {
    const t = voyaging([]);
    t.enter('codex');
    expect(t.menu.screen).toBe('codex');
    expect(t.words()).toContain('Nothing scanned yet.');
  });

  it('lists the discoveries by system, newest first, the newest selected, with the totals', () => {
    const t = voyaging([0, 2]);
    t.enter('codex');
    const rows = t.at().panel.rows, ids = t.ids();
    expect(ids).toHaveLength(3);   // two discoveries and Back
    const first = rows.find(r => r.kind === 'action' && r.id === ids[0])!;
    expect(first.kind === 'action' && first.label).toContain(codexOf(t.v).groups[0].entries[0].catalogue);
    expect(t.at().state.sel).toBe(ids[0]);
    expect(t.words()).toContain('DISCOVERIES 2   NAMED 0');
    expect(t.words()).toMatch(/HELIX {3}2 OF \d+ SCANNED/);
  });

  it('lists sites and lane fragments, and reads a fragment', () => {
    const t = voyaging([]);
    resolveSite(t.v.galaxy, helix, 1); t.v.noteScan(0);
    t.menu.invalidate();
    t.enter('codex');
    expect(t.words()).toContain('SITES 1');
    expect(t.words()).toContain('QUIET SIGNAL  HELIX  REACHED');
    expect(t.words()).toContain('LANE FRAGMENTS 1 OF 8');
    t.enter('f:0');
    expect(t.menu.screen).toBe('lore');
    expect(t.words()).toContain('LANE FRAGMENT 1 OF 8');
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.screen).toBe('codex');
    t.enter('s:0:1');
    expect(t.words()).toContain('SYSTEM HELIX');
  });

  it('opens a discovery with its card data, and N or Esc go back', () => {
    const t = voyaging();
    openEntry(t);
    expect(t.menu.screen).toBe('entry');
    expect(t.words()).toMatch(/TEMPERATURE \d+ K/);
    expect(t.words()).toContain('COMPOSITION');
    expect(t.words()).toContain('Name this world');
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.screen).toBe('codex');
    t.enter(t.at().state.sel);
    expect(t.menu.screen).toBe('entry');
    expect(t.key('KeyN')).toBeNull();   // from the pause screen, N closes it all
    expect(t.menu.screen).toBe('pause');
  });

  it('opens from flight with N and N resumes the flight', () => {
    const t = voyaging();
    t.menu.openCodex(0);
    expect(t.menu.screen).toBe('codex');
    expect(t.key('KeyN')).toEqual({ type: 'resume' });
  });

  it('names a world: Enter keeps the typed name as a command, Esc leaves the catalogue name', () => {
    const t = voyaging([2]);
    openEntry(t);
    const e = codexOf(t.v).groups[0].entries[0];
    t.enter('name');
    expect(t.menu.screen).toBe('naming');
    expect(t.menu.typing).toBe('');
    type(t, 'new eden-2');
    expect(t.menu.typing).toBe('NEW EDEN-2');
    expect(t.words()).toContain('NEW EDEN-2_');
    expect(t.key('Enter')).toEqual({ type: 'name', system: 0, key: e.key, name: 'NEW EDEN-2' });
    expect(t.menu.screen).toBe('entry');
    // a second go, left with Esc
    t.enter('name'); type(t, 'x');
    expect(t.key('Escape')).toBeNull();
    expect(t.menu.screen).toBe('entry');
  });

  it('keeps the catalogue name when nothing is typed, and Rename starts from the name given', () => {
    const t = voyaging([2]);
    openEntry(t); t.enter('name');
    expect(t.key('Enter')).toBeNull();
    expect(t.menu.screen).toBe('entry');
    const e = codexOf(t.v).groups[0].entries[0];
    t.v.rename(0, e.key, 'rocky'); t.menu.invalidate();
    expect(t.words()).toContain('Rename this world');
    t.enter('name');
    expect(t.menu.typing).toBe('ROCKY');
    expect(t.key('Backspace')).toBeNull();
    expect(t.menu.typing).toBe('ROCK');
  });

  it('takes every key while typing: no flight key, no other screen, nothing reaches the game', () => {
    const t = voyaging([2]);
    openEntry(t); t.enter('name');
    for (const code of ['KeyF', 'KeyK', 'KeyM', 'KeyN', 'Tab', 'KeyH', 'KeyL', 'KeyB', 'KeyP', 'Digit1', 'KeyQ', 'KeyW', 'KeyJ', 'ArrowUp', 'Space', 'ShiftLeft']) {
      t.at();
      const r = t.menu.key(code, false, false, false, LATE, code.length === 4 && code.startsWith('Key') ? code[3].toLowerCase() : '');
      expect(r.taken, code).toBe(true);
      expect(r.command, code).toBeNull();
      expect(t.menu.screen, code).toBe('naming');
    }
    // Ctrl or Alt down, and the function keys, are the browser's: no typing
    const before = t.menu.typing;
    t.at(); expect(t.menu.key('KeyA', false, true, false, LATE, 'a').taken).toBe(false);
    expect(t.menu.key('F5', false, false, false, LATE, 'F5').taken).toBe(false);
    expect(t.menu.typing).toBe(before);
  });

  it('allows only letters, digits, space and hyphen, 16 at most, no leading space', () => {
    const t = voyaging([2]);
    openEntry(t); t.enter('name');
    type(t, ' !@#$%.é');
    expect(t.menu.typing).toBe('');
    type(t, 'abcdefghij klmnopqrstu');
    expect(t.menu.typing).toBe('ABCDEFGHIJ KLMNO');
    expect(t.menu.typing!.length).toBeLessThanOrEqual(16);
  });

  it('can be done with the mouse: Confirm gives the name, the other row keeps the catalogue', () => {
    const t = voyaging([2]);
    openEntry(t); t.enter('name'); type(t, 'abc');
    const l = t.at(), h = l.hits.find(x => x.id === 'confirm')!;
    const c = t.menu.click(h.x + 1, h.y).command;
    expect(c).toMatchObject({ type: 'name', name: 'ABC' });
    expect(t.menu.screen).toBe('entry');
    t.enter('name');
    const l2 = t.at(), h2 = l2.hits.find(x => x.id === 'back')!;
    expect(t.menu.click(h2.x + 1, h2.y).command).toBeNull();
    expect(t.menu.screen).toBe('entry');
  });

  it('shows a name given in the codex list and the system map', () => {
    const t = voyaging([2]);
    const e = codexOf(t.v).groups[0].entries[0];
    t.v.rename(0, e.key, 'rocky'); t.menu.invalidate();
    t.enter('codex');
    expect(t.words()).toContain('ROCKY');
    expect(t.words()).toContain('NAMED 1');
    const map = chartOf(FLIGHT, -1, givenNames(t.v, helix));
    expect(map.bodies[e.index].given).toBe('ROCKY');
    expect(map.bodies.filter(b => b.given)).toHaveLength(1);
    expect(chartOf(FLIGHT, -1).bodies.every(b => b.given === undefined)).toBe(true);
  });
});

describe('the modules screen (M5 E4)', () => {
  const withMods = (setLevel?: (v: ReturnType<typeof newVoyage>) => void) => {
    const t = setup('docked'), v = newVoyage(1);
    v.scrap = 100; v.parts = 0; setLevel?.(v);
    t.view.voyaging = true;
    t.view.docked = { name: 'HALCYON DEPOT', repaired: true, scrap: v.scrap, parts: v.parts, note: '', sell: { units: 0, scrap: 0 }, modules: moduleRows(v, 0),
      rows: [{ id: 'modules', label: 'MODULES    install and upgrade' }, { id: 'undock', label: 'UNDOCK' }] };
    t.menu.invalidate();
    return t;
  };
  it('the station row opens a list of the ten modules, with levels as pips, the next effect and the price', () => {
    const t = withMods();
    expect(t.at().panel.title).toBe('HALCYON DEPOT   SCRAP 100   RELICS 0');
    expect(t.enter('modules')).toBeNull();
    expect(t.menu.screen).toBe('modules');
    expect(t.ids()).toEqual(['mod:0', 'mod:1', 'mod:2', 'mod:3', 'mod:4', 'mod:5', 'mod:6', 'mod:7', 'mod:8', 'mod:9', 'back']);
    const w = t.words();
    expect(w).toContain('HULL PLATING'); expect(w).toContain('[-----] 0/5'); expect(w).toContain('30 SCRAP');
    expect(w).toContain('NEXT: MAX HULL +12%'); expect(w).toContain('SCRAP MAGNET'); expect(w).toContain('SENSORS'); expect(w).toContain('FUEL TANKS');
    for (const wm of ['CANNONS', 'SPREAD SHOT', 'MISSILES', 'REACTOR']) expect(w).toContain(wm);
    expect(t.at().panel.title).toBe('MODULES   SCRAP 100   RELICS 0');
  });
  it('a row asks first; Esc keeps the scrap; Install gives the command; then back on the list', () => {
    const t = withMods();
    t.enter('modules');
    expect(t.enter('mod:1')).toBeNull();
    expect(t.menu.screen).toBe('modbuy');
    expect(t.words()).toContain('Install level 1 for 30 scrap?');
    t.key('Escape'); expect(t.menu.screen).toBe('modules');
    t.enter('mod:9');
    expect(t.enter('modyes')).toEqual({ type: 'module', i: 9 });
    expect(t.menu.screen).toBe('modules');
  });
  it('without scrap or parts it says so and has no Install; at level 5 nothing more', () => {
    const t = withMods(v => { v.scrap = 10; v.levels[2] = 3; v.levels[1] = 5; });
    t.enter('modules');
    expect(t.words()).toContain('FULLY UPGRADED');
    t.enter('mod:3');
    expect(t.words()).toContain('Not enough scrap: it needs 40, you have 10.'); expect(t.ids()).toEqual(['back']);
    t.key('Escape');
    t.view.docked!.scrap = 500; t.view.docked!.modules = moduleRows({ levels: [0, 5, 3, 0, 0, 0, 0, 0, 0, 0], scrap: 500, parts: 0 }, 0); t.menu.invalidate();
    t.enter('mod:2');
    expect(t.words()).toContain('Not enough relics: it needs 1, you have 0.'); expect(t.ids()).toEqual(['back']);
    t.key('Escape');
    expect(t.at().panel.rows.some(r => r.kind === 'action' && r.id === 'mod:1')).toBe(true);
    expect(t.enter('mod:1')).toBeNull(); expect(t.words()).toContain('Nothing more to install.');
  });
});

describe('the contracts screen (M5 E6)', () => {
  const row = (key: string, why = ''): { key: string; title: string; progress: string; detail: string[]; why: string } => ({ key, title: `JOB ${key}`, progress: '1/4 DESTROYED', detail: ['FOR THE X', 'Destroy 4.'], why });
  const withJobs = (active: number, offers: ReturnType<typeof row>[]) => {
    const t = setup('docked');
    t.view.voyaging = true;
    t.view.docked = { name: 'HALCYON DEPOT', repaired: true, scrap: 10, parts: 0, note: '', sell: { units: 0, scrap: 0 }, standing: 'STANDING  THE X: FRIENDLY',
      rows: [{ id: 'jobs', label: 'CONTRACTS  3 offers  ACTIVE 0/3' }, { id: 'undock', label: 'UNDOCK' }],
      jobs: { active: Array.from({ length: active }, (_, i) => row(`0:0:${i}`)), offers } };
    t.menu.invalidate();
    return t;
  };
  it('the station screen shows the standing; the row opens the list of active jobs and offers', () => {
    const t = withJobs(1, [row('0:1:0'), row('0:1:1', 'NEEDS FRIENDLY STANDING')]);
    expect(t.words()).toContain('STANDING  THE X: FRIENDLY');
    expect(t.enter('jobs')).toBeNull();
    expect(t.menu.screen).toBe('jobs');
    expect(t.ids()).toEqual(['act:0', 'off:0', 'off:1', 'back']);
    expect(t.at().panel.title).toBe('CONTRACTS   ACTIVE 1/3');
    expect(t.words()).toContain('1/4 DESTROYED'); expect(t.words()).toContain('NEEDS FRIENDLY STANDING');
  });
  it('an offer asks first; Accept gives the command; a refused one has no Accept', () => {
    const t = withJobs(0, [row('0:1:0'), row('0:1:1', 'NEEDS FRIENDLY STANDING')]);
    t.enter('jobs');
    expect(t.enter('off:1')).toBeNull();
    expect(t.menu.screen).toBe('jobview'); expect(t.ids()).toEqual(['back']);
    t.key('Escape');
    expect(t.enter('off:0')).toBeNull();
    expect(t.ids()).toEqual(['jobyes', 'back']);
    expect(t.enter('jobyes')).toEqual({ type: 'job', op: 'accept', key: '0:1:0' });
    expect(t.menu.screen).toBe('jobs');
  });
  it('an active job can be abandoned after a look', () => {
    const t = withJobs(2, []);
    t.enter('jobs');
    t.enter('act:1');
    expect(t.words()).toContain('Progress: 1/4 DESTROYED');
    expect(t.enter('jobabandon')).toEqual({ type: 'job', op: 'abandon', key: '0:0:1' });
  });
  it('the pause screen lists the active jobs of a Voyage', () => {
    const t = setup('pause');
    t.view.voyaging = true; t.view.jobLines = ['HUNT 4 HOSTILES IN HELIX   80 SCRAP  1/4 DESTROYED']; t.menu.invalidate();
    expect(t.words()).toContain('CONTRACTS'); expect(t.words()).toContain('HUNT 4 HOSTILES IN HELIX');
  });
});

describe('the first hour in the screens (P5)', () => {
  it('the DESTROYED screen names the killer and gives its hint, or says what it does not know', () => {
    const t = setup('destroyed');
    t.view.voyaging = true; t.view.lost = { data: 5, by: 'GUNSHIP', hint: 'SHIELDED, ARMOURED - MISSILES STRIP SHIELDS' };
    t.menu.invalidate();
    expect(t.words()).toContain('destroyed by a GUNSHIP');
    expect(t.words()).toContain('missiles strip shields');
    t.view.lost = { data: 0 }; t.menu.invalidate();
    expect(t.words()).toContain('watch the HULL bar'); expect(t.words()).toContain('dock (free repair)');
  });
  it('the options and the help screen carry the guide switch in a Voyage only; Free flight and a dogfight get no first-hour text', () => {
    const v = setup('pause');
    expect(JSON.stringify(panelOf('options', v.view).rows)).not.toContain('First-hour guide');
    expect(JSON.stringify(panelOf('help', v.view).rows)).not.toContain('YOUR FIRST HOUR');
    v.view.voyaging = true; v.view.guide = true;
    expect(JSON.stringify(panelOf('options', v.view).rows)).toContain('First-hour guide');
    expect(JSON.stringify(panelOf('help', v.view).rows)).toContain('YOUR FIRST HOUR');
    v.view.fighting = true;
    expect(JSON.stringify(panelOf('help', v.view).rows)).not.toContain('YOUR FIRST HOUR');
  });
  it('turning the guide on or off from the options or the help screen is a command', () => {
    const t = setup('pause'); t.view.voyaging = true; t.view.guide = true;
    t.enter('options');
    for (let i = 0; i < 20 && t.at().state.sel !== 'guide'; i++) t.key('ArrowDown');
    expect(t.at().state.sel).toBe('guide');
    expect(t.key('ArrowLeft')).toEqual({ type: 'guide', on: false });
  });
});

describe('the Sortie screens (P7b)', () => {
  const sv = (extra: Partial<NonNullable<MenuView['sortie']>> = {}): NonNullable<MenuView['sortie']> => ({
    hull: 'wren', hulls: [['wren', 'WREN'], ['needle', 'NEEDLE']], hard: false, seedMode: 'random', seed: 12, date: '2026-12-30', typed: false, best: 'NO RUN ON THIS SEED YET', top: [], ach: 'ACHIEVEMENTS 0 OF 8', note: '', ...extra });
  it('the title offers Sortie; its screen lists ship, difficulty, seed, a typed seed, the launch; the launch starts a run', () => {
    const t = setup();
    t.view.sortie = sv();
    const p = panelOf('sortie', t.view);
    expect(p.rows.filter(r => r.kind === 'choice' || r.kind === 'action').map(r => (r as { id: string }).id)).toEqual(['shull', 'sdiff', 'sseed', 'sortieseed', 'sortiego', 'back']);
    t.enter('sortie');
    expect(t.menu.screen).toBe('sortie');
    expect(t.at().state.sel).toBe('sortiego');
    expect(t.key('Enter')).toEqual({ type: 'sortie', op: 'start' });
  });
  it('a choice becomes a pick command', () => {
    const t = setup();
    t.view.sortie = sv();
    t.enter('sortie');
    t.select('sdiff');
    expect(t.key('ArrowRight')).toEqual({ type: 'sortiepick', field: 'diff', value: 'hard' });
  });
  it('the pause screen of a run abandons it; the end screen flies again, picks a new seed or leaves', () => {
    const t = setup();
    t.view.sortie = sv({ run: { stage: 'STAGE 2 OF 8  ESCORT', score: '1200' } });
    expect(panelOf('pause', t.view).rows.some(r => r.kind === 'action' && r.id === 'abandon')).toBe(true);
    t.view.sortie = sv({ end: { victory: true, head: 'h', lines: [['KILLS', '100']], beat: [], ach: [] } });
    const p = panelOf('destroyed', t.view, 'destroyed');
    expect(p.title).toBe('SORTIE COMPLETE');
    expect(p.rows.filter(r => r.kind === 'action').map(r => (r as { id: string }).id)).toEqual(['relaunch', 'sortienext', 'menu']);
  });
});

describe('help from flight on a phone (P12b)', () => {
  it('BACK flies on from help opened in flight, on a phone only; the desktop goes back to the pause screen', async () => {
    const { touch } = await import('./mobile');
    for (const on of [true, false]) {
      touch.on = on;
      try {
        const t = setup('pause');
        t.menu.openHelp(0);
        expect(t.menu.screen).toBe('help');
        expect(t.key('Escape')).toEqual(on ? { type: 'resume' } : null);
        expect(t.menu.screen).toBe(on ? 'pause' : 'pause');
        // help reached from the pause screen goes back to it, as before
        const u = setup('pause'); u.enter('help');
        expect(u.menu.screen).toBe('help');
        expect(u.key('Escape')).toBeNull();
        expect(u.menu.screen).toBe('pause');
      } finally { touch.on = false; }
    }
  });
});

describe('the cursor and the mode choices (P15a)', () => {
  it('every mode choice asks the same confirm with Launch selected, and Esc comes back to the row it came from', () => {
    for (const [root, id] of [['title', 'fly'], ['title', 'dogfight'], ['pause', 'fight']] as const) {
      const t = setup(root);
      expect(t.enter(id)).toBeNull(); expect(t.menu.screen).toBe('modeask'); expect(t.at().state.sel).toBe('modego');
      expect(t.at().panel.rows.filter(r => r.kind === 'action').map(r => (r as { id: string }).id)).toEqual(['modego', 'back']);
      t.key('Escape'); expect(t.menu.screen).toBe(root); expect(t.at().state.sel).toBe(id);
    }
  });
  it('ending a fight from the pause screen asks nothing', () => {
    const t = setup('pause'); t.view.fighting = true; t.menu.invalidate();
    expect(t.enter('fight')).toEqual({ type: 'fight' });
  });
  it('a root opens on its primary action, and a mode launched leaves it there, not on the mode', () => {
    const t = setup('title'); t.view.voyage = { saved: true, note: null }; t.menu.open('title', 0);
    expect(t.at().state.sel).toBe('continue');
    t.launch('fly'); expect(t.at().state.sel).toBe('continue');
    const n = setup('title'); expect(n.at().state.sel).toBe('new');
    for (const root of ['pause', 'docked', 'destroyed'] as const) { const r = setup(root); r.key('ArrowDown'); r.menu.open(root, 0); expect(r.at().state.sel).toBe({ pause: 'resume', docked: 'undock', destroyed: 'relaunch' }[root]); }
  });
  it('the Options screen remembers its last row while the game runs', () => {
    const t = setup('pause'); t.enter('options'); t.select('sound'); expect(t.at().state.sel).toBe('sound');
    t.key('Escape'); t.menu.open('pause', 0); expect(t.at().state.sel).toBe('resume');
    t.enter('options'); expect(t.at().state.sel).toBe('sound');
  });
  it('a pointer resting over a screen does not move the cursor when it opens; a real move does', () => {
    const t = setup('title'), hit = t.at().hits.find(h => h.id === 'dogfight')!;
    t.menu.hover(hit.x + 2, hit.y);   // the browser's move after the screen appears under a still pointer
    expect(t.at().state.sel).toBe('new');
    t.menu.hover(hit.x + 2, hit.y);   // same cell: still nothing
    expect(t.at().state.sel).toBe('new');
    t.menu.hover(hit.x + 3, hit.y);
    expect(t.at().state.sel).toBe('dogfight');
    t.menu.open('title', 0); t.at(); t.menu.hover(hit.x + 3, hit.y);
    expect(t.at().state.sel).toBe('new');
  });
  it('a click launches nothing by itself: the same confirm follows', () => {
    const t = setup('title'), hit = t.at().hits.find(h => h.id === 'fly')!;
    expect(t.menu.click(hit.x + 2, hit.y).command).toBeNull(); expect(t.menu.screen).toBe('modeask');
  });
});
