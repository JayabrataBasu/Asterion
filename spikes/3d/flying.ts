/** Free flight in the browser: mouse capture, keys, the loop, reticle, pause screen and readout. The rules are in
 *  controls.ts, session.ts and camera.ts. The title becomes 'ready' once the first tiles are all drawn. In
 *  ?scene=dogfight the fight (dogFlying.ts) plugs into the session's steps and each frame, and only there do the
 *  mouse buttons, the fight's keys, help and legend exist. ?start=orbit|chain|valley|coast starts the default
 *  planet's flight at one of its places (session.ts placeStart). */
import { ChaseCamera } from './camera';
import { sceneLine } from './combat';
import { type Action, Controls, isGameKey, modeLabel } from './controls';
import { DOG_INFO, makeDogFlight, writeDogHelp } from './dogFlying';
import { easeFlare, newFlare, newSwish, resetSwish, stepSwish } from './flare';
import { len } from './math';
import { type Page, element, params, stabParam } from './page';
import type { Frame3 } from './render';
import { FlightSession, parseStart, placeStart } from './session';
import { sceneStatus } from './status';

const READOUT_MS = 250;
/** The reticle circle's radius on screen, as a share of the window's shorter side. */
const RETICLE_SCREEN = 0.25;
const REFUSED = 'The browser did not capture the mouse. Click again.\n(Just after Esc it refuses for about a second.)';

export function fly(page: Page): void {
  const { canvas, renderer, planet, info, combat, field, scene } = page;
  const world = scene.world, warn = element('warn');
  const help = element('help'), note = element('note'), reticle = element('reticle'), centre = element('centre');
  const focus = scene.focus;
  renderer.rockDir = focus;
  const controls = new Controls();
  const dog = makeDogFlight(params, planet, controls, focus);
  // ?start=orbit|chain|valley|coast (the start menu's "Fly the planet"): only over the default planet's own scene
  const where = !dog && !planet.kind && !scene.start ? parseStart(params.get('start')) : null;
  const session = new FlightSession(planet, focus, dog
    ? { start: s => dog.start(s), beforeStep: (s, i) => dog.beforeStep(s, i), afterStep: (s, i, dt) => dog.afterStep(s, i, dt) }
    : { near: scene.near, start: where ? s => placeStart(s, planet, where) : scene.start?.bind(scene) });
  const camera = dog ? new ChaseCamera(dog.camOffset, dog.camLag) : new ChaseCamera();
  const moon = scene.near?.moon?.body, ring = scene.near?.ring;
  camera.snap(session.pos, session.q, planet, moon, ring);
  // here the swarm keeps its bearing, so that turning moves it across the screen (the reports and the still view
  // let it follow the nose)
  const holdSwarm = (): void => field?.fixHeading(session.pos, session.q, planet);
  holdSwarm();
  const flare = newFlare(), swish = newSwish();
  const ship = { pos: session.pos, q: session.q, flare, swish };
  const frame: Frame3 = {
    camPos: camera.pos, camQ: camera.q, ship, planet, time: session.time, stab: stabParam(),
    swarm: field?.swarm,
  };
  if (dog) {
    writeDogHelp(help.querySelector('pre')!);
    info.style.left = 'auto'; info.style.right = '6px'; // the shield and hull bars are bottom left
    info.hidden = DOG_INFO.startHidden; // it would cover the lower-right off-screen arrows
  }

  // ---- the mouse, the keys, and everything that pauses
  const leave = (): void => {
    if (dog) dog.halt(); else controls.pause(); // silent now: a hidden tab draws no more frames that would do it
    if (document.pointerLockElement) document.exitPointerLock();
  };
  const refused = (): void => { note.textContent = REFUSED; };
  canvas.addEventListener('click', () => {
    if (document.pointerLockElement === canvas || page.lost()) return;
    note.textContent = '';
    dog?.audio?.unlock(); // the first fly click: browsers allow sound from here on
    // a promise in current browsers, nothing in some older ones
    (canvas.requestPointerLock() as Promise<void> | undefined)?.catch(refused);
  });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) { note.textContent = ''; controls.resume(); }
    else controls.pause();
  });
  document.addEventListener('pointerlockerror', refused);
  addEventListener('blur', leave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
  document.addEventListener('mousemove', e => {
    if (document.pointerLockElement === canvas) controls.mouseMove(e.movementX, e.movementY);
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  if (dog) {
    // the trigger and the target button: only presses made while the mouse is captured count (controls.ts)
    document.addEventListener('mousedown', e => {
      if (e.button === 1) e.preventDefault(); // no autoscroll
      if (document.pointerLockElement !== canvas) return;
      const action = controls.mouseDown(e.button, e.ctrlKey || e.metaKey || e.altKey);
      if (action) act(action);
    });
    document.addEventListener('mouseup', e => controls.mouseUp(e.button));
    // a release the page never heard of (it happened outside, or during a stall)
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement === canvas && (e.buttons & 1) === 0) controls.mouseUp(0);
    });
  }

  const act = (a: Action): void => {
    switch (a) {
      case 'level': session.ship.level = !session.ship.level; break;
      case 'readout': info.hidden = !info.hidden; break;
      case 'restart':
        if (dog) { if (dog.act(a, session.ship, performance.now() / 1000)) session.moved(); else break; }
        else session.restart(controls);
        camera.snap(session.pos, session.q, planet, moon, ring);
        holdSwarm();
        resetSwish(swish);
        renderer.resetHistory();
        break;
      case 'mode0': frame.stab = 0; break;
      case 'mode1': frame.stab = 1; break;
      case 'mode2': frame.stab = 2; break;
      case 'target': dog?.act(a, session.ship, performance.now() / 1000); break;
      case 'mute': dog?.audio?.mute(); break;
      default: a satisfies never;
    }
    nextReadout = 0;
  };
  addEventListener('keydown', e => {
    if (e.code === 'Escape') { leave(); return; }
    const modified = e.ctrlKey || e.metaKey || e.altKey;
    if (!modified && isGameKey(e.code, controls.dogKeys)) e.preventDefault();
    const action = controls.keyDown(e.code, e.repeat, modified);
    if (action) act(action);
  });
  addEventListener('keyup', e => controls.keyUp(e.code));

  // ---- the loop
  let prevNow = 0, drawnTime = session.time, ready = false;
  let paused: boolean | null = null, retX = NaN, retY = NaN;
  let nextReadout = 0, since = 0, frames = 0, busy = 0, worst = 0;
  let figures = 'fps --   processor --';

  function readout(now: number): void {
    if (frames > 0 && now - since >= READOUT_MS) {
      figures = `fps ${(frames * 1000 / (now - since)).toFixed(0)}   processor ${(busy / frames).toFixed(2)} ms (worst ${worst.toFixed(2)})`;
      since = now; frames = 0; busy = 0; worst = 0;
    }
    const st = renderer.stats, s = session.ship;
    const status = sceneStatus(world, s, session.time);
    if (warn.textContent !== status.warning) warn.textContent = status.warning;
    const gpu = !renderer.hasTimer ? 'n/a' : st.gpuMs > 0 ? `${st.gpuMs.toFixed(2)} ms` : '--';
    if (dog) { info.textContent = dog.infoText(figures, `graphics ${gpu}`, controls.paused); return; }
    info.textContent =
      `${figures}   graphics ${gpu}\n` +
      `tiles ${st.tiles}   triangles ${st.tris}   pending builds ${st.pending}\n` +
      `altitude ${s.alt.toFixed(0)}   speed ${len(s.vel).toFixed(0)}   boost ${Math.max(0, s.boostE).toFixed(0)}\n` +
      `mode ${modeLabel(frame.stab)}   level ${s.level ? 'on' : 'off'}\n` +
      `cruise ${s.cruising ? 'ON' : 'off'}${controls.paused ? '   PAUSED' : ''}   P hides this` +
      (combat ? '\n' + sceneLine(combat) : '') +
      (status.line ? '\n' + status.line : '') +
      (renderer.profile ? '\npasses ms: ' + renderer.passNames.map((n, i) => `${n} ${renderer.passMs[i].toFixed(2)}`).join('  ') : '');
  }

  function tick(now: number): void {
    if (page.lost()) { dog?.halt(); return; } // the loop stops here for good: no hum may be left running
    const t0 = performance.now();
    const seconds = prevNow ? (now - prevNow) / 1000 : 0;
    prevNow = now;
    if (!since) since = now;
    page.fit();
    session.advance(seconds, controls);
    camera.update(session.pos, session.q, planet, session.time - drawnTime, moon, ring);
    easeFlare(flare, session.ship.burn, session.time - drawnTime);
    stepSwish(swish, session.q, session.time - drawnTime);
    drawnTime = frame.time = session.time;
    field?.update(session.time, session.pos, session.q, planet);
    if (dog) {
      // after the fit and the camera: the cells are painted for this frame's grid and view
      dog.frame(frame, session.ship, session.alpha, camera.pos, camera.q, renderer.cols, renderer.rows);
      frame.ship = dog.alive ? ship : null;
      dog.sound(seconds);
    }
    renderer.render(frame);
    if (!ready && renderer.settled) { ready = true; document.title = 'ready'; }

    if (paused !== controls.paused) {
      paused = controls.paused;
      help.hidden = !paused; reticle.hidden = centre.hidden = paused;
      if (dog) { centre.hidden = true; retX = NaN; } // and the reticle below
      nextReadout = 0;
    }
    const r = RETICLE_SCREEN * Math.min(innerWidth, innerHeight), x = controls.mx * r, y = -controls.my * r;
    if (x !== retX || y !== retY) {
      retX = x; retY = y;
      // in the fight the steering mark goes when centred; with ?steer=aim the ○ in the picture replaces it
      if (dog) reticle.hidden = paused || !!dog.steer || (x === 0 && y === 0);
      reticle.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    if (now >= nextReadout) { nextReadout = now + READOUT_MS; readout(now); }
    requestAnimationFrame(tick);
    const took = performance.now() - t0; // the whole callback
    frames++; busy += took; worst = Math.max(worst, took);
  }
  requestAnimationFrame(tick);
}
