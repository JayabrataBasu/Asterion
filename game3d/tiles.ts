/** Cube-sphere quadtree: which tiles to show from where, and their meshes, built from the planet's height function.
 *  A face's u runs along its right axis and v along its up axis, both -1..1; tile (ix, iy) counts along them. */
import { type Vec3, add, addScaled, cross, len, norm, scale, sub, v3 } from './math';
import { type Planet, groundWater, isDry, material, rawSurfaceRadius, surfaceRadius } from './planet';
import { TILE_N, faceDir, finestDepth } from './terrain/cube';
import { sunFieldOf, sunLevel, sunVisibility } from './terrain/sun';

export { TILE_N, faceDir, finestDepth };

export interface TileId { face: number; depth: number; ix: number; iy: number }

/** Positions are relative to `center`, which is in the same space as the planet's centre.
 *  Vertices: the (TILE_N + 1)^2 grid row by row (v), each row along u, then the foot of the skirt.
 *  `mat`: material (Mat) in the low 3 bits, sun visibility 0..31 above them (terrain/sun.ts; 31 = lit).
 *  `morph`: own surface radius less the parent tile's surface on the same radial line (its triangles, as tileIndices
 *  splits them); 0 at the parent's vertices and on roots. pos - morph x (unit radial) lies on the parent's mesh. */
export interface TileMesh {
  key: number; center: Vec3;
  pos: Float32Array<ArrayBuffer>; nrm: Float32Array<ArrayBuffer>; mat: Uint8Array<ArrayBuffer>;
  morph: Float32Array<ArrayBuffer>;
}

/** Sun visibility in a mat byte: 0..31, above the material's 3 bits. */
export const SUN_SHIFT = 3, SUN_MAX = 31;

/** One number per tile, for depths up to 15. */
export function tileKey(t: TileId): number { return ((t.face * 16 + t.depth) * 65536 + t.ix) * 65536 + t.iy; }

/** Face coordinate of grid line `i` (0..TILE_N, or between) of the tile at `index`. Shared lines come out identical. */
function coord(depth: number, index: number, i: number): number {
  return -1 + 2 * (index * TILE_N + i) / (TILE_N * 2 ** depth);
}

function child(t: TileId, k: number): TileId {
  return { face: t.face, depth: t.depth + 1, ix: 2 * t.ix + (k & 1), iy: 2 * t.iy + (k >> 1) };
}

function root(face: number): TileId { return { face, depth: 0, ix: 0, iy: 0 }; }

const mid = v3(), toMid = v3();

/** How much the split distance grows per unit of height a tile holds: far mountains keep finer tiles. */
export const SPAN_K = 1;
const SPAN_N = 4; // span samples: (SPAN_N + 1)^2 over the tile
/** Per tile of the default planet: the surface radius at its centre and the height it holds (highest less lowest of
 *  a coarse sample grid). Kept per planet shape, since the tile set changes little from frame to frame. */
const tileInfo = new Map<number, number>(), tileSpan = new Map<number, number>(), INFO_MAX = 50000;
let infoFor = '';
function info(p: Planet, t: TileId): number {
  const key = tileKey(t);
  const r = tileInfo.get(key);
  if (r !== undefined) return r;
  if (tileInfo.size > INFO_MAX) { // drop the oldest half (Maps keep insertion order): no cold start in flight
    let n = 0;
    for (const k of tileInfo.keys()) { if (n++ >= INFO_MAX / 2) break; tileInfo.delete(k); tileSpan.delete(k); }
  }
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j <= SPAN_N; j++) for (let i = 0; i <= SPAN_N; i++) {
    faceDir(mid, t.face, coord(t.depth, t.ix, i * TILE_N / SPAN_N), coord(t.depth, t.iy, j * TILE_N / SPAN_N));
    const h = rawSurfaceRadius(p, mid);
    lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  faceDir(mid, t.face, coord(t.depth, t.ix, TILE_N / 2), coord(t.depth, t.iy, TILE_N / 2));
  const c = rawSurfaceRadius(p, mid);
  tileInfo.set(key, c); tileSpan.set(key, hi - lo);
  return c;
}

/** How near the camera must come to a tile's centre (on the surface) for it to split: `split` times its arc length
 *  plus `spanK` times the height the tile holds (default planet only). Costs height samples on a cold tile. */
export function splitReach(p: Planet, t: TileId, split = 2.2, spanK = SPAN_K): number {
  const reach = split * p.radius * Math.PI / 2 / 2 ** t.depth;
  if (p.kind) return reach;
  const shape = `${p.seed}|${p.radius}|${p.biome ?? ''}`;
  if (shape !== infoFor) { infoFor = shape; tileInfo.clear(); tileSpan.clear(); }
  info(p, t);
  return reach + spanK * tileSpan.get(tileKey(t))!;
}

/** The tiles wanted from `camPos`: they cover the sphere once, and a tile is split while the camera is nearer to its
 *  centre than splitReach, down to the planet's finest depth. */
export function selectTiles(p: Planet, camPos: Vec3, split = 2.2, spanK = SPAN_K): TileId[] {
  const out: TileId[] = [], finest = finestDepth(p);
  const terrain = !p.kind;
  const visit = (t: TileId): void => {
    if (t.depth < finest) {
      const reach = splitReach(p, t, split, spanK);
      faceDir(mid, t.face, coord(t.depth, t.ix, TILE_N / 2), coord(t.depth, t.iy, TILE_N / 2));
      const r = terrain ? info(p, t) : surfaceRadius(p, mid);
      add(toMid, p.center, scale(toMid, mid, r));
      if (len(sub(toMid, toMid, camPos)) < reach) {
        for (let k = 0; k < 4; k++) visit(child(t, k));
        return;
      }
    }
    out.push(t);
  };
  for (let face = 0; face < 6; face++) visit(root(face));
  return out;
}

/** Ground nearer the camera than this is never morphed, so it is drawn exactly as it is hit around the ship (the
 *  chase camera is about 41 behind it). */
export const MORPH_EXACT = 650;
/** Height a tile may hold and still be whole (morph factor 0 at its centre) when it splits, on depths above the two
 *  finest (in units). */
const MORPH_SPAN = 120;
/** The morph factor's range for every tile of a depth: smoothstep(start, end, d) with d each vertex's own distance to
 *  the camera (VS_TERRAIN). One range per depth, so neighbours of a depth draw a shared vertex at one height, and so
 *  do the shadow fades. selectTiles splits by the centre's distance plus the height a tile holds, so no single range
 *  makes every child fully morphed when it appears and every parent whole when it splits; these were chosen by a probe
 *  of 1,870 flight poses along chains (fix report): no step between neighbours of a depth, 99.9% of points between
 *  depths within 1 unit, a split moving the finest ground by at most 9 units (p99 6), depths 4-5 by p99 13, depths
 *  2-3 (4 km and beyond) by p99 40-150 as the per-tile factor did. The finest depth starts at MORPH_EXACT at least.
 *  Roots never morph. */
export function morphRange(p: Planet, depth: number): [start: number, end: number] {
  if (depth === 0) return [1e9, 2e9];
  const arc = p.radius * Math.PI / 2 / 2 ** depth, finest = finestDepth(p);
  if (depth >= finest) { const s = Math.max(MORPH_EXACT, 3.6 * arc); return [s, s + 0.4 * arc]; }
  if (depth === finest - 1) return [Math.max(MORPH_EXACT, 3.6 * arc), Math.max(MORPH_EXACT, 3.6 * arc) + 0.4 * arc];
  const s = Math.max(MORPH_EXACT, 2.9 * arc + MORPH_SPAN);
  return [s, s + 0.4 * arc];
}

/** What to draw for the wanted tiles while only some meshes exist (`has`). A wanted tile is drawn itself, or else by
 *  finer tiles, down to depth `finest`, that cover all of it. Where neither can be done, the nearest available
 *  ancestor is drawn once and nothing below it. With the six roots available the result covers every wanted face
 *  without holes or overlap. */
export function resolveDrawList(wanted: TileId[], has: (key: number) => boolean, finest: number): TileId[] {
  // true: a wanted tile; false: above one
  const tree = new Map<number, boolean>();
  for (const t of wanted) {
    tree.set(tileKey(t), true);
    for (let up = 1; up <= t.depth; up++) {
      const key = tileKey({ face: t.face, depth: t.depth - up, ix: t.ix >> up, iy: t.iy >> up });
      if (tree.has(key)) break;
      tree.set(key, false);
    }
  }

  const out: TileId[] = [];
  /** Covers all of `t` with finer tiles, or adds nothing and returns false. */
  const fill = (t: TileId): boolean => {
    if (t.depth >= finest) return false;
    const mark = out.length;
    for (let k = 0; k < 4; k++) {
      const c = child(t, k);
      if (has(tileKey(c))) out.push(c);
      else if (!fill(c)) { out.length = mark; return false; }
    }
    return true;
  };
  /** Covers what is wanted of `t`, or adds nothing and returns false. */
  const cover = (t: TileId, isWanted: boolean): boolean => {
    if (isWanted) {
      if (!has(tileKey(t))) return fill(t);
      out.push(t);
      return true;
    }
    const mark = out.length;
    for (let k = 0; k < 4; k++) {
      const c = child(t, k), below = tree.get(tileKey(c));
      if (below === undefined || cover(c, below)) continue;
      out.length = mark;
      if (!has(tileKey(t))) return false;
      out.push(t);
      return true;
    }
    return true;
  };
  for (let face = 0; face < 6; face++) {
    const t = root(face), isWanted = tree.get(tileKey(t));
    if (isWanted !== undefined) cover(t, isWanted);
  }
  return out;
}

const ROW = TILE_N + 1;
const GRID = ROW * ROW;
/** The border of the grid, once round counter-clockwise seen from outside: the top edge of the skirt. */
const RING: readonly number[] = [
  ...Array.from({ length: TILE_N }, (_, i) => i),
  ...Array.from({ length: TILE_N }, (_, j) => j * ROW + TILE_N),
  ...Array.from({ length: TILE_N }, (_, i) => TILE_N * ROW + TILE_N - i),
  ...Array.from({ length: TILE_N }, (_, j) => (TILE_N - j) * ROW),
];

/** Triangle list shared by all tiles: the surface, then the skirt. All are counter-clockwise seen from the side
 *  they face, which is outward: the surface away from the planet's centre, the skirt away from its tile. So from
 *  outside the planet back faces can be culled. */
export function tileIndices(): Uint16Array {
  const out: number[] = [];
  for (let j = 0; j < TILE_N; j++) {
    for (let i = 0; i < TILE_N; i++) {
      const a = j * ROW + i, b = a + 1, c = b + ROW, d = a + ROW;
      out.push(a, b, c, a, c, d);
    }
  }
  for (let k = 0; k < RING.length; k++) {
    const next = (k + 1) % RING.length;
    const a = RING[k], b = RING[next], footA = GRID + k, footB = GRID + next;
    out.push(a, footA, footB, a, footB, b);
  }
  return new Uint16Array(out);
}

// Half-width, in ground units, of the slope measurement behind a normal: about one cell at the finest depth.
const NORMAL_STEP = 5;
const gw = { ground: 0, water: 0 };
const tangent = v3(), bitangent = v3(), probe = v3(), slope = v3();
const X = v3(1, 0, 0), Y = v3(0, 1, 0);

/** Rise of the surface per radian along the unit tangent `t` at `dir`. */
function rise(p: Planet, dir: Vec3, t: Vec3): number {
  const step = NORMAL_STEP / p.radius;
  const ahead = rawSurfaceRadius(p, norm(probe, addScaled(probe, dir, t, step)));
  return (ahead - rawSurfaceRadius(p, norm(probe, addScaled(probe, dir, t, -step)))) / (2 * step);
}

/** Normal of the surface at radius `r` toward `dir`. It depends on nothing else, so tiles agree wherever they meet,
 *  whatever their face or depth. */
function surfaceNormal(out: Vec3, p: Planet, dir: Vec3, r: number): Vec3 {
  norm(tangent, cross(tangent, Math.abs(dir.y) < 0.9 ? Y : X, dir));
  cross(bitangent, dir, tangent);
  scale(slope, tangent, rise(p, dir, tangent));
  addScaled(slope, slope, bitangent, rise(p, dir, bitangent));
  return norm(out, addScaled(out, scale(out, dir, r), slope, -1));
}

// face coordinates of the tile's grid lines
const gU = new Float64Array(TILE_N + 1), gV = new Float64Array(TILE_N + 1), later = new Uint8Array(GRID);
const ga = v3(), gb = v3(), gc = v3(), gd = v3(), gdir = v3(), gw2 = { ground: 0, water: 0 };

/** The drawn surface point (from the centre) at face coordinates (u, v): max(sea level, ground, water), as a mesh
 *  vertex there would be. */
function surfacePoint(out: Vec3, p: Planet, face: number, u: number, v: number): Vec3 {
  faceDir(gdir, face, u, v);
  groundWater(p, gdir, gw2);
  return scale(out, gdir, p.radius + (isDry(p) ? gw2.ground : Math.max(0, gw2.ground, gw2.water)));
}
/** Grid vertex (i, j) of the tile being built, or a point one finest step outside it, into `out`. */
function finePoint(out: Vec3, p: Planet, id: TileId, i: number, j: number): Vec3 {
  if (i >= 0 && i <= TILE_N && j >= 0 && j <= TILE_N) {
    const k = j * ROW + i;
    out.x = gDir[3 * k] * gR[k]; out.y = gDir[3 * k + 1] * gR[k]; out.z = gDir[3 * k + 2] * gR[k];
    return out;
  }
  return surfacePoint(out, p, id.face, coord(id.depth, id.ix, i), coord(id.depth, id.iy, j));
}
/** Normal of the default planet's surface at grid vertex (i, j) away from the cube's edges: central differences
 *  along the face's own axes, one finest grid step to either side. The sample points depend only on the vertex's
 *  place on its face, so tiles of every depth agree where they meet; a finest tile takes them from its own grid
 *  (only the ring just outside it is sampled: a quarter of the height samples it took before). */
function gridNormal(out: Vec3, p: Planet, id: TileId, i: number, j: number, finest: boolean): Vec3 {
  if (finest) {
    finePoint(ga, p, id, i - 1, j); finePoint(gb, p, id, i + 1, j); finePoint(gc, p, id, i, j - 1); finePoint(gd, p, id, i, j + 1);
  } else {
    const h = 2 / (TILE_N * 2 ** finestDepth(p)), u = gU[i], v = gV[j];
    surfacePoint(ga, p, id.face, u - h, v); surfacePoint(gb, p, id.face, u + h, v);
    surfacePoint(gc, p, id.face, u, v - h); surfacePoint(gd, p, id.face, u, v + h);
  }
  return norm(out, cross(out, sub(gb, gb, ga), sub(gd, gd, gc)));
}

function put(into: Float32Array, k: number, a: Vec3): void { into[3 * k] = a.x; into[3 * k + 1] = a.y; into[3 * k + 2] = a.z; }

// per grid vertex of the tile being built: unit direction and surface radius
const gDir = new Float64Array(3 * GRID), gR = new Float64Array(GRID);

/** Surface radius of the parent's triangle under grid vertex k, of the cell (2I, 2J)..(2I + 2, 2J + 2), with the
 *  diagonal (2I, 2J)-(2I + 2, 2J + 2) as tileIndices winds it: the side is decided as in terrain/surface.ts. */
function parentRadius(k: number, I: number, J: number): number {
  const a = 2 * J * ROW + 2 * I, b = a + 2, c = a + 2 * ROW + 2, d = a + 2 * ROW;
  const ax = gDir[3 * a], ay = gDir[3 * a + 1], az = gDir[3 * a + 2];
  const cxd = gDir[3 * c], cyd = gDir[3 * c + 1], czd = gDir[3 * c + 2];
  const dx = gDir[3 * k], dy = gDir[3 * k + 1], dz = gDir[3 * k + 2];
  // the plane through the centre, a and c: dir on b's side or d's
  const px = ay * czd - az * cyd, py = az * cxd - ax * czd, pz = ax * cyd - ay * cxd;
  const bSide = gDir[3 * b] * px + gDir[3 * b + 1] * py + gDir[3 * b + 2] * pz, side = dx * px + dy * py + dz * pz;
  const e = side * bSide >= 0 ? b : d;
  const ra = gR[a], rc = gR[c], re = gR[e];
  const Ax = ax * ra, Ay = ay * ra, Az = az * ra;
  const ux = gDir[3 * e] * re - Ax, uy = gDir[3 * e + 1] * re - Ay, uz = gDir[3 * e + 2] * re - Az;
  const vx = cxd * rc - Ax, vy = cyd * rc - Ay, vz = czd * rc - Az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return (nx * Ax + ny * Ay + nz * Az) / (nx * dx + ny * dy + nz * dz);
}

export function buildTile(p: Planet, id: TileId): TileMesh {
  const count = GRID + RING.length;
  const pos = new Float32Array(3 * count), nrm = new Float32Array(3 * count), mat = new Uint8Array(count);
  const morph = new Float32Array(count);
  const level = p.kind ? -1 : sunLevel(p, id.depth), field = level >= 0 ? sunFieldOf(p) : undefined;
  const dir = v3(), at = v3(), n = v3();
  faceDir(dir, id.face, coord(id.depth, id.ix, TILE_N / 2), coord(id.depth, id.iy, TILE_N / 2));
  const middle = scale(v3(), dir, rawSurfaceRadius(p, dir)); // from the planet's centre

  /* Skirt: a wall from the border straight down to one radius for all tiles. No surface, of any depth, goes lower
   * than the sag of the widest cell (a root's, pi / (2 TILE_N) radians) below sea level, and neighbours share the
   * vertical plane of their common edge, so the wall of the higher one closes any step. 1 unit spare for rounding. */
  const sunk = p.kind === 'moon' || isDry(p);   // craters, a desert's dry sea floors: ground below the radius
  const foot = p.radius * Math.cos(Math.PI / (4 * TILE_N)) - 1 - (sunk ? p.relief : 0);

  const finest = !p.kind && id.depth === finestDepth(p);
  for (let i = 0; i <= TILE_N; i++) { gU[i] = coord(id.depth, id.ix, i); gV[i] = coord(id.depth, id.iy, i); }
  for (let j = 0; j <= TILE_N; j++) {
    for (let i = 0; i <= TILE_N; i++) {
      const k = j * ROW + i;
      faceDir(dir, id.face, coord(id.depth, id.ix, i), coord(id.depth, id.iy, j));
      // a vertex is max(ground, water): the sea, lakes and rivers are drawn (and hit, terrain/surface.ts) at their level
      groundWater(p, dir, gw);
      const h = gw.ground, w = p.kind ? 0 : gw.water, dry = sunk, wet = !dry && (h <= 0 || h < w);
      const r = p.radius + (dry ? h : Math.max(0, h, w));
      put(pos, k, sub(at, scale(at, dir, r), middle));
      if (wet) put(nrm, k, dir);
      else if (p.kind || Math.abs(gU[i]) === 1 || Math.abs(gV[j]) === 1) put(nrm, k, surfaceNormal(n, p, dir, r));
      else later[k] = 1; // needs the neighbours' samples: below
      const sun = field ? Math.round(SUN_MAX * sunVisibility(field, dir, level)) : SUN_MAX;
      mat[k] = material(p, dir, h, w) | sun << SUN_SHIFT;
      gDir[3 * k] = dir.x; gDir[3 * k + 1] = dir.y; gDir[3 * k + 2] = dir.z; gR[k] = r;
    }
  }
  for (let k = 0; k < GRID; k++) if (later[k]) { later[k] = 0; put(nrm, k, gridNormal(n, p, id, k % ROW, Math.floor(k / ROW), finest)); }
  if (id.depth > 0) {
    for (let j = 0; j <= TILE_N; j++) for (let i = 0; i <= TILE_N; i++) {
      if (!((i | j) & 1)) continue; // the parent's own vertices: 0
      const k = j * ROW + i;
      morph[k] = gR[k] - parentRadius(k, Math.min(i >> 1, TILE_N / 2 - 1), Math.min(j >> 1, TILE_N / 2 - 1));
    }
  }
  RING.forEach((top, k) => {
    faceDir(dir, id.face, coord(id.depth, id.ix, top % ROW), coord(id.depth, id.iy, Math.floor(top / ROW)));
    put(pos, GRID + k, sub(at, scale(at, dir, foot), middle));
    nrm.copyWithin(3 * (GRID + k), 3 * top, 3 * top + 3);
    mat[GRID + k] = mat[top];
    morph[GRID + k] = morph[top];
  });
  return { key: tileKey(id), center: add(v3(), p.center, middle), pos, nrm, mat, morph };
}
