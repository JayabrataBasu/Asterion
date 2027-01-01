/** The flight input without a browser: key map, mouse reticle, trigger, pause. The page feeds it events; the
 *  simulation reads one Input per step. */
import type { Input } from './flight';

/** Mouse travel (movementX/Y units) from the centre of the reticle circle to its rim. */
export const RETICLE_PX = 250;

/** A single mouse movement larger than this on either axis is ignored: with the mouse captured, browsers now and then
 *  report a jump that was never made, which would park the reticle on the rim. */
export const SPIKE_PX = 200;

/** The stability modes by their stab value (the URL parameter); the key stab + 1 selects each. */
export const MODE_NAMES = ['dithered', 'plain', 'held'] as const;
export function modeLabel(stab: number): string { return `${MODE_NAMES[stab]} (key ${stab + 1}, stab=${stab})`; }

/** Prototype keys, which act when pressed; they also work while paused. */
export type Action = 'level' | 'mode0' | 'mode1' | 'mode2' | 'restart' | 'readout' | 'target' | 'mute' | GameAction;
/** The joined game's own: start or end a dogfight, the next start place, and the system map. */
export type GameAction = 'fight' | 'place' | 'map' | 'chart' | 'codex' | 'cancel' | 'hud' | 'dock' | 'radarIn' | 'radarOut' | 'legend' | 'weapon' | 'missile' | 'help' | 'travel';

const ACTIONS = new Map<string, Action>([
  ['KeyH', 'level'], ['Digit1', 'mode0'], ['Digit2', 'mode1'], ['Digit3', 'mode2'], ['KeyB', 'restart'], ['KeyP', 'readout'],
]);
/** The dogfight's own: these, the fire key and the mouse buttons count only while `Controls.dogKeys` is set. */
const DOG_ACTIONS = new Map<string, Action>([['KeyT', 'target'], ['KeyM', 'mute']]);
/** The joined game's: these count only while `Controls.gameKeys` is set. */
const GAME_ACTIONS = new Map<string, Action>([
  ['KeyF', 'fight'], ['KeyK', 'place'], ['Tab', 'map'], ['KeyM', 'chart'], ['KeyN', 'codex'], ['KeyJ', 'cancel'], // M is the dogfight's sound first (DOG_ACTIONS), so in a fight only that
  ['KeyH', 'hud'], ['KeyL', 'level'], // H hides or shows the HUD; the level horizon, H elsewhere, is L here
  ['KeyT', 'target'], // in free flight the body headed for; in a fight, as the dogfight's, the next enemy
  ['KeyE', 'dock'], // at a station, near and slow (D rolls)
  ['BracketLeft', 'radarIn'], ['BracketRight', 'radarOut'], ['KeyU', 'weapon'], ['KeyO', 'missile'], // U cycles the primary weapon, O launches a missile (M6 I3)
  ['F1', 'help'], ['Slash', 'help'], // the help screen, from flight (P5)
  ['KeyI', 'travel'], // the travel autopilot to the target (P14a)
  ['KeyV', 'legend'], // the radar: range closer in, farther out; its legend line
]);
/** The trigger, held: the left mouse button or this key. */
const FIRE_KEY = 'Space', FIRE_BUTTON = 0, TARGET_BUTTON = 1;
/** The left mouse button's name in the held set (no KeyboardEvent.code is like it). */
const MOUSE_FIRE = 'Mouse0';
/** Keys the ship reads (by position on the keyboard, KeyboardEvent.code). Nothing is bound to Ctrl. */
const FLIGHT_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyZ', 'KeyC', 'KeyR', 'KeyG', 'ShiftLeft', 'ShiftRight', 'KeyY', 'KeyQ', 'KeyX']);

/** Whether the page keeps this key from the browser. `dogKeys`, `gameKeys`: as on `Controls`. */
export function isGameKey(code: string, dogKeys = false, gameKeys = false, gunKeys = false): boolean {
  return FLIGHT_KEYS.has(code) || ACTIONS.has(code) || ((dogKeys || gunKeys) && code === FIRE_KEY) || (dogKeys && DOG_ACTIONS.has(code)) ||
    (gameKeys && GAME_ACTIONS.has(code));
}

export class Controls {
  paused = true;
  /** Set by the dogfight scene. Off, its keys and the mouse buttons do nothing. */
  dogKeys = false;
  /** Set by the joined game's page. */
  gameKeys = false;
  /** Set by the joined game: Space and the left mouse button fire the ship's gun (Voyage and Free flight; M6 I1). The dogfight's
   *  own switch is `dogKeys`; the trigger is the same one. */
  gunKeys = false;
  /** The reticle, inside the unit circle: right and nose up are positive. */
  mx = 0; my = 0;
  private readonly held = new Set<string>();
  /** Cruise presses no step has taken yet. */
  private presses = 0;
  /** Mouse travel no one has taken yet, and the object it is handed out in. */
  private travelX = 0; private travelY = 0;
  private readonly taken = { x: 0, y: 0 };

  resume(): void { this.paused = false; }

  /** For lost mouse capture, window blur and a hidden tab: nothing stays held, and nothing is left to happen. */
  pause(): void {
    this.paused = true;
    this.held.clear();
    this.neutral();
  }

  /** Centres the reticle and forgets presses and mouse travel not yet taken. */
  neutral(): void { this.mx = 0; this.my = 0; this.stickX = 0; this.stickY = 0; this.presses = 0; this.travelX = 0; this.travelY = 0; }

  /** The fight is over: its keys stop counting and the trigger is let go. */
  endDog(): void {
    this.dogKeys = false;
    this.held.delete(MOUSE_FIRE); this.held.delete(FIRE_KEY);
  }

  /** `modified`: Ctrl, Alt or Meta is down, so the key belongs to the browser. Auto-repeat is ignored: a key counts
   *  from a press made while flying, so one held across a pause does nothing until pressed again. */
  keyDown(code: string, repeat = false, modified = false): Action | null {
    if (repeat || modified) return null;
    // the game's own keys first: H is the HUD's here, and level horizon's on the other pages
    const action = (this.gameKeys && (code === 'KeyH' || code === 'KeyL') ? GAME_ACTIONS.get(code) : undefined) ??
      ACTIONS.get(code) ?? (this.dogKeys ? DOG_ACTIONS.get(code) : undefined) ??
      (this.gameKeys ? GAME_ACTIONS.get(code) : undefined);
    if (action) return action;
    if (this.paused || !(FLIGHT_KEYS.has(code) || ((this.dogKeys || this.gunKeys) && code === FIRE_KEY))) return null;
    if (code === 'KeyY') this.presses++;
    else this.held.add(code);
    return null;
  }

  keyUp(code: string): void { this.held.delete(code); }

  /** A mouse button pressed (MouseEvent.button). As with keys, only a press made while flying counts, so the click
   *  that captures the mouse does not fire; `modified` as for keys. */
  mouseDown(button: number, modified = false): Action | null {
    if (!(this.dogKeys || this.gunKeys) || this.paused || modified) return null;
    if (button === FIRE_BUTTON) this.held.add(MOUSE_FIRE);
    return button === TARGET_BUTTON && this.dogKeys ? 'target' : null;
  }

  mouseUp(button: number): void { if (button === FIRE_BUTTON) this.held.delete(MOUSE_FIRE); }

  /** The trigger: held now. pause() releases it. */
  get fire(): boolean { return !this.paused && (this.held.has(MOUSE_FIRE) || this.held.has(FIRE_KEY)); }

  /** The scan key (Q), held. The page acts on it only in a Voyage; pause() releases it. */
  get scanning(): boolean { return !this.paused && this.held.has('KeyQ'); }

  /** The docking approach assist's key (X), held. The page acts on it only in a Voyage near a station; pause() releases it. */
  get approaching(): boolean { return !this.paused && this.held.has('KeyX'); }

  /** The touch stick or the phone's tilt (P12): the reticle set directly (right and up positive, inside the unit circle),
   *  the way the mouse's travel would have put it. Only while flying. */
  touchStick(x: number, y: number): void {
    if (this.paused || !Number.isFinite(x) || !Number.isFinite(y)) return;
    this.mx = x; this.my = y; this.stickX = x; this.stickY = y;
  }
  /** The touch stick's last value (P12b): what `?steer=aim` turns into aim travel (the aim moves at a rate, the reticle is not used there). */
  stickX = 0; stickY = 0;

  /** Mouse movement, screen axes (down is positive y). */
  mouseMove(dx: number, dy: number): void {
    if (this.paused || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (Math.abs(dx) > SPIKE_PX || Math.abs(dy) > SPIKE_PX) return;
    this.travelX += dx; this.travelY -= dy;
    const x = this.mx + dx / RETICLE_PX, y = this.my - dy / RETICLE_PX;
    const over = Math.max(1, Math.hypot(x, y));
    this.mx = x / over; this.my = y / over;
  }

  /** The mouse travel since the last take, in movementX/Y units, right and up positive, not held to the reticle's
   *  circle. The returned object is reused by the next take. */
  takeMotion(): { x: number; y: number } {
    this.taken.x = this.travelX; this.taken.y = this.travelY;
    this.travelX = 0; this.travelY = 0;
    return this.taken;
  }

  /** Writes the input of one simulation step into `out`, using up one cruise press if there is one. */
  read(out: Input): void {
    const k = this.held;
    out.mx = this.mx; out.my = this.my;
    out.thrust = k.has('KeyW'); out.brake = k.has('KeyS');
    out.roll = this.axis('KeyD', 'KeyA');
    out.strafeX = this.axis('KeyC', 'KeyZ'); out.strafeY = this.axis('KeyR', 'KeyG');
    out.boost = k.has('ShiftLeft') || k.has('ShiftRight');
    out.cruise = this.presses > 0;
    if (out.cruise) this.presses--;
  }

  private axis(plus: string, minus: string): number { return (this.held.has(plus) ? 1 : 0) - (this.held.has(minus) ? 1 : 0); }
}
