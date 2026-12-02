/** Builds tiles off the main thread: one TileRequest in, one TileReply out, its buffers transferred. */
import type { Vec3 } from './math';
import { makeMoonBody } from './moon';
import { type Biome, type Planet, adoptLayout, makePlanet } from './planet';
import type { Layout } from './terrain/layout';
import { SCALE } from './scale';
import { type TileId, type TileMesh, buildTile } from './tiles';

/** `scale` is the page's SCALE: a worker cannot see the page's URL overrides, and the mesh must agree with collision.
 *  The planet is centred on the origin. */
export interface TileRequest {
  seed: number; radius2d: number; scale: typeof SCALE; id: TileId; kind?: 'moon'; biome?: Biome;
  /** The system's sun outside HELIX (Planet.sun): the sun visibility baked in the tiles. */
  sun?: Vec3;
  /** The page's layout (sharedLayout), on a worker's first request for a planet: adopted, not rebuilt. */
  layout?: Layout;
}
/** The mesh, and how long building it took in the worker, in milliseconds. */
export type TileReply = TileMesh & { buildMs: number };

let planet: Planet | undefined, madeFrom = '';

self.onmessage = (e: MessageEvent<TileRequest>) => {
  const { seed, radius2d, scale, id, kind, layout, biome, sun } = e.data;
  const from = JSON.stringify([seed, radius2d, scale, kind, biome, sun]);
  if (!planet || from !== madeFrom) {
    Object.assign(SCALE, scale);
    planet = kind === 'moon' ? makeMoonBody(seed) : makePlanet(seed, radius2d, biome, sun);
    madeFrom = from;
  }
  if (layout && planet.layout !== layout) adoptLayout(planet, layout);
  const start = performance.now();
  const mesh: TileReply = { ...buildTile(planet, id), buildMs: 0 };
  mesh.buildMs = performance.now() - start;
  self.postMessage(mesh, { transfer: [mesh.pos.buffer, mesh.nrm.buffer, mesh.mat.buffer, mesh.morph.buffer] });
};
