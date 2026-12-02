/** A star system of the joined game: its bodies and where they are. Names and the star come from the 2D game's galaxy
 *  (src/sim/galaxy.ts, imported only). HELIX, the first system, is the six fixed bodies of the destinations
 *  (gameDest.ts), exactly as before; every other system's bodies are drawn from the galaxy seed and the system's id
 *  and star: 3 to 6 of them, kinds weighted by the star, some with a moon or a ring. A body is known by (system,
 *  index). A body's world is made when first asked for and kept (its moon's orbit and its land's layout survive
 *  leaving it); where the bodies are, and how big, is known without making any. Every world has its planet at the
 *  origin: the system's coordinates only say how far apart they are (systemFlight.ts moves the flight between them). */
import { Rng } from '../src/core/util';
import { Galaxy, Poi, type PoiDef, STAR_NAME, STAR_TINT, type StarSystem } from '../src/sim/galaxy';
import { DESTS, DEST_IDS, DEST_SEEDS, type DestId, type Destination, type StartId, START_LABELS, destinationOf, makeDestWorld, startLabel } from './gameDest';
import { GAS_RADIUS2D } from './gas';
import { type Vec3, dot, v3 } from './math';
import { ORBIT_NORMAL } from './moon';
import { RING_NORMAL } from './ring';
import { SUN_DIR } from './terrain/sun';
import { type Biome, makePlanet } from './planet';
import { SCALE } from './scale';
import { placeSites } from './sites';
import { rogueRadius2d, rogueSeed } from './largeSites';
import { type World, makeWorld } from './world';

export const SYSTEM_SEED = 1;
/** The galaxy's first system, HELIX: the fixed bodies. */
export const HOME_SYSTEM = 0;
export const MIN_BODIES = 3, MAX_BODIES = 6;

/** HELIX's bodies are the game's destinations (gameDest.ts), in the same order. */
export const BODY_IDS = DEST_IDS;
export type BodyId = DestId;
export type { Biome };
export type BodyKind = 'terran' | 'gas' | Biome;

export interface Body {
  /** The galaxy system it belongs to, and its place in that system's list: the body's id. */
  readonly system: number;
  readonly index: number;
  /** HELIX's bodies: which destination of the menus and addresses it is; null in any other system. */
  readonly dest: DestId | null;
  /** The system's name and a numeral. */
  readonly name: string;
  /** The short kind label that goes with the name. */
  readonly label: string;
  readonly kind: BodyKind;
  /** Ice, desert and lava: their planet's biome (planet.ts), its land, water and look. */
  readonly biome?: Biome;
  readonly ring: boolean;
  readonly moon: boolean;
  readonly seed: number;
  readonly radius: number;
  /** Where its centre is in the system's coordinates. */
  readonly pos: Readonly<Vec3>;
  /** The places a flight can start at; the first is the one it arrives at. */
  readonly starts: readonly StartId[];
  /** A rogue planet (blueprint A7, A9; M4 D7): the index of its site in the system's `pois`, where it stands. Absent on
   *  every other body. A dark ice world lit by faint starlight only (render.ts); scanned as its site. */
  readonly rogue?: number;
}

/** A body ready to fly at: what a Destination is, for any body. */
export type BodyDestination = Destination;

/** The destination of a HELIX body, which the menus and addresses know (other systems' bodies are not in them yet). */
export function destOf(b: Body): DestId {
  if (!b.dest) throw new Error(`${b.name}: not a destination of the menus`);
  return b.dest;
}

/** A start of body `b`; anything it does not have: its first. */
export function parseBodyStart(b: Body, v: string | null | undefined): StartId {
  return (b.starts as readonly string[]).includes(v ?? '') ? v as StartId : b.starts[0];
}

/** How a start of body `b` is named in the menus: as its HELIX destination's, else by its kind's words. */
export function bodyStartLabel(b: Body, start: StartId): string {
  if (b.dest) return startLabel(b.dest, start);
  const like = b.kind === 'ice' || b.kind === 'desert' || b.kind === 'lava' ? b.kind : null;
  return (like && DESTS[like].labels?.[start]) || START_LABELS[start];
}

/** A body as the menus and the cover name it: HELIX's by their destination, any other by name and kind. */
export function bodyName(b: Body): string { return b.dest ? DESTS[b.dest].name : `${b.name} ${b.label}`; }

// ------------------------------------------------------------------ HELIX

interface Row { label: string; kind: BodyKind; pos: readonly [number, number, number] }

/** A rough hexagon about 370k out from the middle, a little out of one plane. Neighbours in the order here are the
 *  nearest, so the ways home-ringed and ringed-gas pass no third body. */
const ROWS: Readonly<Record<BodyId, Row>> = {
  home: { label: 'TERRAN', kind: 'terran', pos: [370_000, 0, 0] },
  ringed: { label: 'RINGED', kind: 'terran', pos: [180_000, 25_000, 320_000] },
  gas: { label: 'GAS GIANT', kind: 'gas', pos: [-200_000, -15_000, 340_000] },
  ice: { label: 'ICE', kind: 'ice', pos: [-390_000, 30_000, 10_000] },
  desert: { label: 'DESERT', kind: 'desert', pos: [-180_000, -25_000, -325_000] },
  lava: { label: 'LAVA', kind: 'lava', pos: [190_000, 10_000, -330_000] },
};
const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function biomeOf(kind: BodyKind): Biome | undefined { return kind === 'terran' || kind === 'gas' ? undefined : kind; }

function helixBodies(name: string): Body[] {
  return BODY_IDS.map((id, i): Body => {
    const { label, kind, pos } = ROWS[id], seed = DEST_SEEDS[id];
    return {
      system: HOME_SYSTEM, index: i, dest: id, name: `${name} ${NUMERALS[i]}`, label, kind, biome: biomeOf(kind),
      ring: id === 'ringed', moon: id === 'home', seed,
      // a planet is only numbers until its land is asked for
      radius: (kind === 'gas' ? makePlanet(seed, GAS_RADIUS2D) : makePlanet(seed)).radius,
      pos: v3(...pos), starts: DESTS[id].starts,
    };
  });
}

// ------------------------------------------------------------------ the other systems

const KINDS: readonly BodyKind[] = ['terran', 'gas', 'ice', 'desert', 'lava'];
/** Weights of KINDS by star (STAR_NAME's order): yellow dwarf, red dwarf, blue giant, white star, orange giant. Hot
 *  stars favour lava and desert, red dwarfs ice. */
const KIND_WEIGHTS: readonly (readonly number[])[] = [
  [3, 2, 2, 2, 1],
  [1, 1.5, 5, 2, 0.5],
  [0.5, 2, 0.5, 3, 4],
  [2, 2, 2, 2, 1],
  [1, 2, 0.5, 4, 3],
];
/** The 2D radius of a land world: red dwarfs' are small. A gas giant's is GAS_RADIUS2D. */
const LAND_RADIUS2D: readonly (readonly [number, number])[] = [[38, 52], [28, 38], [38, 52], [38, 52], [38, 52]];
const LABELS: Readonly<Record<BodyKind, string>> = { terran: 'TERRAN', gas: 'GAS GIANT', ice: 'ICE', desert: 'DESERT', lava: 'LAVA' };
const MAX_GAS = 2, RING_CHANCE = 0.25, MOON_CHANCE = 0.35;

/** The bodies stand on a rough ring round the star, a little out of one plane, in the order of their angle (so
 *  neighbours in the list are near). Angles are jittered by at most ANGLE_JITTER of their share and distances from
 *  the star shrink by at most RADIUS_JITTER, which bounds every pair from below by 2 r_min sin(gap / 2); the ring is
 *  at most MAX_RING out and the heights at most HEIGHT apart, which bounds every pair from above. */
const ANGLE_JITTER = 0.06, RADIUS_JITTER = 0.04, MAX_RING = 390_000, HEIGHT = 30_000;
const MIN_APART = 310_000;   // 300k and a margin

/** The least ring radius that keeps `n` bodies MIN_APART apart under the jitter. */
function minRing(n: number): number {
  const gap = (2 * Math.PI / n) * (1 - 2 * ANGLE_JITTER);
  return MIN_APART / (2 * (1 - RADIUS_JITTER) * Math.sin(gap / 2));
}

function pickKind(r: Rng, weights: readonly number[], gasLeft: boolean): BodyKind {
  let total = 0;
  for (let k = 0; k < KINDS.length; k++) if (gasLeft || KINDS[k] !== 'gas') total += weights[k];
  let x = r.next() * total;
  for (let k = 0; k < KINDS.length; k++) {
    if (!gasLeft && KINDS[k] === 'gas') continue;
    x -= weights[k];
    if (x < 0) return KINDS[k];
  }
  return 'ice';
}

const STARTS_GAS = DESTS.gas.starts, STARTS_RING = DESTS.ringed.starts, STARTS_MOON = DESTS.home.starts;
const STARTS_LAND = DESTS.ice.starts;

/** The bodies of a system other than HELIX: the same for the same galaxy seed and system. */
function generatedBodies(sys: StarSystem, galaxySeed: number): Body[] {
  const r = new Rng(Math.imul(galaxySeed ^ 0x2f6b1d3, 0x9e3779b1) ^ Math.imul(sys.id + 1, 0x85ebca6b));
  const star = Math.max(0, Math.min(KIND_WEIGHTS.length - 1, sys.star));
  const n = MIN_BODIES + Math.floor(r.next() * (MAX_BODIES - MIN_BODIES + 1));
  const ring = minRing(n) + r.next() * (MAX_RING - minRing(n)), turn = r.next() * 2 * Math.PI, share = 2 * Math.PI / n;
  const kinds: BodyKind[] = [];
  let gas = 0;
  for (let i = 0; i < n; i++) {
    const k = pickKind(r, KIND_WEIGHTS[star], gas < MAX_GAS);
    if (k === 'gas') gas++;
    kinds.push(k);
  }
  if (!kinds.some(k => k !== 'gas')) kinds[0] = 'ice';   // somewhere to land
  const [lo, hi] = LAND_RADIUS2D[star];
  return kinds.map((kind, i): Body => {
    const a = turn + share * (i + (r.next() * 2 - 1) * ANGLE_JITTER), d = ring * (1 - r.next() * RADIUS_JITTER);
    const y = (r.next() * 2 - 1) * HEIGHT / 2;
    const seed = 1 + Math.floor(r.next() * 0x7ffffffe);
    const radius2d = kind === 'gas' ? GAS_RADIUS2D : Math.round(lo + r.next() * (hi - lo));
    const extra = kind === 'gas' ? 1 : r.next();
    const hasRing = extra < RING_CHANCE, hasMoon = !hasRing && extra < RING_CHANCE + MOON_CHANCE;
    return {
      system: sys.id, index: i, dest: null, name: `${sys.name} ${NUMERALS[i]}`,
      label: hasRing && kind === 'terran' ? 'RINGED' : LABELS[kind], kind, biome: biomeOf(kind),
      ring: hasRing, moon: hasMoon, seed, radius: makePlanet(seed, radius2d).radius,
      pos: v3(Math.round(Math.cos(a) * d), Math.round(y), Math.round(Math.sin(a) * d)),
      starts: kind === 'gas' ? STARTS_GAS : hasRing ? STARTS_RING : hasMoon ? STARTS_MOON : STARTS_LAND,
    };
  });
}

/** The world of a generated body: what its row says, nothing built. A rogue planet's is marked dark. */
function generatedWorld(b: Body, radius2d: number, sun: Vec3): World {
  if (b.kind === 'gas') return makeWorld('gas', b.seed, undefined, undefined, sun);
  const w = makeWorld(b.ring ? 'ring' : b.moon ? 'moon' : null, b.seed, b.biome, radius2d, sun);
  if (b.rogue !== undefined) w.planet.dark = true;
  return w;
}

/** The rogue planets of a system (its Rogue sites, 2D explore.ts addBody): ice worlds of 2D radius 38 + 30 x seed, each at
 *  its site's place (sites.ts placeSites, among the other bodies), after the system's own bodies in the list, so their
 *  indices are unchanged. No ring, no moon. */
function rogueBodies(sys: StarSystem, galaxySeed: number, bodies: readonly Body[]): Body[] {
  if (!sys.pois.some(p => p.kind === Poi.Rogue)) return [];
  const sites = placeSites({ id: sys.id, bodies, pois: sys.pois, galaxySeed });
  const out: Body[] = [];
  sys.pois.forEach((p, i) => {
    if (p.kind !== Poi.Rogue) return;
    const seed = rogueSeed(p.seed), pos = sites[i].pos;
    out.push({
      system: sys.id, index: bodies.length + out.length, dest: null,
      name: `${sys.name} ROGUE${out.length ? ' ' + NUMERALS[out.length] : ''}`, label: 'ICE', kind: 'ice', biome: 'ice',
      ring: false, moon: false, seed, radius: makePlanet(seed, rogueRadius2d(p.seed)).radius,
      pos: v3(pos.x, pos.y, pos.z), starts: STARTS_LAND, rogue: i,
    });
  });
  return out;
}

// ------------------------------------------------------------------ the sun

/** The sun's elevation over the system's plane (y = 0), degrees: HELIX's is 31. */
export const SUN_UP_MIN = 24, SUN_UP_MAX = 50;
/** The sine of the sun's angle over a ring's plane or a moon's orbit: they are lit neither edge-on nor from straight
 *  above. */
const SIDE_MIN = 0.3, SIDE_MAX = 0.85;

/** The direction of the sun, the same over every body of the system (the bodies are far from one another, the star
 *  farther): HELIX's own (SUN_DIR, exactly); elsewhere drawn from the galaxy seed and the system's id, SUN_UP_MIN to
 *  SUN_UP_MAX degrees up at any bearing, and far enough over the ring and the moon's orbit to light them from the
 *  side. */
export function systemSun(galaxySeed: number, id: number): Vec3 {
  if (id === HOME_SYSTEM) return SUN_DIR;
  const r = new Rng(Math.imul(galaxySeed ^ 0x5bd1e995, 0x27d4eb2f) ^ Math.imul(id + 1, 0x165667b1));
  const s = v3();
  for (let tries = 0; tries < 64; tries++) {
    const up = (SUN_UP_MIN + r.next() * (SUN_UP_MAX - SUN_UP_MIN)) * Math.PI / 180, a = r.next() * 2 * Math.PI;
    s.x = Math.cos(up) * Math.cos(a); s.y = Math.sin(up); s.z = Math.cos(up) * Math.sin(a);
    const ring = Math.abs(dot(s, RING_NORMAL)), orbit = Math.abs(dot(s, ORBIT_NORMAL));
    if (ring >= SIDE_MIN && ring <= SIDE_MAX && orbit >= SIDE_MIN && orbit <= SIDE_MAX) break;
  }
  return s;
}

// ------------------------------------------------------------------ the system

export class LocalSystem {
  /** The galaxy system's id (HOME_SYSTEM: HELIX). */
  readonly id: number;
  readonly name: string;
  /** The star's type (an index into the galaxy's STAR_NAME), its name and the tint of its light. */
  readonly star: number;
  readonly starName: string;
  readonly tint: Readonly<[number, number, number]>;
  /** Seeds the sky, the same from every body of the system. HELIX: 1, the sky the home planet had. */
  readonly skySeed: number;
  /** The sun's direction (systemSun): HELIX's is SUN_DIR, and its planets carry none. */
  readonly sun: Vec3;
  readonly bodies: readonly Body[];
  /** The galaxy's sites in this system (2D POIs), as the galaxy has them; sites.ts places them in 3D. */
  readonly pois: readonly PoiDef[];
  /** The galaxy's seed: the system's sites are placed from it. */
  readonly galaxySeed: number;
  private readonly worlds: (World | undefined)[] = [];
  private readonly destinations: (BodyDestination | undefined)[] = [];

  /** `here`: a system of the galaxy of `galaxySeed` (absent: HELIX of the first galaxy). */
  constructor(here: StarSystem = new Galaxy(SYSTEM_SEED).systems[HOME_SYSTEM], galaxySeed = SYSTEM_SEED) {
    this.id = here.id;
    this.name = here.name;
    this.star = here.star;
    this.starName = STAR_NAME[here.star];
    this.tint = STAR_TINT[here.star];
    this.skySeed = here.id === HOME_SYSTEM ? SYSTEM_SEED
      : 1 + ((Math.imul(galaxySeed, 0x2c1b3c6d) ^ Math.imul(here.id, 7919)) >>> 1) % 0x7ffffffe;
    this.sun = systemSun(galaxySeed, here.id);
    const own = here.id === HOME_SYSTEM ? helixBodies(here.name) : generatedBodies(here, galaxySeed);
    this.bodies = here.id === HOME_SYSTEM ? own : [...own, ...rogueBodies(here, galaxySeed, own)];
    this.pois = here.pois;
    this.galaxySeed = galaxySeed;
  }

  /** The index of a HELIX destination's body; -1 in another system. */
  index(dest: DestId): number { return this.bodies.findIndex(b => b.dest === dest); }

  /** The world of body `i`: made on first use and kept. Cheap: no land is built. */
  world(i: number): World {
    const b = this.bodies[i];
    return this.worlds[i] ??= b.dest ? makeDestWorld(b.dest) : generatedWorld(b, Math.round(b.radius / SCALE.radiusK), this.sun);
  }

  /** The world with its scene and focus, which the start places and the renderer's rocks need: made on first use and
   *  kept. Builds the body's land. */
  destination(i: number): BodyDestination {
    return this.destinations[i] ??= destinationOf(this.bodies[i].dest, this.world(i));
  }
}

/** A system of the galaxy (absent: HELIX). */
export function makeSystem(here?: StarSystem, galaxySeed = SYSTEM_SEED): LocalSystem { return new LocalSystem(here, galaxySeed); }
