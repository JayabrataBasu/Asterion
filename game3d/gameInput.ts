/** The mouse, the keys and everything that pauses, bound to a flight page (flying.ts, gamePage.ts). The rules are in
 *  controls.ts; this only passes the page's events on. */
import { type Action, type Controls, isGameKey } from './controls';
import { touch } from './mobile';

const REFUSED = 'The browser did not capture the mouse. Click again.\n(Just after Esc it refuses for about a second.)';

export interface InputHost {
  canvas: HTMLCanvasElement; note: { textContent: string | null }; controls: Controls;
  /** A menu drawn in the picture (gamePage.ts), which gets canvas clicks and keys first: what it takes (true) does
   *  not reach the game. `locked`: the mouse was captured when the key went down. */
  panel?: { key(e: KeyboardEvent, locked: boolean): boolean; click(e: MouseEvent): boolean };
  /** Whether the mouse buttons are listened to (the fight's trigger and target button). */
  buttons: boolean;
  act(action: Action): void;
  /** Any key pressed (not a repeat), before the keys take their effect. */
  keyed?(code: string): void;
  /** Esc, blur or a hidden tab: pause and be silent. */
  halt(): void;
  /** A click to fly, before the mouse is asked for: browsers allow sound from here on. */
  clicked(): void;
  lost(): boolean;
}

/** Binds the events. The result asks for the mouse, as a click on the canvas does. */
export function bindInput(host: InputHost): () => void {
  const { canvas, note, controls } = host;
  const leave = (): void => {
    host.halt(); // silent now: a hidden tab draws no more frames that would do it
    if (document.pointerLockElement) document.exitPointerLock();
  };
  const refused = (): void => { note.textContent = REFUSED; };
  const capture = (): void => {
    if (document.pointerLockElement === canvas || host.lost()) return;
    note.textContent = '';
    host.clicked();
    if (touch.on) { controls.resume(); return; }   // a finger has no pointer to capture: the flight simply goes on
    // a promise in current browsers, nothing in some older ones
    (canvas.requestPointerLock() as Promise<void> | undefined)?.catch(refused);
  };
  canvas.addEventListener('click', e => { if (!host.panel?.click(e as MouseEvent)) capture(); });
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
  if (host.buttons) {
    // the trigger and the target button: only presses made while the mouse is captured count (controls.ts)
    document.addEventListener('mousedown', e => {
      if (e.button === 1 && controls.dogKeys) e.preventDefault(); // no autoscroll
      if (document.pointerLockElement !== canvas) return;
      const action = controls.mouseDown(e.button, e.ctrlKey || e.metaKey || e.altKey);
      if (action) host.act(action);
    });
    document.addEventListener('mouseup', e => controls.mouseUp(e.button));
    // a release the page never heard of (it happened outside, or during a stall)
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement === canvas && (e.buttons & 1) === 0) controls.mouseUp(0);
    });
  }
  addEventListener('keydown', e => {
    const locked = !!document.pointerLockElement;
    if (!e.repeat) host.keyed?.(e.code);
    if (e.code === 'Escape') leave(); // paused first: the menu is then what the key is for
    if (host.panel?.key(e, locked)) { e.preventDefault(); return; }
    if (e.code === 'Escape') return;
    const modified = e.ctrlKey || e.metaKey || e.altKey;
    if (!modified && isGameKey(e.code, controls.dogKeys, controls.gameKeys, controls.gunKeys)) e.preventDefault();
    const action = controls.keyDown(e.code, e.repeat, modified);
    if (action) host.act(action);
  });
  addEventListener('keyup', e => controls.keyUp(e.code));
  return capture;
}
