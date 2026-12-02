/** The seeded planet: one height function drives both collision and the mesh. The default planet's land is the
 *  planned geography of terrain/ (layout.ts, sample.ts); the moon keeps its craters. */
import { clamp } from '../src/core/util';
import { craterHeight } from './craters';
import { floorRadius } from './gas';
import { type Vec3, len, norm, sub, v3 } from './math';
import { smooth } from './noise';
import { type Biome, type Layout, RELIEF, makeLayout } from './terrain/layout';

export type { Biome };
import { CEIL, type Ground, RS, sampleTerrain } from './terrain/sample';
import { surfaceAt } from './terrain/surface';
import { SCALE } from './scale';

export enum Mat { Sky = 0, Water = 1, Land = 2, Ice = 3, Rock = 4, Hull = 5 }

export interface Planet {
  center: Vec3; radius: number; atmo: number; relief: number; seed: number;
  /** Absent: the default planet, land and sea. 'gas': no ground, cloud tops at `radius` and a hard floor below
   *  them (gas.ts). 'moon': airless, cratered ground above and below `radius` and no sea (moon.ts, craters.ts). */
  kind?: 'gas' | 'moon';
  /** Absent: a Terran world. Ice, desert, lava (T9): the same planned land shaped by its RELIEF row and drawn in its
   *  own look (FS_TERRAIN uBiome); a desert has no water. Only set on those, so Terran planets compare as before. */
  biome?: Biome;
  /** Its system's sun direction (unit; system.ts systemSun), only set outside HELIX, so HELIX's planets compare as
   *  before; absent: HELIX's (terrain/sun.ts sunOf). */
  sun?: Vec3;
  /** A rogue planet (system.ts): no star lights it, only faint starlight (render.ts, farLayer.ts); its air is dark
   *  (bodyLook.ts). Only set on those. */
  dark?: boolean;
  /** The default planet's geography, built on first use (layoutOf) and kept, not enumerable: planets still compare
   *  and copy as plain values. */
  layout?: Layout;
  /** The default planet's scenery focus (path.ts pathFocus), kept the same way. */
  focus?: Vec3;
}

const ICE_Y = 0.86;
/** Built layouts by seed and radius: a page and each tile worker build each one once. */
const layouts = new Map<string, Layout>();
export function layoutOf(p: Planet): Layout {
  if (p.layout) return p.layout;
  const key = `${p.seed}|${p.radius}|${p.biome ?? ''}|${p.sun ? `${p.sun.x},${p.sun.y},${p.sun.z}` : ''}`;
  let l = layouts.get(key);
  if (!l) {
    if (layouts.size >= 4) layouts.delete(layouts.keys().next().value!);
    l = makeLayout(p.seed, p.radius, reliefOf(p), p.sun);
    layouts.set(key, l);
  }
  Object.defineProperty(p, 'layout', { value: l, enumerable: false, writable: true, configurable: true });
  return l;
}

/** The part of a built layout the sampler reads, small enough to send to a tile worker (typed arrays, no lines):
 *  workers adopt it instead of building their own. Undefined for bodies without one. */
export function sharedLayout(p: Planet): Layout | undefined {
  if (p.kind) return undefined;
  const l = layoutOf(p);
  return { ...l, continents: [], chains: [], spurs: [], valleys: [], rivers: [], lakes: [], gullies: [] };
}
/** Gives a planet a layout built elsewhere (a worker, from the page's sharedLayout). */
export function adoptLayout(p: Planet, l: Layout): void {
  Object.defineProperty(p, 'layout', { value: l, enumerable: false, writable: true, configurable: true });
}

/** The relief row a planet's land is built with. */
export function reliefOf(p: Pick<Planet, 'biome'>): (typeof RELIEF)[keyof typeof RELIEF] { return RELIEF[p.biome ?? 'terran']; }

/** A planet without water anywhere (the desert): its ground below sea level is dry land, drawn and hit at its height. */
export function isDry(p: Planet): boolean { return p.biome === 'desert'; }

export function makePlanet(seed: number, radius2d = 46, biome?: Biome, sun?: Vec3): Planet {
  const radius = radius2d * SCALE.radiusK;
  const p: Planet = {
    center: v3(), radius, seed,
    // relief: the highest ground (the layout's ceiling, scaled as its heights are)
    atmo: radius * SCALE.atmoFrac, relief: CEIL * Math.min(1, radius / RS),
  };
  if (biome) p.biome = biome;
  if (sun) p.sun = sun;
  return p;
}

const ground = { ground: 0, water: 0 };
/** Ground height above `radius` toward the unit direction `dir`, within +-relief. Below 0 is seabed. A gas giant has
 *  none (0). */
export function height(p: Planet, dir: Vec3): number {
  if (p.kind === 'moon') return craterHeight(p, dir);
  if (p.kind === 'gas') return 0;
  return sampleTerrain(layoutOf(p), dir, ground).ground;
}

/** Water level above `radius` toward `dir`: 0 for the sea, the local level in lakes and rivers (where it is above the
 *  ground), -Infinity where a body has no water (moon, gas giant). The solid surface is max(height, waterLevel). */
export function waterLevel(p: Planet, dir: Vec3): number {
  if (p.kind) return -Infinity;
  return sampleTerrain(layoutOf(p), dir, ground).water;
}

/** Ground and water level together, from one sample (the default planet only; others: their height, no water). */
export function groundWater(p: Planet, dir: Vec3, out: Ground): Ground {
  if (p.kind) { out.ground = height(p, dir); out.water = -Infinity; return out; }
  return sampleTerrain(layoutOf(p), dir, out);
}

/** Distance from the centre to the true surface at `dir`, not the mesh: max(ground, water) for the default planet
 *  (the mesh vertices), the craters for the moon, the floor for a gas giant. */
export function rawSurfaceRadius(p: Planet, dir: Vec3): number {
  if (p.kind === 'gas') return floorRadius(p);
  if (p.kind === 'moon') return p.radius + craterHeight(p, dir);
  sampleTerrain(layoutOf(p), dir, ground);
  return p.radius + Math.max(ground.ground, ground.water);
}

/** Distance from the centre to what you can hit: for the default planet the finest drawn mesh (terrain/surface.ts):
 *  ground, or water where it is higher (sea, lakes, rivers); the moon's craters; a gas giant's floor. */
export function surfaceRadius(p: Planet, dir: Vec3): number {
  return p.kind ? rawSurfaceRadius(p, dir) : surfaceAt(p, dir);
}

const rel = v3();
export function altitude(p: Planet, pos: Vec3): number {
  const d = len(sub(rel, pos, p.center));
  if (d === 0) return -p.radius; // at the centre: no direction to look along
  return d - surfaceRadius(p, norm(rel, rel));
}

/** 1 at sea level and below, 0 from the top of the atmosphere up, and 0 everywhere without one. */
export function atmoDensity(p: Planet, pos: Vec3): number {
  if (p.atmo <= 0) return 0;
  const h = len(sub(rel, pos, p.center)) - p.radius;
  return h <= 0 ? 1 : 1 - smooth(clamp(h / p.atmo, 0, 1));
}

/** `water`: the water level there (sea 0); water where the ground is below it, so banks at the level are land. */
export function material(p: Planet, dir: Vec3, h: number, water = 0): Mat {
  if (p.kind === 'moon') return Mat.Land;
  if (!isDry(p) && (h <= 0 || h < water)) return Mat.Water;
  return Math.abs(dir.y) > ICE_Y ? Mat.Ice : Mat.Land;
}
