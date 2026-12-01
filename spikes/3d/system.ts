/** The star system of the joined game: HELIX, its bodies and where they are. Names and the star come from the 2D
 *  game's galaxy. A body's world is made when first asked for and kept (its moon's orbit and its land's layout
 *  survive leaving it); where the bodies are, and how big, is known without making any. Every world has its planet at
 *  the origin: the system's coordinates only say how far apart they are (systemFlight.ts moves the flight between
 *  them). */
import { Galaxy, STAR_NAME, STAR_TINT } from '../../src/sim/galaxy';
import { DESTS, DEST_IDS, DEST_SEEDS, type DestId, type Destination, type StartId, destinationOf, makeDestWorld } from './gameDest';
import { GAS_RADIUS2D } from './gas';
import { type Vec3, v3 } from './math';
import { makePlanet } from './planet';
import type { World } from './world';

export const SYSTEM_SEED = 1;

/** The bodies are the game's destinations (gameDest.ts), in the same order. */
export const BODY_IDS = DEST_IDS;
export type BodyId = DestId;
import type { Biome } from './planet';
export type { Biome };
export type BodyKind = 'terran' | 'gas' | Biome;

export interface Body {
  readonly id: BodyId;
  /** The system's name and a numeral. */
  readonly name: string;
  /** The short kind label that goes with the name. */
  readonly label: string;
  readonly kind: BodyKind;
  /** Ice, desert and lava: their planet's biome (planet.ts), its land, water and look. */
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
export type BodyDestination = Destination;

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
      const { label, kind, pos } = ROWS[id], seed = DEST_SEEDS[id];
      return {
        id, name: `${here.name} ${NUMERALS[i]}`, label, kind, biome: biomeOf(kind), ring: id === 'ringed', seed,
        // a planet is only numbers until its land is asked for
        radius: (kind === 'gas' ? makePlanet(seed, GAS_RADIUS2D) : makePlanet(seed)).radius,
        pos: v3(...pos), starts: DESTS[id].starts,
      };
    });
  }

  index(id: BodyId): number { return BODY_IDS.indexOf(id); }

  /** The world of body `i`: made on first use and kept. Cheap: no land is built. */
  world(i: number): World {
    return this.worlds[i] ??= makeDestWorld(this.bodies[i].id);
  }

  /** The world with its scene and focus, which the start places and the renderer's rocks need: made on first use and
   *  kept. Builds the body's land. */
  destination(i: number): BodyDestination {
    return this.destinations[i] ??= destinationOf(this.bodies[i].id, this.world(i));
  }
}

export function makeSystem(): LocalSystem { return new LocalSystem(); }
