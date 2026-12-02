/** Ground scenery of the default planet near the camera: boulders and trees, one chance per cell of a lattice on
 *  the cube faces (SCATTER_CELL units across), so each stays where it is whatever the camera does. They are drawn as
 *  instanced rocks (render.ts) and are not hit by the ship. Cells are worked out nearest first, at most
 *  SCATTER_PER_FRAME new ones a frame, and kept while near. */
import { type Quat, type Vec3, cross, norm, qFromBasis, v3 } from './math';
import { hash3, noise } from './noise';
import { Mat, type Planet, groundWater, material } from './planet';
import type { Ground } from './terrain/sample';
import { faceDir, faceOf, faceUV } from './terrain/cube';

/** Lattice step (units), and how far (units) boulders and trees are kept. */
export const SCATTER_CELL = 24, BOULDER_RANGE = 260, TREE_RANGE = 480;
/** New cells worked out per frame at most (each costs three height samples). */
export const SCATTER_PER_FRAME = 60;
/** No scenery above this camera altitude: it would be under a cell. */
export const SCATTER_TOP = 700;
/** Instance kinds: render.ts draws kinds 0..3 with the rock shapes, TREE with the tree shape. */
export const TREE = 4;

export interface Scatter { pos: Vec3; size: number; kind: number; q: Quat }

const gw: Ground = { ground: 0, water: 0 }, uv = { x: 0, y: 0 }, at = v3(), side = v3();

function heightAt(p: Planet, d: Vec3): { h: number; w: number } {
  groundWater(p, d, gw);
  return { h: gw.ground, w: gw.water };
}

/** The scenery of one lattice cell, or null: a pure function of the planet and the cell. */
export function scatterCell(p: Planet, face: number, n: number, iu: number, iv: number): Scatter | null {
  const seed = p.seed * 31 + 7, r = (k: number): number => hash3(iu, iv, face * 8 + k, seed);
  const roll = r(0);
  if (roll > 0.55) return null;
  const u = -1 + (iu + 0.1 + 0.8 * r(1)) * 2 / n, v = -1 + (iv + 0.1 + 0.8 * r(2)) * 2 / n;
  const d = faceDir(v3(), face, u, v);
  const { h, w } = heightAt(p, d);
  if (material(p, d, h, w) !== Mat.Land) return null;
  const hs = p.relief / 500;
  // slope from two more samples 3 units away along the face
  faceDir(side, face, u + 3 * 2 / (n * SCATTER_CELL), v);
  const hu = heightAt(p, side).h;
  faceDir(side, face, u, v + 3 * 2 / (n * SCATTER_CELL));
  const hv = heightAt(p, side).h;
  const slope = Math.hypot(hu - h, hv - h) / 3;
  const woods = noise(d.x * p.radius * 0.02, d.y * p.radius * 0.02, d.z * p.radius * 0.02, seed);
  const tree = !p.biome && slope < 0.5 && h > 10 * hs && h < 160 * hs && woods > 0.42 && roll < 0.55 * Math.min(1, (woods - 0.42) * 3.5);
  if (!tree && roll > 0.15 + 0.3 * Math.min(1, slope)) return null; // boulders: more on steep ground
  const size = tree ? 7 + 8 * r(3) : 3 + 7 * r(3) * r(4);
  // upright: local +Y along the ground's up, a random turn about it (trees); boulders any way round
  const radius = p.radius + Math.max(h, w) - (tree ? 0.5 : size * 0.35);
  const pos = v3(p.center.x + d.x * radius, p.center.y + d.y * radius, p.center.z + d.z * radius);
  let q: Quat;
  if (tree) {
    const t0 = norm(v3(), cross(v3(), Math.abs(d.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0), d)), t1 = cross(v3(), d, t0);
    const a = r(5) * Math.PI * 2, right = v3(t0.x * Math.cos(a) + t1.x * Math.sin(a), t0.y * Math.cos(a) + t1.y * Math.sin(a),
      t0.z * Math.cos(a) + t1.z * Math.sin(a));
    q = qFromBasis(right, d, cross(v3(), right, d));
  } else {
    const qx = r(5) - 0.5, qy = r(6) - 0.5, qz = r(7) - 0.5, qw = r(4) - 0.5, ql = Math.hypot(qx, qy, qz, qw) || 1;
    q = { x: qx / ql, y: qy / ql, z: qz / ql, w: qw / ql };
  }
  return { pos, size, kind: tree ? TREE : Math.floor(r(6) * 4) % 4, q };
}

/** The cells near the camera and what they hold. `items` is what is near after update(). */
export class GroundScatter {
  readonly items: Scatter[] = [];
  private readonly cache = new Map<number, Scatter | null>();
  private readonly n: number;
  private lastKey = NaN;
  private pendingLeft = false;

  constructor(readonly planet: Planet) {
    this.n = Math.max(1, Math.round(Math.PI / 2 * planet.radius / SCATTER_CELL));
  }

  /** Refreshes `items` when the camera has moved to another cell or cells are still to be worked out. */
  update(camPos: Vec3, alt: number): void {
    const p = this.planet;
    if (alt > SCATTER_TOP) { this.items.length = 0; this.lastKey = NaN; return; }
    at.x = camPos.x - p.center.x; at.y = camPos.y - p.center.y; at.z = camPos.z - p.center.z;
    const face = faceOf(at);
    faceUV(uv, face, at);
    const n = this.n, cu = Math.floor((uv.x + 1) / 2 * n), cv = Math.floor((uv.y + 1) / 2 * n);
    const key = (face * n + cv) * n + cu;
    if (key === this.lastKey && !this.pendingLeft) return;
    this.lastKey = key;
    this.items.length = 0;
    const K = Math.ceil(TREE_RANGE / SCATTER_CELL), kb = BOULDER_RANGE / SCATTER_CELL;
    let budget = SCATTER_PER_FRAME;
    this.pendingLeft = false;
    for (let ring = 0; ring <= K; ring++) { // nearest first
      for (let dv = -ring; dv <= ring; dv++) for (let du = -ring; du <= ring; du++) {
        if (Math.max(Math.abs(du), Math.abs(dv)) !== ring) continue;
        const iu = cu + du, iv = cv + dv;
        if (iu < 0 || iv < 0 || iu >= n || iv >= n) continue;
        const dist2 = du * du + dv * dv;
        if (dist2 > K * K) continue;
        const k = (face * n + iv) * n + iu;
        let s = this.cache.get(k);
        if (s === undefined) {
          if (budget-- <= 0) { this.pendingLeft = true; continue; }
          s = scatterCell(p, face, n, iu, iv);
          this.cache.set(k, s);
        }
        if (s && (s.kind === TREE || dist2 <= kb * kb)) this.items.push(s);
      }
    }
    if (this.cache.size > 20000) this.cache.clear();
  }
}
