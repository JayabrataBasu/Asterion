/** What the joined game remembers: the dogfight's options (as the dogfight page's switches, dogConfig.ts), and the
 *  destination and start last chosen in the menu. Kept in the browser's storage; address parameters of the same names
 *  override what is stored. */
import { type DogParams, parseDog } from './dogConfig';
import { type DestId, type StartId, parseDest, parseStartId } from './gameDest';
import { type LegendChoice, parseLegend } from './radarKinds';
import { type UiLevel, parseUi } from './uiSize';
import { type HudTier, parseTier } from './hudTier';

export const STORE_KEY = 'asterion3d.game';
/** The earlier menu's store, read once if there is nothing newer. */
export const OLD_STORE_KEY = 'asterion3d.menu';
/** The camera's most trail in turns when "keep the camera close behind" is on. */
export const CLOSE_LAG = 0.12;

/** `debug`: the old figures block (fps, tiles, triangles...) is shown; off unless chosen. */
export interface Saved {
  options: DogParams; dest: DestId; start: StartId; debug: boolean;
  /** `hints`: the key hints show (on for a new player); `hintsUsed`: the keys (KeyboardEvent.code) used since, whose hints are gone. */
  hints: boolean; hintsUsed: string[];
  /** `ui`: the UI SIZE (uiSize.ts); Large for a new player and for options saved before it existed. */
  ui: UiLevel;
  /** `legend`: the radar's legend line (radarKinds.ts): auto (shown for the first sessions), or as the player chose with V;
   *  `runs`: the sessions begun, counted once each by the page. */
  legend: LegendChoice; runs: number;
  /** `radio`: nearby ships' radio lines show on the HUD (on unless switched off). */
  radio: boolean;
  /** `guide`: a new voyage starts with the first-hour guide (on unless switched off; the voyage's own save holds its progress). */
  guide: boolean;
  /** `hudTier`: the desktop HUD's density (hudTier.ts; COMPACT for a new player and for options saved before it existed). */
  hudTier: HudTier;
}

const KEYS = ['steer', 'cam', 'lag', 'hud', 'foes', 'assist', 'blast', 'sound', 'seed'] as const;
type Plain = Record<string, string>;

/** One option's value as the address writes it. */
function written(v: unknown): string | null {
  if (typeof v === 'boolean') return v ? '1' : '0';
  return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
}

/** The old menu's record ({"steer=aim": true, "foes": "4", "lag": false, ...}) as plain values. */
function fromOld(old: Record<string, unknown>): Plain {
  const out: Plain = {};
  for (const [id, v] of Object.entries(old)) {
    const cut = id.indexOf('=');
    if (cut > 0) { if (v === true) out[id.slice(0, cut)] = id.slice(cut + 1); continue; }
    if (id === 'lag') { if (v === true) out.lag = String(CLOSE_LAG); continue; }
    const w = written(v);
    if (w !== null) out[id] = w;
  }
  return out;
}

function record(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === 'object' ? v as Record<string, unknown> : null;
  } catch { return null; }
}

/** The stored record `raw` (else the old menu's `old`), with the address's parameters over it. Whatever is missing
 *  or not allowed takes its default. */
export function parseSaved(raw: string | null, old: string | null = null, url = new URLSearchParams()): Saved {
  const now = record(raw), before = now ? null : record(old);
  const stored: Plain = before ? fromOld(before) : {};
  for (const [k, v] of Object.entries(now ?? {})) {
    const w = written(v);
    if (w !== null) stored[k] = w;
  }
  const q = new URLSearchParams({ scene: 'dogfight' });
  for (const key of KEYS) {
    const v = url.get(key) ?? stored[key];
    if (v !== undefined) q.set(key, v);
  }
  const dest = parseDest(url.get('game') ?? stored.dest);
  return { options: parseDog(q)!, dest, start: parseStartId(dest, url.get('start') ?? stored.start), debug: (url.get('debug') ?? stored.debug) === '1',
    hints: (url.get('hints') ?? stored.hints) !== '0', hintsUsed: usedOf(stored.hintsUsed), ui: parseUi(url.get('ui') ?? stored.ui),
    legend: parseLegend(url.get('legend') ?? stored.legend), runs: runsOf(stored.runs), radio: (url.get('radio') ?? stored.radio) !== '0', guide: (url.get('guide') ?? stored.guide) !== '0', hudTier: parseTier(url.get('hud3') ?? stored.hudTier) };
}

/** The sessions counted: a whole number from 0 to 9999, else none. */
function runsOf(v: string | undefined): number { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 9999 ? n : 0; }

/** The keys of a stored list ("Tab,KeyT"): plain key names only. */
function usedOf(v: string | undefined): string[] { return (v ?? '').split(',').filter(c => /^[A-Za-z0-9]{1,16}$/.test(c)); }

export function serialise(s: Saved): string {
  const { seed: _seed, ...options } = s.options; // the seed is only ever the address's
  return JSON.stringify({ ...options, dest: s.dest, start: s.start, debug: s.debug, hints: s.hints, hintsUsed: s.hintsUsed.join(','), ui: s.ui, legend: s.legend, runs: s.runs, radio: s.radio, guide: s.guide, hudTier: s.hudTier });
}

export function load(url = new URLSearchParams()): Saved {
  try { return parseSaved(localStorage.getItem(STORE_KEY), localStorage.getItem(OLD_STORE_KEY), url); }
  catch { return parseSaved(null, null, url); } // no storage: the defaults
}
export function save(s: Saved): void {
  try { localStorage.setItem(STORE_KEY, serialise(s)); } catch { /* no storage: not remembered */ }
}

/** Changes what is stored: only the parts given. */
export function remember(part: Partial<Saved>): void { save({ ...load(), ...part }); }

/** A page the browser brings back whole (Back, Forward) still holds the choices as they were when it was left, and
 *  would store them over newer ones: it is loaded anew instead. */
export function reloadWhenRestored(page: EventTarget, reload: () => void): void {
  page.addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) reload(); });
}

// ------------------------------------------------------------------ what the menu offers

type Field = Exclude<keyof DogParams, 'seed'>;
export interface Choice { field: Field; label: string; choices: readonly (readonly [string, string])[]; note?: string }

/** The options as the options screen offers them (gameScreens.ts). */
export const CHOICES: readonly Choice[] = [
  { field: 'steer', label: 'Steering', choices: [['rate', 'mouse turns the ship'], ['aim', 'ship follows your aim']] },
  { field: 'cam', label: 'Camera', choices: [['near', 'near'], ['far', 'higher and farther']] },
  { field: 'lag', label: 'Camera in turns', choices: [['off', 'eases'], [String(CLOSE_LAG), 'keeps close behind']] },
  { field: 'hud', label: 'Instruments', choices: [['min', 'simple'], ['full', 'detailed']] },
  { field: 'foes', label: 'Enemies', choices: [1, 2, 3, 4, 5, 6, 7, 8].map(n => [String(n), String(n)] as const), note: 'from the next fight' },
  { field: 'assist', label: 'Aim assist', choices: [['1', 'on'], ['0', 'off']] },
  { field: 'blast', label: 'Explosions', choices: [['ramp', 'characters'], ['block', 'blocks']] },
  { field: 'sound', label: 'Sound', choices: [['1', 'on'], ['0', 'off']] },
];

/** The value of `field` as one of its choices' values. */
export function choiceOf(options: DogParams, field: Field): string {
  const v = options[field];
  return field === 'lag' ? (v === null ? 'off' : String(CLOSE_LAG)) : written(v)!;
}

/** `options` with `field` set to a choice's value. */
export function withChoice(options: DogParams, field: Field, value: string): DogParams {
  const q = new URLSearchParams({ scene: 'dogfight' });
  for (const c of CHOICES) q.set(c.field, c.field === field ? value : choiceOf(options, c.field));
  q.set('seed', String(options.seed));
  return parseDog(q)!;
}
