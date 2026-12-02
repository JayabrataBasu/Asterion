/** The joined game's destinations and the places a flight can start at each. What a destination is made of comes
 *  from world.ts and scene.ts, so it behaves as its old standalone page (?scene=moon|ring|gas) did. */
import { placeDogStart } from './dogStart';
import type { ShipState } from './flight';
import type { Vec3 } from './math';
import { pathFocus } from './path';
import { type Scene, makeScene } from './scene';
import { placeAtStart, placeStart } from './session';
import type { Biome } from './planet';
import { type World, makeWorld } from './world';

export const DEST_IDS = ['home', 'ringed', 'gas', 'ice', 'desert', 'lava'] as const;
export type DestId = typeof DEST_IDS[number];

export type StartId = 'orbit' | 'chain' | 'valley' | 'coast' | 'moon' | 'ring' | 'arrive' | 'space';

export interface DestInfo {
  name: string;
  /** The first is where a jump arrives. */
  starts: readonly StartId[];
  /** Its own words for some starts (else START_LABELS). */
  labels?: Readonly<Partial<Record<StartId, string>>>;
}

const LAND_STARTS: readonly StartId[] = ['orbit', 'chain', 'valley', 'coast', 'space'];
/** Ice, desert and lava: their planet's biome, the land starts of a Terran world. */
const BIOMES: Readonly<Partial<Record<DestId, Biome>>> = { ice: 'ice', desert: 'desert', lava: 'lava' };
/** The seeds of the destinations' planets (a gas giant takes none). */
export const DEST_SEEDS: Readonly<Record<DestId, number>> = { home: 1, ringed: 2, gas: 1, ice: 3, desert: 4, lava: 5 };

export const DESTS: Readonly<Record<DestId, DestInfo>> = {
  home: { name: 'Home planet and its moon', starts: ['orbit', 'chain', 'valley', 'coast', 'moon', 'space'] },
  ringed: { name: 'Ringed planet', starts: ['ring', 'orbit', 'chain', 'valley', 'coast', 'space'] },
  gas: { name: 'Gas giant', starts: ['arrive', 'space'] },
  ice: { name: 'Ice world', starts: LAND_STARTS, labels: { chain: 'over a glacier chain', valley: 'at a glacier valley', coast: 'at a frozen sea' } },
  desert: { name: 'Desert world', starts: LAND_STARTS, labels: { chain: 'over the mesas', valley: 'at a canyon mouth', coast: 'at a dry sea shore' } },
  lava: { name: 'Lava world', starts: LAND_STARTS, labels: { chain: 'over an ash range', valley: 'at a lava river', coast: 'at a lava sea' } },
};

export const START_LABELS: Readonly<Record<StartId, string>> = {
  orbit: 'from orbit', chain: 'over a mountain chain', valley: 'at a valley mouth', coast: 'at a coast',
  moon: 'at the moon', ring: 'at the ring', arrive: 'above the clouds', space: 'open space (planet in view)',
};

/** How a start of `dest` is named in the menus. */
export function startLabel(dest: DestId, start: StartId): string {
  return DESTS[dest].labels?.[start] ?? START_LABELS[start];
}

export function parseDest(v: string | null | undefined): DestId {
  return (DEST_IDS as readonly string[]).includes(v ?? '') ? v as DestId : 'home';
}
/** A start of `dest`; anything it does not have: its first. */
export function parseStartId(dest: DestId, v: string | null | undefined): StartId {
  const starts = DESTS[dest].starts;
  return (starts as readonly string[]).includes(v ?? '') ? v as StartId : starts[0];
}

/** One visit to a destination: its own world (the moon's clock starts over). */
export interface Destination {
  /** HELIX's bodies: which destination of the menus; null for a body of another system. */
  readonly id: DestId | null;
  readonly world: World;
  readonly scene: Scene;
  /** The renderer's rocks sit round this direction from the planet, and the open-space start is over it. */
  readonly focus: Vec3;
}

export function makeDestWorld(id: DestId): World {
  if (id === 'gas') return makeWorld('gas');
  return makeWorld(id === 'home' ? 'moon' : id === 'ringed' ? 'ring' : null, DEST_SEEDS[id], BIOMES[id]);
}

export function makeDestination(id: DestId): Destination { return destinationOf(id, makeDestWorld(id)); }

/** The destination round a world made by makeDestWorld, for a caller that keeps its worlds. */
export function destinationOf(id: DestId | null, world: World): Destination {
  const scene = makeScene(world);
  // a planet with land: as the default planet's flight and dogfight have it; the gas giant: its scene's
  const focus = world.planet.kind ? scene.focus : pathFocus(world.planet);
  return { id, world, scene, focus };
}

/** Puts a ship (new, or about to be overwritten) at a start of the destination. */
export function placeShip(d: Pick<Destination, 'world' | 'scene' | 'focus'>, ship: ShipState, start: StartId): void {
  const planet = d.world.planet;
  switch (start) {
    case 'orbit': case 'chain': case 'valley': case 'coast': placeStart(ship, planet, start); break;
    case 'moon': case 'ring': d.scene.start!(ship); break;
    case 'arrive': placeAtStart(ship, planet, d.scene.focus); break;
    case 'space': placeDogStart(ship, planet, d.focus); break;
    default: start satisfies never;
  }
}

/** The place the page's address names: none at the title, and none in a Voyage (it is resumed through Continue, so a
 *  reload or a restored page never opens Free flight), else the body flown. */
export function addressDest(title: boolean, voyaging: boolean, dest: string | null): string | null {
  return title || voyaging ? null : dest;
}
