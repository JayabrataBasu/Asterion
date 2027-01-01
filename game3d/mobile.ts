/** P12 mobile: the phone profile, pure rules (no DOM): whether to switch touch on, what the preferences are, the virtual
 *  stick's maths, which buttons show when, where they go on a screen, and what the one menu button holds. The DOM
 *  that draws them is touchUi.ts; the sensor maths is gyro.ts. Nothing here runs unless `touch.on`. */

/** P13b: 'full' is the desktop's picture at the device's own pixel ratio (the default); 'auto' is full until the frames are clearly slow
 *  (see FrameGuard), then balanced, said on screen; 'balanced' and 'low' are the player's own choice of less. */
export type Quality = 'full' | 'auto' | 'balanced' | 'low';
export const QUALITIES: readonly Quality[] = ['full', 'auto', 'balanced', 'low'];
/** The most device pixels per CSS pixel the picture is made with, by quality: 3 only guards against absurd ratios (a phone's 3x is 9x the pixels of 1x). */
export const QUALITY_DPR: Readonly<Record<Quality, number>> = { full: 3, auto: 3, balanced: 1.5, low: 1 };
export type TextSize = 'small' | 'normal' | 'large';
export const TEXT_SIZES: readonly TextSize[] = ['small', 'normal', 'large'];
/** The interface's cell as a multiple of the scene's cell: in flight, and on a screen (map, chart, trade...) where rows are tapped. */
export const TEXT_K: Readonly<Record<TextSize, { flight: number; screen: number }>> = {
  small: { flight: 0.72, screen: 1 }, normal: { flight: 1, screen: 1.25 }, large: { flight: 1.25, screen: 1.5 },
};
export type Steer = 'tilt' | 'stick';

export interface TouchPrefs {
  /** The thumbs swapped: the stick on the right, the buttons on the left. */
  left: boolean;
  /** Hold the gun's trigger down all the time while the fire button is latched (a tap on the small lock beside FIRE). */
  autoFire: boolean;
  /** The lighter HUD: four bars, speed and the gun; the rest from the menu. */
  compact: boolean;
  quality: Quality;
  /** The size of the phone's text (HUD, flight lines, screens): Small by default. */
  text: TextSize;
  /** 'tilt': the phone steers (and the stick is hidden); 'stick': the left thumb steers. */
  steer: Steer;
  /** Tilt sensitivity, 0.5 to 2 (1: full deflection at 25 degrees from neutral). */
  sens: number;
  invertY: boolean;
  /** Thrust held for you (the brake lets go of it). */
  autoThrust: boolean;
  /** The sensor prompt was shown (and answered, either way). */
  asked: boolean;
  /** Sensor access was refused or never came: the stick is used and the prompt is not shown again. */
  noSensor: boolean;
}
export const DEFAULT_PREFS: Readonly<TouchPrefs> = Object.freeze({
  left: false, autoFire: false, compact: true, quality: 'full', text: 'small', steer: 'tilt', sens: 1, invertY: false, autoThrust: true, asked: false, noSensor: false,
});
export const PREFS_KEY = 'asterion3d.touch';

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
/** Stored or typed preferences as a whole TouchPrefs: anything unreadable is the default. */
export function parsePrefs(raw: unknown): TouchPrefs {
  const o = (typeof raw === 'string' ? safeJson(raw) : raw) as Partial<Record<keyof TouchPrefs, unknown>> | null;
  const d = DEFAULT_PREFS, b = (v: unknown, f: boolean): boolean => (typeof v === 'boolean' ? v : f);
  if (!o || typeof o !== 'object') return { ...d };
  return {
    left: b(o.left, d.left), autoFire: b(o.autoFire, d.autoFire), compact: b(o.compact, d.compact),
    quality: o.quality === 'high' ? 'full' : QUALITIES.includes(o.quality as Quality) ? (o.quality as Quality) : d.quality,
    text: TEXT_SIZES.includes(o.text as TextSize) ? (o.text as TextSize) : d.text,
    steer: o.steer === 'stick' || o.steer === 'tilt' ? o.steer : d.steer,
    sens: typeof o.sens === 'number' && Number.isFinite(o.sens) ? clamp(o.sens, 0.5, 2) : d.sens,
    invertY: b(o.invertY, d.invertY), autoThrust: b(o.autoThrust, d.autoThrust), asked: b(o.asked, d.asked), noSensor: b(o.noSensor, d.noSensor),
  };
}
function safeJson(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }

/** The page's touch state. `on` is false on a desktop, and then nothing of the phone profile runs. */
export const touch = {
  on: false,
  prefs: { ...DEFAULT_PREFS } as TouchPrefs,
  /** 'auto' graphics has seen slow frames and runs as balanced (FrameGuard). */
  dropped: false,
};
/** The quality in force: the chosen one, or what 'auto' has settled on. */
export const quality = (): Quality => (touch.prefs.quality === 'auto' ? (touch.dropped ? 'balanced' : 'full') : touch.prefs.quality);

/** Whether the phone profile is on: `?touch=1` or `?touch=0` decide; else a coarse primary pointer (a finger) or touch
 *  points and no fine pointer. A laptop with a touch screen has a fine pointer first: not touch. */
export function detectTouch(search: string, coarse: boolean, fine: boolean, points: number): boolean {
  const v = new URLSearchParams(search).get('touch');
  if (v === '1' || v === 'true' || v === 'on') return true;
  if (v === '0' || v === 'false' || v === 'off') return false;
  return coarse && !fine && points > 0;
}

/** The device pixel ratio the picture is made with: untouched off a phone, capped by the quality on one. */
export function viewDpr(raw: number, on: boolean, q: Quality): number {
  return on ? Math.min(raw > 0 ? raw : 1, QUALITY_DPR[q]) : raw;
}

/** The render settings a quality sets on a phone (src/core/config.ts names; the cell size is left alone): fewer effects, lower. */
export function qualitySettings(q: Quality): Readonly<{ bloom: number; bloomLevels: number; chroma: number; scan: number; grain: number }> {
  return q === 'low' ? { bloom: 0, bloomLevels: 3, chroma: 0, scan: 0, grain: 0 }
    : q === 'balanced' ? { bloom: 0.7, bloomLevels: 4, chroma: 0.004, scan: 0.04, grain: 0.02 }
      : { ...FULL_FX };   // full and auto-at-full: exactly the desktop's (src/core/config.ts defaults)
}
/** The desktop's effect settings (the defaults of src/core/config.ts), so 'full' puts them back after a lower choice. */
export const FULL_FX = { bloom: 1, bloomLevels: 5, chroma: 0.005, scan: 0.07, grain: 0.025 };

/** 'auto' graphics' guard: the median frame time of the last few seconds of flight. Pure, made once; the ring is reused. */
export const GUARD_MS = 25, GUARD_WINDOW = 180, GUARD_MIN = 120;
export class FrameGuard {
  private readonly ring = new Float32Array(GUARD_WINDOW); private readonly scratch = new Float32Array(GUARD_WINDOW);
  private n = 0; private at = 0; private since = 0;
  /** A frame took `ms`; true once when the median of a full window is above GUARD_MS. Gaps over 250 ms (a hidden tab, a pause, shaders) are not counted. */
  push(ms: number): boolean {
    if (!(ms > 0) || ms > 250) return false;
    this.ring[this.at] = ms; this.at = (this.at + 1) % GUARD_WINDOW; if (this.n < GUARD_WINDOW) this.n++;
    if (this.n < GUARD_MIN || ++this.since < 60) return false;
    this.since = 0;
    return this.median() > GUARD_MS;
  }
  median(): number {
    const s = this.scratch.subarray(0, this.n); s.set(this.ring.subarray(0, this.n)); s.sort();
    return s[this.n >> 1];
  }
  reset(): void { this.n = 0; this.at = 0; this.since = 0; }
}

// ------------------------------------------------------------------ the virtual stick

/** The stick's reach in CSS pixels (a thumb's travel) and the share of it that does nothing. */
export const STICK_RADIUS = 64, STICK_DEAD = 0.12;
/** A drag (dx right, dy down, CSS px) as the reticle: right and up positive, inside the unit circle, the dead zone
 *  removed and the rest stretched to fill (so the first push past it is small, the rim is full). */
export function stickVector(dx: number, dy: number, radius = STICK_RADIUS, dead = STICK_DEAD, out = { x: 0, y: 0 }): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || !Number.isFinite(len)) { out.x = 0; out.y = 0; return out; }
  const r = Math.min(1, len / radius);
  const k = r <= dead ? 0 : (r - dead) / (1 - dead);
  out.x = (dx / len) * k + 0; out.y = (-dy / len) * k + 0;
  return out;
}

// ------------------------------------------------------------------ the buttons

export type ButtonId = 'fire' | 'missile' | 'boost' | 'brake' | 'rollL' | 'rollR' | 'target' | 'cruise' | 'dock' | 'fight' | 'restart' | 'jumpStop' | 'travel'
  | 'menu' | 'more' | 'recenter' | 'weapon' | 'scan' | 'approach' | 'level' | 'strafeL' | 'strafeR' | 'strafeU' | 'strafeD' | 'radarIn' | 'radarOut' | 'legend' | 'hud' | 'throttle';

export interface ButtonDef {
  id: ButtonId; label: string; /** What it sends: a KeyboardEvent.code, as the keyboard would. */ code: string;
  /** 'hold': down while touched; 'tap': one press. */ kind: 'hold' | 'tap'; /** Diameter in CSS px. */ size: number;
}
const B = (id: ButtonId, label: string, code: string, kind: 'hold' | 'tap', size: number): ButtonDef => ({ id, label, code, kind, size });
export const BUTTONS: Readonly<Record<ButtonId, ButtonDef>> = Object.freeze({
  fire: B('fire', 'FIRE', 'Space', 'hold', 92), missile: B('missile', 'MSL', 'KeyO', 'tap', 56), boost: B('boost', 'BOOST', 'ShiftLeft', 'hold', 56),
  brake: B('brake', 'BRAKE', 'KeyS', 'hold', 56), rollL: B('rollL', '\u21BA', 'KeyA', 'hold', 52), rollR: B('rollR', '\u21BB', 'KeyD', 'hold', 52),
  target: B('target', 'TGT', 'KeyT', 'tap', 50), cruise: B('cruise', 'CRUISE', 'KeyY', 'tap', 50), dock: B('dock', 'DOCK', 'KeyE', 'tap', 60),
  fight: B('fight', 'FIGHT', 'KeyF', 'tap', 50), restart: B('restart', 'AGAIN', 'KeyB', 'tap', 50), jumpStop: B('jumpStop', 'STOP JUMP', 'KeyJ', 'tap', 50),
  menu: B('menu', '\u2261', 'Escape', 'tap', 48), more: B('more', '\u22EF', '', 'tap', 44), recenter: B('recenter', '\u2316', '', 'tap', 44),
  weapon: B('weapon', 'GUN', 'KeyU', 'tap', 48), scan: B('scan', 'SCAN', 'KeyQ', 'hold', 48), approach: B('approach', 'AUTO', 'KeyX', 'hold', 48), travel: B('travel', 'GO TO', 'KeyI', 'tap', 50),
  level: B('level', 'LEVEL', 'KeyL', 'tap', 48), strafeL: B('strafeL', '\u25C0', 'KeyZ', 'hold', 46), strafeR: B('strafeR', '\u25B6', 'KeyC', 'hold', 46),
  strafeU: B('strafeU', '\u25B2', 'KeyR', 'hold', 46), strafeD: B('strafeD', '\u25BC', 'KeyG', 'hold', 46),
  radarIn: B('radarIn', 'R-', 'BracketLeft', 'tap', 44), radarOut: B('radarOut', 'R+', 'BracketRight', 'tap', 44),
  legend: B('legend', 'KEY', 'KeyV', 'tap', 44), hud: B('hud', 'HUD', 'KeyH', 'tap', 44), throttle: B('throttle', 'GO', 'KeyW', 'hold', 56),
});

/** What the page tells the overlay each frame (made once, written in place). */
export interface TouchState {
  /** 'flight': the ship is flown; 'screen': a menu or map is up; 'none': the title's cover, a jump, the death throes. */
  view: 'flight' | 'screen' | 'none';
  /** The menu's screen when `view` is 'screen' ('map', 'chart', 'pause', 'naming'...). */
  screen: string;
  typing: boolean;
  fight: boolean; sortie: boolean; voyage: boolean;
  canDock: boolean; charging: boolean; hasMissiles: boolean;
  /** A station is near enough for the auto-approach (the approach panel is up). */
  approach: boolean;
  /** Tilt steering is live (the sensor works and the preference is tilt): the stick is hidden. */
  tilt: boolean;
  /** A target is set that the travel autopilot can fly to (or it is flying: the button says STOP). */
  travel: boolean; travelOn: boolean;
  /** The extra pad is open. */
  more: boolean;
  /** A weapon select is worth showing (more than one gun). */
  guns: boolean;
}
export function newTouchState(): TouchState {
  return { view: 'none', screen: '', typing: false, fight: false, sortie: false, voyage: false, canDock: false, charging: false, hasMissiles: false, approach: false, tilt: false, travel: false, travelOn: false, more: false, guns: true };
}

/** The flight buttons shown now, by rule: the contextual ones appear only when they can be used. Never allocates beyond
 *  the returned list (made when the state changes, not each frame). */
export function visibleButtons(s: Readonly<TouchState>): ButtonId[] {
  if (s.view !== 'flight') return [];
  const out: ButtonId[] = ['fire', 'boost', 'brake', 'target', 'menu', 'more'];
  if (s.hasMissiles) out.push('missile');
  if (!s.fight) out.push('cruise');
  out.push('rollL', 'rollR');
  if (s.tilt) out.push('recenter');
  if (s.canDock && !s.fight && !s.sortie) out.push('dock');
  if (s.charging && s.voyage && !s.fight) out.push('jumpStop');
  if (s.approach && s.voyage && !s.fight && !s.sortie && !s.more) out.push('approach');
  if (s.travel && !s.fight && !s.sortie) out.push('travel');
  if (!s.sortie) out.push('fight');
  if (s.fight) out.push('restart');
  if (s.more) {
    out.push('strafeL', 'strafeR', 'strafeU', 'strafeD', 'level', 'hud', 'radarIn', 'radarOut', 'legend');
    if (s.guns) out.push('weapon');
    if (s.voyage && !s.fight) out.push('scan');
    if (s.voyage && !s.fight && !s.sortie) out.push('approach');
  }
  return out;
}

/** One entry of the menu button's drawer. `code`: the key it presses; `act`: what the page does instead. */
export interface DrawerItem { id: string; label: string; code?: string; act?: 'fullscreen' | 'touchSettings' | 'recenter' | 'hud' | 'quit' }
/** The drawer: every screen the keyboard reaches, as one list. */
export function drawerItems(s: Readonly<Pick<TouchState, 'fight' | 'sortie' | 'voyage' | 'tilt'>>): DrawerItem[] {
  const out: DrawerItem[] = [{ id: 'pause', label: 'PAUSE / OPTIONS', code: 'Escape' }];
  if (!s.fight) out.push({ id: 'map', label: 'SYSTEM MAP', code: 'Tab' });
  if (!s.fight && !s.sortie) out.push({ id: 'travel', label: 'TRAVEL TO TARGET / STOP', code: 'KeyI' });
  if (!s.fight && !s.sortie) { out.push({ id: 'chart', label: 'GALAXY CHART', code: 'KeyM' }, { id: 'codex', label: 'CODEX', code: 'KeyN' }); }
  out.push({ id: 'help', label: 'HELP', code: 'F1' });
  out.push({ id: 'touch', label: 'TOUCH SETTINGS', act: 'touchSettings' });
  if (s.tilt) out.push({ id: 'recenter', label: 'RECENTRE TILT', act: 'recenter' });
  out.push({ id: 'hud', label: 'HIDE / SHOW HUD', act: 'hud' });
  out.push({ id: 'full', label: 'FULLSCREEN', act: 'fullscreen' });
  return out;
}

/** What the BACK button presses on a screen: the key that closes it as the keyboard's would (a map, chart or codex opened from flight
 *  then flies on; Esc would leave it at the pause screen), Esc for the rest. */
export function backKey(screen: string): string {
  return screen === 'map' ? 'Tab' : screen === 'chart' || screen === 'nochart' ? 'KeyM' : screen === 'codex' || screen === 'nocodex' ? 'KeyN' : 'Escape';
}

/** The keys a screen offers as buttons while it is up (Esc and Enter are always there): [label, code, optional char]. */
export function screenKeys(screen: string, typing: boolean): readonly (readonly [string, string])[] {
  if (typing) return [];
  switch (screen) {
    case 'map': return [['+', 'Equal'], ['\u2212', 'Minus'], ['\u25C0', 'KeyJ'], ['\u25B6', 'KeyL'], ['\u25B2', 'KeyI'], ['\u25BC', 'KeyK'], ['CENTRE', 'KeyC'], ['ALL', 'Digit0']];
    case 'chart': return [['PREV', 'KeyP'], ['NEXT', 'KeyN'], ['ROUTE', 'KeyR'], ['GO', 'KeyG'], ['ALL', 'Digit1'], ['NEAR', 'Digit2'], ['HOME', 'Home']];
    default: return [];
  }
}

// ------------------------------------------------------------------ where things go

export interface Rect { x: number; y: number; w: number; h: number }
export interface Insets { l: number; t: number; r: number; b: number }
/** Clear of the screen's edge: an Android edge swipe is the system's back gesture, so a button there is a mis-tap. */
const MARGIN_PX = 22;
/** The on-screen keypad's height (CSS px, with its gaps): a typed name's panel keeps above it. */
export const KEYPAD_CSS_PX = 168;

/** The thumb zones for a screen of w x h CSS px inside its safe insets (the canvas is already inside them, so these
 *  are 0 in practice): the stick zone is a side's lower 70%, the button cluster the other side's lower corner.
 *  `left`: thumbs swapped. */
export function zones(w: number, h: number, left: boolean): { stick: Rect; pad: Rect } {
  const sw = Math.round(w * 0.42), ph = Math.round(h * 0.78);
  const stick: Rect = { x: left ? w - sw : 0, y: h - ph, w: sw, h: ph };
  const pad: Rect = { x: left ? 0 : w - sw, y: h - ph, w: sw, h: ph };
  return { stick, pad };
}

/** Button centres (CSS px from the screen's top left) for the flight layout. Right-handed; `left` mirrors every x.
 *  Pure arithmetic on w and h, so a test can check that nothing overlaps or leaves the screen. */
export function layoutButtons(w: number, h: number, ids: readonly ButtonId[], left = false, out: Partial<Record<ButtonId, { x: number; y: number; d: number }>> = {}): Partial<Record<ButtonId, { x: number; y: number; d: number }>> {
  const m = MARGIN_PX, d = (id: ButtonId): number => BUTTONS[id].size;
  const fx = w - m - d('fire') / 2 - 6, fy = h - m - d('fire') / 2 - 6;               // FIRE: the bottom right corner
  const put = (id: ButtonId, x: number, y: number, fixed = false): void => { if (ids.includes(id)) out[id] = { x: left && !fixed ? w - x : x, y, d: d(id) }; };
  put('fire', fx, fy);
  put('missile', fx - 76, fy + 22);
  put('boost', fx - 38, fy - 80);
  put('target', fx - 112, fy - 22 + 4);
  put('dock', fx - 150, fy - 70);
  put('jumpStop', fx - 150, fy - 70);
  put('approach', fx - 150, fy - 136);
  put('travel', fx - 182, fy - 12);
  // the right edge's column under the menu button: more, recentre, then the contextual fight
  put('more', w - m - 24, m + 24 + 56, true);
  put('recenter', w - m - 24, m + 24 + 112, true);
  put('fight', w - m - 25, m + 24 + 168);
  put('restart', left ? w - m - 25 : m + 25, m + 24 + 168, true);
  // the left hand: brake and roll, low; cruise above them (the stick zone stays free above)
  const lx = m + 34;
  put('brake', lx, h - m - 30 - 6);
  put('rollL', lx + 64, h - m - 28 - 6 - 40);
  put('rollR', lx + 64 + 56, h - m - 28 - 6);
  put('cruise', lx, h - m - 28 - 6 - 76);
  put('throttle', lx + 128, h - m - 28 - 6);
  // the corners
  put('menu', w - m - 24, m + 24, true);
  // the extra pad: a strip down the left of the middle
  const ex = 130, ey = 140;
  put('strafeU', ex + 50, ey); put('strafeL', ex, ey + 50); put('strafeR', ex + 100, ey + 50); put('strafeD', ex + 50, ey + 100);
  put('level', ex + 150, ey); put('hud', ex + 150, ey + 54); put('weapon', ex + 202, ey); put('scan', ex + 202, ey + 54);
  put('radarIn', ex + 254, ey); put('radarOut', ex + 254, ey + 50); put('legend', ex + 254, ey + 100);
  return out;
}

const memo = new Map<string, string>();
/** `touchText` made once per distinct line: the painters call it each frame and must not make strings. */
export function touchLine(s: string): string {
  let r = memo.get(s);
  if (r === undefined) { r = touchText(s); if (memo.size < 500) memo.set(s, r); }
  return r;
}

/** Text meant for a keyboard, said for a finger: used on the screens' footers, the key hints and the guide's lines. Applied
 *  before a screen is laid out, so its width follows the new words. */
export function touchText(s: string): string {
  return s
    .replace(/\(T, OR THE SYSTEM MAP\)/g, '(TGT, OR THE MENU MAP)').replace(/HOLD X\b/g, 'HOLD AUTO').replace(/\bX AUTO-APPROACH\b/g, 'AUTO-APPROACH').replace(/E TO DOCK/g, 'TAP DOCK').replace(/DOCK: E\b/g, 'DOCK: TAP')
    .replace(/ \(S\)/g, '').replace(/ \(E\)/g, '').replace(/\bJ CANCELS IT/g, 'STOP JUMP CANCELS IT')
    .replace(/Arrows or WASD move and change/g, 'Tap or swipe')
    .replace(/Arrows or W S move/g, 'Tap or swipe')
    .replace(/Arrows or WASD move/g, 'Tap or swipe')
    .replace(/Type A-Z 0-9 space -/g, 'Use the keypad')
    .replace(/Enter or Esc back/g, 'OK or BACK')
    .replace(/Enter confirm/g, 'OK confirms')
    .replace(/Enter select/g, 'Tap selects')
    .replace(/Press M, pick/g, 'Menu, CHART, pick')
    .replace(/\bPress (Enter|E|Esc)\b/g, 'Tap')
    .replace(/Esc stays docked/g, 'BACK stays docked')
    .replace(/\bEsc\b/g, 'BACK')
    .replace(/\bEnter\b/g, 'OK')
    .replace(/\bpress(ed)? ([A-Z])\b/gi, 'tap')
    .replace(/\bclick\b/gi, 'tap');
}
