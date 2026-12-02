/** Surface signals and wrecks (blueprint A8, Part C; M4 D8): on the land worlds (terran, ice, desert, lava; not gas
 *  giants, not a rogue planet) a handful of faint markers and small wrecks lie in the low ground, away from the sea and
 *  from one another. They are found only by a low pass: hold the scan key (Q) near one, low over the ground and not in
 *  cruise, and a hidden marker is detected; fly close and hold it again and the find is collected (small data from a
 *  marker, scrap from a wreck, a line of flavour, sometimes a ship log). A wreck is a shape on the ground and needs no
 *  detecting; only its collecting is close.
 *
 *  Pure: no DOM, no graphics. Placement is made once per world, on arrival (`enter`), from the galaxy seed, the system
 *  and the body (deterministic), on the true ground (planet.ts surfaceRadius, what the ship hits); a visit's state is
 *  kept in typed arrays and nothing is allocated per frame. What is collected is kept in the Voyage's scan list for
 *  the system, as the cargo caches are (negative keys below -4000, which the 2D survey formula does not count, so a
 *  find is never part of a survey percentage: kept separate), and the save needs no new version. */
import { Rng, hash2 } from '../src/core/util';
import { type Planet, isDry, surfaceRadius, groundWater } from './planet';
import type { Ground } from './terrain/sample';
import { type Vec3, v3 } from './math';
import type { Body, LocalSystem } from './system';

export const SIGNALS_PER_WORLD = 5;
/** The most a world may hold (key spacing). */
export const SIGNAL_SLOTS = 8;
/** Detection (a hidden marker) from this near; the find is collected from this near. */
export const DETECT_RANGE = 3_000, COLLECT_RANGE = 450;
/** Low: under this share of the planet's radius above its nominal surface. */
export const LOW_SHARE = 0.12;
/** Seconds the key is held to detect, and to collect. */
export const DETECT_TIME = 1.2, COLLECT_TIME = 1.5;
/** A wreck is drawn and a signal shown on the radar from this near. */
export const SEE_RANGE = 15_000, RADAR_RANGE = 9_000;
/** Two signals at least this far apart (3D units, along the chord). */
export const SPREAD = 4_000;
/** Ground this much clear of the water to count as land (standard height units). */
export const SHORE_CLEAR = 8;
/** Candidate directions tried per world; the lowest ground among them is kept. */
export const TRIES = 40;
/** The scan-list key of signal `n` of body `b` of a system (below the caches' -2000 and the beacons' -3000). */
export const signalKey = (b: number, n: number): number => -4000 - b * SIGNAL_SLOTS - n;
export const isSignalKey = (k: number): boolean => k <= -4000;

export const enum SignalKind { Marker = 0, Wreck = 1 }
/** Ship names of a ship log (the same list as src/sim/galaxy.ts LOG_SHIP, which is not exported; a test pins them). */
export const LOG_SHIP: readonly string[] = ['CORMORANT', 'SLOW TIDE', 'PELL', 'ARGENT', 'WICKER', 'HALCYON', 'TALLOW', 'RIME'];
const MARKER_LINES = [
  'AN OLD SURVEY BEACON, STILL BLINKING ONCE A MINUTE FOR NOBODY.',
  'A SEALED CANISTER OF SAMPLES, LABELLED IN A HAND YOU DO NOT KNOW.',
  'A FADED CAIRN AND A TRANSMITTER. SOMEONE WANTED THIS PLACE REMEMBERED.',
  'A BURIED PROBE, WARM FROM THE SUN. ITS LOG IS STILL WHOLE.',
  'A LOW SIGNAL FROM UNDER THE DUST: A WEATHER STATION, ABANDONED.',
];
const WRECK_LINES = [
  'A CREW LANDING THAT WAS NOT. THE HULL LIES WHERE IT SLID TO A STOP.',
  'SCORCHED PLATING AND A SNAPPED FIN. THE COCKPIT WAS EMPTIED LONG AGO.',
  'A SMALL HAULER NOSE-DOWN IN THE LOW GROUND, ITS HOLD STRIPPED BUT NOT QUITE.',
  'A SURVEY SKIFF, GEAR UP. THE CREW WALKED OFF AND DID NOT WALK BACK.',
  'A WRECK HALF SWALLOWED BY THE GROUND. SOMEONE STILL LEFT A LAMP ON.',
];
const LOG_LINES = [
  'LANDED SOFT. THE GROUND IS KINDER THAN THE SKY WAS.',
  'ENGINE FAILED OVER THE VALLEY. WALKING TO THE RIDGE FOR A SIGNAL.',
  'THE SURVEY WAS WRONG ABOUT THE WIND. MARKING THE SPOT FOR THE NEXT PILOT.',
  'IF YOU FIND THIS, TAKE THE SCRAP. WE HAVE NO USE FOR IT NOW.',
];

export interface Signal {
  /** Its slot on the body (0..SIGNALS_PER_WORLD-1) and its kind. */
  readonly n: number; readonly kind: SignalKind;
  /** Where it lies, in the world's coordinates (the planet's centre plus the direction out to the ground), the unit
   *  direction out of the planet there, and the seed for its looks. */
  readonly pos: Readonly<Vec3>; readonly up: Readonly<Vec3>; readonly seed: number;
  /** Height of the ground above the nominal radius, for the codex and the tests. */
  readonly height: number;
  /** What a find gives: data (a marker), scrap (a wreck). */
  readonly data: number; readonly scrap: number;
  /** The one line of flavour, and a ship log (a wreck's, some of the time) or ''. */
  readonly line: string; readonly log: string;
  /** What it is called in the prompt. */
  readonly name: string;
}

/** True for the worlds that carry signals: the land worlds, no gas giant, no rogue planet. */
export function carriesSignals(b: Pick<Body, 'kind' | 'rogue'>): boolean {
  return b.kind !== 'gas' && b.rogue === undefined;
}

const rngOf = (...n: number[]): Rng => {
  let h = 0x811c9dc5;
  for (const x of n) h = Math.imul(h ^ (x | 0), 0x01000193) ^ (h >>> 13);
  return new Rng((h >>> 0) || 1);
};

const gw: Ground = { ground: 0, water: 0 };
const dirTmp = v3();

/** What signal `n` of body `b` is, from the seeds alone (no ground needed, so the codex can read a find without making
 *  the world's land): its kind (the first one or two of a world's are wrecks), reward, line and log. */
export interface Describe { readonly kind: SignalKind; readonly seed: number; readonly data: number; readonly scrap: number; readonly line: string; readonly log: string; readonly name: string }
export function describeSignal(galaxySeed: number, systemId: number, b: number, n: number): Describe {
  const wrecks = 1 + (rngOf(galaxySeed, systemId, b, 0x77ec).next() < 0.5 ? 1 : 0);
  const kind = n < wrecks ? SignalKind.Wreck : SignalKind.Marker, wreck = kind === SignalKind.Wreck;
  const seed = rngOf(galaxySeed, systemId, b, n, 0x5eed).next();
  const ship = LOG_SHIP[Math.floor(seed * LOG_SHIP.length)], num = 10 + Math.floor(hash2(systemId * 64 + b, seed * 1000) * 89);
  const lines = wreck ? WRECK_LINES : MARKER_LINES;
  const line = (wreck ? `WRECK OF THE ${ship}-${num}: ` : '') + lines[Math.floor(hash2(systemId + b * 7, seed * 1000 + 3) * lines.length)];
  const hasLog = wreck && hash2(systemId + 11, seed * 1000 + 5) < 0.4;
  return {
    kind, seed, data: wreck ? 0 : 10 + Math.floor(seed * 21), scrap: wreck ? 12 + Math.floor(seed * 29) : 0, line,
    log: hasLog ? `LOG ${ship}-${num}: ${LOG_LINES[Math.floor(hash2(systemId, seed * 1000 + 9) * LOG_LINES.length)]}` : '',
    name: wreck ? 'WRECK' : 'SURFACE SIGNAL',
  };
}

/** The signals of body `b` of `system`, on its `planet`. The same for the same galaxy seed, system and body; each lies on
 *  the true ground (the planet's surfaceRadius), on land clear of the water, in the lower half of the land found, and
 *  at least SPREAD from the others. Made once per world on arrival: it samples the land TRIES times. */
export function placeSignals(system: LocalSystem, b: number, planet: Planet, galaxySeed = system.galaxySeed): Signal[] {
  const body = system.bodies[b];
  if (!body || !carriesSignals(body)) return [];
  const r = rngOf(galaxySeed, system.id, b, body.seed, 0x51641);
  // candidates: land well clear of the water, by height
  const cd: { x: number; y: number; z: number; h: number }[] = [];
  const dry = isDry(planet);
  for (let t = 0; t < TRIES; t++) {
    const u = r.next() * 2 - 1, a = r.next() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    dirTmp.x = Math.cos(a) * s; dirTmp.y = u; dirTmp.z = Math.sin(a) * s;
    groundWater(planet, dirTmp, gw);
    if (!dry && gw.water > gw.ground - SHORE_CLEAR) continue;
    cd.push({ x: dirTmp.x, y: dirTmp.y, z: dirTmp.z, h: gw.ground });
  }
  cd.sort((p, q) => p.h - q.h);
  // the lower half of the land found, spread out
  const pool = cd.slice(0, Math.max(SIGNALS_PER_WORLD, Math.ceil(cd.length / 2)));
  const picked: typeof cd = [];
  for (const c of pool) {
    if (picked.length >= SIGNALS_PER_WORLD) break;
    let ok = true;
    for (const p of picked) if (Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) * planet.radius < SPREAD) { ok = false; break; }
    if (ok) picked.push(c);
  }
  const out: Signal[] = [];
  for (let n = 0; n < picked.length; n++) {
    const c = picked[n], d = describeSignal(galaxySeed, system.id, b, n);
    dirTmp.x = c.x; dirTmp.y = c.y; dirTmp.z = c.z;
    const rad = surfaceRadius(planet, dirTmp);
    out.push({
      n, kind: d.kind, seed: d.seed, height: rad - planet.radius,
      pos: v3(planet.center.x + c.x * rad, planet.center.y + c.y * rad, planet.center.z + c.z * rad), up: v3(c.x, c.y, c.z),
      data: d.data, scrap: d.scrap, line: d.line, log: d.log, name: d.name,
    });
  }
  return out;
}

/** True where a ship at `pos` over a world of `radius` and centre `centre` is low enough to detect a signal. */
export function isLow(radius: number, centre: Readonly<Vec3>, pos: Readonly<Vec3>): boolean {
  const x = pos.x - centre.x, y = pos.y - centre.y, z = pos.z - centre.z;
  return Math.sqrt(x * x + y * y + z * z) - radius < radius * LOW_SHARE;
}

/** The world's signals as flown: made on arrival at a body, a visit's state kept. */
export class Signals {
  /** Off in Free flight and where the Voyage is not at this system: nothing is made, shown or found. */
  enabled = false;
  /** The body whose signals these are (-1 none), its centre, radius, and the signals. */
  body = -1;
  list: readonly Signal[] = [];
  private centre: Readonly<Vec3> = v3(); private radius = 0;
  /** Per signal: collected (the record's), detected this visit, in sight (wrecks drawn, markers shown). */
  found = new Uint8Array(SIGNAL_SLOTS);
  detected = new Uint8Array(SIGNAL_SLOTS);
  near = new Uint8Array(SIGNAL_SLOTS);
  /** What the last step has: the prompt and progress to show (prompt '' none), and the event of this frame. */
  prompt = ''; progress = 0;
  /** A hidden marker was detected this step (its index, -1 none), and a find collected (likewise). */
  detectedNow = -1; collectedNow = -1;
  /** True while the scan key is doing something here: the page then leaves the body scan alone. */
  engaged = false;
  private held = 0; private target = -1;
  private readonly cache = new Map<number, Signal[]>();
  private prompts: string[][] = [];
  /** Milliseconds the last `enter` took that made placements (for the check). */
  lastMs = 0;

  constructor(readonly system: LocalSystem) {}

  /** The flight is at body `b` (planet `planet`): its signals, made the first time and kept. A body without any, or none
   *  given (a gas giant), has an empty list. Not per frame. */
  enter(b: number, planet: Planet | null): void {
    if (b === this.body && planet && this.radius === planet.radius) return;
    this.body = b; this.held = 0; this.target = -1; this.prompt = ''; this.progress = 0; this.engaged = false;
    this.detected.fill(0); this.near.fill(0); this.found.fill(0);
    if (!planet) { this.list = []; this.radius = 0; return; }
    let l = this.cache.get(b);
    if (!l) {
      const t0 = performance.now();
      l = placeSignals(this.system, b, planet);
      this.lastMs = performance.now() - t0;
      this.cache.set(b, l);
      this.prompts[b] = l.map(s => (s.kind === SignalKind.Wreck ? 'Q COLLECT WRECK' : 'Q COLLECT SIGNAL'));
    }
    this.list = l; this.centre = planet.center; this.radius = planet.radius;
  }

  /** A new voyage in the same Game: this visit's detections are forgotten. */
  reset(): void { this.detected.fill(0); this.found.fill(0); this.idle(); }

  /** Lets go of the whole world (a jump). */
  dispose(): void { this.cache.clear(); this.body = -1; this.list = []; this.prompts = []; }

  /** What the Voyage's record says (its scan list for this system). Allocates nothing. */
  sync(scanned: readonly number[]): void {
    for (let i = 0; i < this.list.length; i++) this.found[i] = scanned.includes(signalKey(this.body, this.list[i].n)) ? 1 : 0;
  }

  /** The finds of this body so far collected, and all of them. */
  collected(): number { let k = 0; for (let i = 0; i < this.list.length; i++) k += this.found[i]; return k; }

  /** Nothing in the frame (a pause, a fight, hyperspace). */
  idle(): void { this.prompt = ''; this.progress = 0; this.detectedNow = this.collectedNow = -1; this.engaged = false; this.held = 0; this.target = -1; }

  /** Whether signal `i` shows on the radar and in the world: a wreck, or a detected marker, not yet collected, near. */
  shown(i: number): boolean { return this.near[i] === 1; }

  /** One step of `dt` seconds with the key `holding`, the ship at `pos`, in cruise or not. Allocates nothing. */
  step(dt: number, holding: boolean, pos: Readonly<Vec3>, cruising: boolean): void {
    this.detectedNow = this.collectedNow = -1; this.engaged = false; this.prompt = ''; this.progress = 0;
    const low = this.enabled && !cruising && isLow(this.radius, this.centre, pos);
    let best = -1, bestD = Infinity;
    for (let i = 0; i < this.list.length; i++) {
      this.near[i] = 0;
      if (!this.enabled || this.found[i]) continue;
      const p = this.list[i].pos, dx = p.x - pos.x, dy = p.y - pos.y, dz = p.z - pos.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const wreck = this.list[i].kind === SignalKind.Wreck;
      if (d < RADAR_RANGE && (wreck || this.detected[i])) this.near[i] = 1;
      else if (d < SEE_RANGE && wreck) this.near[i] = 1;
      if (!low || d >= DETECT_RANGE) continue;
      // the nearest one the key can do something about: collect (close), or detect (a hidden marker in range)
      const can = (wreck || this.detected[i]) ? d < COLLECT_RANGE : true;
      if (can && d < bestD) { best = i; bestD = d; }
    }
    if (best < 0 || !holding && !(this.detected[best] || this.list[best].kind === SignalKind.Wreck)) {
      // a collectable one close by is offered on the prompt even with the key up
      this.held = 0; this.target = -1;
      if (best >= 0 && (this.detected[best] || this.list[best].kind === SignalKind.Wreck) && bestD < COLLECT_RANGE) { this.prompt = this.prompts[this.body][best]; this.engaged = true; }
      return;
    }
    const s = this.list[best], collect = this.detected[best] === 1 || s.kind === SignalKind.Wreck;
    if (collect) this.prompt = this.prompts[this.body][best];
    if (!holding) { this.held = 0; this.target = -1; this.engaged = collect; return; }
    if (this.target !== best) { this.target = best; this.held = 0; }
    this.engaged = true;
    this.held += dt;
    const need = collect ? COLLECT_TIME : DETECT_TIME;
    this.progress = Math.min(1, this.held / need);
    if (!collect) this.prompt = SWEEP;
    if (this.held >= need) {
      this.held = 0; this.target = -1;
      if (collect) { this.found[best] = 1; this.near[best] = 0; this.collectedNow = best; } else { this.detected[best] = 1; this.near[best] = 1; this.detectedNow = best; }
    }
  }
}
export const SWEEP = 'SURFACE SWEEP';
export const DETECTED_TEXT = 'FAINT SIGNAL ON THE GROUND - FLY CLOSE, HOLD Q';
