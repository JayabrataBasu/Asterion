/** Scanning and survey (blueprint A8, M4 D2). Hold Q (a Voyage only): the nearest unscanned body of the system within
 *  sensor range is scanned in 2.5 s divided by the ship's scan rate. Pure: no DOM, no graphics; the page (gamePage.ts)
 *  feeds it the flight's figures and acts on a finished scan.
 *
 *  The numbers are the 2D game's, imported or pinned by tests (src/game/explore.ts, src/sim/ships.ts, src/sim/sim.ts):
 *  scan time 2.5 s, the Wren's scan rate, a progress that falls at 2 a second when the scan is let go, 0.8 s before the
 *  next one may begin, body value 15 + 0.8 x radius (+20 for a gas giant, the 2D radius), temperature and composition by
 *  kind, radius in km (2D radius x 130).
 *
 *  Scale: the 2D sensor range (Wren 600) is read from the surface of the body, in 2D units; a 2D unit is SCALE.radiusK
 *  (150) 3D units, as the bodies' radii are (system.ts), so the range is 90 000 from the surface: about 16 radii of a
 *  land world and 7 of a gas giant, as in 2D (12 to 16, 7). The bodies stand 300 000 or more apart, so one is in range
 *  from its orbit, from where a cruise drops out near it (a fraction of a radius up) and from a deep-space arrival (7
 *  radii from its centre, hyperspace.ts ARRIVE_RADII), and never from another body's side of the system. */
import { WREN } from '../src/sim/ships';
import { type Galaxy, Poi } from '../src/sim/galaxy';
import type { NavView } from './navHud';
import { SCALE } from './scale';
import { SITE_SCAN_RANGE, type Sites, siteKey, siteName, siteTag, siteTint, siteValue } from './sites';
import type { BodyKind, LocalSystem } from './system';
import { MODS } from './shipMods';

/** 2D: seconds of a scan at scan rate 1. */
export const SCAN_TIME = 2.5;
/** 2D: the scan's progress falls this much a second while it is let go, and the next may begin after this long. */
export const SCAN_DECAY = 2;
export const SCAN_COOLDOWN = 0.8;
/** 2D: half speed in nebulae and ion storms. */
export const SLOW_FACTOR = 0.5;
/** Sites are scannable from D4 on (sites.ts): the survey counts them, as 2D's does. Off, it counts bodies only. */
export const SITES_SCANNABLE = true;

/** The sensor range in 3D units, from the surface of a body. */
export function sensorRange(radiusK = SCALE.radiusK, range2d = WREN.sensorRange): number { return range2d * radiusK; }

/** Data a body is worth (2D explore.ts): 15 + 0.8 x its 2D radius, +20 for a gas giant. */
export function bodyValue(radius2d: number, gas: boolean): number { return Math.round(15 + radius2d * 0.8 + (gas ? 20 : 0)); }

/** The integer a body is recorded under (Galaxy.recordScan): from its seed and 2D radius as 2D explore.ts bodyKey is,
 *  kept positive (Galaxy.survey reads -1000 and under as a resolved site). */
export function bodyKey(seed: number, radius2d: number): number { return (Math.imul(Math.round(seed) | 0, 9973) * 131 + Math.round(radius2d * 3)) & 0x3fffffff; }
/** A moon's: its planet's seed turned over. */
export function moonKey(seed: number): number { return bodyKey(seed ^ 0x6d6f6f, 3); }

/** The bodies a survey counts in a system: its planets and their moons. A rogue planet is counted as its site (2D counts
 *  it among the POIs), not again as a body. */
export function bodiesIn(system: LocalSystem): number {
  let n = 0;
  for (const b of system.bodies) if (b.rogue === undefined) n += b.moon ? 2 : 1;
  return n;
}

/** Share of system `id` surveyed, 0..1. `bodies`: bodiesIn. Galaxy.survey, but without the sites until they can be
 *  scanned (SITES_SCANNABLE). Reads the galaxy; changes nothing. */
export function surveyOf(g: Galaxy, id: number, bodies: number, sites = SITES_SCANNABLE): number {
  if (sites) return g.survey(id, bodies);
  let k = 0;
  for (const x of g.st.scanned[id] ?? []) if (x > -1000) k++;
  return bodies <= 0 ? 1 : Math.min(1, k / bodies);
}

// ------------------------------------------------------------------ what a scan finds out

/** 2D: index of the kind in the temperature and composition tables. */
const TY: Readonly<Record<BodyKind | 'moon', number>> = { terran: 0, gas: 1, ice: 2, lava: 3, desert: 4, moon: 5 };
const TEMP = [288, 140, 70, 900, 340, 190];
const COMP = ['N2 78% O2 21% AR 1%  OCEANS', 'H2 82% HE 15% CH4 2%  STORMS', 'H2O ICE 90% CO2 8%', 'SIO2 MELT  S 4%  FE', 'FE2O3 41% SIO2 38%  DUST',
  'SIO2 46% MGO 31% FE 14%  REGOLITH'];
export interface Facts { temp: number; comp: string; km: number }
/** Temperature (K), composition and radius (km) of a body (2D explore.ts; a moon's are this game's). */
export function factsOf(kind: BodyKind | 'moon', key: number, radius2d: number): Facts {
  const t = TY[kind];
  return { temp: TEMP[t] + Math.round((key & 63) - 32), comp: COMP[t], km: Math.round(radius2d * 130) };
}

/** What the card and the toast tell of a finished scan. */
export interface ScanReport {
  /** The catalogue name, stamped with the pilot tag (Galaxy.discoveryName). */
  name: string;
  /** The body as the map names it (`HELIX I TERRAN`). */
  body: string;
  kind: BodyKind | 'moon' | 'site';
  /** A site's kind (Poi), else -1. */
  site: number;
  ring: boolean;
  seed: number;
  value: number;
  temp: number; comp: string; km: number;
  /** A beacon's tint by its tasks (sites.ts siteTint), else absent. */
  rgb?: readonly [number, number, number];
  /** The system's survey after this scan, 0..1. */
  survey: number;
  /** This scan took the system to 100%. */
  fully: boolean;
}

// ------------------------------------------------------------------ the scanner

/** A candidate is a body of the system (its index), or the moon of the body flown (`MOON + index`). */
export const MOON = 1000;
/** A site of the system (sites.ts): `SITE + index`. */
export const SITE = 2000;
const NONE = -1;
/** The longest prompt the nav cluster's border takes (navHud.ts FULL: 32 wide, 2 each side). */
export const PROMPT_MAX = 26;

export class Scanner {
  /** 0..1 of the scan in progress. */
  progress = 0;
  /** The candidate being scanned now (held and in range), else NONE. */
  scanning = NONE;
  /** The nearest unscanned candidate in range (NONE: none) and the line the nav cluster shows for it. */
  near = NONE;
  prompt = '';
  /** Half speed (nebula, ion storm: sites bring them, D5); the Sextant, which ignores them, is not flown yet. */
  slowed = false;
  /** Seconds before the next scan may begin. */
  cooldown = 0;
  private readonly idle: string[]; private readonly held: string[]; private readonly names: string[];
  private promptFor = NONE;
  private promptHeld = false;

  constructor(readonly system: LocalSystem, readonly scanRate = WREN.scanRate, readonly range = sensorRange(), readonly sites: Sites | null = null) {
    const bodies = system.bodies.map(b => `${b.name} ${b.label}`), n = bodies.length, size = 2 * n + (sites?.count ?? 0);
    this.idle = new Array<string>(size); this.held = new Array<string>(size); this.names = new Array<string>(size);
    for (let i = 0; i < size; i++) {
      const nm = i < n ? bodies[i] : i < 2 * n ? system.bodies[i - n].name + ' MOON' : sites!.names[i - 2 * n];
      this.names[i] = nm;
      // the nav box's border holds PROMPT_MAX cells; the longest names are cut here, once, not each frame
      this.idle[i] = ('Q SCAN ' + nm).slice(0, PROMPT_MAX); this.held[i] = ('SCANNING ' + nm).slice(0, PROMPT_MAX);
    }
  }

  private slot(id: number): number { return id >= SITE ? id - SITE + 2 * this.system.bodies.length : id >= MOON ? id - MOON + this.system.bodies.length : id; }

  /** The recorded key of a candidate. */
  keyOf(id: number): number {
    if (id >= SITE) return siteKey(id - SITE);
    return id >= MOON ? moonKey(this.system.bodies[id - MOON].seed) : bodyKey(this.system.bodies[id].seed, this.radius2d(id));
  }
  /** The radius, in 2D units, a candidate counts as: a body's (system.ts rounds it as the world is made) and a moon's
   *  (from the moon in flight, `moonRadius`, 0 when none). */
  radius2d(id: number, moonRadius = 0): number {
    return id >= MOON ? Math.round(moonRadius / SCALE.radiusK) : Math.round(this.system.bodies[id].radius / SCALE.radiusK);
  }
  kindOf(id: number): BodyKind | 'moon' | 'site' { return id >= SITE ? 'site' : id >= MOON ? 'moon' : this.system.bodies[id].kind; }
  name(id: number): string { return this.names[this.slot(id)]; }

  /** Back to nothing in progress (the page is not scanning: paused, in a fight, in another system's tunnel). */
  reset(): void { this.progress = 0; this.scanning = NONE; this.near = NONE; this.promptFor = NONE; this.prompt = ''; }

  /** One step of `dt` seconds. `held`: the scan key. `v`: the flight's figures (ship and bodies in the active body's
   *  coordinates). `done`: the candidates recorded (keys). Returns the candidate a scan has just finished, else -1. Makes
   *  nothing (the prompts are built once). */
  step(dt: number, held: boolean, v: Readonly<NavView>, done: readonly number[]): number {
    if (this.cooldown > 0) this.cooldown -= dt;
    // the nearest unscanned candidate in range, from the surface
    const p = v.pos, bodies = this.system.bodies, n = bodies.length;
    const range = this.range * MODS.sensor;
    let best = NONE, bd = range;
    for (let i = 0; i < n && i < v.rel.length; i++) {
      if (bodies[i].rogue !== undefined) continue;   // a rogue planet is scanned as its site (below)
      const c = v.rel[i], d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) - bodies[i].radius;
      if (d < bd && !done.includes(bodyKey(bodies[i].seed, Math.round(bodies[i].radius / SCALE.radiusK)))) { bd = d; best = i; }
    }
    const m = v.moon, a = v.active;
    if (m && bodies[a]?.moon && !done.includes(moonKey(bodies[a].seed))) {
      const d = Math.hypot(m.center.x - p.x, m.center.y - p.y, m.center.z - p.z) - m.radius;
      if (d < bd) { bd = d; best = MOON + a; }
    }
    // the sites shown (sites.ts), from nearer than a body's range
    const st = this.sites;
    if (st && st.enabled) for (let i = 0; i < st.count; i++) {
      if (!st.shown(i) || !st.scannable(i) || done.includes(siteKey(i))) continue;
      // a rogue planet's from its surface, as a body's (its value is its site's: POI_VALUE)
      const r = st.radius[i], d = st.distance(i, p) - r;
      if (d < (r > 0 ? range : SITE_SCAN_RANGE * MODS.sensor) && d < bd) { bd = d; best = SITE + i; }
    }
    this.near = best;
    if (best !== NONE && held && this.cooldown <= 0) {
      if (best !== this.scanning) { this.scanning = best; this.progress = 0; }
      this.progress += dt * this.scanRate * MODS.sensor * (this.slowed ? SLOW_FACTOR : 1) / SCAN_TIME;
      if (this.progress >= 1) {
        const id = best;
        this.progress = 0; this.scanning = NONE; this.cooldown = SCAN_COOLDOWN; this.near = NONE;
        this.setPrompt(NONE, false);
        return id;
      }
    } else {
      this.progress = Math.max(0, this.progress - dt * SCAN_DECAY);
      if (this.progress === 0) this.scanning = NONE;
    }
    this.setPrompt(best, this.scanning !== NONE);
    return NONE;
  }

  private setPrompt(id: number, held: boolean): void {
    if (id === this.promptFor && held === this.promptHeld) return;
    this.promptFor = id; this.promptHeld = held;
    this.prompt = id === NONE ? '' : (held ? this.held : this.idle)[this.slot(id)];
  }
}

/** A scan has finished: records it in the voyage's galaxy (the current system), adds its value to the voyage's data and
 *  says what was found; null when the body was already recorded (nothing changes). A system surveyed in full is put in
 *  the galaxy's news, as in 2D. `moonRadius`: the radius of the moon in flight, for a moon. */
export function finishScan(v: { galaxy: Galaxy; data: number }, sc: Scanner, id: number, moonRadius = 0): ScanReport | null {
  const g = v.galaxy, sys = sc.system, key = sc.keyOf(id);
  if (g.st.current !== sys.id) return null;
  const n = bodiesIn(sys), before = surveyOf(g, sys.id, n);
  if (!g.recordScan(key)) return null;
  const kind = sc.kindOf(id);
  if (kind === 'site') {
    const s = sc.sites!.list[id - SITE], value = siteValue(s.kind);
    v.data += value;
    const survey = surveyOf(g, sys.id, n), fully = survey >= 1 && before < 1;
    if (fully) g.news('SURVEY OF ' + sys.name + ' COMPLETE');
    return { name: g.discoveryName(sys.id, key), body: s.kind === Poi.Beacon ? 'BEACON ' + siteTag(s.kind, s.seed) : siteName(s.kind), kind, site: s.kind, ring: false, seed: Math.floor(s.seed * 0x7fffffff),
      value, temp: 0, comp: '', km: 0, survey, fully, ...(s.kind === Poi.Beacon ? { rgb: siteTint(s.kind, s.seed) } : {}) };
  }
  const r2 = sc.radius2d(id, moonRadius), value = bodyValue(r2, kind === 'gas');
  v.data += value;
  const survey = surveyOf(g, sys.id, n), fully = survey >= 1 && before < 1, f = factsOf(kind, key, r2);
  if (fully) g.news('SURVEY OF ' + sys.name + ' COMPLETE');
  const b = sys.bodies[id >= MOON ? id - MOON : id];
  return { name: g.discoveryName(sys.id, key), body: sc.name(id), kind, site: -1, ring: id < MOON && b.ring, seed: b.seed ^ (id >= MOON ? 0x6d6f6f : 0), value, temp: f.temp, comp: f.comp, km: f.km, survey, fully };
}
