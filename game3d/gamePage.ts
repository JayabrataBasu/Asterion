/** The joined game's page (game.html?game=home|ringed|gas|ice|desert|lava&start=...&fight=1; ?menu=1, as play.html opens it, shows
 *  the title): the mouse and keys, the menu in the picture, the cover over a jump, the readout and the loop. The rules
 *  are in game.ts and the menu in gameScreens.ts. The document's title is 'ready' whenever the picture of the place is
 *  whole. */
import { type Action, Controls, modeLabel } from './controls';
import { DOG_INFO } from './dogFlying';
import { CHOICES, load, reloadWhenRestored, remember } from './gameOptions';
import { galaxyChartOf } from './chart';
import { Cover, Game } from './game';
import {
  type Charge, DONE_SHOWN, IDLE, WREN_DRIVE, chargeRefusal, fuelAfter, hudLine, inScoopBand, scoop, startCharge, stepCharge,
} from './hyperdrive';
import { DESTS, type DestId, type StartId, parseDest, startLabel } from './gameDest';
import { bindInput } from './gameInput';
import { makeGameRenderer } from './gameRenderer';
import { type Command, Menu, type Place } from './gameScreens';
import { guardedFrame, noStartText } from './lost';
import { len } from './math';
import { element, intParam, params, watchScreen } from './page';
import { destOf, makeSystem } from './system';
import { cellAt } from './uiPanel';
import {
  type Voyage, type VoyageStorage, eraseVoyage, loadVoyage, newVoyage, onArrive, onJump, onLeave, onPause,
} from './voyage';

const READOUT_MS = 250;
/** How long the screen says that a dogfight has no system map. */
const NO_MAP_MS = 2500;
/** The reticle circle's radius on screen, as a share of the window's shorter side. */
const RETICLE_SCREEN = 0.25;

/** A jump the cover stands over. `fight`: a dogfight starts on arrival; `once`: not remembered as the place last
 *  chosen. */
interface Jump { dest: DestId; start?: StartId; fight?: boolean; once?: boolean }

function play(): void {
  const canvas = element<HTMLCanvasElement>('c'), info = element<HTMLPreElement>('info'), warn = element('warn');
  const hint = element('hint'), reticle = element('reticle'), centre = element('centre'), fade = element('fade');
  reloadWhenRestored(window, () => location.reload()); // the address holds the place and the fight
  const saved = load(params);
  const first = parseDest(saved.dest);
  const titled = params.get('menu') === '1';
  const system = makeSystem();
  const renderer = makeGameRenderer(canvas, {
    sync: params.get('sync') === '1', timers: intParam('timers', 6, 600, 6),
    meanwhile: () => { system.destination(system.index(first)); }, // the place's world, built while the shaders compile
  });
  renderer.debug = intParam('dbg', 0, 1, 0);
  renderer.profile = params.get('profile') === '1'; // graphics time per pass
  const { fit, lost } = watchScreen(canvas, renderer);
  fit();
  const controls = new Controls();
  let options = saved.options, pick: Place = { dest: saved.dest, start: saved.start };
  const game = new Game(renderer, controls, options, first, saved.start, params, system);
  game.title = titled;
  if (!titled && params.get('fight') === '1') game.startFight();

  // ---- the Voyage (voyage.ts): saved only while one is being flown; Free flight touches nothing of it
  let store: VoyageStorage | null = null;
  try { store = window.localStorage; } catch { /* storage refused: no voyage can be saved */ }
  let kept: Voyage | null = null, voyageNote: string | null = null;
  /** The Voyage being flown, or null in Free flight and at the title. */
  let active: Voyage | null = null;
  function readSave(): void {
    kept = null; voyageNote = null;
    const got = store ? loadVoyage(store) : { kind: 'none' as const };
    if (got.kind === 'ok') kept = got.voyage;
    else if (got.kind === 'aside') {
      voyageNote = got.reason === 'newer' ? 'The saved voyage is from a newer game; a copy is kept.'
        : 'The saved voyage could not be read; a copy is kept.';
    }
  }
  readSave();

  // ---- the hyperdrive (hyperdrive.ts): a charge counts down while flying; at its end T5's jump is a stub for now
  let charge: Charge = IDLE;
  let doneUntil = 0;
  const abandon = (): void => { charge = IDLE; };
  /** TEMPORARY STUB until T5 (flash, tunnel, arrival): spends the fuel, records the jump in the Voyage, and says so. */
  function jumpStub(to: number, reserve: boolean): void {
    if (!active) return;
    const d = active.galaxy.dist(active.galaxy.st.current, to);
    active.fuel = fuelAfter(WREN_DRIVE, active.fuel, d, reserve);
    if (store) onJump(active, store, to, performance.now()); else active.galaxy.arrive(to);
    doneUntil = performance.now() + DONE_SHOWN * 1000;
    menu.invalidate();
  }
  /** Everything of the drive that follows flight time: the charge, the scoop. */
  function driveTick(seconds: number): void {
    if (!active || game.title || controls.paused || cover.up) return;
    if (game.dog) { abandon(); return; }
    const ship = game.session.ship;
    if (charge.kind === 'charging' && ship.crushDamage > crushSeen) abandon(); // hull damage cancels
    crushSeen = ship.crushDamage;
    const was = charge, r = stepCharge(charge, seconds);
    charge = r.charge;
    if (r.done && was.kind === 'charging') jumpStub(was.to, was.reserve);
    const scooping = inScoopBand(game.flight.world.planet, ship.pos);
    active.fuel = scoop(WREN_DRIVE, active.fuel, seconds, scooping);
  }
  let crushSeen = 0;
  function driveLine(): string {
    if (!active) return '';
    if (performance.now() < doneUntil) return 'JUMP COMPLETE (arrival is T5)';
    return hudLine(WREN_DRIVE, active.fuel, charge);
  }

  /** The browser refused the mouse (gameInput.ts); the menu says so. */
  let refused = false;
  const menu = new Menu(() => ({
    here: { dest: destOf(game.flight.body), start: game.start }, pick, options, fighting: !!game.dog, refused,
    chart: () => game.chart(), galaxy: () => (active ? galaxyChartOf(active) : null), voyage: { saved: !!kept, note: voyageNote },
  }), titled ? 'title' : 'pause', performance.now());

  const cover = new Cover<Jump>();
  const show = (text: string): void => { fade.textContent = text; fade.classList.add('on'); document.title = 'jumping'; };
  // the page has been dark since it began (time 0), which counts toward the cover's least time: the first picture is
  // not held back a further 250 ms after the shaders and the place are made
  cover.raise(0);
  show(titled ? 'ASTERION' : DESTS[destOf(game.flight.body)].name);

  /** The figures are shown in free flight and hidden in a fight, until P says otherwise. */
  const infoOn = { free: true, fight: !DOG_INFO.startHidden };
  let nextReadout = 0;

  /** Everything on the page that follows the destination, the start, the fight and the title. */
  function refresh(): void {
    const fighting = !!game.dog;
    // the shield and hull bars are bottom left
    info.style.left = fighting ? 'auto' : '6px'; info.style.right = fighting ? '6px' : 'auto';
    nextReadout = 0; retX = NaN; paused = null;
    // the title's address names no place: a reload shows the title with the remembered choice
    address('menu', game.title ? '1' : null);
    address('game', game.title ? null : destOf(game.flight.body)); address('start', game.title ? null : game.start);
    address('fight', fighting ? '1' : null);
    menu.invalidate();
  }

  /** Keeps the address on what is flown, so that a reload comes back to it. */
  function address(name: string, value: string | null): void {
    const q = new URLSearchParams(location.search);
    if (value === null) q.delete(name); else q.set(name, value);
    history.replaceState(null, '', `?${q}`);
  }

  // ---- jumps and keys
  function jump(to: Jump): void {
    if (game.dog) { game.endFight(); refresh(); } // silent at once
    controls.neutral();
    cover.show(to, performance.now());
    const start = to.start ?? DESTS[to.dest].starts[0];
    show(`${DESTS[to.dest].name}\n${startLabel(to.dest, start)}`);
  }

  /** The map key in flight (in a menu, the menu has it): the flight stands as in a pause, the mouse is freed, and
   *  the map is up. Not in a fight. */
  let noMapUntil = 0;
  function openMap(galaxy = false): void {
    if (controls.paused) return;
    if (game.dog) { noMapUntil = performance.now() + NO_MAP_MS; nextReadout = 0; return; }
    game.halt();
    if (document.pointerLockElement) document.exitPointerLock();
    sync(); // the pause is seen to here, so that it does not open the pause screen over the map
    if (galaxy) menu.openChart(performance.now()); else menu.openMap(performance.now());
  }

  function act(a: Action): void {
    if (game.title || (cover.up && a !== 'readout')) return; // one thing at a time
    if (a === 'map') { openMap(); return; }
    if (a === 'chart') { openMap(true); return; }
    if (a === 'cancel') { abandon(); nextReadout = 0; return; }
    const to = game.jumpFor(a);
    if (to) { jump(to); return; }
    if (a === 'readout') {
      const mode = game.dog ? 'fight' : 'free';
      infoOn[mode] = !infoOn[mode];
      paused = null;
    } else game.act(a, performance.now() / 1000);
    if (a === 'fight') {
      game.dog?.audio?.unlock(); // a key or a button: browsers allow sound
      refresh();
    }
    nextReadout = 0;
  }

  // ---- the menu
  /** The menu is on screen while the flight is paused (the title always is) and no jump covers the picture. */
  const menuUp = (): boolean => controls.paused && !cover.up;
  let wasPaused = true;
  /** A flight that has just paused shows the pause screen from its start. */
  function sync(): void {
    if (controls.paused === wasPaused) return;
    wasPaused = controls.paused;
    if (wasPaused && menu.root === 'pause') menu.open('pause', performance.now());
    if (wasPaused && active && store) onPause(active, store, performance.now());
  }

  function run(command: Command): void {
    switch (command.type) {
      case 'resume': capture(); break;
      case 'pick': pick = { dest: command.dest, start: command.start }; remember(pick); break;
      case 'voyage': {
        // for now both start at the home orbit, as Free flight's default does (the chart and jumps come in T3-T6)
        const v = command.mode === 'new' ? newVoyage() : kept ?? newVoyage();
        if (command.mode === 'new' && store) eraseVoyage(store);
        active = v;
        charge = IDLE; doneUntil = 0; crushSeen = 0;
        voyageNote = null;
        game.title = false;
        menu.open('pause', performance.now());
        refresh();
        jump({ dest: 'home', start: 'orbit', once: true });
        if (store) onArrive(v, store, performance.now());
        capture();
        break;
      }
      case 'launch':
        active = null; charge = IDLE; // Free flight: nothing is saved
        game.title = false;
        menu.open('pause', performance.now());
        refresh();
        jump({ dest: command.dest, start: command.start, fight: command.fight, once: true });
        capture(); // within the key or click: flying as soon as the cover lifts
        break;
      case 'jump': jump({ dest: command.dest, start: command.start }); break;
      case 'course': game.setCourse(command.body); break;
      case 'engage': {
        // the chart has checked; check again against the Voyage as it stands, then charge (the jump itself is a stub, T5)
        if (!active || game.dog) break;
        const d = active.galaxy.dist(active.galaxy.st.current, command.system);
        if (chargeRefusal(WREN_DRIVE, active.fuel, d, command.reserve)) break;
        charge = startCharge(WREN_DRIVE, active.fuel, d, command.system, command.reserve);
        break;
      }

      case 'fight': act('fight'); break;
      case 'restart': act('restart'); break;
      case 'title':
        if (active && store) onLeave(active, store, performance.now());
        active = null; charge = IDLE;
        readSave();
        game.endFight();
        game.title = true;
        refused = false;
        menu.open('title', performance.now());
        refresh();
        break;
      case 'options':
        options = command.options;
        remember({ options });
        for (const c of CHOICES) address(c.field, null); // an address's own switch would undo the change on a reload
        game.setOptions(options);
        game.dog?.audio?.unlock();
        break;
      default: command satisfies never;
    }
    menu.invalidate();
  }

  const cellUnder = (e: MouseEvent) => cellAt(e.clientX, e.clientY, devicePixelRatio, renderer);
  const capture = bindInput({
    canvas, controls, buttons: true, act,
    note: {
      set textContent(text: string | null) {
        if (refused === !!text) return;
        refused = !!text;
        menu.invalidate();
      },
    },
    halt: () => game.halt(),
    clicked: () => game.dog?.audio?.unlock(),
    lost,
    panel: {
      key(e, locked) {
        sync();
        if (!menuUp() || lost()) return false;
        const { taken, command } = menu.key(e.code, e.repeat, e.ctrlKey || e.metaKey || e.altKey, locked, performance.now());
        if (command) run(command);
        return taken;
      },
      click(e) {
        sync();
        if (!menuUp()) return game.title; // under the first cover too, the title does not fly
        const { col, row } = cellUnder(e), { taken, command } = menu.click(col, row);
        if (command) run(command);
        return taken;
      },
    },
  });
  // closing the page leaves the Voyage
  addEventListener('pagehide', () => { if (active && store) onLeave(active, store, performance.now()); });
  canvas.addEventListener('mousemove', e => {
    if (!menuUp()) return;
    const { col, row } = cellUnder(e);
    menu.hover(col, row);
  });
  canvas.addEventListener('wheel', e => { if (menuUp() && e.deltaY) menu.wheel(e.deltaY < 0 ? -1 : 1); }, { passive: true });

  /** The place now flown is the one last chosen. */
  function rememberHere(): void {
    pick = { dest: destOf(game.flight.body), start: game.start };
    remember(pick);
  }

  // ---- the loop
  let switches = 0;
  let prevNow = 0, paused: boolean | null = null, retX = NaN, retY = NaN;
  let since = 0, frames = 0, busy = 0, worst = 0;
  let figures = 'fps --   processor --';
  refresh();

  function readout(now: number): void {
    if (frames > 0 && now - since >= READOUT_MS) {
      figures = `fps ${(frames * 1000 / (now - since)).toFixed(0)}   processor ${(busy / frames).toFixed(2)} ms (worst ${worst.toFixed(2)})`;
      since = now; frames = 0; busy = 0; worst = 0;
    }
    const st = renderer.stats, s = game.session.ship, status = game.status(), dog = game.dog;
    if (warn.textContent !== status.warning) warn.textContent = status.warning;
    const over = !dog ? driveLine() : !dog.alive ? 'B: fight again    F: back to free flight'
      : now < noMapUntil ? 'No system map or chart in a dogfight (F ends it)' : '';
    if (hint.textContent !== over) hint.textContent = over;
    const gpu = !renderer.hasTimer ? 'n/a' : st.gpuMs > 0 ? `${st.gpuMs.toFixed(2)} ms` : '--';
    if (dog) { info.textContent = dog.infoText(figures, `graphics ${gpu}`, controls.paused); return; }
    info.textContent =
      `${figures}   graphics ${gpu}\n` +
      `tiles ${st.tiles}   triangles ${st.tris}   pending builds ${st.pending}\n` +
      `altitude ${s.alt.toFixed(0)}   speed ${len(s.vel).toFixed(0)}   boost ${Math.max(0, s.boostE).toFixed(0)}\n` +
      `mode ${modeLabel(game.frame.stab)}   level ${s.level ? 'on' : 'off'}\n` +
      `cruise ${s.cruising ? 'ON' : 'off'}${controls.paused ? '   PAUSED' : ''}   P hides this\n` +
      `${DESTS[destOf(game.flight.body)].name}, ${startLabel(destOf(game.flight.body), game.start)}\n` +
      'Tab map   M chart   T target   F dogfight   Esc: menu' +
      (status.line ? '\n' + status.line : '') +
      (renderer.profile ? '\npasses ms: ' + renderer.passNames.map((n, i) => `${n} ${renderer.passMs[i].toFixed(2)}`).join('  ') : '');
  }

  /** The cells the figures cover at the bottom left (in a fight they are elsewhere, and there is no marker). */
  function keepClear(): void {
    const box = info.getBoundingClientRect(), shown = box.width > 0 && !game.dog;
    const corner = cellAt(box.right, box.top, devicePixelRatio, renderer);
    game.clear.cols = shown ? corner.col + 1 : 0;
    game.clear.rows = shown ? renderer.rows - corner.row : 0;
  }

  function tick(now: number): void {
    if (lost()) { game.halt(); return; } // the loop stops here for good: no hum may be left running
    const t0 = performance.now();
    const seconds = prevNow ? (now - prevNow) / 1000 : 0;
    prevNow = now;
    if (!since) since = now;
    fit();
    const to = cover.take(performance.now());
    if (to) {
      game.jump(to.dest, to.start);
      if (to.fight) { game.startFight(); game.dog?.audio?.unlock(); }
      if (!to.once) rememberHere();
      refresh();
    }
    sync();
    game.holding = cover.up;
    game.panel = menuUp() ? menu.picture(renderer.cols, renderer.rows) : null;
    game.tick(seconds);
    driveTick(seconds);
    // flown to another body: the address, the menu and the remembered choice follow (a fight has ended with it)
    if (game.flight.switches !== switches) {
      switches = game.flight.switches;
      rememberHere();
      refresh();
    }
    if (cover.lift(performance.now(), renderer.settled)) { fade.classList.remove('on'); document.title = 'ready'; }

    if (paused !== controls.paused) {
      paused = controls.paused;
      // paused, the menu is in the picture: nothing of the page may lie over it
      info.hidden = paused || !(game.dog ? infoOn.fight : infoOn.free);
      warn.hidden = hint.hidden = reticle.hidden = paused;
      centre.hidden = paused || !!game.dog;
      retX = NaN;
      nextReadout = 0;
    }
    const r = RETICLE_SCREEN * Math.min(innerWidth, innerHeight), x = controls.mx * r, y = -controls.my * r;
    if (x !== retX || y !== retY) {
      retX = x; retY = y;
      // in the fight the steering mark goes when centred; steering by aim, the ○ in the picture replaces it
      const dog = game.dog;
      reticle.hidden = paused || (!!dog && (!!dog.steer || (x === 0 && y === 0)));
      reticle.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    if (now >= nextReadout) { nextReadout = now + READOUT_MS; readout(now); keepClear(); }
    requestAnimationFrame(loop);
    const took = performance.now() - t0; // the whole callback
    frames++; busy += took; worst = Math.max(worst, took);
  }
  const loop = guardedFrame(tick, fail);
  requestAnimationFrame(loop);
}

/** The 3D view cannot start: says why, and the ways on. */
function fail(e: unknown): void {
  const reason = e instanceof Error ? e.message : String(e);
  element('info').textContent = `The prototype could not start: ${reason}`; // what the checks look for
  element('info').hidden = true;
  element('fade').classList.remove('on');
  element('nostartText').textContent = noStartText(reason);
  element('nostart').hidden = false;
}

try {
  play();
} catch (e) {
  fail(e);
  throw e;
}
