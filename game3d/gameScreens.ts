/** The joined game's menu (blueprint A13): the title, the pause screen, the jumps, the options and the controls as
 *  character panels (uiPanel.ts) and the system map (systemMap.ts), and what keys and the mouse do on them. Pure:
 *  gamePage.ts gives it what the game is at (`MenuView`) and carries out the commands it gives back. */
import { STYLE } from './uiPanel';
import { type HullRow } from './hangar';
import { barText } from './hulls';
import { CAT_RGB, lookOfDef, rowInfo, standingRgb } from './stationLook';
import type { HomeView } from './homeBase';
import { type Codex, entryLabel, entryLines, findEntry, findSite, findWorld, siteLabel, siteLines, worldFindsLabel, worldFindsLines } from './codex';
import { wrap } from './scanCard';
import { FRAGMENTS } from '../src/sim/galaxy';
import { NAME_MAX, entryKey, typeInto } from './naming';
import { type Filter, type Route, chartKeyOf, cycle, planRoute } from './chartRoute';
import { type ChartLayout, type GalaxyChart, clickChart, engageRefusal, isReserveJump, layoutChart, pressChart } from './chart';
import type { DogParams } from './dogConfig';
import { reserveJumpCost } from './economy';
import { type ModuleRow, rowLabel } from './modules';
import { type GoodRow, goodLabel } from './trade';

/** A contract as a screen shows it: title, progress (active ones), the detail lines, and why it cannot be taken ('' when it can). */
export interface JobRow { key: string; title: string; progress: string; detail: readonly string[]; why: string }
import { DOG_LEGEND } from './dogFlying';
import { HOME_SYSTEM, type LocalSystem, bodyName, bodyStartLabel } from './system';
import { DESTS, DEST_IDS, type DestId, type StartId, parseDest, parseStartId, startLabel } from './gameDest';
import { CHOICES, type Choice, choiceOf, withChoice } from './gameOptions';
import { touch, touchText } from './mobile';
import { DEFAULT_UI, NEED, UI_LABEL, UI_LEVELS, type UiLevel, parseUi } from './uiSize';
import { DEFAULT_TIER, HUD_TIERS, type HudTier, TIER_LABEL, parseTier } from './hudTier';
import { type Chart, type MapLayout, type MapResult, clickMap, layoutMap, pressMap } from './systemMap';
import { type MapView, VIEW0, mapKeyOf, stepView } from './mapView';
import { prefs as audioPrefs } from './audioBus';
import {
  type Layout, type Painted, type Panel, type PanelEvent, type PanelState, type Row, click, hitAt, hover, keyOf,
  layoutPanel, newState, press, wheel,
} from './uiPanel';

/** The chart's line for a reserve jump: no fuel, but it costs scrap when the pilot has some (economy.ts reserveJumpCost). */
function reserveNote(g: GalaxyChart, id: number): string {
  const c = reserveJumpCost(g.systems[id]?.cost ?? 0, g.scrap ?? 0, true);
  return c > 0 ? `RESERVE JUMP: SLOW CHARGE, NO FUEL, ${c} SCRAP` : 'RESERVE JUMP: SLOW CHARGE, NO FUEL';
}

/** The screens that are panels of rows. */
export type PanelScreen = 'title' | 'pause' | 'places' | 'options' | 'help' | 'erase' | 'nochart' | 'destroyed' | 'docked' | 'sell' | 'modules' | 'modbuy' | 'hangar' | 'hullview' | 'home' | 'room' | 'achievements' | 'stats' | 'trade' | 'tradegood' | 'jobs' | 'jobview'
  | 'codex' | 'entry' | 'naming' | 'nocodex' | 'lore' | 'sortie' | 'modeask';
/** The codex's screens: the list, one discovery, the name being typed, the note Free flight gets, and a site, lane
 *  fragment or ship log read. */
const CODEX_SCREENS: ReadonlySet<Screen> = new Set<Screen>(['codex', 'entry', 'naming', 'nocodex', 'lore']);
export type Screen = PanelScreen | 'map' | 'chart';
/** The screen under the others: the title, or the pause screen of a flight. */
export type Root = 'title' | 'pause' | 'destroyed' | 'docked';

export interface Place { readonly dest: DestId; readonly start: StartId }

export interface MenuView {
  /** Where the flight is. */
  here: Place;
  /** The title's choice of where to fly (remembered). */
  pick: Place;
  options: DogParams;
  /** The debug readout is shown (an option, also P). */
  debug?: boolean;
  /** The key hints are shown (an option; on for a new player). */
  hints?: boolean;
  /** The first-hour guide is on (a Voyage's option; absent: no Voyage, no row). */
  guide?: boolean;
  /** Nearby ships' radio lines are shown (an option; on by default). */
  radio?: boolean;
  /** The UI SIZE chosen (uiSize.ts; Large when absent). */
  ui?: UiLevel;
  /** The desktop HUD's density (hudTier.ts; COMPACT when absent). */
  hudTier?: HudTier;
  fighting: boolean;
  /** The browser refused the last request for the mouse. */
  refused: boolean;
  /** What the system map shows: asked for only while it is laid out. */
  chart(): Chart;
  /** The galaxy chart of the Voyage flown: null in Free flight, which has none. */
  galaxy?(): GalaxyChart | null;
  /** The codex of the Voyage flown (codex.ts): null in Free flight, which has none. */
  codex?(): Codex | null;
  /** The Voyage save (voyage.ts): `saved` a usable one exists; `note` says what became of one that could not be used. */
  /** The hyperdrive is charging (a second ENGAGE is refused, J cancels). */
  charging?: boolean;
  voyage?: { saved: boolean; note: string | null; aside?: boolean; uncopied?: boolean; /** The saved voyage's galaxy seed, and the seed a new voyage will have. */ seed?: number; next?: number };
  /** A system other than HELIX (a voyage's after a jump, or one flown to in Free flight): `here` is ignored. In a
   *  Voyage its bodies are the places. */
  system?: SystemPlaces;
  /** A Voyage is being flown: the pause screen has its chart and SAVE AND QUIT, and the places are the system's. */
  voyaging?: boolean;
  /** The Voyage ship was destroyed (voyageHull.ts): the DESTROYED screen says what was lost; `data` the unsold survey data. */
  lost?: { data: number; by?: string; hint?: string; /** P7c: the relaunch point when it is the home base. */ at?: string };
  /** Docked at a station (stations.ts): its name, what docking did, the scrap held, the services' rows (stationScreen.ts) and
   *  the line about the last thing done there. `sell`: the data held and what it would fetch here. */
  docked?: { name: string; repaired: boolean; scrap: number; rows: readonly { id: string; label: string }[]; note: string; sell: { units: number; scrap: number; ore?: number; oreScrap?: number };
    /** Salvage parts held, and the modules the station lists (modules.ts moduleRows) for the MODULES screen. */
    parts?: number; ore?: number; modules?: readonly ModuleRow[];
    /** The hulls for the HANGAR screen (hangar.ts): the eight, with their state, bars and prices. */
    hangar?: readonly HullRow[];
    /** The hold and the six goods for the TRADE screen (trade.ts). */
    trade?: { used: number; cap: number; goods: readonly GoodRow[]; /** P15b: the best known route, as lines. */ hint?: readonly string[] };
    /** The standing line, and the CONTRACTS screen's offers and active jobs (jobs.ts). */
    guide?: string; standing?: string; jobs?: { offers: readonly JobRow[]; active: readonly JobRow[] };
    /** The header (M5b F4): the station type (stations.ts StationType), the system's name, the standing's word. */
    type?: number; system?: string; standingWord?: string;
    /** P7c: the home base's core level when this station is the base (its look), and the HOME and VAULT screens' words (homeBase.ts homeView). */
    base?: number; home?: HomeView; mats?: string; /** What the last home operation did, and the screen it was done on. */ homeNote?: { key: string; text: string } };
  /** A Voyage's achievements and lifetime figures (achievements.ts), for their screens; absent in Free flight. */
  progress?: { stats: readonly (readonly [string, string])[]; ach: readonly { id: string; name: string; group: string; desc: string; done: boolean; pct: number }[]; done: number };
  /** The Sortie (P7b): its pre-run choices at the title; while a run is flown `run`; when it is over `end` (the result screen). */
  sortie?: SortieView;
  /** Free flight's hull choice (the title and the free flight pause screen): the hull and every hull's name. */
  hullPick?: { value: string; values: readonly (readonly [string, string])[] };
  /** The active contracts, one line each, for the pause screen (a Voyage only). */
  jobLines?: readonly string[];
  /** The systems other than HELIX the Voyage save has visited (read only): Free flight can fly to their bodies. At the
   *  title and in Free flight only; absent: none. */
  visited?: readonly SystemPlaces[];
  /** The title's choice when it is a body of a visited system (not remembered across visits): else HELIX's `pick`. */
  far?: FarPick | null;
}

/** What the Sortie screens show (sortie.ts, sortieSave.ts; made by the page): all words, no logic. */
export interface SortieView {
  hull: string; hulls: readonly (readonly [string, string])[]; hard: boolean; seedMode: 'random' | 'daily' | 'typed'; seed: number; date: string; typed: boolean;
  /** The best on the seed picked, the top runs, the achievements line, a note (the record was set aside, or is read only). */
  best: string; top: readonly string[]; ach: string; note: string;
  /** A run is being flown: its stage and score words (the pause screen). */
  run?: { stage: string; score: string };
  /** The run is over: the result screen. */
  end?: { victory: boolean; head: string; lines: readonly (readonly [string, string])[]; beat: readonly string[]; ach: readonly string[] };
}

/** A body (by index) of a system the Voyage save has visited, and the start there, picked at the title. */
export interface FarPick { readonly system: number; readonly dest: number; readonly start: StartId }

/** The places of a system other than HELIX: its bodies and their starts, and where the flight is. */
export interface SystemPlaces {
  /** The galaxy system's id and name. */
  readonly id: number;
  readonly name: string;
  readonly bodies: readonly { readonly name: string; readonly starts: readonly { readonly id: StartId; readonly label: string }[] }[];
  readonly body: number;
  readonly start: StartId;
}

export type Command =
  /** From the title: fly from here; `fight`: with a dogfight on. */
  | { type: 'launch'; dest: DestId | number; start: StartId; fight: boolean; system?: number }
  /** From the title: the Voyage, carried on from its save or begun anew (erasing the save, which was asked about). */
  | { type: 'voyage'; mode: 'continue' | 'new' }
  /** The title's: the pilot typed a seed (text as typed) for the next new voyage. */
  | { type: 'seed'; text: string }
  /** The title's choice changed. */
  | { type: 'pick'; dest: DestId; start: StartId }
  /** The title's choice is a body of a visited system (Free flight there, nothing written). */
  | { type: 'pickFar'; system: number; dest: number; start: StartId }
  | { type: 'resume' } | { type: 'fight' } | { type: 'restart' } | { type: 'title' }
  /** A Voyage's pause screen: save, then the title. */
  | { type: 'savequit' }
  /** The codex's: the pilot named a discovery (the name is already clean and not empty). */
  | { type: 'name'; system: number; key: number; name: string }
  /** The DESTROYED screen's: back to HELIX's orbit with a reserve tank (voyage.ts onDestroyed). */
  | { type: 'relaunch' }
  /** The DOCKED screen's: out of the bay, flying. */
  | { type: 'undock' }
  /** The station screen's, confirmed: sell all the survey data here; buy fuel to the top of the tank (or what the scrap pays). */
  | { type: 'sell' } | { type: 'refuel' } | { type: 'rearm' }
  /** The MODULES screen's, confirmed: install the next level of module `i` (economy.ts index). */
  | { type: 'module'; i: number }
  /** The HANGAR's, confirmed: buy a hull, fly an owned one, or trade one in. */
  | { type: 'hangar'; op: 'buy' | 'fly' | 'sell'; id: string }
  /** The HOME base's and its rooms' operations (homeBase.ts homeOp): claim, core, up, store, take, gstore, gtake, craft, refit. */
  | { type: 'home'; op: string; arg: string }
  /** Free flight's choice of hull (practice: nothing is bought or saved). */
  | { type: 'hull'; id: string }
  /** The TRADE screen's: buy or sell `qty` units (-1: as many as possible) of good `com`. */
  | { type: 'trade'; com: number; buy: boolean; qty: number }
  /** The CONTRACTS screen's, confirmed: take an offer, or walk away from an active job (by its key). */
  | { type: 'job'; op: 'accept' | 'abandon'; key: string }
  /** A place: a HELIX destination, or a body (by index) of the system flown. */
  | { type: 'jump'; dest: DestId | number; start: StartId; system?: number }
  /** The galaxy chart's ENGAGE, accepted (in range, fuel enough): the charge and then hyperspace make the jump. */
  | { type: 'engage'; system: number; reserve: boolean }
  /** The system map's: head for this body. */
  | { type: 'course'; body: number }
  | { type: 'options'; options: DogParams }
  | { type: 'debug'; on: boolean }
  | { type: 'hints'; on: boolean }
  /** The first-hour guide on (restarted) or off. */
  | { type: 'guide'; on: boolean }
  | { type: 'radio'; on: boolean }
  | { type: 'hudTier'; tier: HudTier }
  /** P10: an audio volume or the music switch changed (applied to audioBus.prefs by the screen itself; the page only redraws). */
  | { type: 'audio' }
  | { type: 'ui'; level: UiLevel }
  /** The Sortie's: a choice on the pre-run screen (`hull`, `diff`, `seed`), a typed seed, and start / fly again (same seed) / a new random seed / abandon. */
  | { type: 'sortiepick'; field: 'hull' | 'diff' | 'seed'; value: string }
  | { type: 'sortieseed'; text: string }
  | { type: 'sortie'; op: 'start' | 'again' | 'next' | 'abandon' };

/** The places of a system flown other than HELIX (HELIX: undefined, its destinations are the places). */
export function placesOf(system: LocalSystem, body: number, start: StartId): SystemPlaces | undefined {
  if (system.id === HOME_SYSTEM) return undefined;
  return {
    id: system.id, name: system.name,
    bodies: system.bodies.map(b => ({ name: bodyName(b), starts: b.starts.map(id => ({ id, label: bodyStartLabel(b, id) })) })),
    body, start,
  };
}

/** The visited systems of a save other than HELIX, as places: bodies and starts, none of them flown. */
export function visitedPlaces(visited: readonly number[], system: (id: number) => LocalSystem): SystemPlaces[] {
  return visited.filter(id => id !== HOME_SYSTEM).sort((a, b) => a - b)
    .map(id => placesOf(system(id), -1, 'orbit')!);
}

/** A place id of the list ("go:<dest>:<start>"): `<sys>.<body>` is a body of a visited system, a number a body of the
 *  system flown, else a HELIX destination. */
const goId = (sys: number, body: number, start: string): string => `go:${sys}.${body}:${start}`;

const farId = (sys: number, body: number): string => `${sys}.${body}`;

/** The pick as a body of a visited system, if the system and body are still there. */
function farOf(view: MenuView): FarPick | null {
  const f = view.far;
  return f && view.visited?.find(v => v.id === f.system)?.bodies[f.dest] ? f : null;
}

/** The title's "Where": HELIX's six, then the bodies of the systems the Voyage save has visited. */
function whereValues(view: MenuView): readonly (readonly [string, string])[] {
  return [
    ...DEST_IDS.map(id => [id, DESTS[id].name] as const),
    ...(view.visited ?? []).flatMap(sys => sys.bodies.map((b, i) => [farId(sys.id, i), `${sys.name}: ${b.name}`] as const)),
  ];
}

/** Whether the menu used a key or click (then it must not reach the game), and what it asks for. */
export interface Taken { taken: boolean; command: Command | null }

/** The game's keys that would change the flight: under the map they do nothing (no fight starts behind it). */
const NOT_UNDER_MAP: ReadonlySet<string> = new Set(['KeyF', 'KeyB', 'KeyK']);

/** The pause screen ignores Esc this long after it opens: the Esc that freed the mouse may still arrive. */
export const ESC_GUARD_MS = 400;

/** The Voyage's first hour in a few lines (the help screen of a Voyage; Free flight and the dogfight have no goals to teach). */
export const FIRST_HOUR = `YOUR FIRST HOUR (a Voyage)
1  At the station open CONTRACTS and take the first one: its
   goods are free and it pays when you deliver them elsewhere.
2  MODULES: fit a first upgrade (from 25 scrap). Then UNDOCK.
3  Hold Q on a planet to scan it. Survey data sells for scrap.
4  Press M, pick a star with a station, ENGAGE (G). A jump burns
   fuel; refill at a station, or scoop near a star or low over
   a gas giant.
5  Fly to the station (hold X), dock (E), deliver, SELL data,
   trade goods.
Destroyed: you relaunch at HELIX. Scrap, modules and finds are
kept; unsold data and cargo are lost.
Out of fuel: M, ENGAGE a reserve jump (it costs scrap).
F1 opens this screen in flight. Below: every key.
`;

const FLIGHT_HELP = `Mouse   steer: move the + away from the centre and the ship
        turns that way; bring it back to fly straight
W / S   thrust / brake         A / D   roll left / right
Z / C   strafe left / right    R / G   strafe up / down
Shift   boost (while thrusting)
L       level horizon on / off (acts inside the atmosphere)
H       hide / show the whole HUD (the figures, the radar, the key hints)
1 2 3   stability mode: dithered, plain, held (the start)
P       show / hide the figures
Esc     free the mouse and pause

K       next start place here`;

const FREE_KEYS = `M       galaxy chart (a Voyage only): systems, range, fuel; Esc closes
Tab     system map: choose a body there and set the course
        (from flight: Tab flies on, Esc goes to the pause screen)
T       choose a body to fly to: first the one nearest the nose,
        then round the others, then none; hostiles within 8 km first
J       cancel a hyperdrive charge (the jump is set on the M chart)
Q       hold to scan (a Voyage only): the nearest unscanned body or
        site in range, or, low over a world, to listen for its quiet
        signals (surface finds); data, names, the survey on the M chart
N       codex (a Voyage only): what you scanned, by system, and a
        name for each world you choose to give one
E       dock at a station (a Voyage only): near its bay and slow;
        cruise toward one slows by itself and ends close to it
X       hold within 6 km of a station: auto-approach, the nose turns
        to the bay and the ship flies in slowly; any control, or
        letting go, takes it back
I       travel autopilot: with a target set (T, the system map, or the
        contract's station, set on arrival) it turns, cruises round
        planets and the star, slows and stops short of it; any control,
        a hostile close or a hit takes it back. I again stops it
Space / left mouse (hold)   fire the gun (the GUN bar by ALTITUDE is its
        heat: the pulse fires as long as you hold, slower when hot; the
        spread and beam lock at HOT until they cool); not near a station; firing
        ends cruise and the docking assist. Shoot rocks in belts: they break
        into smaller rocks that drop ORE and a little scrap (pick it up by
        flying through it); each system's rocks hold a limited amount
U       next weapon: PULSE (always), SPREAD (Spread module), BEAM
        (Reactor level 2): the weapons row by ALTITUDE names it, with
        its heat bar; the spread is strong close up, the beam cuts and
        mines rocks (more ore, no scrap) but heats fast
O       launch a homing missile (Missiles module; rearm at a station
        for scrap): keep a rock in the lock cone, the bracket closes and
        turns red with LOCK, then O; its blast splits rocks around it.
        Hostile ships are locked before rocks.
        Without a lock it flies straight. Free flight has every weapon
F       start a dogfight here
B       back to the start place
Y       cruise on / off: fast travel high above a planet or the
        moon, ends by itself near it
[ ]     radar range closer / farther (the range is then set)
V       radar legend on / off (it shows the first few runs)
Q       also scans a ship you have picked with T (name, cargo;
        a hostile's kind, threat and weakness)
Chart keys (M): 1-4 filters, N / P next / previous system,
        R plot a route, G go along it, Home back to here
Map keys (Tab): + - zoom, I J K L pan, C centre, 0 whole system,
        up / down walk the bodies, Enter sets the course`;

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
const FRAGMENT_COUNT = FRAGMENTS.length;
const pct = (x: number): string => `${Math.round(x * 100)}%`;
/** The codex's rows: `e:` and the entry's id. */
const entryRow = (id: string): string => `e:${id}`;

/** The pause screen's first line: in a Voyage, the system flown; else the place, as free flight. */
export function pauseHeader(view: MenuView): string {
  const body = view.system ? view.system.bodies[view.system.body].name : DESTS[view.here.dest].name;
  const what = view.fighting ? 'dogfight' : 'free flight';
  return view.voyaging ? `Voyage, ${view.system?.name ?? 'HELIX'}: ${body}${view.fighting ? ' (dogfight)' : ''}` : `${body}: ${what}`;
}

/** A screen as it now reads. `root`: what is under it (the controls differ). */
export function panelOf(screen: PanelScreen, view: MenuView, root: Root = 'pause', arg = '', buf = ''): Panel {
  const p = panelOfKeys(screen, view, root, arg, buf);
  return touch.on ? touched(p, screen) : p;
}

const TOUCH_FIRST_HOUR = `YOUR FIRST HOUR (a Voyage)
1  At the station open CONTRACTS and take the first one: its
   goods are free and it pays when you deliver them elsewhere.
2  MODULES: fit a first upgrade (from 25 scrap). Then UNDOCK.
3  Hold SCAN (... pad) on a planet. Survey data sells for scrap.
4  Menu, CHART, pick a star with a station, ENGAGE. A jump burns
   fuel; refill at a station, or scoop near a star or low over
   a gas giant.
5  Fly to the station (hold AUTO), tap DOCK, deliver, SELL data,
   trade goods.
Destroyed: you relaunch at HELIX. Scrap, modules and finds are
kept; unsold data and cargo are lost.
Out of fuel: CHART, ENGAGE a reserve jump (it costs scrap).
`;
const TOUCH_HELP = `LEFT THUMB  tilt the phone to steer (or drag, with the stick);
            BRAKE, roll and CRUISE sit below.
RIGHT THUMB FIRE (hold), MSL missile, BOOST, TGT next target.
            DOCK shows by a station, slow; FIGHT starts or ends a
            dogfight; STOP JUMP cancels a charging jump.
            GO TO (with a target set) flies you there; any touch takes over.
⋯           more: strafe, level, scan, auto-approach, gun, radar.
≡           the menu: pause, map, chart, codex, help, touch settings.
⌖           recentre the tilt. Touch settings: sensitivity, invert,
            left-handed, fire latch, graphics.
In a menu: tap a row, swipe to scroll, BACK and OK are at the
left, arrows at the right.`;
function touched(p: Panel, screen: PanelScreen): Panel {
  const rows = p.rows.map(r => {
    if (r.kind !== 'text' || !r.text) return r;
    if (r.text === FIRST_HOUR) return { ...r, text: TOUCH_FIRST_HOUR };
    if (screen === 'help' && (r.text === HELP.title || r.text === HELP.fight || r.text === HELP.free)) return { ...r, text: TOUCH_HELP };
    return { ...r, text: touchText(r.text) };
  });
  return { ...p, rows, footer: p.footer === undefined ? undefined : touchText(p.footer).replace('Up and down read on', 'Swipe to read on') };
}

/** The confirm each mode choice asks (P15a): title, what it does, the Launch row. `fight`: a fight started from the pause screen. */
const MODE_ASK: Readonly<Record<string, { title: string; lines: readonly string[]; go: string }>> = {
  fly: { title: 'FREE FLIGHT', lines: ['Practice: every weapon free, nothing is saved.', 'Your voyage is not touched.'], go: 'Launch free flight' },
  dogfight: { title: 'DOGFIGHT', lines: ['A fight against raiders in open space.', 'Nothing is saved.'], go: 'Launch the dogfight' },
  fight: { title: 'DOGFIGHT HERE', lines: ['A fight against raiders where you are.', 'A voyage keeps the worse hull at the end.'], go: 'Start the dogfight' },
};

/** The primary action of a root screen: where the cursor stands when it opens (the safe first item, never a mode). */
function rootFirst(root: Root, view: MenuView): string {
  return root === 'title' ? (view.voyage?.saved ? 'continue' : 'new') : root === 'destroyed' ? 'relaunch' : root === 'docked' ? 'undock' : 'resume';
}

function panelOfKeys(screen: PanelScreen, view: MenuView, root: Root = 'pause', arg = '', buf = ''): Panel {
  const { here, pick, options, fighting } = view;
  const saved = !!view.voyage?.saved;
  const far = farOf(view), farBody = far ? view.visited?.find(v => v.id === far.system)?.bodies[far.dest] : undefined;
  switch (screen) {
    case 'title': return {
      title: 'ASTERION', side: 'left',
      rows: [
        ...(view.refused ? [text(REFUSED), BLANK] : []),
        text('VOYAGE'),
        ...(view.voyage?.note ? [text(view.voyage.note)] : []),
        ...(saved ? [action('continue', 'Continue')] : []),
        action('new', saved ? 'New voyage (replaces the saved one)' : 'New voyage'),
        ...(view.voyage?.next !== undefined ? [text(`   galaxy seed ${view.voyage.next}${saved && view.voyage.seed !== undefined ? `   (saved voyage: ${view.voyage.seed})` : ''}`), action('seed', '   Enter a seed for the new voyage')] : []),
        BLANK,
        text('SORTIE (a scored run, saved apart from the voyage)'),
        action('sortie', 'Sortie'),
        BLANK,
        text('FREE FLIGHT (nothing is saved)'),
        action('fly', 'Fly'),
        action('dogfight', 'Dogfight (open space)'),
        BLANK,
        { kind: 'choice', id: 'dest', label: 'Where', value: far ? farId(far.system, far.dest) : pick.dest, values: whereValues(view) },
        { kind: 'choice', id: 'start', label: 'Start (free flight)', value: far ? far.start : pick.start,
          values: far ? (farBody?.starts ?? []).map(st => [st.id, st.label] as const)
            : DESTS[pick.dest].starts.map(id => [id, startLabel(pick.dest, id)] as const) },
        ...(view.hullPick ? [{ kind: 'choice', id: 'hull', label: 'Ship (free flight)', value: view.hullPick.value, values: view.hullPick.values } as Row] : []),
        BLANK,
        action('options', 'Options'),
        action('help', 'Controls'),
      ],
      footer: MOVE,
    };
    case 'pause': if (view.sortie?.run) return {
      title: 'SORTIE PAUSED',
      rows: [
        text(`${view.sortie.run.stage}   SCORE ${view.sortie.run.score}`),
        BLANK,
        action('resume', 'Resume'),
        action('abandon', 'Abandon the sortie (ends the run, the score stands)'),
        action('options', 'Options'),
        action('help', 'Controls'),
      ],
      footer: `${MOVE}   Esc fly`,
    };
    else return {
      title: 'PAUSED',
      rows: [
        text(pauseHeader(view)),
        ...(view.refused ? [text(REFUSED)] : []),
        BLANK,
        action('resume', 'Resume'),
        action('fight', fighting ? 'End the dogfight (F)' : 'Start a dogfight here (F)'),
        // paused, a fight cannot restart (dogFlying.ts act)
        fighting ? text('Restart a fight with B while flying.') : action('restart', 'Restart at this place (B)'),
        fighting ? text('No system map in a dogfight.') : action('map', 'System map (Tab)'),
        ...(!view.voyaging ? [] : [fighting ? text('No galaxy chart in a dogfight.') : action('chart', 'Galaxy chart (M)')]),
        ...(!view.voyaging ? [] : [action('codex', 'Codex (N)')]),
        ...(!view.voyaging || !view.progress ? [] : [action('achievements', `Achievements (${view.progress.done} of ${view.progress.ach.length})`), action('stats', 'Lifetime stats')]),
        ...(view.voyaging || fighting || !view.hullPick ? [] : [{ kind: 'choice', id: 'hull', label: 'Practice ship (restarts the place)', value: view.hullPick.value, values: view.hullPick.values } as Row]),
        ...(view.voyaging && view.jobLines?.length ? [BLANK, text('CONTRACTS'), ...view.jobLines.map(l => text('  ' + l)), BLANK] : []),
        action('places', 'Jump to a place'),
        action('options', 'Options'),
        action('help', 'Controls'),
        // a Voyage has its save written on the way out, as leaving always does
        view.voyaging ? action('savequit', 'Save and quit') : action('menu', 'Main menu'),
      ],
      footer: `${MOVE}   Esc fly`,
    };
    case 'nochart': return {
      title: 'GALAXY CHART',
      rows: [
        text('Free flight has no chart.'),
        text('Start a voyage from the main menu to chart the galaxy.'),
        BLANK,
        BACK,
      ],
      footer: 'Enter or Esc back   M closes',
    };
    case 'nocodex': return {
      title: 'CODEX',
      rows: [
        text('Free flight has no codex.'),
        text('Start a voyage from the main menu and scan worlds (hold Q) to fill it.'),
        BLANK,
        BACK,
      ],
      footer: 'Enter or Esc back   N closes',
    };
    case 'codex': {
      const c = view.codex?.() ?? null;
      const sites = c?.sites ?? [], frags = c?.frags ?? [], logs = c?.logs ?? [], finds = c?.finds ?? [];
      if (!c || (c.total === 0 && !sites.length && !frags.length && !logs.length && !finds.length)) return {
        title: 'CODEX',
        rows: [text('Nothing scanned yet.'), text('Hold Q near a world in range to scan it.'), BLANK, BACK],
        footer: 'Enter or Esc back   N closes',
      };
      return {
        title: 'CODEX',
        rows: [
          text(`DISCOVERIES ${c.total}   NAMED ${c.named}   SURVEY ${pct(c.survey)}`),
          BLANK,
          ...c.groups.flatMap(g => [
            text(`${g.name}   ${g.scanned} OF ${g.bodies} SCANNED   ${pct(g.survey)}`),
            ...g.entries.map(e => action(entryRow(e.id), `  ${entryLabel(e)}`)),
            BLANK,
          ]),
          ...(!sites.length ? [] : [text(`SITES ${sites.length}`), ...sites.map(s => action(`s:${s.id}`, `  ${siteLabel(s)}`)), BLANK]),
          ...(!finds.length ? [] : [text(`SURFACE FINDS ${finds.reduce((n, w) => n + w.finds.length, 0)}`), ...finds.map(w => action(`w:${w.id}`, `  ${worldFindsLabel(w)}`)), BLANK]),
          ...(!frags.length ? [] : [text(`LANE FRAGMENTS ${frags.length} OF ${FRAGMENT_COUNT}`), ...frags.map((_, i) => action(`f:${i}`, `  FRAGMENT ${i + 1}`)), BLANK]),
          ...(!logs.length ? [] : [text(`SHIP LOGS ${logs.length}`), ...logs.map((l, i) => action(`l:${i}`, `  ${l.slice(0, l.indexOf(':') > 0 ? l.indexOf(':') : 24)}`)), BLANK]),
          BACK,
        ],
        footer: `${MOVE}   Esc back   N closes`,
      };
    }
    case 'lore': {
      const c = view.codex?.() ?? null, kind = arg.slice(0, 1), at = arg.slice(2);
      const site = c && kind === 's' ? findSite(c, at) : null;
      const world = c && kind === 'w' ? findWorld(c, at) : null;
      const body = site ? siteLines(site) : world ? worldFindsLines(world).flatMap(l => (l.length > 60 ? wrap(l, 60) : [l]))
        : kind === 'f' && c?.frags?.[Number(at)] ? [`LANE FRAGMENT ${Number(at) + 1} OF ${FRAGMENT_COUNT}`, '', ...wrap(c.frags[Number(at)], 60)]
        : kind === 'l' && c?.logs?.[Number(at)] ? ['SHIP LOG', '', ...wrap(c.logs[Number(at)], 60)]
        : ['Nothing here.'];
      return { title: site ? 'SITE' : world ? 'SURFACE FINDS' : kind === 'f' ? 'FRAGMENT' : kind === 'l' ? 'SHIP LOG' : 'CODEX', rows: [...body.map(text), BLANK, BACK], footer: 'Enter or Esc back' };
    }
    case 'entry': {
      const c = view.codex?.() ?? null, e = c ? findEntry(c, arg) : null;
      if (!c || !e) return { title: 'DISCOVERY', rows: [text('Nothing here.'), BLANK, BACK], footer: 'Enter or Esc back' };
      const g = c.groups.find(x => x.system === e.system);
      const [head, ...rest] = entryLines(e, g?.survey ?? 0);
      return {
        title: 'DISCOVERY',
        rows: [
          text(head), ...rest.map(text), BLANK,
          action('name', e.given ? 'Rename this world' : 'Name this world'),
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'naming': {
      if (arg === 'seed' || arg === 'sortieseed') return {
        title: arg === 'seed' ? 'GALAXY SEED' : 'SORTIE SEED',
        rows: [
          text(arg === 'seed' ? 'A number or a word: the same seed always makes the same galaxy.' : 'A number or a word: the same seed always makes the same sortie.'),
          BLANK,
          text(`SEED  ${buf}_   ${buf.length}/${NAME_MAX}`),
          BLANK,
          action('confirm', 'Use this seed'),
          action('back', 'Keep the random seed'),
        ],
        footer: 'Type A-Z 0-9 space -   Enter confirm   Esc keep',
      };
      const c = view.codex?.() ?? null, e = c ? findEntry(c, arg) : null;
      return {
        title: 'NAME THIS WORLD',
        rows: [
          text(e ? `${e.catalogue}   ${e.body}` : ''),
          BLANK,
          text(`NAME  ${buf}_   ${buf.length}/${NAME_MAX}`),
          BLANK,
          action('confirm', 'Confirm the name'),
          action('back', 'Keep the catalogue name'),
        ],
        footer: 'Type A-Z 0-9 space -   Enter confirm   Esc keep',
      };
    }
    case 'modeask': {   // P15a: every mode choice asks the same confirm, Launch first, on every input (a stray Enter or tap never starts a mode)
      const m = MODE_ASK[arg] ?? MODE_ASK.fly;
      return { title: m.title, rows: [...m.lines.map(l => text(l)), BLANK, action('modego', m.go), BACK], footer: `${MOVE}   Esc back` };
    }
    case 'sortie': {
      const so = view.sortie;
      if (!so) return { title: 'SORTIE', rows: [text('Not available.'), BLANK, BACK], footer: 'Enter or Esc back' };
      return {
        title: 'SORTIE',
        rows: [
          text('Eight stages, six objectives, one score. Every ship is open'),
          text('with a standard loadout. Your voyage is not touched.'),
          text('Hard: tougher raiders, fewer pickups, no shield regen, x1.5.'),
          BLANK,
          { kind: 'choice', id: 'shull', label: 'Ship', value: so.hull, values: so.hulls } as Row,
          { kind: 'choice', id: 'sdiff', label: 'Difficulty', value: so.hard ? 'hard' : 'normal', values: [['normal', 'Normal'], ['hard', 'Hard']] } as Row,
          { kind: 'choice', id: 'sseed', label: 'Seed', value: so.seedMode, values: [['random', `Random  ${so.seedMode === 'random' ? so.seed : ''}`], ['daily', `Daily ${so.date}  ${so.seedMode === 'daily' ? so.seed : ''}`], ...(so.typed ? [['typed', `Typed  ${so.seedMode === 'typed' ? so.seed : ''}`] as const] : [])] } as Row,
          action('sortieseed', '   Type a seed'),
          BLANK,
          text(so.best),
          ...(so.top.length ? [text('TOP RUNS'), ...so.top.map(l => text('  ' + l))] : []),
          text(so.ach),
          ...(so.note ? [text(so.note)] : []),
          BLANK,
          action('sortiego', 'Launch the sortie'),
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'places': return {
      title: 'JUMP TO',
      rows: [
        ...(view.voyaging && view.system ? view.system.bodies.flatMap((b, i) => [
          text(b.name),
          ...b.starts.map(st => action(`go:${i}:${st.id}`,
            `  ${st.label}${i === view.system!.body && st.id === view.system!.start ? ' (here)' : ''}`)),
          BLANK,
        ]) : [
          // Free flight: HELIX's six, then the bodies of the systems the save has visited
          ...(!view.voyaging && view.visited?.length ? [text('HELIX'), BLANK] : []),
          ...DEST_IDS.flatMap(dest => [
            text(DESTS[dest].name),
            ...DESTS[dest].starts.map(start => action(`go:${dest}:${start}`,
              `  ${startLabel(dest, start)}${!view.system && dest === here.dest && start === here.start ? ' (here)' : ''}`)),
            BLANK,
          ]),
          ...(view.voyaging ? [] : view.visited ?? []).flatMap(sys => [
            text(sys.name), BLANK,
            ...sys.bodies.flatMap((b, i) => [
              text(b.name),
              ...b.starts.map(st => action(goId(sys.id, i, st.id),
                `  ${st.label}${view.system?.id === sys.id && i === view.system.body && st.id === view.system.start ? ' (here)' : ''}`)),
              BLANK,
            ]),
          ]),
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
        { kind: 'choice', id: 'ui', label: 'UI size', value: view.ui ?? DEFAULT_UI, values: UI_LEVELS.map(l => [l, UI_LABEL[l]] as const) },
        ...(touch.on ? [] : [{ kind: 'choice', id: 'hudTier', label: 'HUD density (H cycles)', value: view.hudTier ?? DEFAULT_TIER, values: HUD_TIERS.map(t => [t, TIER_LABEL[t]] as const) } as Row]),
        { kind: 'choice', id: 'radio', label: 'Ship radio chatter', value: view.radio === false ? '0' : '1', values: [['0', 'off'], ['1', 'on']] },
        ...(view.guide === undefined ? [] : [{ kind: 'choice', id: 'guide', label: 'First-hour guide (Voyage)', value: view.guide ? '1' : '0', values: [['0', 'off'], ['1', 'on']] } as Row]),
        // ---- P10 audio block (audioBus.ts prefs, kept apart from the save)
        ...AUDIO_ROWS(),
        { kind: 'choice', id: 'hints', label: 'Show key hints', value: view.hints === false ? '0' : '1', values: [['0', 'off'], ['1', 'on']] },
        { kind: 'choice', id: 'debug', label: 'Show debug readout', value: view.debug ? '1' : '0', values: [['0', 'off'], ['1', 'on']] },
        BLANK,
        BACK,
      ],
      footer: 'Arrows or WASD move and change   Esc back',
    };
    case 'destroyed': if (view.sortie?.end) {
      const e = view.sortie.end;
      return {
        title: e.victory ? 'SORTIE COMPLETE' : 'SORTIE LOST',
        rows: [
          text(e.head), BLANK,
          ...e.lines.map(([a, b]) => text(`${a.padEnd(24)}${b.padStart(10)}`)),
          ...(e.beat.length ? [BLANK, ...e.beat.map(text)] : []),
          ...(e.ach.length ? e.ach.map(text) : []),
          BLANK,
          action('relaunch', 'Fly again (same seed)'),
          action('sortienext', 'New random seed'),
          action('menu', 'Main menu'),
        ],
        footer: MOVE,
      };
    } else return {
      title: 'DESTROYED',
      rows: [
        text(view.lost?.by ? `Your ship was destroyed by a ${view.lost.by}.` : 'Your ship was lost: a collision, a hazard or too long under fire.'),
        text(view.lost?.hint ? `Next time: ${view.lost.hint.toLowerCase()}.` : 'Next time: watch the HULL bar, fly away from trouble and dock (free repair).'),
        text(view.lost?.data ? `${Math.round(view.lost.data)} of unsold survey data, your cargo and the materials in the bay are gone.` : 'Unsold survey data, cargo and the materials in the bay are gone.'),
        text('Scrap, relics, your discoveries, your ship systems and what is in the vaults are kept.'),
        text(`You relaunch from ${view.lost?.at ?? 'the HELIX station'} with a reserve tank and a whole hull.`),
        BLANK,
        action('relaunch', 'Relaunch'),
        action('savequit', 'Save and quit'),
      ],
      footer: MOVE,
    };
    case 'docked': {
      const d = view.docked, look = lookOfDef({ type: d?.type ?? 0, base: d?.base ?? 0 });
      const svc = (id: string, label: string): Row => { const r = rowInfo(id); return { kind: 'action', id, label, glyph: r.glyph, rgb: CAT_RGB[r.cat], desc: r.desc }; };
      return {
        title: `${d?.name ?? 'STATION'}   SCRAP ${d?.scrap ?? 0}${d?.parts !== undefined ? `   RELICS ${d.parts}` : ''}`,
        rows: [
          ...(d?.type !== undefined ? look.emblem.map((l): Row => ({ kind: 'text', text: l, rgb: look.accent, centre: true })) : []),
          ...(d?.type !== undefined ? [{ kind: 'text', text: `${look.word}  ·  ${d.system ?? '?'} SYSTEM  ·  ${look.blurb}`, rgb: look.tag, centre: true } as Row] : []),
          ...(d?.guide ? [{ kind: 'text', text: `NEXT  ${d.guide}`, rgb: STYLE.sel, centre: d.type !== undefined } as Row] : []),
          ...(d?.standing ? [{ kind: 'text', text: d.standing, rgb: d.standingWord ? standingRgb(d.standingWord) : undefined, centre: d.type !== undefined } as Row] : []),
          ...(d?.type !== undefined ? [BLANK] : []),
          text(d?.note || (d?.repaired ? 'Hull and shield repaired, boost refilled. No charge.' : 'Hull, shield and boost are whole. Voyage saved.')),
          BLANK,
          ...(d?.rows ?? [{ id: 'undock', label: 'UNDOCK' }]).map(r => svc(r.id, r.label)),
          BLANK,
          ...(view.progress ? [svc('achievements', `Achievements (${view.progress.done} of ${view.progress.ach.length})`), svc('stats', 'Lifetime stats')] : []),
          svc('options', 'Options'),
          svc('help', 'Controls'),
          svc('savequit', 'Save and quit'),
        ],
        footer: 'Arrows or W S move   Enter select   Esc stays docked',
      };
    }
    case 'sell': {
      const d = view.docked;
      return {
        title: 'SELL DATA',
        rows: [
          text(d?.sell.units && d.sell.ore ? `Sell ${d.sell.units} units of survey data and ${d.sell.ore} ore for ${d.sell.scrap + (d.sell.oreScrap ?? 0)} scrap?`
            : d?.sell.units ? `Sell ${d.sell.units} units of survey data for ${d.sell.scrap} scrap?`
            : d?.sell.ore ? `Sell ${d.sell.ore} ore for ${d.sell.oreScrap} scrap?` : 'No survey data or ore to sell.'),
          text(d?.sell.ore ? 'The data and the ore are used up in the sale.' : 'The data is used up in the sale.'),
          BLANK,
          ...(d?.sell.units || d?.sell.ore ? [action('sellyes', 'Sell')] : []),
          action('back', d?.sell.units || d?.sell.ore ? 'Keep it' : 'Back'),
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'modules': {
      const d = view.docked, mods = d?.modules ?? [];
      return {
        title: `MODULES   SCRAP ${d?.scrap ?? 0}   RELICS ${d?.parts ?? 0}`,
        rows: [
          text(d?.note || 'Select a module to install its next level.'),
          BLANK,
          ...mods.flatMap((m): Row[] => [action(`mod:${m.i}`, rowLabel(m)), text(m.max ? '   FULLY UPGRADED' : `   NEXT: ${m.next}`)]),
          BLANK,
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'hangar': {
      const d = view.docked, hulls = d?.hangar ?? [], flying = hulls.find(h => h.state === 'flying');
      const status = (h: HullRow): string => h.state === 'flying' ? 'FLYING' : h.state === 'owned' ? 'OWNED' : h.state === 'locked' ? 'LOCKED' : `${h.price} SCRAP`;
      return {
        title: `HANGAR   SCRAP ${d?.scrap ?? 0}   FLYING ${flying?.name ?? '?'}`, side: 'dock',
        rows: [
          text(d?.note || (touch.on ? 'Tap a hull to see it turn.\nModules, scrap and cargo\ncome with you; the hold\nmust fit.' : 'Select a hull to see it turn in the bay. Modules, scrap and cargo come with you; the hold must fit.')),
          BLANK,
          ...hulls.map(h => action(`hull:${h.id}`, `${h.name.padEnd(8)}${h.role.padEnd(13)}${status(h)}`)),
          BLANK,
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'hullview': {
      const d = view.docked, h = d?.hangar?.find(x => x.id === arg);
      if (!h) return { title: 'HANGAR', side: 'dock', rows: [text('That hull is gone.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      const flying = d?.hangar?.find(x => x.state === 'flying');
      return {
        title: `${h.name}  ${h.role}   ${h.state === 'flying' ? 'FLYING' : h.state === 'owned' ? 'OWNED' : `${h.price} SCRAP`}`, side: 'dock',
        rows: [
          text(touch.on ? `${h.quirk}.\nHANDLING ${h.handling}.` : `${h.quirk}.  HANDLING ${h.handling}.`),
          BLANK,
          ...h.bars.map(b => text(`${b.label.padEnd(7)}${barText(b.frac)}  ${b.text}`)),
          BLANK,
          ...(h.state === 'locked' ? [text(`LOCKED: ${h.goal}`), text(`PROGRESS ${pct(h.progress)}`)]
            : h.state === 'scrap' ? [text(`You need ${h.price} scrap, you have ${d?.scrap ?? 0}.`)] : []),
          ...(h.state === 'buy' ? [action('hull-buy', `Buy for ${h.price} scrap`)] : []),
          ...(h.state === 'owned' ? [action('hull-fly', `Fly the ${h.name} (hold ${h.hold})`)] : []),
          ...(h.state === 'owned' && h.trade > 0 ? [action('hull-sell', `Trade in for ${h.trade} scrap`)] : []),
          ...(h.state === 'flying' ? [text(flying && h.id === 'wren' ? 'You are flying the Wren.' : `You are flying the ${h.name}.`)] : []),
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'home': {
      const h = view.docked?.home, d = view.docked, look = lookOfDef({ type: d?.type ?? 0, base: d?.base ?? 0 });
      if (!h) return { title: 'HOME BASE', rows: [text('A voyage keeps a base.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      const dim = (t: string): Row => ({ kind: 'text', text: t, rgb: [0.62, 0.62, 0.68] });
      if (h.state === 'none') return {
        title: `HOME BASE   SCRAP ${d?.scrap ?? 0}`,
        rows: [
          ...(d?.base ? [] : look.emblem.map((l): Row => ({ kind: 'text', text: l, rgb: CAT_RGB.jobs, centre: true }))),
          text(touch.on ? 'Claim this station as\nyour home base: hangar,\nvault, workshop, trophy\nroom and command table.\nIt is yours for good.' : 'Claim this station as your home base: a hangar, a vault, a workshop, a trophy room and a command table, all upgradeable. It is yours for good.'),
          BLANK,
          ...(h.claim.ok ? [action('claim:0', `Claim the base for ${h.claim.cost} scrap`)] : [dim(h.claim.why)]),
          text(touch.on ? `Needs ${h.claim.cost} scrap, three\nstations docked at, and not\nHELIX.` : `It needs ${h.claim.cost} scrap, three stations docked at, and a station other than HELIX.`),
          BLANK, BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
      if (h.state === 'away') return {
        title: 'HOME BASE',
        rows: [text(h.head[0] ?? ''), text(touch.on ? 'Fly there and dock to use\nit. Core level 2 makes it\nyour relaunch point.' : 'Fly there and dock to use it. From core level 2 it is also where you relaunch after a loss.'), BLANK, BACK],
        footer: `${MOVE}   Esc back`,
      };
      return {
        title: `HOME BASE   SCRAP ${d?.scrap ?? 0}`, side: 'dock',
        rows: [
          ...look.emblem.map((l): Row => ({ kind: 'text', text: l, rgb: look.accent, centre: true })),
          { kind: 'text', text: h.head[0] ?? '', rgb: look.tag, centre: true },
          text(d?.homeNote?.key === 'home:' ? d.homeNote.text : (touch.on ? 'Tap a room to enter it.' : 'Select a room to enter it.')),
          BLANK,
          ...h.rooms.map(r => ({ kind: 'action', id: `room:${r.id}`, label: `${r.name.padEnd(14)}${'■'.repeat(r.level)}${'□'.repeat(3 - r.level)}  ${r.line}`, glyph: '◆', rgb: look.accent } as Row)),
          BLANK,
          ...(h.core.ok ? [action('core:0', h.core.next)] : [dim(h.core.next), ...(h.core.level < 3 ? [dim(h.core.why)] : [])]),
          BLANK, BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'room': {
      const h = view.docked?.home, r = h?.room[arg ?? ''], d = view.docked;
      if (!h || !r) return { title: 'HOME BASE', rows: [text('That room is closed.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      const dim = (t: string): Row => ({ kind: 'text', text: t, rgb: [0.62, 0.62, 0.68] });
      const look = lookOfDef({ type: d?.type ?? 0, base: d?.base ?? 0 });
      return {
        title: `${r.title}   SCRAP ${d?.scrap ?? 0}`, side: d?.home?.state === 'here' ? 'dock' : undefined,
        rows: [
          ...(arg === 'table' ? r.lines.map((l): Row => ({ kind: 'text', text: l, rgb: look.tag })) : r.lines.map((l): Row => ({ kind: 'text', text: l, rgb: arg === 'trophy' && l.startsWith('*') ? [2.0, 1.7, 0.5] : undefined }))),
          ...(d?.homeNote?.key === `room:${arg}` ? [BLANK, { kind: 'text', text: d.homeNote.text, rgb: STYLE.sel } as Row] : []),
          BLANK,
          ...r.actions.flatMap((a): Row[] => a.ok ? [action(a.id, a.label)] : [dim(`${a.label}${a.why ? `  [${a.why}]` : ''}`)]),
          BLANK, BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'achievements': {
      const p = view.progress;
      if (!p) return { title: 'ACHIEVEMENTS', rows: [text('A voyage keeps achievements.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      const rows: Row[] = [text(`${p.done} OF ${p.ach.length} UNLOCKED`), BLANK];
      let group = '';
      for (const a of p.ach) {
        if (a.group !== group) { group = a.group; if (rows.length > 2) rows.push(BLANK); rows.push({ kind: 'text', text: group, rgb: STYLE.title }); }
        rows.push({ kind: 'text', text: `${a.done ? '[X]' : '[ ]'} ${a.name.padEnd(20)}${a.done ? a.desc : `${a.desc}  ${pct(a.pct)}`}`, rgb: a.done ? [0.55, 1.9, 0.7] : undefined });
      }
      return { title: 'ACHIEVEMENTS', rows: [...rows, BLANK, BACK], footer: `${MOVE}   Esc back` };
    }
    case 'stats': {
      const p = view.progress;
      return { title: 'LIFETIME STATS', rows: [...(p?.stats.map(([k, v]) => text(`${k.padEnd(22)}${v}`)) ?? [text('A voyage keeps stats.')]), BLANK, BACK], footer: `${MOVE}   Esc back` };
    }
    case 'trade': {
      const d = view.docked, t = d?.trade;
      return {
        title: `TRADE   SCRAP ${d?.scrap ?? 0}   HOLD ${t?.used ?? 0}/${t?.cap ?? 0}`,
        rows: [
          text(d?.note || 'Buy where goods are cheap, sell where they are dear.'),
          ...(t?.hint ?? []).map((l): Row => ({ kind: 'text', text: l, rgb: STYLE.sel })),
          BLANK,
          ...(t?.goods ?? []).map(g => action(`good:${g.com}`, goodLabel(g))),
          BLANK,
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'tradegood': {
      const d = view.docked, t = d?.trade, g = t?.goods.find(x => `${x.com}` === arg);
      if (!g || !t) return { title: 'TRADE', rows: [text('Nothing to trade.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      const o = (id: string, label: string, q: { n: number; total: number }, want: number, verb: string): Row[] =>
        q.n > 0 ? [action(id, `${label}  ${q.n < want && want < 999 ? q.n + ' for ' : ''}${q.total} scrap`)] : [text(`   ${verb}: ${id.startsWith('tb') ? (t.used >= t.cap ? 'HOLD FULL' : 'NOT ENOUGH SCRAP') : 'NONE HELD'}`)];
      return {
        title: `${g.name}   SCRAP ${d?.scrap ?? 0}   HOLD ${t.used}/${t.cap}`,
        rows: [
          text(d?.note || `Buy ${g.buy}, sell ${g.sell} a unit here.`),
          text(`You hold ${g.have}${g.have > 0 ? `, paid ${g.avg} each on average` : ''}.`),
          ...(g.seen ? [{ kind: 'text', text: g.seen, rgb: STYLE.sel } as Row] : []),
          BLANK,
          ...o(`tb:${g.com}:1`, 'Buy 1  ', g.buy1, 1, 'BUY'),
          ...o(`tb:${g.com}:10`, 'Buy 10 ', g.buy10, 10, 'BUY 10'),
          ...o(`tb:${g.com}:-1`, 'Buy max', g.buyMax, 999, 'BUY MAX'),
          ...o(`ts:${g.com}:1`, 'Sell 1 ', g.sell1, 1, 'SELL'),
          ...o(`ts:${g.com}:10`, 'Sell 10', g.sell10, 10, 'SELL 10'),
          ...o(`ts:${g.com}:-1`, 'Sell all', g.sellAll, 999, 'SELL ALL'),
          BLANK,
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'modbuy': {
      const d = view.docked, m = d?.modules?.find(x => `${x.i}` === arg);
      if (!m || m.max) return { title: 'MODULES', rows: [text('Nothing more to install.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      const cost = `${m.scrap} scrap${m.ore ? `${m.parts ? ',' : ' and'} ${m.ore} ore` : ''}${m.parts ? ` and ${m.parts} relic${m.parts > 1 ? 's' : ''}` : ''}`;
      return {
        title: `${m.name} LEVEL ${m.level + 1}`,
        rows: [
          text(m.why === '' ? `Install level ${m.level + 1} for ${cost}?` : m.why === 'scrap' ? `Not enough scrap: it needs ${m.scrap}, you have ${d?.scrap ?? 0}.` : m.why === 'ore' ? `Not enough ore: the frame needs ${m.ore}, you have ${d?.ore ?? 0}.` : `Not enough relics: it needs ${m.parts}, you have ${d?.parts ?? 0}.`),
          text(m.next),
          BLANK,
          ...(m.why === '' ? [action('modyes', 'Install')] : []),
          action('back', m.why === '' ? 'Keep my scrap' : 'Back'),
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'jobs': {
      const d = view.docked, j = d?.jobs;
      return {
        title: `CONTRACTS   ACTIVE ${j?.active.length ?? 0}/3`,
        rows: [
          text(d?.note || d?.standing || 'Take work here; the better jobs need standing.'),
          BLANK,
          text(j?.active.length ? 'ACTIVE' : 'NO ACTIVE JOBS'),
          ...(j?.active ?? []).flatMap((r, i): Row[] => [action(`act:${i}`, r.title), text(`   ${r.progress}`)]),
          BLANK,
          text(j?.offers.length ? 'OFFERS' : 'NO OFFERS RIGHT NOW'),
          ...(j?.offers ?? []).map((r, i) => action(`off:${i}`, r.title + (r.why ? '  [' + r.why + ']' : ''))),
          BLANK,
          BACK,
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'jobview': {
      const j = view.docked?.jobs, active = arg.startsWith('a'), r = (active ? j?.active : j?.offers)?.[Number(arg.slice(1))];
      if (!r) return { title: 'CONTRACTS', rows: [text('That job is gone.'), BLANK, BACK], footer: `${MOVE}   Esc back` };
      return {
        title: active ? 'ACTIVE JOB' : 'OFFER',
        rows: [
          text(r.title),
          ...r.detail.map(t => text(t)),
          ...(active ? [text(`Progress: ${r.progress}`)] : r.why ? [text(r.why)] : []),
          BLANK,
          ...(active ? [action('jobabandon', 'Abandon (costs a little standing)')] : r.why ? [] : [action('jobyes', 'Accept')]),
          action('back', active ? 'Keep it' : 'Back'),
        ],
        footer: `${MOVE}   Esc back`,
      };
    }
    case 'erase': return {
      title: 'NEW VOYAGE',
      rows: [
        text(view.voyage?.uncopied ? 'The saved voyage could not be read or copied; it will be lost for good.'
          : view.voyage?.aside ? 'The saved voyage could not be read; a copy stays, and a new one is begun.'
          : 'Your saved voyage will be erased and a new one begun.'),
        BLANK,
        action('erase', 'Erase it and begin anew'),
        action('back', 'Keep my voyage'),
      ],
      footer: `${MOVE}   Esc back`,
    };
    case 'help': return {
      title: 'CONTROLS',
      rows: [
        ...(view.voyaging && !fighting ? [text(FIRST_HOUR), BLANK,
          ...(view.guide === undefined ? [] : [{ kind: 'choice', id: 'guide', label: 'First-hour guide', value: view.guide ? '1' : '0', values: [['0', 'off'], ['1', 'on (starts again)']] } as Row, BLANK])] : []),
        text(root === 'title' ? HELP.title : fighting ? HELP.fight : HELP.free), BLANK, BACK],
      footer: 'Up and down read on   Esc back',
    };
  }
}

/** The screens open, the root first, and what keys and the mouse do on the top one. */
export class Menu {
  private stack: { screen: Screen; state: PanelState; arg?: string; buf?: string }[] = [];
  /** The top screen as laid out: a panel, or the map. */
  private shown: Layout | null = null;
  private chart: MapLayout | null = null;
  private galaxyShown: ChartLayout | null = null;
  /** The galaxy chart's line under the news: why ENGAGE was refused. */
  private note = '';
  /** The galaxy chart's filter (keys 1-4) and the destination of the route plotted (R), -1 for none; they outlast the chart being closed. */
  private chartFilter: Filter = 'all';
  /** The system map's zoom and centre (+ - I J K L C 0); the whole system each time it opens. */
  private mapView: MapView = VIEW0;
  private routeTo = -1;
  /** A new or continued voyage: the last one's route, filter and map view mean nothing in it. */
  forget(): void { this.routeTo = -1; this.chartFilter = 'all'; this.mapView = VIEW0; this.invalidate(); }
  private cols = 80;
  private rows = 24;
  private openedAt = 0;
  /** The cell the pointer was last seen over (-1: not since a screen opened); the last selected row of each sub-screen (options). */
  private hoverAt = -1; private hoverFor = ''; private readonly memo = new Map<string, string>();
  /** The map was opened from flight: Tab closes it and flies again. */
  private fromFlight = false;
  /** Help came straight from flight (P12b: on a phone BACK then flies on, not to the pause screen). */
  private helpFromFlight = false;

  constructor(private readonly view: () => MenuView, root: Root, now: number) { this.open(root, now); }

  get root(): Root { return this.stack[0].screen as Root; }
  get screen(): Screen { return this.top.screen; }
  /** The selected row's id on the top screen (for the harness). */
  get selected(): string { return this.top.state.sel; }
  /** Which screen (and room) is on top, as a key: the page notes what a home operation did against it. */
  get screenKey(): string { return `${this.top.screen}:${this.top.arg ?? ''}`; }
  /** The system selected on the galaxy chart while it is up, else null. */
  /** The hull the hangar shows: the selected row of the list, or the hull being looked at; null when the hangar is not up. */
  hangarHull(): string | null {
    const t = this.top;
    if (t.screen === 'hullview') return t.arg ?? null;
    return t.screen === 'hangar' && t.state.sel.startsWith('hull:') ? t.state.sel.slice(5) : null;
  }
  chartSystem(): number | null { return this.top.screen === 'chart' ? Number(this.top.state.sel) : null; }
  private get top(): { screen: Screen; state: PanelState; arg?: string; buf?: string } { return this.stack[this.stack.length - 1]; }

  /** A root screen anew, its first action selected. `now`: the page's clock in ms. */
  open(root: Root, now: number): void {
    this.stack = [{ screen: root, state: newState(rootFirst(root, this.view())) }];
    this.hoverFor = '';   // a root opens on its primary action; the mouse has to move before it can change the row
    this.openedAt = now;
    this.helpFromFlight = false;
    this.invalidate();
  }

  /** The help screen straight from flight (just paused), over the pause screen. */
  openHelp(now: number): void {
    this.open('pause', now);
    this.stack.push({ screen: 'help', state: newState('') });
    this.helpFromFlight = true;
    this.invalidate();
  }

  /** The system map straight from flight (just paused), over the pause screen. */
  openMap(now: number): void {
    this.open('pause', now);
    this.showMap(true);
  }

  /** The galaxy chart straight from flight (just paused), over the pause screen: a Voyage's chart, or the note that
   *  Free flight has none. */
  openChart(now: number): void {
    this.open('pause', now);
    this.showChart(true);
  }

  /** The codex straight from flight (just paused), over the pause screen: a Voyage's, or the note that Free flight has none. */
  openCodex(now: number): void {
    this.open('pause', now);
    this.showCodex(true);
  }

  /** The name being typed, while the naming screen is up (else null). */
  get typing(): string | null { return this.top.screen === 'naming' ? this.top.buf ?? '' : null; }

  /** What the screens read from has changed. */
  invalidate(): void { this.shown = null; this.chart = null; this.galaxyShown = null; this.needed = null; }

  private needed: { cols: number; rows: number } | null = null;
  /** The grid, columns x rows, the top screen wants to be read without scrolling (a long list scrolls past 24 rows): the
   *  interface shrinks a step when a larger size would not give it. */
  need(): { cols: number; rows: number } {
    if (this.needed) return this.needed;
    const s = this.screen;
    if (s === 'map') return this.needed = NEED.map;
    if (s === 'chart') return this.needed = NEED.chart;
    const top = this.top, big = layoutPanel(panelOf(top.screen as PanelScreen, this.view(), this.root, top.arg, top.buf), top.state, 999, 999);
    return this.needed = { cols: Math.min(NEED.panelCols, big.box.w), rows: Math.min(NEED.panelRows, big.box.h) };
  }

  /** What to paint: the top screen for a grid of this size, made anew only after a change. */
  picture(cols = this.cols, rows = this.rows): Painted {
    return this.screen === 'map' ? this.map(cols, rows) : this.screen === 'chart' ? this.galaxy(cols, rows) : this.layout(cols, rows);
  }

  /** The top screen, which is a panel, for a grid of this size: made anew only after a change. */
  layout(cols = this.cols, rows = this.rows): Layout {
    this.sized(cols, rows);
    if (!this.shown) {
      const top = this.top;
      this.shown = layoutPanel(panelOf(top.screen as PanelScreen, this.view(), this.root, top.arg, top.buf), top.state, cols, rows);
      top.state = this.shown.state;
    }
    return this.shown;
  }

  /** The top screen, which is the map, likewise. Its state's `sel` is the selected body's index. */
  map(cols = this.cols, rows = this.rows): MapLayout {
    this.sized(cols, rows);
    return this.chart ??= layoutMap(this.view().chart(), Number(this.top.state.sel), cols, rows, this.mapView);
  }

  /** The top screen, which is the galaxy chart, likewise. Its state's `sel` is the selected system's id. */
  galaxy(cols = this.cols, rows = this.rows): ChartLayout {
    this.sized(cols, rows);
    if (this.galaxyShown) return this.galaxyShown;
    const g = this.view().galaxy?.() as GalaxyChart;
    return this.galaxyShown = layoutChart(g, Number(this.top.state.sel), cols, rows, this.note, { filter: this.chartFilter, route: this.routeOf(g) });
  }

  /** The route plotted, from where the ship is now (none once it has arrived, or when no way is known any more). */
  private routeOf(g: GalaxyChart | null | undefined): Route | null {
    if (!g || this.routeTo < 0) return null;
    if (this.routeTo === g.current) { this.routeTo = -1; return null; }
    return planRoute(g, this.routeTo);
  }

  /** The galaxy chart's own keys: the filters, next and previous system, plotting a route and going along it. */
  private chartAct(code: string, repeat: boolean): Command | null | undefined {
    const act = chartKeyOf(code), g = this.view().galaxy?.();
    if (!act || !g) return undefined;
    const sel = Number(this.top.state.sel);
    if (repeat && act.t !== 'cycle') return null;
    switch (act.t) {
      case 'filter': this.chartFilter = act.f; this.note = ''; break;
      case 'cycle': this.select(cycle(g.systems, sel, act.dir, this.chartFilter)); break;
      case 'home': this.select(g.current); break;
      case 'route': {
        if (this.routeTo === sel) { this.routeTo = -1; this.note = ''; break; }
        const r = planRoute(g, sel);
        this.routeTo = r ? sel : this.routeTo;
        this.note = r ? '' : sel === g.current ? 'YOU ARE HERE' : 'NO ROUTE: NO CHAIN OF KNOWN SYSTEMS WITHIN RANGE';
        break;
      }
      case 'go': {
        const to = this.routeTo >= 0 && this.routeTo !== g.current ? this.routeTo : sel, r = planRoute(g, to);
        if (!r) { this.note = to === g.current ? 'YOU ARE HERE' : 'NO ROUTE: NO CHAIN OF KNOWN SYSTEMS WITHIN RANGE'; break; }
        this.routeTo = to;
        this.select(r.path[1]);
        const cmd = this.takeChart({ selected: r.path[1], event: 'engage' });
        if (cmd && r.hops.length > 1) this.note = `ROUTE: HOP 1 OF ${r.hops.length}, ${r.fuel} FUEL IN ALL`;
        return cmd;
      }
    }
    this.invalidate();
    return null;
  }

  /** The system map's own keys: zoom, pan, centre on the selected body, the whole system. */
  private mapAct(code: string, repeat: boolean): boolean {
    const act = mapKeyOf(code);
    if (!act) return false;
    if (repeat && act.t !== 'pan' && act.t !== 'zoom') return true;
    const lay = this.map(), b = lay.chart.bodies[lay.selected];
    const was = this.mapView;
    this.mapView = stepView(was, act, lay.colUnits, b ? { x: b.x, z: b.z } : null);
    if (this.mapView !== was) this.invalidate();
    return true;
  }

  private select(id: number): void {
    if (String(id) !== this.top.state.sel) { this.top.state = newState(String(id)); this.note = ''; }
  }

  private sized(cols: number, rows: number): void {
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols; this.rows = rows;
    this.invalidate();
  }

  /** A key (KeyboardEvent.code). `modified`: Ctrl, Alt or Meta is down. `locked`: the mouse was captured. */
  key(code: string, repeat: boolean, modified: boolean, locked: boolean, now: number, ch = ''): Taken {
    const taken = (command: Command | null = null): Taken => ({ taken: true, command });
    // a name being typed: every key is the entry's, none reaches the flight
    // (Ctrl, Alt, Meta and the function keys stay the browser's)
    if (this.screen === 'naming') return modified || /^F\d+$/.test(code) ? { taken: false, command: null } : taken(this.typeName(code, repeat, ch));
    // the galaxy chart's own keys (1-4 filters, N P cycle, R route, G go, Home), before the codex key that N is elsewhere
    if (this.screen === 'chart' && !modified) {
      const done = this.chartAct(code, repeat);
      if (done !== undefined) return taken(done);
    }
    if (this.screen === 'map' && !modified && this.mapAct(code, repeat)) return taken();
    // the codex key: as M does for the chart
    if (code === 'KeyN' && !modified) {
      if (repeat) return taken();
      if (CODEX_SCREENS.has(this.screen)) return taken(this.closeCodex());
      if (this.screen === 'pause') this.showCodex(false);
      return taken();
    }
    // the map key: opens it from the pause screen of a free flight and closes it; never moves the browser's focus
    if (code === 'Tab' && !modified) {
      if (repeat) return taken();
      if (this.screen === 'map' || this.screen === 'chart' || this.screen === 'nochart') return taken(this.closeMap());
      if (this.screen === 'pause' && !this.view().fighting) this.showMap(false);
      return taken();
    }
    // the chart key: as Tab does for the map, and not in a fight (there the key is the sound's)
    if (code === 'KeyM' && !modified && !this.view().fighting) {
      if (repeat) return taken();
      if (this.screen === 'chart' || this.screen === 'nochart') return taken(this.closeMap());
      if (this.screen === 'pause') this.showChart(false);
      return taken();
    }
    const key = modified ? null : keyOf(code);
    if (!key) return { taken: !modified && (this.screen === 'map' || this.screen === 'chart') && NOT_UNDER_MAP.has(code), command: null };
    // held down, only the arrows run on: a letter held for thrust when the flight paused must not
    if (repeat && (key === 'enter' || key === 'back' || !code.startsWith('Arrow'))) return taken();
    if (this.screen === 'map') return taken(this.takeMap(pressMap(this.map(), key)));
    if (this.screen === 'chart') return taken(this.takeChart(pressChart(this.galaxy(), key)));
    if (key === 'back' && this.stack.length === 1 && (locked || now - this.openedAt < ESC_GUARD_MS)) return taken();
    const { state, event } = press(this.layout(), key);
    return taken(this.take(state, event));
  }

  /** The mouse over a cell. On the map it chooses nothing: a click does. */
  hover(col: number, row: number): void {
    if (this.screen === 'map' || this.screen === 'chart') return;
    // P15a: a pointer resting where a menu opens (browsers send a mouse move when the picture under it changes) must not move the cursor:
    // the first hover after a screen opens only notes where the pointer is; the cursor follows once it is over another cell
    const k = row * 4096 + col, at = `${this.stack.length}${this.screen}`;
    if (at !== this.hoverFor || k === this.hoverAt) { this.hoverFor = at; this.hoverAt = k; return; }
    this.hoverAt = k;
    this.move(hover(this.layout(), col, row));
  }

  wheel(dir: -1 | 1): void { if (this.screen !== 'map' && this.screen !== 'chart') this.move(wheel(this.layout(), dir)); }

  /** A click at a cell. Not taken: one on the picture beside the pause screen, which is a click to fly. */
  click(col: number, row: number): Taken {
    if (this.screen === 'map') return { taken: true, command: this.takeMap(clickMap(this.map(), col, row)) };
    if (this.screen === 'chart') return { taken: true, command: this.takeChart(clickChart(this.galaxy(), col, row)) };
    const layout = this.layout(), { x, y, w, h } = layout.box;
    const inside = (col >= x && col < x + w && row >= y && row < y + h) || !!hitAt(layout, col, row);
    if (!inside) return { taken: !(this.stack.length === 1 && this.root === 'pause'), command: null };
    const { state, event } = click(layout, col, row);
    return { taken: true, command: this.take(state, event) };
  }

  private showMap(fromFlight: boolean): void {
    const { course, you } = this.view().chart();
    this.fromFlight = fromFlight;
    this.mapView = VIEW0;
    this.stack.push({ screen: 'map', state: newState(String(course >= 0 ? course : you.at)) });
    this.invalidate();
  }

  private showCodex(fromFlight: boolean): void {
    this.fromFlight = fromFlight;
    const c = this.view().codex?.() ?? null;
    this.stack.push(c ? { screen: 'codex', state: newState('') } : { screen: 'nocodex', state: newState('back') });
    this.invalidate();
  }

  /** N on a codex screen: back to where it was opened from. */
  private closeCodex(): Command | null {
    while (this.stack.length > 1 && CODEX_SCREENS.has(this.top.screen)) this.stack.pop();
    this.invalidate();
    return this.fromFlight ? { type: 'resume' } : null;
  }

  /** A key while a name is typed: characters and Backspace edit it, Enter keeps it, Esc leaves it. Never a command but
   *  the name itself. */
  private typeName(code: string, repeat: boolean, ch: string): Command | null {
    const top = this.top;
    if (code === 'Escape') { if (!repeat) { this.stack.pop(); this.invalidate(); } return null; }
    if (code === 'Enter' || code === 'NumpadEnter') return repeat ? null : this.confirmName();
    const key = entryKey(code, ch), buf = top.buf ?? '', next = key ? typeInto(buf, key) : buf;
    if (next !== buf) { top.buf = next; this.invalidate(); }
    return null;
  }

  /** The name typed is kept (an empty one: the catalogue name stays), and the entry shows again. */
  private confirmName(): Command | null {
    const top = this.top, name = (top.buf ?? '').trim(), id = top.arg ?? '';
    this.stack.pop(); this.invalidate();
    if (id === 'seed') return name ? { type: 'seed', text: name } : null;
    if (id === 'sortieseed') return name ? { type: 'sortieseed', text: name } : null;
    const [system, key] = id.split(':').map(Number);
    return name && Number.isInteger(system) && Number.isInteger(key) ? { type: 'name', system, key, name } : null;
  }

  private showChart(fromFlight: boolean): void {
    this.fromFlight = fromFlight;
    this.note = '';
    const g = this.view().galaxy?.();
    this.stack.push(g ? { screen: 'chart', state: newState(String(g.current)) } : { screen: 'nochart', state: newState('back') });
    this.invalidate();
  }

  /** What a key or click did on the galaxy chart. ENGAGE is accepted only in range with fuel enough; the charge
   *  and hyperspace make the jump. */
  private takeChart({ selected, event }: { selected: number; event: 'engage' | 'back' | null }): Command | null {
    if (event === 'back') { this.closeMap(); return null; }
    const sel = String(selected);
    if (sel !== this.top.state.sel) { this.top.state = newState(sel); this.note = ''; this.invalidate(); }
    if (event !== 'engage') return null;
    const g = this.view().galaxy?.();
    const refusal = this.view().charging ? (touch.on ? 'ALREADY CHARGING (STOP JUMP CANCELS)' : 'ALREADY CHARGING (J CANCELS)') : g ? engageRefusal(g, selected) : 'NO CHART';
    const reserve = !!g && isReserveJump(g, selected);
    this.note = refusal ?? (reserve ? reserveNote(g!, selected) : 'CHARGING');
    this.invalidate();
    return refusal ? null : { type: 'engage', system: selected, reserve };
  }

  /** Tab on the map: back to where it was opened from. */
  private closeMap(): Command | null {
    this.stack.pop();
    this.invalidate();
    return this.fromFlight ? { type: 'resume' } : null;
  }

  /** What a key or click did on the map. */
  private takeMap({ selected, event }: MapResult): Command | null {
    // Esc stops at the pause screen, even over a flight: a browser gives no page the mouse for that key
    if (event === 'back') { this.closeMap(); return null; }
    const sel = String(selected);
    if (sel !== this.top.state.sel) {
      this.top.state = newState(sel);
      const b = this.view().chart().bodies[selected];
      if (b) this.mapView = stepView(this.mapView, { t: 'focus' }, 0, { x: b.x, z: b.z }); // zoomed in, the view follows the cursor
      this.invalidate();
    }
    if (event !== 'course') return null;
    this.invalidate(); // the course on it changes
    return { type: 'course', body: selected };
  }

  private move(state: PanelState): void {
    const now = this.top.state;
    if (state.sel === now.sel && state.top === now.top && state.free === now.free) return;
    this.top.state = state;
    if (this.top.screen === 'options' && state.sel) this.memo.set('options', state.sel);
    this.invalidate();
  }

  /** The command a confirmed mode choice gives: a free flight, a dogfight in open space (the fight starts there; F starts one anywhere else) or the pause screen's fight. */
  private modeCommand(id: string, view: MenuView): Command | null {
    const far = farOf(view);
    if (id === 'fight') return { type: 'fight' };
    if (id === 'dogfight') return far ? { type: 'launch', dest: far.dest, system: far.system, start: 'space', fight: true } : { type: 'launch', dest: view.pick.dest, start: 'space', fight: true };
    return far ? { type: 'launch', dest: far.dest, system: far.system, start: far.start, fight: false } : { type: 'launch', ...view.pick, fight: false };
  }

  /** Keeps the panel's new state, then does what the event means: another screen, or a command. */
  private take(state: PanelState, event: PanelEvent | null): Command | null {
    this.move(state);
    if (!event) return null;
    const view = this.view();
    if (event.type === 'set') {
      this.invalidate();
      const far = farOf(view);
      if (event.id === 'dest') {
        const o = /^(\d+)\.(\d+)$/.exec(event.value), b = o ? view.visited?.find(v => v.id === Number(o[1]))?.bodies[Number(o[2])] : undefined;
        if (o && b) return { type: 'pickFar', system: Number(o[1]), dest: Number(o[2]), start: (far && far.system === Number(o[1]) && far.dest === Number(o[2]) ? b.starts.find(st => st.id === far.start) : undefined)?.id ?? b.starts[0].id };
        const dest = parseDest(event.value);
        return { type: 'pick', dest, start: parseStartId(dest, view.pick.start) };
      }
      if (event.id === 'start' && far) {
        const b = view.visited?.find(v => v.id === far.system)?.bodies[far.dest];
        return { type: 'pickFar', system: far.system, dest: far.dest, start: b?.starts.find(st => st.id === event.value)?.id ?? far.start };
      }
      if (event.id === 'start') return { type: 'pick', dest: view.pick.dest, start: parseStartId(view.pick.dest, event.value) };
      if (event.id === 'hull') return { type: 'hull', id: event.value };
      if (event.id === 'shull') return { type: 'sortiepick', field: 'hull', value: event.value };
      if (event.id === 'sdiff') return { type: 'sortiepick', field: 'diff', value: event.value };
      if (event.id === 'sseed') return { type: 'sortiepick', field: 'seed', value: event.value };
      if (event.id === 'ui') return { type: 'ui', level: parseUi(event.value) };
      if (event.id === 'sfxVol' || event.id === 'musicVol' || event.id === 'musicOn') { applyAudio(event.id, event.value); return { type: 'audio' }; }
      if (event.id === 'hudTier') return { type: 'hudTier', tier: parseTier(event.value) };
      if (event.id === 'radio') return { type: 'radio', on: event.value === '1' };
      if (event.id === 'hints') return { type: 'hints', on: event.value === '1' };
      if (event.id === 'guide') return { type: 'guide', on: event.value === '1' };
      if (event.id === 'debug') return { type: 'debug', on: event.value === '1' };
      return { type: 'options', options: withChoice(view.options, event.id as Choice['field'], event.value) };
    }
    if (event.type === 'toggle') return null; // no screen has one
    if (event.type === 'back' || event.id === 'back') {
      if (touch.on && this.helpFromFlight && this.stack.length === 2 && this.top.screen === 'help') { this.stack.pop(); this.helpFromFlight = false; this.invalidate(); return { type: 'resume' }; }
      if (this.stack.length > 1) { this.stack.pop(); this.invalidate(); return null; }
      return this.root === 'pause' ? { type: 'resume' } : null; // the title and the DESTROYED screen have nothing behind them
    }
    const id = event.id;
    if ((id.startsWith('s:') || id.startsWith('f:') || id.startsWith('l:') || id.startsWith('w:')) && this.screen === 'codex') {
      this.stack.push({ screen: 'lore', state: newState('back'), arg: id });
      this.invalidate();
      return null;
    }
    if ((this.screen === 'home' || this.screen === 'room') && /^[a-z]+:[a-z0-9]+$|^open$/.test(id)) {
      this.invalidate();
      if (id === 'open') { this.stack.push({ screen: 'hangar', state: newState(`hull:${view.docked?.hangar?.find(h => h.state === 'flying')?.id ?? 'wren'}`) }); return null; }
      if (id.startsWith('room:')) {
        const rid = id.slice(5), r = view.docked?.home?.room[rid], first = r?.actions.find(a => a.ok)?.id ?? 'back';
        if (r) this.stack.push({ screen: 'room', state: newState(first), arg: rid });
        return null;
      }
      const [op, arg] = id.split(':');
      return { type: 'home', op, arg };
    }
    if (id.startsWith('mod:') && this.screen === 'modules') {
      this.stack.push({ screen: 'modbuy', state: newState(view.docked?.modules?.find(m => `mod:${m.i}` === id)?.why === '' ? 'modyes' : 'back'), arg: id.slice(4) });
      this.invalidate();
      return null;
    }
    if (id.startsWith('hull:') && this.screen === 'hangar') {
      const h = view.docked?.hangar?.find(x => `hull:${x.id}` === id);
      this.stack.push({ screen: 'hullview', state: newState(h?.state === 'buy' ? 'hull-buy' : h?.state === 'owned' ? 'hull-fly' : 'back'), arg: id.slice(5) });
      this.invalidate();
      return null;
    }
    if ((id === 'hull-buy' || id === 'hull-fly' || id === 'hull-sell') && this.screen === 'hullview') {
      const hid = this.top.arg ?? '';
      this.invalidate();
      if (id === 'hull-sell' && this.stack.length > 1) this.stack.pop();
      return { type: 'hangar', op: id === 'hull-buy' ? 'buy' : id === 'hull-fly' ? 'fly' : 'sell', id: hid };
    }
    if ((id.startsWith('act:') || id.startsWith('off:')) && this.screen === 'jobs') {
      const a = id[0] === 'a', i = Number(id.slice(4)), r = (a ? view.docked?.jobs?.active : view.docked?.jobs?.offers)?.[i];
      this.stack.push({ screen: 'jobview', state: newState(a ? 'jobabandon' : r && !r.why ? 'jobyes' : 'back'), arg: (a ? 'a' : 'o') + i });
      this.invalidate();
      return null;
    }
    if (id.startsWith('good:') && this.screen === 'trade') {
      this.stack.push({ screen: 'tradegood', state: newState(`tb:${id.slice(5)}:1`), arg: id.slice(5) });
      this.invalidate();
      return null;
    }
    if ((id.startsWith('tb:') || id.startsWith('ts:')) && this.screen === 'tradegood') {
      const [, c, q] = id.split(':'), com = Number(c), qty = Number(q);
      this.invalidate();
      return Number.isInteger(com) && Number.isInteger(qty) ? { type: 'trade', com, buy: id[1] === 'b', qty } : null;
    }
    if (id.startsWith('e:') && this.screen === 'codex') {
      this.stack.push({ screen: 'entry', state: newState('name'), arg: id.slice(2) });
      this.invalidate();
      return null;
    }
    switch (id) {
      case 'continue': return { type: 'voyage', mode: 'continue' };
      case 'seed': this.stack.push({ screen: 'naming', state: newState('confirm'), arg: 'seed', buf: '' }); this.invalidate(); return null;
      case 'sortie': this.stack.push({ screen: 'sortie', state: newState('sortiego') }); this.invalidate(); return null;
      case 'sortieseed': this.stack.push({ screen: 'naming', state: newState('confirm'), arg: 'sortieseed', buf: '' }); this.invalidate(); return null;
      case 'sortiego': this.stack = [{ screen: this.root, state: newState(rootFirst(this.root, view)) }]; this.invalidate(); return { type: 'sortie', op: 'start' };
      case 'sortienext': return { type: 'sortie', op: 'next' };
      case 'abandon': return { type: 'sortie', op: 'abandon' };
      case 'new':
        if (!view.voyage?.saved && !view.voyage?.aside) return { type: 'voyage', mode: 'new' };
        this.stack.push({ screen: 'erase', state: newState('back') });
        this.invalidate();
        return null;
      case 'erase':
        this.stack = [{ screen: this.root, state: newState(rootFirst(this.root, view)) }];
        this.invalidate();
        return { type: 'voyage', mode: 'new' };
      case 'fly': case 'dogfight': case 'fight':   // P15a: a mode choice asks first
        if (id === 'fight' && view.fighting) return { type: 'fight' };   // ending a fight needs no ask
        this.stack.push({ screen: 'modeask', state: newState('modego'), arg: id }); this.invalidate(); return null;
      case 'modego': {
        const id2 = this.top.arg ?? 'fly';
        if (this.stack.length > 1) this.stack.pop();
        this.stack[this.stack.length - 1].state = newState(rootFirst(this.root, view));   // back on the primary action, not on the mode just chosen
        this.invalidate();
        return this.modeCommand(id2, view);
      }
      case 'resume': case 'restart': return { type: id };
      case 'menu': return { type: 'title' };
      case 'savequit': return { type: 'savequit' };
      case 'relaunch': return { type: 'relaunch' };
      case 'undock': return { type: 'undock' };
      case 'sell':
        if (!view.docked?.sell.units && !view.docked?.sell.ore) return null;
        this.stack.push({ screen: 'sell', state: newState('sellyes') });
        this.invalidate();
        return null;
      case 'modules': {
        const first = view.docked?.modules?.[0];
        this.stack.push({ screen: 'modules', state: newState(first ? `mod:${first.i}` : 'back') });
        this.invalidate();
        return null;
      }
      case 'home': {
        const h = view.docked?.home;
        this.stack.push({ screen: 'home', state: newState(h?.state === 'none' ? (h.claim.ok ? 'claim:0' : 'back') : h?.state === 'here' ? 'room:hangar' : 'back') });
        this.invalidate();
        return null;
      }
      case 'vault': {
        const r = view.docked?.home?.room.vault;
        this.stack.push({ screen: 'room', state: newState(r?.actions.find(a => a.ok)?.id ?? 'back'), arg: 'vault' });
        this.invalidate();
        return null;
      }
      case 'hangar': {
        this.stack.push({ screen: 'hangar', state: newState(`hull:${view.docked?.hangar?.find(h => h.state === 'flying')?.id ?? 'wren'}`) });
        this.invalidate();
        return null;
      }
      case 'achievements': case 'stats': {
        this.stack.push({ screen: id, state: newState('back') });
        this.invalidate();
        return null;
      }
      case 'trade': {
        this.stack.push({ screen: 'trade', state: newState('good:0') });
        this.invalidate();
        return null;
      }
      case 'jobs': {
        this.stack.push({ screen: 'jobs', state: newState(view.docked?.jobs?.active.length ? 'act:0' : view.docked?.jobs?.offers.length ? 'off:0' : 'back') });
        this.invalidate();
        return null;
      }
      case 'jobyes': case 'jobabandon': {
        const a = this.top.arg ?? '', i = Number(a.slice(1)), r = (a[0] === 'a' ? view.docked?.jobs?.active : view.docked?.jobs?.offers)?.[i];
        if (this.stack.length > 1) this.stack.pop();
        this.invalidate();
        return r ? { type: 'job', op: id === 'jobyes' ? 'accept' : 'abandon', key: r.key } : null;
      }
      case 'modyes': {
        const i = Number(this.top.arg);
        if (this.stack.length > 1) this.stack.pop();
        this.invalidate();
        return Number.isInteger(i) ? { type: 'module', i } : null;
      }
      case 'sellyes':
        if (this.stack.length > 1) this.stack.pop();
        this.invalidate();
        return { type: 'sell' };
      case 'refuel': return view.docked?.rows.find(r => r.id === 'refuel')?.label.match(/units/) ? { type: 'refuel' } : null;
      case 'rearm': return view.docked?.rows.find(r => r.id === 'rearm')?.label.match(/missile/) ? { type: 'rearm' } : null;
      case 'map': this.showMap(false); return null;
      case 'chart': this.showChart(false); return null;
      case 'codex': this.showCodex(false); return null;
      case 'name': {
        const e = findEntry(this.view().codex?.() ?? { groups: [], total: 0, named: 0, survey: 0 }, this.top.arg ?? '');
        if (!e) return null;
        this.stack.push({ screen: 'naming', state: newState('confirm'), arg: e.id, buf: e.given });
        this.invalidate();
        return null;
      }
      case 'confirm': return this.confirmName();
      case 'options': case 'help': case 'places': {
        const sel = id === 'options' ? this.memo.get('options') ?? '' : id !== 'places' ? '' : view.system
          ? (view.voyaging ? `go:${view.system.body}:${view.system.start}` : goId(view.system.id, view.system.body, view.system.start))
          : `go:${view.here.dest}:${view.here.start}`;
        this.stack.push({ screen: id, state: newState(sel) });
        this.invalidate();
        return null;
      }
    }
    const [, dest, start] = id.split(':');
    this.stack = [{ screen: this.root, state: newState('resume') }];
    this.invalidate();
    const other = /^(\d+)\.(\d+)$/.exec(dest);
    if (other && !view.voyaging) {
      const sys = view.visited?.find(v => v.id === Number(other[1])) ?? (view.system?.id === Number(other[1]) ? view.system : undefined);
      const i = Number(other[2]), b = sys?.bodies[i];
      if (!sys || !b) return null;
      return { type: 'jump', dest: i, system: sys.id, start: b.starts.find(st => st.id === start)?.id ?? b.starts[0].id };
    }
    if (view.system && /^\d+$/.test(dest)) {
      const i = Number(dest), b = view.system.bodies[i];
      return { type: 'jump', dest: i, start: b?.starts.find(st => st.id === start)?.id ?? b?.starts[0].id ?? 'orbit' };
    }
    return { type: 'jump', dest: parseDest(dest), start: parseStartId(parseDest(dest), start) };
  }
}

// ---- P10: the audio options block (volumes of effects and music, music on or off)
const LEVELS: ReadonlyArray<readonly [string, string]> = [['0', 'off'], ['20', '20%'], ['40', '40%'], ['60', '60%'], ['80', '80%'], ['100', '100%']];
const nearest = (v: number): string => LEVELS.reduce((a, b) => Math.abs(Number(b[0]) - v * 100) < Math.abs(Number(a[0]) - v * 100) ? b : a)[0];
function AUDIO_ROWS(): Row[] {
  return [
    { kind: 'choice', id: 'sfxVol', label: 'Effects volume', value: nearest(audioPrefs.sfx), values: LEVELS },
    { kind: 'choice', id: 'musicVol', label: 'Music volume', value: nearest(audioPrefs.music), values: LEVELS },
    { kind: 'choice', id: 'musicOn', label: 'Music', value: audioPrefs.musicMuted ? '0' : '1', values: [['0', 'off'], ['1', 'on']] },
  ];
}
function applyAudio(id: string, value: string): void {
  const p = audioPrefs, v = Number(value) / 100;
  if (id === 'sfxVol') p.set(v, p.music, p.musicMuted);
  else if (id === 'musicVol') p.set(p.sfx, v, p.musicMuted);
  else p.set(p.sfx, p.music, value === '0');
}
