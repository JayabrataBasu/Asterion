/** The other bodies of the star system, drawn in pass 1 beside the active world (render.ts): in their true direction
 *  and size, lit by the one sun, sorted against the active body, its ground, moon and ring by the depth buffer (log
 *  depth, no far plane). A land body is drawn with its own six root tiles and the terrain program, so that it looks as
 *  its ground does from that far and the change to the real ground cannot be seen; a gas giant, a moon, and a land
 *  body whose roots are not built yet, as a lit sphere of its kind (FAR_LOOK); rings as a banded annulus. A body under
 *  MARKER_CELLS is drawn as a sphere of that size behind its true one: a marker that the true body grows over.
 *
 *  The roots and, when asked (prepare), a body's layout are built in a worker of its own (farWorker.ts); the renderer
 *  takes the roots for the active planet's tile cache at a change of body (seedRoots), so nothing is built on the main
 *  thread then. Nothing is made while drawing. */
import { LIGHT_SCALE } from './terrain/look';
import { SUN, sunGlsl } from './terrain/sun';
import { terrainFailed } from './lost';
import { type Quat, type Vec3, add, len, qRotate, v3 } from './math';
import { adoptFocus, pathFocus } from './path';
import { type Planet, adoptLayout, layoutOf } from './planet';
import { BANDS, INNER_RADII, OUTER_RADII } from './ring';
import { SCALE } from './scale';
import { beyondHorizon } from './cull';
import { BIOME_ID, reliefGain } from './terrain/look';
import { TILE_N, type TileMesh, buildTile, morphRange, tileIndices } from './tiles';
import type { LocalSystem } from './system';
import { DARK_LOOK, FAR_LOOK, type FarKind, GAS_MAT } from './bodyLook';
import type { FarReply, FarRequest } from './farWorker';

/** A body is never drawn smaller than this radius, in cells: the marker. */
export const MARKER_CELLS = 0.75;
/** A land body's own ground (its root tiles) is drawn from this radius in cells; under it only the marker. */
export const TILES_FROM = 0.3;

export { FAR_LOOK, type FarKind } from './bodyLook';
const SHADE = { land: 0, gas: 1, moon: 2 } as const;

/** Radius in cells of a body of `radius` at `dist` (cellK: a cell's size at distance 1, as 2 tan(fov/2) / rows). */
export function cellsAcross(radius: number, dist: number, cellK: number): number {
  return dist > radius ? radius / dist / cellK : Infinity;
}
/** The radius a body is drawn at: its own, or the marker's where that is larger. */
export function drawRadius(radius: number, dist: number, cellK: number): number {
  return Math.max(radius, MARKER_CELLS * cellK * dist);
}

/** One thing that may be drawn far: a body of the system or a body's moon. */
export interface FarItem {
  /** The body's index; for a moon, the index of the body it goes round. */
  readonly body: number;
  readonly kind: FarKind; readonly radius: number; readonly ring: boolean;
  /** A moon: the body it goes round; else -1. */
  readonly moonOf: number;
}
/** The system's bodies, then one moon for each body that has one (the home planet's). */
export function farItems(system: LocalSystem): FarItem[] {
  const out: FarItem[] = system.bodies.map((b, i) => ({ body: i, kind: b.kind, radius: b.radius, ring: b.ring, moonOf: -1 }));
  system.bodies.forEach((_, i) => {
    const moon = system.world(i).moon;
    if (moon) out.push({ body: i, kind: 'moon', radius: moon.body.radius, ring: false, moonOf: i });
  });
  return out;
}

/** How one item is drawn this frame. */
export interface FarDraw {
  item: FarItem;
  /** Its centre from the camera, and its distance. */
  readonly centre: Vec3; dist: number;
  /** Its true radius in cells, and the radius it is drawn at (drawRadius). */
  cells: number; radius: number;
  /** Its root tiles; its own world's layer (a gas giant's decks, FS_GAS; a moon's tiles, FS_MOON); a sphere of its kind (as the marker if
   *  `marker`, behind the tiles or the layer); its ring (none here: the resolve lays every ring's haze, FS_RESOLVE_T). */
  tiles: boolean; own: boolean; sphere: boolean; marker: boolean; ring: boolean;
}
const NONE: FarItem = { body: -1, kind: 'moon', radius: 0, ring: false, moonOf: -1 };
export const newFarDraw = (): FarDraw => ({
  item: NONE, centre: v3(), dist: 0, cells: 0, radius: 0, tiles: false, own: false, sphere: false, marker: false, ring: false,
});

/** Fills `out` with what to draw, nearest first; returns how many. `rel[i]`: body i's centre from the active one
 *  (SystemFlight.rel); `moonAt[i]`: body i's moon from body i's centre, or null; `cam`: the camera in the active body's
 *  coordinates; `hasRoots(i)`: whether body i's root tiles are ready; `hasOwn(i)`: whether body i's world layer is
 *  made (a gas giant, and a body's moon, are drawn by it, as when it is the active body). The active body and its moon are the active
 *  world's to draw. Allocates nothing. */
export function farPlan(items: readonly FarItem[], rel: readonly Vec3[], moonAt: readonly (Readonly<Vec3> | null)[],
  cam: Readonly<Vec3>, active: number, cellK: number, hasRoots: (i: number) => boolean, out: FarDraw[],
  hasOwn: (i: number) => boolean = () => false): number {
  let n = 0;
  for (const it of items) {
    if (it.body === active) continue;
    const r = rel[it.body], m = it.moonOf >= 0 ? moonAt[it.moonOf] : null;
    if (it.moonOf >= 0 && !m) continue;
    const d = out[n++], c = d.centre;
    c.x = r.x - cam.x; c.y = r.y - cam.y; c.z = r.z - cam.z;
    if (m) { c.x += m.x; c.y += m.y; c.z += m.z; }
    d.item = it; d.dist = len(c);
    d.cells = cellsAcross(it.radius, d.dist, cellK);
    d.radius = drawRadius(it.radius, d.dist, cellK);
    d.tiles = (it.kind !== 'gas' && it.kind !== 'moon') && d.cells >= TILES_FROM && hasRoots(it.body);
    d.own = (it.kind === 'gas' || it.kind === 'moon') && d.cells >= TILES_FROM && hasOwn(it.body);
    d.marker = d.cells < MARKER_CELLS;
    d.sphere = !(d.tiles || d.own) || d.marker;
    d.ring = false;
    for (let j = n - 1; j > 0 && out[j].dist < out[j - 1].dist; j--) { const t = out[j]; out[j] = out[j - 1]; out[j - 1] = t; }
  }
  return n;
}

// ------------------------------------------------------------------ shaders

const L_DIR = (() => { const n = Math.hypot(...SUN); return SUN.map(s => (s / n).toFixed(5)).join(', '); })();
const f = (x: number): string => x.toFixed(4);

/** A camera-facing square round the body, big enough for its ring. */
export const VS_FAR = `#version 300 es
uniform mat4 uVP; uniform vec3 uC; uniform float uBR; uniform vec3 uCamR, uCamU;
out vec3 vRel;
void main(){
  int i = gl_VertexID;
  vec2 q = vec2(i == 1 || i == 2 || i == 4 ? 1.0 : -1.0, i == 2 || i == 4 || i == 5 ? 1.0 : -1.0);
  vec3 p = uC + (uCamR * q.x + uCamU * q.y) * uBR;
  vRel = p;
  gl_Position = uVP * vec4(p, 1.0);
}`;

/** The body by one ray per sample: its sphere (radius uR, shaded by kind) and its ring, nearest hit. Out as
 *  FS_TERRAIN's, for FS_RESOLVE_T: lit colour + material / 255, the band's light / LIGHT_SCALE. A marker is pushed
 *  back by its radius (uPush), so the body's own tiles cover it wherever they are. */
export const FS_FAR = `#version 300 es
precision highp float;
in vec3 vRel;
uniform vec3 uC, uFwd, uCol, uRingN;
uniform float uR, uPush, uFC, uMat;
uniform vec3 uRing;      // inner, outer radius, 1 if drawn
uniform int uShade, uSphere;
uniform float uTime;   // P8: lightning on a gas giant's night side
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oN;
${sunGlsl(L_DIR)}
float band(float s){
${BANDS.map(([end, d]) => `  if (s < ${f(end)}) return ${f(d)};`).join('\n')}
  return 0.0;
}
void main(){
  vec3 d = normalize(vRel);
  float best = 1e30;
  vec3 c = vec3(0.0); float v = 0.0, mat = uMat;
  if (uSphere == 1) {
    float b = dot(uC, d), q = dot(uC, uC) - uR * uR, disc = b * b - q;
    if (disc > 0.0) {
      float t = b - sqrt(disc);
      if (t > 0.0) {
        best = t;
        vec3 n = normalize(d * t - uC);
        float diff = max(dot(n, L), 0.0), day = smoothstep(-0.12, 0.12, dot(n, L));
        vec3 alb = uCol;
        if (uShade == ${SHADE.gas}) {                       // the gas giant's zones and belts, as FS_GAS's colours
          float zone = 0.5 + 0.5 * sin(n.y * 23.0 + sin(n.y * 7.0) * 1.3);
          alb = mix(vec3(0.66, 0.37, 0.20), vec3(1.0, 0.90, 0.68), zone) * 0.8;
          mat = zone > 0.5 ? ${GAS_MAT.zone.toFixed(1)} : ${GAS_MAT.belt.toFixed(1)};
        }
        c = alb * (0.02 + 1.05 * diff * day);
        v = diff + 0.27 * day;
        if (uShade == ${SHADE.gas}) {                       // P8: storm lightning: now and then a cell of the night side flashes, blue-white, and fades in about a tenth of a second
          vec2 g = vec2(atan(n.z, n.x) * 7.0, n.y * 9.0), id = floor(g), fr = fract(g);
          float h = h21(id), ph = fract(fract(uTime * 0.4) + h * 7.0);
          float flash = h > 0.7 ? max(0.0, 1.0 - ph * 4.0) : 0.0;
          float blob = 1.0 - smoothstep(0.0, 0.55, length(fr - 0.5));
          float lit = flash * blob * (1.0 - day);
          c += vec3(0.85, 0.92, 1.3) * lit * 1.4; v += lit * 0.6;
        }
      }
    }
  }
  if (uRing.z > 0.5) {
    float dn = dot(d, uRingN);
    float t = abs(dn) > 1e-6 ? dot(uC, uRingN) / dn : -1.0;
    if (t > 0.0 && t < best) {
      vec3 rp = d * t - uC;
      float rho = length(rp), share = (rho - uRing.x) / (uRing.y - uRing.x);
      float den = share > 0.0 && share < 1.0 ? band(share) : 0.0;
      if (den > 0.12) {
        best = t;
        float along = dot(rp, L);
        float day = along > 0.0 ? 1.0 : smoothstep(uR * 0.99, uR * 1.01, length(rp - L * along));
        vec3 tint = mix(vec3(0.55, 0.40, 0.30), vec3(0.95, 0.84, 0.62), smoothstep(0.05, 0.6, share));
        float lit = 0.16 + 1.05 * abs(dot(uRingN, L)) * day;
        c = tint * (0.4 + 0.6 * den) * lit * 0.75;
        v = lit * (0.4 + 0.6 * den);
        mat = 4.0;
      }
    }
  }
  if (best >= 1e29) discard;
  oC = vec4(c, mat / 255.0);
  oN = vec4(clamp(v / ${f(LIGHT_SCALE)}, 0.0, 1.0), 0.0, 0.5, 0.5);
  float w = dot(d * best, uFwd) + uPush;
  gl_FragDepth = log2(1.0 + max(w, 0.0)) * uFC;
}`;

// ------------------------------------------------------------------ layer

export type Loc = Record<string, WebGLUniformLocation | null>;
export interface FarKit {
  gl: WebGL2RenderingContext; sync: boolean;
  prog(vs: string, fs: string): WebGLProgram;
  locs(p: WebGLProgram, names: string[]): Loc;
}
/** What the far layer needs of a frame. */
export interface FarFrame {
  vp: Float32Array; camPos: Vec3; camQ: Quat; time: number; fc: number; cellK: number;
}
/** The renderer's terrain program (FS_TERRAIN) and its locations, for the land bodies' root tiles. */
export interface TerrainProg {
  program: WebGLProgram; u: Loc; noise: WebGLTexture | null;
  /** Sets uBiome (BIOME_ID) of the program in use, only when it changes. */
  biome(id: number): void;
  /** The light of the program in use for a planet centred at `c` from the camera: a dark (rogue) planet's own faint
   *  light, else the system's sun (bodyLook.ts darkSunD). */
  light(cx: number, cy: number, cz: number, dark: boolean): void;
}

const VERTS = (TILE_N + 1) ** 2 + 4 * TILE_N;
const NO_SUN_FADE = 0;
const X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);

interface BodyState {
  /** The root meshes (kept for the active planet's cache), and the first of their six GPU slots. */
  roots: TileMesh[] | null; slot: number;
  rootsAsked: boolean; layoutAsked: boolean;
  waiters: (() => void)[];
}

export class FarLayer {
  /** Root tiles built, and milliseconds the far worker took, for the stats. */
  readonly stats = { roots: 0, layouts: 0, workerMs: 0, drawn: 0 };
  private system: LocalSystem | null = null;
  private items: FarItem[] = [];
  private plan: FarDraw[] = [];
  private states: BodyState[] = [];
  private moonAt: (Vec3 | null)[] = [];
  private worker: Worker | null = null;
  /** Made with the first system: a renderer without one makes nothing here. */
  private program: WebGLProgram | null = null; private u: Loc = {};
  private vaoEmpty: WebGLVertexArrayObject | null = null; private ibo: WebGLBuffer | null = null; private nIdx = 0;
  private pos: WebGLBuffer | null = null; private nrm: WebGLBuffer | null = null;
  private mat: WebGLBuffer | null = null; private morph: WebGLBuffer | null = null;
  private vaos: WebGLVertexArrayObject[] = [];
  private readonly camR = v3(); private readonly camU = v3(); private readonly fwd = v3();
  private readonly rel = v3();

  constructor(private readonly kit: FarKit) {}

  private make(): void {
    const gl = this.kit.gl;
    this.program = this.kit.prog(VS_FAR, FS_FAR);
    this.u = this.kit.locs(this.program, ['uVP', 'uC', 'uBR', 'uCamR', 'uCamU', 'uFwd', 'uCol', 'uRingN', 'uR', 'uPush', 'uFC', 'uMat', 'uRing', 'uShade', 'uSphere', 'uTime']);
    this.vaoEmpty = gl.createVertexArray()!;
    const idx = tileIndices(); this.nIdx = idx.length;
    this.ibo = gl.createBuffer()!;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  }

  /** The system whose bodies are drawn (null: none). Asks for every land body's roots, nearest the active first. */
  setSystem(system: LocalSystem | null): void {
    if (system === this.system) return;
    this.release();
    this.system = system;
    if (!system) return;
    if (!this.program) this.make();
    this.items = farItems(system);
    this.plan = this.items.map(newFarDraw);
    this.states = system.bodies.map((_, i) => ({ roots: null, slot: i * 6, rootsAsked: false, layoutAsked: false, waiters: [] }));
    this.moonAt = system.bodies.map(() => null);
    const gl = this.kit.gl, slots = system.bodies.length * 6;
    const buffer = (bytes: number): WebGLBuffer => {
      const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
      return b;
    };
    this.pos = buffer(slots * VERTS * 12); this.nrm = buffer(slots * VERTS * 12);
    this.mat = buffer(slots * VERTS); this.morph = buffer(slots * VERTS * 4);
    for (let s = 0; s < slots; s++) {
      const vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
      const attr = (loc: number, b: WebGLBuffer, size: number, type: number, off: number): void => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, false, 0, off);
      };
      attr(0, this.pos, 3, gl.FLOAT, s * VERTS * 12); attr(1, this.nrm, 3, gl.FLOAT, s * VERTS * 12);
      attr(2, this.mat, 1, gl.UNSIGNED_BYTE, s * VERTS); attr(3, this.morph, 1, gl.FLOAT, s * VERTS * 4);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo!);
      this.vaos.push(vao);
    }
    gl.bindVertexArray(null);
    if (!this.kit.sync) {
      this.worker = new Worker(new URL('./farWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<FarReply>) => this.take(e.data);
      this.worker.onerror = e => { console.error('far worker', e.message); terrainFailed(gl.canvas as HTMLCanvasElement); };
    }
    for (let i = 0; i < system.bodies.length; i++) if (system.bodies[i].kind !== 'gas') this.ask(i, true, false);
  }

  /** Body i's world ready for a change to it: its layout and focus built (off the main thread) and adopted by its
   *  planet, and its roots ready. Resolves at once for a gas giant or a body made ready before. */
  prepare(i: number): Promise<void> {
    const sys = this.system;
    if (!sys) return Promise.resolve();
    const st = this.states[i], p = sys.world(i).planet;
    if (this.ready(i)) return Promise.resolve();
    return new Promise(done => { st.waiters.push(done); this.ask(i, !st.roots, !p.layout || !p.focus); });
  }
  /** Whether body i is ready (prepare has nothing left to do). */
  ready(i: number): boolean {
    const sys = this.system;
    if (!sys) return true;
    const p = sys.world(i).planet;
    return !!p.kind || (!!p.layout && !!p.focus && !!this.states[i].roots);
  }

  /** Whether every land body's roots are built (until then those bodies are drawn as spheres of their kind). */
  get rootsReady(): boolean {
    const sys = this.system;
    if (!sys) return true;
    for (let i = 0; i < this.states.length; i++) if (sys.bodies[i].kind !== 'gas' && !this.states[i].roots) return false;
    return true;
  }

  /** The root meshes of a planet of the system, if built (the renderer's cache takes them instead of building). */
  rootsOf(p: Planet): TileMesh[] | null {
    const sys = this.system;
    if (!sys || p.kind) return null;
    for (let i = 0; i < sys.bodies.length; i++) {
      const w = sys.world(i).planet;
      if (w.seed === p.seed && w.radius === p.radius && !w.kind && w.biome === p.biome) return this.states[i].roots;
    }
    return null;
  }

  private ask(i: number, roots: boolean, layout: boolean): void {
    const st = this.states[i], p = this.system!.world(i).planet;
    roots &&= !st.rootsAsked; layout &&= !st.layoutAsked;
    if (!roots && !layout) return;
    st.rootsAsked ||= roots; st.layoutAsked ||= layout;
    if (this.kit.sync) {   // tools without workers: here and now
      const t0 = performance.now();
      if (layout || roots) layoutOf(p);
      this.take({ body: i, ms: 0, focus: layout ? pathFocus(p) : undefined, roots: roots ? [0, 1, 2, 3, 4, 5].map(face => buildTile(p, { face, depth: 0, ix: 0, iy: 0 })) : undefined });
      this.stats.workerMs += performance.now() - t0;
      return;
    }
    const msg: FarRequest = { body: i, seed: p.seed, radius2d: p.radius / SCALE.radiusK, scale: { ...SCALE }, roots, layout, biome: p.biome };
    if (p.sun) msg.sun = p.sun;
    this.worker!.postMessage(msg);
  }

  private take(r: FarReply): void {
    const sys = this.system;
    if (!sys || r.body >= this.states.length) return;
    const st = this.states[r.body], gl = this.kit.gl;
    this.stats.workerMs += r.ms;
    if (r.roots) {
      st.roots = r.roots;
      for (let k = 0; k < 6; k++) {
        const m = r.roots[k], s = st.slot + k;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.pos); gl.bufferSubData(gl.ARRAY_BUFFER, s * VERTS * 12, m.pos);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.nrm); gl.bufferSubData(gl.ARRAY_BUFFER, s * VERTS * 12, m.nrm);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.mat); gl.bufferSubData(gl.ARRAY_BUFFER, s * VERTS, m.mat);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.morph); gl.bufferSubData(gl.ARRAY_BUFFER, s * VERTS * 4, m.morph);
      }
      this.stats.roots += 6;
    }
    const p = sys.world(r.body).planet;
    if (r.layout && !p.layout) { adoptLayout(p, r.layout); this.stats.layouts++; }
    if (r.focus && !p.focus) adoptFocus(p, r.focus);
    if (this.ready(r.body)) for (const w of st.waiters.splice(0)) w();
  }

  /** Draws the bodies other than `active` into pass 1 (depth test on); returns the triangles. `rel`: every body's
   *  centre from the active one (SystemFlight.rel). */
  /** Whether body i's own world layer can draw it, and draws it (centre: from the camera); set by the renderer. */
  own: { has(i: number): boolean; draw(i: number, centre: Vec3): number } | null = null;

  draw(f: FarFrame, rel: readonly Vec3[], active: number, terrain: TerrainProg): number {
    const sys = this.system;
    if (!sys) return 0;
    const gl = this.kit.gl;
    for (let i = 0; i < sys.bodies.length; i++) {   // the moons stand where they were when their world was left
      const m = sys.world(i).moon;
      this.moonAt[i] = m ? m.body.center : null;
    }
    const n = farPlan(this.items, rel, this.moonAt, f.camPos, active, f.cellK, this.hasRoots, this.plan, this.hasOwn);
    this.stats.drawn = n;
    if (n === 0) return 0;
    qRotate(this.camR, f.camQ, X); qRotate(this.camU, f.camQ, Y); qRotate(this.fwd, f.camQ, Z);
    this.fwd.x = -this.fwd.x; this.fwd.y = -this.fwd.y; this.fwd.z = -this.fwd.z;
    let tris = 0;

    // the land bodies' own ground: the terrain program, as the active planet's coarsest tiles
    let used = false;
    for (let k = 0; k < n; k++) {
      const d = this.plan[k];
      if (!d.tiles) continue;
      const u = terrain.u, p = sys.world(d.item.body).planet, st = this.states[d.item.body];
      if (!used) {
        used = true;
        gl.useProgram(terrain.program);
        gl.uniformMatrix4fv(u.uVP, false, f.vp); gl.uniform1f(u.uFC, f.fc); gl.uniform1f(u.uCellK, f.cellK);
        gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_3D, terrain.noise); gl.uniform1i(u.uNoise, 10);
        gl.uniform4f(u.uShipS, 0, 0, 0, 0); gl.uniform4f(u.uEngine, 0, 0, 0, 0); gl.uniform1f(u.uTime, f.time);
        gl.uniform1f(u.uSunFade, NO_SUN_FADE);
      }
      const c = d.centre;
      gl.uniform3f(u.uPlanet, c.x, c.y, c.z);
      gl.uniform1f(u.uR, p.radius); gl.uniform1f(u.uRelief, p.relief);
      terrain.biome(BIOME_ID[p.biome ?? 'terran']);
      terrain.light(c.x, c.y, c.z, !!p.dark);
      gl.uniform1f(u.uGain, reliefGain(d.dist - p.radius));
      const mr = morphRange(p, 0);
      gl.uniform2f(u.uMorphR, mr[0], mr[1]);
      gl.uniform1f(u.uSpacing, p.radius * Math.PI / 2 / TILE_N);
      for (let face = 0; face < 6; face++) {
        const m = st.roots![face];
        add(this.rel, c, m.center);
        // the far side of the body: hidden behind its near side anyway
        if (beyondHorizon(this.rel, p.radius + p.relief, c, p.radius)) continue;
        gl.uniform3f(u.uOff, this.rel.x, this.rel.y, this.rel.z);
        gl.bindVertexArray(this.vaos[st.slot + face]);
        gl.drawElements(gl.TRIANGLES, this.nIdx, gl.UNSIGNED_SHORT, 0);
        tris += this.nIdx / 3;
      }
    }

    // bodies their own world layers draw (the gas giant's decks, the moon's ground): the same programs as near
    for (let k = 0; k < n; k++) if (this.plan[k].own) tris += this.own!.draw(this.plan[k].item.body, this.plan[k].centre);

    // spheres, markers and rings: one square each
    let set = false;
    gl.disable(gl.CULL_FACE);
    for (let k = 0; k < n; k++) {
      const d = this.plan[k];
      if (!d.sphere && !d.ring) continue;
      const u = this.u, it = d.item;
      if (!set) {
        set = true;
        gl.useProgram(this.program); gl.bindVertexArray(this.vaoEmpty);
        gl.uniformMatrix4fv(u.uVP, false, f.vp); gl.uniform1f(u.uFC, f.fc);
        gl.uniform3f(u.uCamR, this.camR.x, this.camR.y, this.camR.z); gl.uniform3f(u.uCamU, this.camU.x, this.camU.y, this.camU.z);
        gl.uniform3f(u.uFwd, this.fwd.x, this.fwd.y, this.fwd.z);
      }
      const look = it.kind !== 'moon' && sys.world(it.body).planet.dark ? DARK_LOOK : FAR_LOOK[it.kind], c = d.centre;
      const outer = it.ring ? OUTER_RADII * it.radius : 0, br = Math.max(d.radius, outer);
      gl.uniform3f(u.uC, c.x, c.y, c.z);
      // the square's half side: a sphere's outline seen from `dist` is a little wider than its radius
      gl.uniform1f(u.uBR, br * 1.05 * d.dist / Math.sqrt(Math.max(d.dist * d.dist - br * br, 1)));
      gl.uniform1f(u.uTime, f.time); gl.uniform1f(u.uR, d.radius); gl.uniform1i(u.uSphere, d.sphere ? 1 : 0);
      gl.uniform1f(u.uPush, d.tiles || d.own ? d.radius : 0);
      gl.uniform3f(u.uCol, look.col[0], look.col[1], look.col[2]); gl.uniform1f(u.uMat, look.mat);
      gl.uniform1i(u.uShade, it.kind === 'gas' ? SHADE.gas : it.kind === 'moon' ? SHADE.moon : SHADE.land);
      if (it.ring) {
        const ring = sys.world(it.body).ring;
        const nr = ring ? ring.n : Y;
        gl.uniform3f(u.uRingN, nr.x, nr.y, nr.z);
        gl.uniform3f(u.uRing, INNER_RADII * it.radius, OUTER_RADII * it.radius, d.ring ? 1 : 0);
      } else gl.uniform3f(u.uRing, 0, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      tris += 2;
    }
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(null);
    return tris;
  }
  private readonly hasRoots = (i: number): boolean => !!this.states[i]?.roots;
  private readonly hasOwn = (i: number): boolean => !!this.own?.has(i);

  private release(): void {
    const gl = this.kit.gl;
    this.worker?.terminate(); this.worker = null;
    for (const v of this.vaos) gl.deleteVertexArray(v);
    for (const b of [this.pos, this.nrm, this.mat, this.morph]) if (b) gl.deleteBuffer(b);
    this.vaos = []; this.pos = this.nrm = this.mat = this.morph = null;
    for (const st of this.states) for (const w of st.waiters.splice(0)) w();
    this.items = []; this.plan = []; this.states = []; this.moonAt = [];
  }
  dispose(): void {
    this.release();
    this.system = null;
    if (this.ibo) this.kit.gl.deleteBuffer(this.ibo);
    if (this.vaoEmpty) this.kit.gl.deleteVertexArray(this.vaoEmpty);
  }
}
