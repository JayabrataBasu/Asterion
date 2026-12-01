/** The star system of the joined game: HELIX, its bodies and where they are. Names and the star come from the 2D
 *  game's galaxy. A body's world is made when first asked for and kept (its moon's orbit and its land's layout
 *  survive leaving it); where the bodies are, and how big, is known without making any. Every world has its planet at
 *  the origin: the system's coordinates only say how far apart they are (systemFlight.ts moves the flight between
 *  them). */
import { Galaxy, STAR_NAME, STAR_TINT } from '../../src/sim/galaxy';
import { DESTS, type Destination, type StartId, destinationOf, makeDestWorld } from './gameDest';
import { GAS_RADIUS2D } from './gas';
import { type Vec3, v3 } from './math';
import { pathFocus } from './path';
import { makePlanet } from './planet';
import { makeScene } from './scene';
import { type World, makeWorld } from './world';

export const SYSTEM_SEED = 1;

export const BODY_IDS = ['home', 'ringed', 'gas', 'ice', 'desert', 'lava'] as const;
export type BodyId = typeof BODY_IDS[number];
export type Biome = 'ice' | 'desert' | 'lava';
export type BodyKind = 'terran' | 'gas' | Biome;

export interface Body {
  readonly id: BodyId;
  /** The system's name and a numeral. */
  readonly name: string;
  /** The short kind label that goes with the name. */
  readonly label: string;
  readonly kind: BodyKind;
  /** Ice, desert and lava: until they have looks of their own, plain land worlds. */
  readonly biome?: Biome;
  readonly ring: boolean;
  readonly seed: number;
  readonly radius: number;
  /** Where its centre is in the system's coordinates. */
  readonly pos: Readonly<Vec3>;
  /** The places a flight can start at; the first is the one it arrives at. */
  readonly starts: readonly StartId[];
}

/** A body ready to fly at: what a Destination is, for any body. */
export type BodyDestination = Omit<Destination, 'id'> & { readonly id: BodyId };

interface Row { label: string; kind: BodyKind; seed: number; pos: readonly [number, number, number] }
const LAND_STARTS: readonly StartId[] = ['orbit', 'chain', 'valley', 'coast', 'space'];

/** A rough hexagon about 370k out from the middle, a little out of one plane. Neighbours in the order here are the
 *  nearest, so the ways home-ringed and ringed-gas pass no third body. Seeds 1 (home, gas) and 2 (ringed) are those
 *  of gameDest.ts. */
const ROWS: Readonly<Record<BodyId, Row>> = {
  home: { label: 'TERRAN', kind: 'terran', seed: 1, pos: [370_000, 0, 0] },
  ringed: { label: 'RINGED', kind: 'terran', seed: 2, pos: [180_000, 25_000, 320_000] },
  gas: { label: 'GAS GIANT', kind: 'gas', seed: 1, pos: [-200_000, -15_000, 340_000] },
  ice: { label: 'ICE', kind: 'ice', seed: 3, pos: [-390_000, 30_000, 10_000] },
  desert: { label: 'DESERT', kind: 'desert', seed: 4, pos: [-180_000, -25_000, -325_000] },
  lava: { label: 'LAVA', kind: 'lava', seed: 5, pos: [190_000, 10_000, -330_000] },
};
const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function biomeOf(kind: BodyKind): Biome | undefined { return kind === 'terran' || kind === 'gas' ? undefined : kind; }
function classic(id: BodyId): id is 'home' | 'ringed' | 'gas' { return id === 'home' || id === 'ringed' || id === 'gas'; }

export class LocalSystem {
  readonly name: string;
  /** The star's type (an index into the galaxy's STAR_NAME), its name and the tint of its light. */
  readonly star: number;
  readonly starName: string;
  readonly tint: Readonly<[number, number, number]>;
  /** Seeds the sky, the same from every body of the system. */
  readonly skySeed: number;
  readonly bodies: readonly Body[];
  private readonly worlds: (World | undefined)[] = [];
  private readonly destinations: (BodyDestination | undefined)[] = [];

  constructor() {
    const here = new Galaxy(SYSTEM_SEED).systems[0];
    this.name = here.name;
    this.star = here.star;
    this.starName = STAR_NAME[here.star];
    this.tint = STAR_TINT[here.star];
    this.skySeed = SYSTEM_SEED + 7919 * here.id; // the first system: the sky the home planet had
    this.bodies = BODY_IDS.map((id, i): Body => {
      const { label, kind, seed, pos } = ROWS[id];
      return {
        id, name: `${here.name} ${NUMERALS[i]}`, label, kind, biome: biomeOf(kind), ring: id === 'ringed', seed,
        // a planet is only numbers until its land is asked for
        radius: (kind === 'gas' ? makePlanet(seed, GAS_RADIUS2D) : makePlanet(seed)).radius,
        pos: v3(...pos), starts: classic(id) ? DESTS[id].starts : LAND_STARTS,
      };
    });
  }

  index(id: BodyId): number { return BODY_IDS.indexOf(id); }

  /** The world of body `i`: made on first use and kept. Cheap: no land is built. */
  world(i: number): World {
    const { id, seed } = this.bodies[i];
    return this.worlds[i] ??= classic(id) ? makeDestWorld(id) : makeWorld(null, seed);
  }

  /** The world with its scene and focus, which the start places and the renderer's rocks need: made on first use and
   *  kept. Builds the body's land. */
  destination(i: number): BodyDestination {
    let d = this.destinations[i];
    if (!d) {
      const { id } = this.bodies[i], world = this.world(i);
      if (classic(id)) d = destinationOf(id, world);
      else d = { id, world, scene: makeScene(world), focus: pathFocus(world.planet) };
      this.destinations[i] = d;
    }
    return d;
  }
}

export function makeSystem(): LocalSystem { return new LocalSystem(); }
