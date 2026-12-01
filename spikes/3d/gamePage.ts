/** The joined game's page (game.html?game=home|ringed|gas&start=...&fight=1, from the menu, play.html): the mouse and
 *  keys, the pause screen with its jumps and options, the cover over a jump, the readout and the loop. The rules are
 *  in game.ts. The title is 'ready' whenever the picture of the place is whole. */
import { type Action, Controls, modeLabel } from './controls';
import { DOG_INFO, writeDogHelp } from './dogFlying';
import { CHOICES, load, remember } from './gameOptions';
import { Cover, Game } from './game';
import {
  DESTS, DEST_IDS, type DestId, type Destination, START_LABELS, type StartId, makeDestination, parseDest,
} from './gameDest';
import { optionForm, reloadWhenRestored } from './gameForm';
import { bindInput } from './gameInput';
import { makeGameRenderer } from './gameRenderer';
import { len } from './math';
import { element, intParam, params, watchScreen } from './page';

const READOUT_MS = 250;
/** The reticle circle's radius on screen, as a share of the window's shorter side. */
const RETICLE_SCREEN = 0.25;

const FLIGHT_HELP = `Mouse   steer: move the + away from the centre and the ship
        turns that way; bring it back to fly straight
W / S   thrust / brake         A / D   roll left / right
Z / C   strafe left / right    R / G   strafe up / down
Shift   boost (while thrusting)
H       level horizon on / off (acts inside the atmosphere)
1 2 3   stability mode: dithered, plain, held (the start)
P       show / hide the figures

7 8 9   jump: home planet, ringed planet, gas giant
K       next start place here`;

const FREE_HELP = `${FLIGHT_HELP}
F       start a dogfight here
B       back to the start place
Y       cruise on / off: fast travel high above a planet or the
        moon, ends by itself near it`;

const FIGHT_HELP = `${FLIGHT_HELP}
F       end the dogfight
B       restart the fight, while flying: press twice within a
        second (once when destroyed)
Left mouse or Space (hold)   fire
T or middle click   next target       M   sound off / on
Ship follows your aim (steering option): move the ○ where the
nose should go.`;

interface Jump { dest: DestId; start?: StartId }

function play(): void {
  const canvas = element<HTMLCanvasElement>('c'), info = element<HTMLPreElement>('info'), warn = element('warn');
  const help = element('help'), note = element('note'), keys = element<HTMLPreElement>('keys'), hint = element('hint');
  const reticle = element('reticle'), centre = element('centre'), fade = element('fade'), where = element('where');
  reloadWhenRestored(window, () => location.reload()); // the address holds the place and the fight
  const saved = load(params);
  const first = parseDest(saved.dest);
  let built: Destination | undefined;
  const renderer = makeGameRenderer(canvas, {
    sync: params.get('sync') === '1', timers: intParam('timers', 6, 600, 6),
    meanwhile: () => { built = makeDestination(first); }, // the place's world, built while the shaders compile
  });
  renderer.debug = intParam('dbg', 0, 1, 0);
  renderer.profile = params.get('profile') === '1'; // graphics time per pass
  const { fit, lost } = watchScreen(canvas, renderer);
  fit();
  const controls = new Controls();
  const game = new Game(renderer, controls, saved.options, first, saved.start, params, built);
  if (params.get('fight') === '1') game.startFight();

  const cover = new Cover<Jump>();
  const show = (text: string): void => { fade.textContent = text; fade.classList.add('on'); document.title = 'jumping'; };
  cover.raise(performance.now());
  show(DESTS[game.dest.id].name);

  /** The figures are shown in free flight and hidden in a fight, until P says otherwise. */
  const infoOn = { free: true, fight: !DOG_INFO.startHidden };
  let nextReadout = 0;

  // ---- the pause screen
  const button = (parent: HTMLElement, text: string, press: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    b.addEventListener('click', () => { b.blur(); press(); }); // Space is the trigger, not the last button's
    parent.append(b);
    return b;
  };
  const actions = element('actions'), jumps = element('jumps'), places = element('places');
  const resume = element<HTMLButtonElement>('resume');
  const fightButton = button(actions, '', () => act('fight'));
  const restartButton = button(actions, 'Restart at this place (B)', () => act('restart'));
  button(actions, 'Main menu', () => location.assign('play.html'));
  const jumpButtons = DEST_IDS.map(id => button(jumps, `${DESTS[id].name} (${DESTS[id].key})`, () => jump({ dest: id })));

  /** Everything on the page that follows the destination, the start and the fight. */
  function refresh(): void {
    const fighting = !!game.dog, id = game.dest.id;
    where.textContent = `${DESTS[id].name}: ${fighting ? 'dogfight' : 'free flight'}, paused`;
    fightButton.textContent = fighting ? 'End the dogfight (F)' : 'Start a dogfight here (F)';
    restartButton.hidden = fighting; // paused, a fight cannot restart (dogFlying.ts act)
    jumpButtons.forEach((b, i) => b.classList.toggle('now', DEST_IDS[i] === id));
    places.replaceChildren('Start places here (K: next) ');
    for (const start of DESTS[id].starts) {
      button(places, START_LABELS[start], () => jump({ dest: id, start })).classList.toggle('now', start === game.start);
    }
    if (fighting) writeDogHelp(keys, FIGHT_HELP);
    else keys.textContent = FREE_HELP;
    info.hidden = !(fighting ? infoOn.fight : infoOn.free);
    // the shield and hull bars are bottom left
    info.style.left = fighting ? 'auto' : '6px'; info.style.right = fighting ? '6px' : 'auto';
    nextReadout = 0; retX = NaN; paused = null;
    address('game', id); address('start', game.start); address('fight', fighting ? '1' : null);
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
    show(`${DESTS[to.dest].name}\n${START_LABELS[start]}`);
  }

  function act(a: Action): void {
    if (cover.up && a !== 'readout') return; // one thing at a time
    const to = game.jumpFor(a);
    if (to) { jump(to); return; }
    if (a === 'readout') {
      const mode = game.dog ? 'fight' : 'free';
      infoOn[mode] = !infoOn[mode];
      info.hidden = !infoOn[mode];
    } else game.act(a, performance.now() / 1000);
    if (a === 'fight') {
      game.dog?.audio?.unlock(); // a key or a button: browsers allow sound
      refresh();
    }
    nextReadout = 0;
  }

  const capture = bindInput({
    canvas, note, controls, buttons: true, act,
    halt: () => game.halt(),
    clicked: () => game.dog?.audio?.unlock(),
    lost,
  });
  resume.addEventListener('click', () => { resume.blur(); capture(); });
  optionForm(element('options'), saved.options, options => {
    remember({ options });
    for (const c of CHOICES) address(c.field, null); // an address's own switch would undo the change on a reload
    game.setOptions(options);
    game.dog?.audio?.unlock();
  });

  // ---- the loop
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
    const over = dog && !dog.alive ? 'B: fight again    F: back to free flight' : '';
    if (hint.textContent !== over) hint.textContent = over;
    const gpu = !renderer.hasTimer ? 'n/a' : st.gpuMs > 0 ? `${st.gpuMs.toFixed(2)} ms` : '--';
    if (dog) { info.textContent = dog.infoText(figures, `graphics ${gpu}`, controls.paused); return; }
    info.textContent =
      `${figures}   graphics ${gpu}\n` +
      `tiles ${st.tiles}   triangles ${st.tris}   pending builds ${st.pending}\n` +
      `altitude ${s.alt.toFixed(0)}   speed ${len(s.vel).toFixed(0)}   boost ${Math.max(0, s.boostE).toFixed(0)}\n` +
      `mode ${modeLabel(game.frame.stab)}   level ${s.level ? 'on' : 'off'}\n` +
      `cruise ${s.cruising ? 'ON' : 'off'}${controls.paused ? '   PAUSED' : ''}   P hides this\n` +
      `${DESTS[game.dest.id].name}, ${START_LABELS[game.start]}   F dogfight   Esc: jumps` +
      (status.line ? '\n' + status.line : '') +
      (renderer.profile ? '\npasses ms: ' + renderer.passNames.map((n, i) => `${n} ${renderer.passMs[i].toFixed(2)}`).join('  ') : '');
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
      remember({ dest: game.dest.id, start: game.start });
      refresh();
    }
    game.holding = cover.up;
    game.tick(seconds);
    if (cover.lift(performance.now(), renderer.settled)) { fade.classList.remove('on'); document.title = 'ready'; }

    if (paused !== controls.paused) {
      paused = controls.paused;
      reticle.hidden = paused;
      centre.hidden = paused || !!game.dog;
      retX = NaN;
      nextReadout = 0;
    }
    help.hidden = !paused || cover.up; // a jump's message is not to be covered
    const r = RETICLE_SCREEN * Math.min(innerWidth, innerHeight), x = controls.mx * r, y = -controls.my * r;
    if (x !== retX || y !== retY) {
      retX = x; retY = y;
      // in the fight the steering mark goes when centred; steering by aim, the ○ in the picture replaces it
      const dog = game.dog;
      reticle.hidden = paused || (!!dog && (!!dog.steer || (x === 0 && y === 0)));
      reticle.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    if (now >= nextReadout) { nextReadout = now + READOUT_MS; readout(now); }
    requestAnimationFrame(tick);
    const took = performance.now() - t0; // the whole callback
    frames++; busy += took; worst = Math.max(worst, took);
  }
  requestAnimationFrame(tick);
}

try {
  play();
} catch (e) {
  element('info').textContent = `The prototype could not start: ${e instanceof Error ? e.message : e}`;
  throw e;
}
