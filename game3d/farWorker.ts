/** The far layer's worker (farLayer.ts): builds a body's layout off the main thread, then its six root tiles and, when
 *  asked, finds its focus and hands the layout itself over (its buffers transferred: the worker forgets it). */
import type { Vec3 } from './math';
import { pathFocus } from './path';
import { type Biome, type Planet, adoptLayout, makePlanet, reliefOf } from './planet';
import { SCALE } from './scale';
import { type Layout, makeLayout } from './terrain/layout';
import { type TileMesh, buildTile } from './tiles';

export interface FarRequest {
  body: number; seed: number; radius2d: number; scale: typeof SCALE;
  roots: boolean; layout: boolean; biome?: Biome;
  /** The system's sun outside HELIX (Planet.sun). */
  sun?: Vec3;
}
/** `focus` comes with the layout (path.ts pathFocus: a restart and a fight need it, and it is too slow for a frame). */
export interface FarReply { body: number; roots?: TileMesh[]; layout?: Layout; focus?: Vec3; ms: number }

const planets = new Map<number, Planet>();

/** Every ArrayBuffer under `o`, once each. */
export function buffersOf(o: unknown, out = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(o)) out.add(o.buffer as ArrayBuffer);
  else if (Array.isArray(o)) for (const v of o) buffersOf(v, out);
  else if (o && typeof o === 'object') for (const v of Object.values(o)) buffersOf(v, out);
  return out;
}

self.onmessage = (e: MessageEvent<FarRequest>) => {
  const { body, seed, radius2d, scale, roots, layout, biome, sun } = e.data;
  const t0 = performance.now();
  Object.assign(SCALE, scale);
  let p = planets.get(body);
  if (!p) {
    p = makePlanet(seed, radius2d, biome, sun);
    adoptLayout(p, makeLayout(p.seed, p.radius, reliefOf(p), p.sun));   // not through layoutOf's cache: this one may be handed over
    planets.set(body, p);
  }
  const reply: FarReply = { body, ms: 0 };
  const transfer = new Set<ArrayBuffer>();
  if (roots) {
    reply.roots = [];
    for (let face = 0; face < 6; face++) {
      const m = buildTile(p, { face, depth: 0, ix: 0, iy: 0 });
      reply.roots.push(m);
      for (const a of [m.pos, m.nrm, m.mat, m.morph]) transfer.add(a.buffer as ArrayBuffer);
    }
  }
  if (layout) {
    reply.focus = pathFocus(p);   // before the layout's buffers leave
    reply.layout = p.layout!;
    buffersOf(reply.layout, transfer);
    planets.delete(body);
  }
  reply.ms = performance.now() - t0;
  self.postMessage(reply, { transfer: [...transfer] });
};
