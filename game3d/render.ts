/** The 3D ASCII renderer: render passes and the planet tile cache. One drawing path: every world with a planet of
 *  terrain (the default one, the moon's and the ring's) draws its ground with the terrain look (FS_TERRAIN,
 *  FS_RESOLVE_T), scenery and the ship's shadow, under the same sky, sun glow and bloom, with or without a dogfight;
 *  a world's layer (sceneLayer.ts) adds its own bodies. setWorld switches world at any time.
 *  Pass 1 world geometry at 2x4 samples per cell -> pass 2 per-cell resolve (character choice, sky) -> pass 3 ship
 *  at 4x8 samples per cell -> the 2D game's FS_MATCH, FS_ASCII (a copy with one change: FS_ASCII3), bloom and composite.
 *  A renderer made with room for a swarm (the combat load test, combatLayer.ts) adds other ships to pass 3 and draws
 *  markers, bolts and particles between FS_ASCII and bloom. A renderer made with `dog` (the dogfight, dogLayer.ts) draws
 *  the raiders there instead, its own rocks, and a cell canvas between FS_ASCII and bloom, with patched copies of the
 *  shaders (dogShaders.ts); with `overlay` only the cell canvas; `game` has room for both. A dogfight frame calms the
 *  sky through the resolve's uFight. Frames without `dog` or `overlay` draw as before. */
import { nebulaSpec } from './nebula';
import { skySpec } from './skyField';
import { setSkyUniforms } from './skyUniforms';
import { terrainFailed } from './lost';
import { settings } from '../src/core/config';
import { FILL_CHARS, MATCH_IDX, MATCH_N, buildAtlas, buildRampLut, gi, type AtlasInfo } from '../src/gfx/atlas';
import { FS_BLOOM_DOWN, FS_BLOOM_UP, VS_FULLSCREEN } from '../src/gfx/shaders';
import { FS_MATCH } from '../src/gfx/spriteShaders';
import type { Capacity, Swarm } from './combat';
import { FX_GROUND, FxLights } from './hullLight';
import type { Weapon } from './weapon';
import type { SwarmCounts, SwarmView } from './combatDraw';
import { type LayerFrame, SwarmLayer } from './combatLayer';
import { beyondHorizon, inView } from './cull';
import type { CellCanvas } from './dogCells';
import { type UiLevel, uiGrid } from './uiSize';
import { type DogFrame, DogLayer } from './dogLayer';
import { PropLayer } from './propLayer';
import type { Props } from './props';
import { type Grade, easeGrade, gradeFor, palOfSeed } from './grade';
import { FS_COMPOSITE_DOG, FS_COMPOSITE_G, FS_DOG_SHIP, HIT_HULL, HIT_SHIELD, VS_DOG_SHIP } from './dogShaders';
import { FLARE_REACH, type Flare, type Swish, bendFlame } from './flare';
import { type Quat, type Vec3, add, len, qRotate, scale, sub, v3, viewProj } from './math';
import { type Mesh, flameMesh, rockMesh, treeMesh } from './meshes';
import { HULL_IDS, hullModel } from './hullMeshes';
import { GroundScatter, TREE } from './scatter';
import { type Planet, atmoDensity, sharedLayout } from './planet';
import { SCALE } from './scale';
import { type LayerKit, type Loc, type SceneFrame, type SceneLayer, T_RESOLVE_UNIFORMS, gasDeep, makeSceneLayer, prewarmScene } from './sceneLayer';
import { AIR_BODIES, airOf, darkSunD, putAir } from './bodyLook';
import { RING_UNIT, RingLayer } from './ringLayer';
import * as S from './shaders';
import {
  TILE_N, type TileId, type TileMesh, buildTile, faceDir, finestDepth, morphRange, resolveDrawList, selectTiles, tileIndices,
  tileKey,
} from './tiles';
import { BIOME_ID, TERRAIN_FOG, reliefGain } from './terrain/look';
import { SUN_DIR, sunLevel } from './terrain/sun';
import { flameFlicker, streakStrength } from './speedFx';
import { FrameTimer, type QueryApi, shownGpuMs } from './timing';
import { staleWorlds } from './hyperspace';
import { type FarFrame, FarLayer, type TerrainProg, FS_FAR, VS_FAR } from './farLayer';
import type { LocalSystem } from './system';
import type { TileReply, TileRequest } from './worker';
import type { World } from './world';

export interface Frame3 {
  camPos: Vec3; camQ: Quat;
  /** The player's ship; without a flare its engines show only their glowing backs, without a swish it burns
   *  straight back. */
  ship: { pos: Vec3; q: Quat; flare?: Flare; swish?: Swish; /** Which hull's model (hullMeshes.ts HULL_IDS order); the Wren's when absent. */ hull?: number } | null;
  planet: Planet; time: number;
  /** Other ships, bolts and particles; only for a renderer made with room for them. */
  swarm?: Swarm;
  /** The dogfight's raiders, rocks, hit flash and gun light; only for a renderer made with `dog`. */
  dog?: DogFrame;
  /** Character cells drawn over the picture (finished here); for a renderer made with `dog` or `overlay`. */
  overlay?: CellCanvas;
  /** The station and the ambient ships as meshes (props.ts), drawn with the ships; only for the game's renderer. */
  props?: Props;
  /** The interface's cells (the UI SIZE grid: `uiCols` x `uiRows` of `uiCwPx` x `uiChPx`), drawn over everything else of
   *  the cells; never hidden by the world. */
  ui?: CellCanvas;
  /** Stability mode (see MODE_NAMES): 0 dithered, a screen-pattern dither on the bands; 1 plain, characters from
   *  material and band only; 2 held, as plain, a cell changing band only once its luminance passes the edge by HOLD
   *  (see keepsHistory). */
  stab: 0 | 1 | 2;
  /** P8: the gun, whose explosions, muzzle flash and missiles light nearby hulls and the ground (hullLight.ts). */
  fx?: Weapon;
}

/** Vertical field of view, fixed. */
export const FOV_Y = Math.PI / 3;
const NEAR = 0.5; // as viewProj
const FAR = 1e8; // log depth reaches 1 here
const FC = 1 / Math.log2(FAR + 1);
/** GPU slots, and the bound of the tile cache: more than the wanted tiles and their ancestors ever are near the
 *  ground, which is up to about 430 at depth 6 and 810 at depth 10. */
export const MAX_TILES = 1024;
const VERTS = (TILE_N + 1) ** 2 + 4 * TILE_N;
const ROCKS = 150, ROCK_KINDS = 4;
/** Ground scenery instances a kind at most (scatter.ts). */
const SCENERY_MAX = 300;
/** Ground scenery is drawn only while its width is at least this many cells. */
const SCENERY_MIN_CELLS = 2.0;
const UPLOADS_PER_FRAME = 12;
const BLOOM_LEVELS = 5;
const ZERO4 = new Float32Array(4), ONE1 = new Float32Array([1]);
/** Dithered mode: peak-to-peak luminance dither on the bands, the size of the 2D game's ramp dither. */
const DITHER = 0.09;
/** Held mode: how far past a band edge the luminance must be before the cell changes band. */
const HOLD = 0.05;
/** How far bright world cells (the sun, the brightest stars) overexpose in a dogfight frame, of free flight's: the
 *  sun keeps its bloom, while ships, marks and explosions (drawn as sprites and cells, never overexposed) stay clear. */
const DOG_OVER = 0.5;
/** Section C: the engines' glow on the ground at full flame; sun shafts' and the lens flare's strength; the cloud
 *  layer's base and top (shares of the planet's relief) and coverage; the speeds (units a second) over which speed
 *  streaks come in while boosting, and else (cruise). */
/** Colour fringing of the composite, times the setting (was 3: red-blue fringes muddied the characters). */
const CHROMA_K = 1.2;
/** P8: the aurora's strength on Terran and ice worlds (FS_TERRAIN uAurora). */
const AURORA = 1;
const ENGINE_LIGHT = 1.4, ENGINE_AHEAD = 25, SHAFTS = 1, FLARE = 1;
const CLOUD_BASE = 1.35, CLOUD_TOP = 1.75, CLOUD_COVER = 0.42;
const smoothstep = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The default planet's terrain in plain and dithered mode: this share of HOLD. */
export const PLAIN_HOLD_K = 0.25;
/** Resolve glyph table: index order matches the G_* defines in shaders.ts. */
/** Pass names for the per-pass profile. */
/** The atlas indices of the hull families' characters # % = : o (shaders.ts FS_ASCII3, uHG). */
export const HULL_G: Int32Array = Int32Array.from(Array.from('#%=:o', c => gi(c)));
export const PASSES = ['world', 'resolve', 'ship+match', 'ascii', 'bloom', 'composite'];
/** With a swarm there are two more. */
const SWARM_PASSES = [...PASSES, 'swarm ships', 'swarm characters'];
const PASS_SWARM_SHIPS = 6, PASS_SWARM_CHARS = 7;
export const GLYPHS3 = S.GLYPHS3;

// ------------------------------------------------------------------ culling and cache rules (pure)

export { beyondHorizon, inView };

/** Tiles to build next: each wanted tile and its missing ancestors, without what is cached or pending,
 *  coarsest first and nearest first within a depth, at most `max`. */
export function requestOrder(
  wanted: TileId[], has: (key: number) => boolean, pending: (key: number) => boolean,
  dist: (t: TileId) => number, max: number,
): TileId[] {
  const seen = new Set<number>(), out: TileId[] = [], d = new Map<TileId, number>();
  for (const t of wanted) {
    for (let up = t.depth; up >= 0; up--) {
      const a: TileId = { face: t.face, depth: t.depth - up, ix: t.ix >> up, iy: t.iy >> up };
      const k = tileKey(a);
      if (seen.has(k)) continue;
      seen.add(k);
      if (has(k) || pending(k)) continue;
      out.push(a); d.set(a, dist(a));
    }
  }
  out.sort((a, b) => a.depth - b.depth || d.get(a)! - d.get(b)!);
  if (out.length > max) out.length = Math.max(0, max);
  return out;
}

/** Keys to drop so that at most `max` entries remain: least recently used first, never one in `keep`. */
export function evictKeys(entries: { key: number; last: number }[], keep: Set<number>, max: number): number[] {
  const over = entries.length - max;
  if (over <= 0) return [];
  return entries.filter(e => !keep.has(e.key)).sort((a, b) => a.last - b.last).slice(0, over).map(e => e.key);
}

/** A step of scripted time longer than this (seconds), or any step back, is a jump. */
const JUMP_S = 0.1;

/** The frames after which the system's worlds are readied even if no picture has been whole (warm). */
const WARM_BY = 600;

/** What a frame's stability history depends on. `view` is the camera's position and turn; `tiles` counts changes
 *  of the drawn tile set. */
export interface HistoryKey { stab: number; time: number; planet: string; tiles: number; view: number[] }

/** Whether the bands of the frame `prev` may hold those of the frame `now` (`prev` null: there is none). A still view
 *  whose tiles changed shows new content at the same place, so it starts again; in flight tiles change all the time,
 *  and the view moving is already what the hysteresis is there for. */
/** A change of active body (render: changeWorld): the last frame's key as if it had been drawn in the new body's
 *  coordinates (`shift`, BodyChange.shift) of `planet`, so that the next frame may hold its bands. */
export function carryHistory(prev: HistoryKey | null, shift: Readonly<Vec3>, planet: string): void {
  if (!prev) return;
  prev.view[0] += shift.x; prev.view[1] += shift.y; prev.view[2] += shift.z;
  prev.planet = planet;
}

export function keepsHistory(prev: HistoryKey | null, now: HistoryKey): boolean {
  if (!prev || prev.stab !== now.stab || prev.planet !== now.planet) return false;
  const dt = now.time - prev.time;
  if (!(dt >= 0 && dt <= JUMP_S)) return false;
  return prev.tiles === now.tiles || prev.view.some((v, i) => v !== now.view[i]);
}

// ------------------------------------------------------------------ renderer

interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }
/** `morph`: morphRange of the tile's depth (each vertex's distance to the camera, VS_TERRAIN); `sunFade`: on the
 *  coarsest depth with shadows, which fade in as its tiles split (default planet only). */
interface Tile {
  id: TileId; key: number; slot: number; center: Vec3; radius: number; spacing: number; last: number;
  morph: [number, number]; sunFade: boolean;
}
interface Rock { pos: Vec3; size: number; q: Quat; kind: number }

/** Unit tangent axes at a direction, for placing things around it. */
function tangents(dir: Vec3): [Vec3, Vec3] {
  const a = Math.abs(dir.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const t = v3(a.y * dir.z - a.z * dir.y, a.z * dir.x - a.x * dir.z, a.x * dir.y - a.y * dir.x);
  scale(t, t, 1 / len(t));
  return [t, v3(dir.y * t.z - dir.z * t.y, dir.z * t.x - dir.x * t.z, dir.x * t.y - dir.y * t.x)];
}

function rand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Renderer3 {
  readonly gl: WebGL2RenderingContext;
  cols = 0; rows = 0; cwPx = 8; chPx = 16; W = 0; H = 0; ox = 0; oy = 0;
  /** The interface's grid (uiSize.ts): the scene's until `setUi` asks for more. Device pixels. */
  uiCols = 0; uiRows = 0; uiCwPx = 8; uiChPx = 16; uiOx = 0; uiOy = 0;
  private uiLevel: UiLevel = 'normal'; private uiAtlasTex: WebGLTexture | null = null; private uiAtlasKey = '';
  readonly stats = { tiles: 0, tris: 0, pending: 0, gpuMs: 0, buildMsMean: 0, buildMsMax: 0, workerBuilt: 0, syncBuilt: 0 };
  /** Direction from the planet's centre around which the rock field sits; set before the first frame. */
  rockDir: Vec3 = v3(0.6, 0.35, 0.72);
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null;
  /** Prototype check views: 1 shows every world cell as a red '#'. */
  debug = 0;
  private readonly swarmLayer: SwarmLayer | null;
  /** The dogfight's layer (`dog` or `overlay`), and the programs only `dog` compiles. */
  private readonly dogLayer: DogLayer | null;
  /** The station's and the ambient ships' meshes (`game` only). */
  private readonly propLayer: PropLayer | null;
  private readonly fx = new FxLights();
  /** P8: the active planet for the hulls' eclipse (uPl): its centre relative to the camera, and its radius. */
  private readonly plShadow = new Float32Array(4);
  private readonly pCompDog: WebGLProgram | null = null;
  private readonly pShipDog: WebGLProgram | null = null;
  private readonly uCompDog: Loc = {}; private readonly uShipDog: Loc = {};
  /** Whether the last frame drew cells (readGlyphs adds them). */
  private cellsShown = false;
  /** Each rock shape's farthest corner: a dogfight rock of radius r is drawn at size r / this. */
  private readonly rockR: number[] = [];
  /** The layer, if the last frame had a swarm. */
  private shown: SwarmLayer | null = null;
  /** The world's own drawing (setWorld); null for the default planet alone. */
  private scene: SceneLayer | null = null;
  /** False from setWorld until a frame of the new world is drawn. */
  private worldDrawn = true;
  /** Programs of the world layers by source, so that switching world compiles nothing twice. */
  private readonly layerProgs = new Map<string, WebGLProgram>();
  private readonly kit: LayerKit;
  /** The other bodies of the star system (setSystem), where they are from the active one, and the active one. */
  private readonly far: FarLayer;
  private readonly farTerrain: TerrainProg;
  private readonly farFrame = {} as FarFrame;
  private system: LocalSystem | null = null;
  private farRel: readonly Vec3[] = []; private active = -1;
  /** The star's tint of the light. */
  private readonly tint = new Float32Array([1, 1, 1]);
  /** P6b: the colour grade, eased toward its target (grade.ts). */
  private readonly gradeNow: Grade = [1, 1, 1]; private readonly gradeTo: Grade = [1, 1, 1];
  private gradeTier = 0;
  /** P11: the system's palette (grade.ts palOf), eased; and the one the ship's fill light takes (a quarter of the way to white). */
  private readonly palNow: Grade = [1, 1, 1]; private readonly palTo: Grade = [1, 1, 1];
  setGrade(tier: number): void { this.gradeTier = tier; gradeFor(this.tint, tier, this.gradeTo); }
  /** The system's sun (LocalSystem.sun; HELIX's without one), and the same less HELIX's: every program that lights by
   *  the sun adds it to HELIX's (terrain/sun.ts sunGlsl's uSunD). A program's uniforms start at zero, so in HELIX none
   *  is ever set; after a change of sun each program is given it once (giveSun), never recompiled. */
  private sun: Vec3 = SUN_DIR;
  private readonly sunD = new Float32Array(3);
  /** Every program made (prog), those still to be given sunD, and where each keeps uSunD (null: not lit by the sun). */
  private readonly progs = new Set<WebGLProgram>();
  private readonly sunStale = new Set<WebGLProgram>();
  private readonly sunLoc = new Map<WebGLProgram, WebGLUniformLocation | null>();
  /** A change of active body waiting for the next frame's history step: the shift it moved by. */
  private carry: Vec3 | null = null;
  /** Set at a change of body: tile workers build the new planet's layout themselves (sending the page's would copy
   *  megabytes on the main thread). */
  private workersOwnLayout = false;

  private readonly sync: boolean;
  private hdr = false;
  private pShip: WebGLProgram;
  private pMatch: WebGLProgram; private pAscii: WebGLProgram; private pDown: WebGLProgram; private pUp: WebGLProgram;
  private pComp: WebGLProgram; private pGlyphs: WebGLProgram; private pHalo: WebGLProgram;
  private uShip: Loc; private uMatch: Loc; private uAscii: Loc;
  private uDown: Loc; private uUp: Loc; private uComp: Loc; private uGlyphs: Loc; private uHalo: Loc;
  private vaoEmpty: WebGLVertexArrayObject;
  /** The slow sky (FS_SKY_BAKE), drawn once per star system seed. */
  private readonly skyBakes = new Map<number, WebGLProgram>(); private skyTex: WebGLTexture | null = null; private starKTex: WebGLTexture | null = null; private skySeed = NaN; private skyFace = 6; private skyFbo: WebGLFramebuffer | null = null;
  private uSkyFace: WebGLUniformLocation | null = null;
  private tilePos: WebGLBuffer; private tileNrm: WebGLBuffer; private tileMat: WebGLBuffer; private tileMorph: WebGLBuffer;
  /** The terrain programs: every planet with terrain, in every world, with or without a dogfight. */
  private readonly pTerrain: WebGLProgram; private readonly pResolveT: WebGLProgram;
  private readonly pRockT: WebGLProgram;
  private readonly uTerrain: Loc; private readonly uResolveT: Loc; private readonly uRockT: Loc;
  private readonly tileVao: WebGLVertexArrayObject[] = [];
  private readonly nIdx: number;
  private readonly rockVao: WebGLVertexArrayObject[] = []; private readonly rockVerts: number[] = [];
  private rockInst: WebGLBuffer; private readonly rockData = new Float32Array(ROCK_KINDS * ROCKS * 8);
  private readonly rockCount = new Int32Array(ROCK_KINDS);
  private readonly sceneryInst: WebGLBuffer; private readonly sceneryVao: WebGLVertexArrayObject[] = [];
  private readonly sceneryVerts: number[] = []; private readonly sceneryData = new Float32Array((TREE + 1) * SCENERY_MAX * 8);
  private readonly sceneryCount = new Int32Array(TREE + 1); private scatter: GroundScatter | null = null;
  /** The player's hull models (P7a), one set per hull: the model, and its flames for thrust and boost (corners in a buffer of their own, rewritten to swish). */
  private readonly hulls: { vao: WebGLVertexArrayObject; verts: number; back: number; flameVao: WebGLVertexArrayObject[]; flameVerts: number; flameBuf: WebGLBuffer[]; flameBase: Float32Array[]; flameBent: Float32Array }[] = [];
  private atlasTex: WebGLTexture; private rampTex: WebGLTexture; private sigTex: WebGLTexture;
  private atlas!: AtlasInfo; private readonly atlasCache = new Map<string, AtlasInfo>();
  private readonly rampLut = new Uint8Array(256);
  private lastRamp = -1; private lastWeight = -1; private lastCell = -1;
  private readonly fill = Int32Array.from(Array.from(FILL_CHARS, c => gi(c)));
  private readonly G = new Float32Array(32);

  // size-dependent targets
  private worldFbo: WebGLFramebuffer | null = null; private worldCol: WebGLTexture | null = null;
  private worldNrm: WebGLTexture | null = null; private worldDep: WebGLTexture | null = null;
  /** The resolve target with two framebuffers onto it: [i] also writes band state i, read by the other next frame. */
  private resolveT: Target | null = null; private readonly resolveFbo: WebGLFramebuffer[] = [];
  private readonly bandState: WebGLTexture[] = []; private bandNow = 0;
  private hist: HistoryKey | null = null;
  private readonly keys: HistoryKey[] = [0, 1].map(() => ({ stab: 0, time: 0, planet: '', tiles: 0, view: [0, 0, 0, 0, 0, 0, 0] }));
  private listVersion = 0;
  private sprT: Target | null = null; private sprDepth: WebGLRenderbuffer | null = null;
  private matchFbo: WebGLFramebuffer | null = null; private matchA: WebGLTexture | null = null; private matchB: WebGLTexture | null = null;
  private compose: Target | null = null; private bloom: Target[] = []; private glyphT: Target | null = null;
  private haloT: Target | null = null; private noiseTex: WebGLTexture | null = null;
  private readBuf = new Uint8Array(4);

  // tile cache
  private readonly cache = new Map<number, Tile>();
  private readonly freeSlots: number[] = [];
  private planetKey = ''; private planet: Planet | null = null;
  private wanted: TileId[] = []; private wantedKeys: number[] = [];
  private readonly keep = new Set<number>();
  private drawList: Tile[] = []; private dirty = true; private queueDirty = true;
  private queue: TileId[] = [];
  private readonly pendingKeys = new Set<number>();
  private readonly arrived: TileReply[] = [];
  private workers: Worker[] = []; private readonly inFlight: number[] = []; private readonly layoutSent: boolean[] = [];
  private lastSelect = v3(Infinity, 0, 0);
  private frameNo = 0;
  private buildN = 0; private buildSum = 0;
  private rocks: Rock[] = []; private rocksFor = ''; private readonly rocksDir = v3(NaN, NaN, NaN);

  // per-frame scratch
  private readonly vp = new Float32Array(16);
  private readonly rot = new Float32Array(9); private readonly shipRot = new Float32Array(9);
  private readonly rel = v3(); private readonly view = v3(); private readonly planetRel = v3();
  private readonly invQ: Quat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly axX = v3(1, 0, 0); private readonly axY = v3(0, 1, 0); private readonly axZ = v3(0, 0, 1);
  private readonly tmp = v3();

  private timerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;

  /** Timer queries each graphics timer may have in flight. */
  private readonly timerDepth: number;

  /** `swarm`: the most other ships, bolts and particles a frame will bring (none: no swarm is drawn). `meanwhile`:
   *  processor work to do while the first programs compile. `world`: the
   *  world scene, if the page shows one (as setWorld right away). `timers`: timer queries in flight (default 6; a run
   *  without a frame limit needs more, or most frames go untimed). `dog`: room for the dogfight (Frame3.dog and
   *  .overlay; never with a swarm). `overlay`: room for Frame3.overlay alone. `game`: the joined game's renderer,
   *  room for both (a frame's dog and overlay are optional). */
  constructor(readonly canvas: HTMLCanvasElement,
    opts: { sync: boolean; swarm?: Capacity | null; world?: World | null; timers?: number; dog?: boolean; overlay?: boolean; game?: boolean; meanwhile?: () => void }) {
    if (opts.game) opts = { ...opts, dog: true, overlay: true };
    if (opts.dog && opts.swarm) throw new Error('a dogfight renderer has no swarm');
    this.sync = opts.sync;
    this.timerDepth = opts.timers ?? 6;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl;
    this.hdr = !!gl.getExtension('EXT_color_buffer_float');
    this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    // programs compile side by side where the browser can
    this.parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;

    this.pShip = this.prog(S.VS_SHIP, S.FS_SHIP);
    this.pMatch = this.prog(VS_FULLSCREEN, FS_MATCH); this.pAscii = this.prog(VS_FULLSCREEN, S.FS_ASCII3);
    this.pDown = this.prog(VS_FULLSCREEN, FS_BLOOM_DOWN); this.pUp = this.prog(VS_FULLSCREEN, FS_BLOOM_UP);
    this.pComp = this.prog(VS_FULLSCREEN, FS_COMPOSITE_G); this.pGlyphs = this.prog(VS_FULLSCREEN, S.FS_GLYPHS);
    this.pHalo = this.prog(VS_FULLSCREEN, S.FS_HALO);
    this.pTerrain = this.prog(S.VS_TERRAIN, S.FS_TERRAIN);
    this.pResolveT = this.prog(VS_FULLSCREEN, S.FS_RESOLVE_T);
    this.pRockT = this.prog(S.VS_ROCK, S.FS_ROCK_T);
    // the game's far bodies (setSystem), compiled with the rest
    if (opts.game) this.layerProg(VS_FAR, FS_FAR);
    // The graphics process compiles the programs above while the page does other work: the first question about one
    // of them (locs) waits for it.
    if (opts.meanwhile) { gl.flush(); opts.meanwhile(); }
    const world = ['uVP', 'uOff', 'uPlanet', 'uR', 'uFC', 'uSpacing', 'uCellK', 'uRelief'];
    this.uShip = this.locs(this.pShip, SHIP_UNIFORMS);
    this.uMatch = this.locs(this.pMatch, ['uSpr', 'uSig', 'uCand', 'uNC', 'uFill']);
    this.uAscii = this.locs(this.pAscii, ['uScene', 'uRamp', 'uAtlas', 'uMA', 'uMB', 'uCells', 'uOrigin', 'uCellPx', 'uExposure', 'uDither', 'uBgK', 'uFgBase', 'uFgGain', 'uTime', 'uReveal', 'uLayers', 'uQZ', 'uQN', 'uWorldCell', 'uHalo', 'uBgX', 'uOver', 'uHG']);
    this.uDown = this.locs(this.pDown, ['uSrc', 'uTexel', 'uPre', 'uThr', 'uKnee']);
    this.uUp = this.locs(this.pUp, ['uSrc', 'uTexel', 'uGain']);
    this.uComp = this.locs(this.pComp, COMP_UNIFORMS);
    this.uGlyphs = this.locs(this.pGlyphs, ['uScene', 'uMA', 'uRamp', 'uExposure']);
    this.uHalo = this.locs(this.pHalo, ['uMA', 'uCells']);
    this.uTerrain = this.locs(this.pTerrain, [...world, 'uGain', 'uMorphR', 'uSunFade', 'uNoise', 'uShipS', 'uShipR', 'uShipF', 'uTime', 'uEngine', 'uGxP', 'uGxC', 'uAurora']);
    this.uResolveT = this.locs(this.pResolveT, T_RESOLVE_UNIFORMS);
    this.uRockT = this.locs(this.pRockT, world);
    this.vaoEmpty = gl.createVertexArray()!;
    this.skyBakeProg(nebulaSpec(1).typeId, skySpec(1).featureId);   // the home sky's, compiled with the rest at start; others when a system needs them
    this.noiseTex = this.makeNoise();
    // the ground scenery (scatter.ts): the rock shapes and a tree, instanced
    this.sceneryInst = this.buffer(this.sceneryData.byteLength);
    for (let k = 0; k <= TREE; k++) {
      const m = k === TREE ? treeMesh() : rockMesh(k + 1);
      this.sceneryVao.push(this.meshVao(m, () => {
        this.attr(3, this.sceneryInst, 4, gl.FLOAT, 32, k * SCENERY_MAX * 32, 1);
        this.attr(4, this.sceneryInst, 4, gl.FLOAT, 32, k * SCENERY_MAX * 32 + 16, 1);
      }));
      this.sceneryVerts.push(m.pos.length / 3);
    }
    this.swarmLayer = opts.swarm ? new SwarmLayer(gl, opts.swarm, (vs, fs) => this.checked(this.prog(vs, fs))) : null;
    this.dogLayer = opts.dog || opts.overlay ? new DogLayer(gl, !!opts.dog, (vs, fs) => this.checked(this.prog(vs, fs))) : null;
    this.propLayer = opts.game ? new PropLayer(gl, (vs, fs) => this.checked(this.prog(vs, fs))) : null;
    if (opts.dog) {
      this.pCompDog = this.prog(VS_FULLSCREEN, FS_COMPOSITE_DOG);
      this.uCompDog = this.locs(this.pCompDog, [...COMP_UNIFORMS, 'uHitDir', 'uHitCol']);
      this.pShipDog = this.prog(VS_DOG_SHIP, FS_DOG_SHIP); this.uShipDog = this.locs(this.pShipDog, [...SHIP_UNIFORMS, 'uGun']);
    }
    this.kit = {
      gl, sync: this.sync, requestOrder, evictKeys, locs: (p, names) => this.locs(p, names),
      prog: (vs, fs) => this.checked(this.layerProg(vs, fs)),
    };

    this.far = new FarLayer({ gl, sync: this.sync, prog: this.kit.prog, locs: this.kit.locs });
    this.farTerrain = { program: this.pTerrain, u: this.uTerrain, noise: this.noiseTex, biome: id => this.setBiome(id),
      light: (x, y, z, dark) => this.terrainLight(x, y, z, dark) };
    // a far gas giant or moon is drawn by its own world's layer (FS_GAS, FS_MOON), the camera put in that world's
    // coordinates (MoonLayer moves its moon on as when near)
    this.far.own = {
      has: i => !!this.system && i !== this.active && !!this.layers.get(this.system.world(i)),
      draw: (i, centre) => {
        const sys = this.system!, layer = this.layers.get(sys.world(i))!, fs = this.forFar, s = this.forScene;
        fs.vp = s.vp; fs.invQ = s.invQ; fs.camQ = s.camQ; fs.time = s.time; fs.cols = s.cols; fs.rows = s.rows;
        fs.tanY = s.tanY; fs.aspect = s.aspect; fs.fc = s.fc; fs.cellK = s.cellK;
        fs.planetRel = centre; fs.planet = sys.world(i).planet;
        sub(this.farCam, s.camPos, this.farRel[i]); fs.camPos = this.farCam;
        // only the samples round its disc (FS_GAS is drawn over the whole target otherwise)
        // (the world's planet bounds its moon too: the home planet is the larger)
        const w = this.cols * 2, h = this.rows * 4, br = fs.planet.radius * 1.2;
        const v = qRotate(this.view, this.invQ, centre), d = len(centre);
        if (-v.z > br * 1.5 && d > br * 3) {
          const ky = br / (-v.z - br) / s.tanY, kx = ky / s.aspect;
          const x = v.x / -v.z / (s.tanY * s.aspect), y = v.y / -v.z / s.tanY;
          const x0 = Math.max(0, Math.floor((x - kx) * 0.5 * w + 0.5 * w) - 2), x1 = Math.min(w, Math.ceil((x + kx) * 0.5 * w + 0.5 * w) + 2);
          const y0 = Math.max(0, Math.floor((y - ky) * 0.5 * h + 0.5 * h) - 2), y1 = Math.min(h, Math.ceil((y + ky) * 0.5 * h + 0.5 * h) + 2);
          if (x1 <= x0 || y1 <= y0) return 0;
          this.gl.enable(this.gl.SCISSOR_TEST); this.gl.scissor(x0, y0, x1 - x0, y1 - y0);
        }
        const tris = layer.draw(fs);
        this.gl.disable(this.gl.SCISSOR_TEST);
        return tris;
      },
    };

    // planet tiles: one big buffer per attribute, one slot per cached tile, one VAO per slot (all made here, once)
    const idx = tileIndices(); this.nIdx = idx.length;
    const ibo = gl.createBuffer()!;
    this.tilePos = this.buffer(MAX_TILES * VERTS * 12); this.tileNrm = this.buffer(MAX_TILES * VERTS * 12);
    this.tileMat = this.buffer(MAX_TILES * VERTS); this.tileMorph = this.buffer(MAX_TILES * VERTS * 4);
    for (let s = 0; s < MAX_TILES; s++) {
      const vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
      this.attr(0, this.tilePos, 3, gl.FLOAT, 0, s * VERTS * 12, 0);
      this.attr(1, this.tileNrm, 3, gl.FLOAT, 0, s * VERTS * 12, 0);
      this.attr(2, this.tileMat, 1, gl.UNSIGNED_BYTE, 0, s * VERTS, 0);
      this.attr(3, this.tileMorph, 1, gl.FLOAT, 0, s * VERTS * 4, 0);
      if (s === 0) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); }
      else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      this.tileVao.push(vao); this.freeSlots.push(MAX_TILES - 1 - s);
    }
    gl.bindVertexArray(null);

    // rocks: a few shapes, instanced
    this.rockInst = this.buffer(this.rockData.byteLength);
    for (let k = 0; k < ROCK_KINDS; k++) {
      const m = rockMesh(k + 1);
      this.rockVao.push(this.meshVao(m, () => {
        this.attr(3, this.rockInst, 4, gl.FLOAT, 32, k * ROCKS * 32, 1);
        this.attr(4, this.rockInst, 4, gl.FLOAT, 32, k * ROCKS * 32 + 16, 1);
      }));
      this.rockVerts.push(m.pos.length / 3);
      let r2 = 0;
      for (let i = 0; i < m.pos.length; i += 3) r2 = Math.max(r2, m.pos[i] ** 2 + m.pos[i + 1] ** 2 + m.pos[i + 2] ** 2);
      this.rockR.push(Math.sqrt(r2));
    }
    for (const id of HULL_IDS) {
      const model = hullModel(id), flames = [flameMesh(false, model.flame), flameMesh(true, model.flame)], flameBuf: WebGLBuffer[] = [];
      const flameVao = flames.map(m => this.meshVao(m, () => { // corners in a buffer of their own, rewritten to swish
        const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, m.pos, gl.DYNAMIC_DRAW);
        this.attr(0, b, 3, gl.FLOAT, 0, 0, 0);
        flameBuf.push(b);
      }));
      this.hulls.push({ vao: this.meshVao(model.mesh), verts: model.mesh.pos.length / 3, back: model.back, flameVao, flameVerts: flames[0].pos.length / 3, flameBuf,
        flameBase: flames.map(m => m.pos), flameBent: new Float32Array(flames[0].pos.length) });
    }

    this.atlasTex = this.tex2d(); this.rampTex = this.tex2d(); this.sigTex = this.tex2d();
    this.G.set(GLYPHS3.map(c => gi(c) / 255));
    if (!this.sync) this.startWorkers();
    if (opts.world) this.setWorld(opts.world);
  }

  /** Switches to another world (also right after construction): releases the old world's tiles and layer, starts
   *  the stability history over; settled is false until a frame of the new world is drawn. Frame3.planet must then
   *  be world.planet. `active`: the world's body in the system (setSystem), if there is one. */
  setWorld(world: World, active = this.active): void {
    this.active = active;
    this.useLayer(world);
    this.releaseTiles();
    this.scatter = null; this.rocksFor = '';
    this.hist = null; this.worldDrawn = false;
    this.carry = null; this.workersOwnLayout = false;
  }

  /** The star system the worlds belong to (null: none, as before): its sky seed is the sky's, its star's tint the
   *  light's, and its bodies other than the active one are drawn far (farLayer.ts). `rel`: every body's centre from
   *  the active one (SystemFlight.rel), read at each frame; `active`: the active body's index. Call before the first
   *  frame. Every world of the system is made ready after the first picture (warm), so that neither the start waits
   *  for it nor a change of body compiles or makes anything. */
  setSystem(system: LocalSystem | null, rel: readonly Vec3[] = [], active = -1): void {
    this.system = system; this.farRel = rel; this.active = active;
    this.far.setSystem(system);
    const t = system ? system.tint : [1, 1, 1];
    this.tint[0] = t[0]; this.tint[1] = t[1]; this.tint[2] = t[2];
    gradeFor(this.tint, this.gradeTier, this.gradeTo);
    this.setSun(system ? system.sun : SUN_DIR);
    // a jump to another system (hyperspace.ts): every layer of a world not in the new system is freed, the scene's too
    const next = new Set(system ? system.bodies.map((_, i) => system.world(i)) : []);
    const keepScene = !!this.scene && !!this.sceneWorld && (!system || next.has(this.sceneWorld));
    for (const l of this.layers.values()) if (l !== this.scene) l?.dispose();
    this.layers.clear();
    if (keepScene) this.layers.set(this.sceneWorld!, this.scene);
    else if (this.sceneWorld && staleWorlds([this.sceneWorld], next).length) {
      this.scene?.dispose(); this.scene = null; this.sceneWorld = null;
      this.releaseTiles(); this.scatter = null; this.rocksFor = ''; this.hist = null; this.worldDrawn = false;
    }
    this.cold = [...next];
    this.warming = null;
  }

  /** The terrain program's light now (uSunD): a dark (rogue) planet's own (bodyLook.ts darkSunD), set per draw, and put
   *  back to the system's sun at the next draw of any other planet. The terrain program must be in use. */
  private terrainDark = false;
  private terrainSunLoc: WebGLUniformLocation | null | undefined = undefined;
  private readonly darkD = new Float32Array(3);
  private terrainLight(cx: number, cy: number, cz: number, dark: boolean): void {
    if (!dark && !this.terrainDark) return;
    const gl = this.gl;
    if (this.terrainSunLoc === undefined) this.terrainSunLoc = gl.getUniformLocation(this.pTerrain, 'uSunD');
    if (!this.terrainSunLoc) return;
    gl.uniform3fv(this.terrainSunLoc, dark ? darkSunD(cx, cy, cz, this.darkD) : this.sunD);
    this.terrainDark = dark;
  }

  /** The light comes from `sun` (unit): every program is given it before it next draws (giveSun). */
  private setSun(sun: Vec3): void {
    const dx = sun.x - SUN_DIR.x, dy = sun.y - SUN_DIR.y, dz = sun.z - SUN_DIR.z;
    this.sun = sun;
    if (dx === this.sunD[0] && dy === this.sunD[1] && dz === this.sunD[2]) return;
    this.sunD[0] = dx; this.sunD[1] = dy; this.sunD[2] = dz;
    for (const p of this.progs) this.sunStale.add(p);
  }
  /** Gives sunD to the programs that do not have it yet, once each is linked (a program still compiling is left for a
   *  later frame: it cannot draw before then). At a frame's start, so the sky's bake and every layer see it. */
  private giveSun(): void {
    const gl = this.gl;
    for (const p of this.sunStale) {
      if (this.parallel && !gl.getProgramParameter(p, this.parallel.COMPLETION_STATUS_KHR)) continue;
      let loc = this.sunLoc.get(p);
      if (loc === undefined) { loc = gl.getUniformLocation(p, 'uSunD'); this.sunLoc.set(p, loc); }
      if (loc) { gl.useProgram(p); gl.uniform3fv(loc, this.sunD); }
      this.sunStale.delete(p);
    }
  }

  /** Every world of the system made ready (warm): nothing is left to compile or make when the flight changes body. */
  get warmed(): boolean { return this.cold.length === 0 && !this.warming; }
  /** What the renderer holds, for the memory checks over jumps: world layers kept, tiles cached, far bodies. */
  get held(): { layers: number; tiles: number; far: number } {
    return { layers: this.layers.size + (this.scene && ![...this.layers.values()].includes(this.scene) ? 1 : 0), tiles: this.cache.size, far: this.system ? this.system.bodies.length : 0 };
  }
  /** The system's worlds not yet made ready, and the one whose programs are compiling. */
  private cold: World[] = [];
  private warming: { world: World; programs: WebGLProgram[] } | null = null;
  private firstWhole = false;
  /** One step of readying the system's worlds, a frame: starts a world's programs compiling, or, once they are done
   *  (asking before then would wait for them), makes its layer (a moon's holds megabytes of buffers), kept from then
   *  on. */
  private warm(): void {
    const w = this.warming;
    if (!w) {
      const world = this.cold.shift()!;
      const kit: LayerKit = { ...this.kit, prog: (vs, fs) => this.layerProg(vs, fs) };
      this.warming = { world, programs: prewarmScene(world, kit) };
      return;
    }
    const gl = this.gl;
    if (this.parallel && !w.programs.every(p => gl.getProgramParameter(p, this.parallel!.COMPLETION_STATUS_KHR))) return;
    if (!this.layers.has(w.world)) this.layers.set(w.world, makeSceneLayer(w.world, this.kit));
    this.warming = null;
  }
  /** The system's worlds' layers, kept (setSystem). */
  private readonly layers = new Map<World, SceneLayer | null>();
  private sceneWorld: World | null = null;
  /** Makes `world`'s layer the scene: the kept one of a system world, else a new one; the old is freed unless kept. */
  private useLayer(world: World): void {
    if (this.scene && ![...this.layers.values()].includes(this.scene)) this.scene.dispose();
    this.scene = this.layers.has(world) ? this.layers.get(world)! : makeSceneLayer(world, this.kit);
    this.sceneWorld = world;
    // a system's world gone to before it was warm: made here, and kept as the others
    const sys = this.system;
    if (sys && sys.bodies.some((_, i) => sys.world(i) === world)) this.layers.set(world, this.scene);
  }

  /** The active body changes to `active` (SystemFlight's onSwitch, after the flight has moved over): its world takes
   *  the old one's place without a cover, a blank frame or a new sky; the stability history and the streaks' last
   *  camera move by `shift` (BodyChange.shift) instead of starting over. The old body is drawn far at once; the new
   *  one's ground starts from its root tiles, built ahead (prepare), and refines as tiles arrive. settled is false
   *  until it has. Frame3.planet must then be world.planet. */
  changeWorld(world: World, active: number, shift: Readonly<Vec3>): void {
    this.useLayer(world);
    this.releaseTiles();
    this.scatter = null; this.rocksFor = '';
    this.worldDrawn = false;
    this.active = active;
    this.carry = this.carry ? add(this.carry, this.carry, shift) : v3(shift.x, shift.y, shift.z);
    this.lastCam.x += shift.x; this.lastCam.y += shift.y; this.lastCam.z += shift.z;
    this.workersOwnLayout = true;
  }

  /** Makes body `i` of the system ready for a change to it, off the main thread: its layout (which the flight and the
   *  tile selection read) adopted by its planet, and its root tiles built. Without it, the change builds the layout
   *  on the main thread (80-190 ms). */
  prepare(i: number): Promise<void> { return this.far.prepare(i); }
  /** Whether body `i` is ready for a change (prepare has nothing left to do). */
  prepared(i: number): boolean { return this.far.ready(i); }
  /** The far layer's counts: root tiles and layouts taken, worker milliseconds, bodies drawn last frame. */
  get farStats(): { roots: number; layouts: number; workerMs: number; drawn: number } { return this.far.stats; }

  // ------------------------------------------------------------------ setup helpers
  /** A layer's program, compiled once and kept; not waited for. */
  private layerProg(vs: string, fs: string): WebGLProgram {
    const key = vs + '\u0000' + fs;
    let p = this.layerProgs.get(key);
    if (!p) { p = this.prog(vs, fs); this.layerProgs.set(key, p); }
    return p;
  }
  /** Compiles and links without waiting: the status is read when the program is first used (locs, checked), so
   *  the driver can compile the programs side by side. */
  /** Starts compiling the sky bake program a system will need (a jump's target), so that its first bake does not wait for it. */
  warmSky(skySeed: number): void { this.skyBakeProg(nebulaSpec(skySeed).typeId, skySpec(skySeed).featureId); }
  private skyBakeProg(type: number, feature: number): WebGLProgram {
    const key = type * 8 + feature;   // one program per nebula type and huge feature (P9): the others' branches are dead code
    let p = this.skyBakes.get(key);
    if (!p) this.skyBakes.set(key, p = this.prog(VS_FULLSCREEN, S.skyBakeFor(type, feature)));
    return p;
  }
  private prog(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const mk = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!, a = mk(gl.VERTEX_SHADER, vs), b = mk(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, a); gl.attachShader(p, b);
    gl.linkProgram(p);
    this.unchecked.set(p, [a, b]);
    this.progs.add(p);
    if (this.sunD[0] || this.sunD[1] || this.sunD[2]) this.sunStale.add(p);
    return p;
  }
  private readonly unchecked = new Map<WebGLProgram, WebGLShader[]>();
  /** Throws with the compiler's message if `p` did not compile or link. */
  private checked(p: WebGLProgram): WebGLProgram {
    const shaders = this.unchecked.get(p);
    if (!shaders) return p;
    this.unchecked.delete(p);
    const gl = this.gl;
    if (gl.getProgramParameter(p, gl.LINK_STATUS)) return p;
    for (const sh of shaders) if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(sh));
    throw new Error('link: ' + gl.getProgramInfoLog(p));
  }
  /** FS_TERRAIN's uBiome: its location asked for the first time a world other than Terran is drawn, and set only when
   *  it changes (a program keeps its uniforms), so a Terran world's calls are as before. The program must be in use. */
  private biomeLoc: WebGLUniformLocation | null | undefined; private biomeNow = 0;
  private setBiome(id: number): void {
    if (id === this.biomeNow) return;
    if (this.biomeLoc === undefined) this.biomeLoc = this.gl.getUniformLocation(this.pTerrain, 'uBiome');
    this.gl.uniform1i(this.biomeLoc, id);
    this.biomeNow = id;
  }
  private locs(p: WebGLProgram, names: string[]): Loc {
    this.checked(p);
    const o: Loc = {};
    for (const n of names) o[n] = this.gl.getUniformLocation(p, n);
    return o;
  }
  private buffer(bytes: number): WebGLBuffer {
    const gl = this.gl, b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
    return b;
  }
  private attr(loc: number, buf: WebGLBuffer, size: number, type: number, stride: number, off: number, div: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, type, false, stride, off); gl.vertexAttribDivisor(loc, div);
  }
  private meshVao(m: Mesh, extra?: () => void): WebGLVertexArrayObject {
    const gl = this.gl, vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    for (const [loc, data] of [[0, m.pos], [1, m.nrm], [2, m.col]] as const) {
      const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      this.attr(loc, b, 3, gl.FLOAT, 0, 0, 0);
    }
    extra?.();
    gl.bindVertexArray(null);
    return vao;
  }
  private tex2d(): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** A colour texture of the frame's format (half float where it can be rendered to). */
  private colorTex(w: number, h: number, linear = false, rgba8 = false, rgb = false): WebGLTexture {
    const gl = this.gl, t = this.tex2d();
    if (this.hdr && rgb) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R11F_G11F_B10F, w, h, 0, gl.RGB, gl.HALF_FLOAT, null);
    else if (this.hdr && !rgba8) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    if (linear) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); }
    return t;
  }
  private target(w: number, h: number, linear = false, rgba8 = false, rgb = false): Target {
    const gl = this.gl, tex = this.colorTex(w, h, linear, rgba8, rgb), fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }
  /** FS_TERRAIN's noise lattice: an R8 3D texture, filled on the graphics chip one layer a draw (FS_NOISE3). */
  private makeNoise(): WebGLTexture {
    const gl = this.gl, n = S.NOISE_N, tex = gl.createTexture()!, fbo = gl.createFramebuffer()!;
    const prog = this.checked(this.prog(VS_FULLSCREEN, S.FS_NOISE3)), uZ = gl.getUniformLocation(prog, 'uZ');
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.R8, n, n, n);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, n, n);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.useProgram(prog); gl.bindVertexArray(this.vaoEmpty);
    for (let z = 0; z < n; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, z);
      gl.uniform1f(uZ, z);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null);
    gl.deleteFramebuffer(fbo); gl.deleteProgram(prog); this.progs.delete(prog); this.sunStale.delete(prog);
    return tex;
  }
  /** Draws one face of the slow sky for star system `seed` into the sky cube map (made on first use): one face a
   *  frame while the planet loads, so that no single frame carries the whole bake (see settled). */
  private bakeSky(seed: number, i: number): boolean {
    const gl = this.gl, n = S.SKY_N, sk = skySpec(seed, this.system ? this.system.star : 0), prog0 = this.skyBakeProg(nebulaSpec(seed).typeId, sk.featureId);
    if (this.parallel && !gl.getProgramParameter(prog0, this.parallel.COMPLETION_STATUS_KHR)) return false;   // P9: still compiling: the face waits, the frame does not
    const prog = this.checked(prog0);
    const cube = (format: number): WebGLTexture => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
      gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, format, n, n);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.skyTex ??= cube(this.hdr ? gl.RGBA16F : gl.RGBA8);
    this.starKTex ??= cube(gl.RGBA8);   // r star clumps, g the sky's grain, b what a nebula's dark cloud lets the stars through
    this.skyFbo ??= gl.createFramebuffer()!;   // kept: the faces are drawn on six frames, which make no objects
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.skyFbo); gl.viewport(0, 0, n, n);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.useProgram(prog); gl.bindVertexArray(this.vaoEmpty);
    if (i === 0) { // a program keeps its uniforms: set once for the six faces
      this.uSkyFace = gl.getUniformLocation(prog, 'uFace');
      setSkyUniforms(gl, prog, seed, sk);
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, this.skyTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, this.starKTex, 0);
    gl.uniform1i(this.uSkyFace, i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
  private free(t: Target | null): void { if (t) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); } }

  /** Rebuilds everything that depends on window size, display scale or cell size. */
  resize(cssW: number, cssH: number, dpr: number): void {
    const gl = this.gl;
    this.cwPx = Math.max(3, Math.round(settings.cellCss * (cssH >= 1300 ? 1.25 : 1) * dpr));
    this.chPx = this.cwPx * 2;
    this.W = Math.max(1, Math.round(cssW * dpr)); this.H = Math.max(1, Math.round(cssH * dpr));
    this.canvas.width = this.W; this.canvas.height = this.H;
    this.cols = Math.max(8, Math.floor(this.W / this.cwPx)); this.rows = Math.max(4, Math.floor(this.H / this.chPx));
    this.ox = Math.floor((this.W - this.cols * this.cwPx) / 2); this.oy = Math.floor((this.H - this.rows * this.chPx) / 2);
    const { cols, rows } = this;

    if (this.worldFbo) {
      gl.deleteFramebuffer(this.worldFbo); gl.deleteTexture(this.worldCol); gl.deleteTexture(this.worldNrm); gl.deleteTexture(this.worldDep);
      gl.deleteRenderbuffer(this.sprDepth); gl.deleteTexture(this.matchA); gl.deleteTexture(this.matchB); gl.deleteFramebuffer(this.matchFbo);
    }
    for (const t of [this.resolveT, this.sprT, this.compose, this.glyphT, this.haloT, ...this.bloom]) this.free(t);
    this.bloom = [];
    if (this.resolveFbo.length) gl.deleteFramebuffer(this.resolveFbo[1]); // [0] is resolveT's own, freed above
    for (const t of this.bandState) gl.deleteTexture(t);
    this.resolveFbo.length = 0; this.bandState.length = 0;
    this.hist = null; // new targets: no band history

    // pass 1: colour + material, normal, log depth (a texture, read by the resolve and the ship pass)
    this.worldCol = this.colorTex(cols * 2, rows * 4); this.worldNrm = this.colorTex(cols * 2, rows * 4, false, true);
    this.worldDep = this.tex2d();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, cols * 2, rows * 4, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
    this.worldFbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, this.worldFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.worldCol, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.worldNrm, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.worldDep, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    this.checkFbo('world');

    this.resolveT = this.target(cols, rows);
    this.resolveFbo.push(this.resolveT.fbo, gl.createFramebuffer()!);
    for (let i = 0; i < 2; i++) {
      this.bandState.push(this.colorTex(cols, rows, false, true));
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.resolveFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.resolveT.tex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.bandState[i], 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      this.checkFbo('resolve');
    }
    this.sprT = this.target(cols * 4, rows * 8);
    this.sprDepth = gl.createRenderbuffer()!; gl.bindRenderbuffer(gl.RENDERBUFFER, this.sprDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, cols * 4, rows * 8);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sprT.fbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.sprDepth);
    this.checkFbo('ship');
    this.swarmLayer?.resize(cols, rows, this.sprT.fbo);
    this.dogLayer?.resize(cols, rows, this.sprT.fbo);

    this.matchA = this.colorTex(cols, rows); this.matchB = this.colorTex(cols, rows);
    this.matchFbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, this.matchFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.matchA, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.matchB, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

    this.compose = this.target(this.W, this.H, true);
    let w = this.W, h = this.H;
    for (let i = 0; i < BLOOM_LEVELS; i++) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); this.bloom.push(this.target(w, h, true, false, true)); } // RGB 11-11-10: half the bytes of RGBA16F
    this.glyphT = this.target(cols, rows, false, true);
    this.haloT = this.target(cols, rows, false, true);
    this.readBuf = new Uint8Array(cols * rows * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.refreshAtlas(true);
    this.placeUi();
  }

  /** The interface's size level: its grid and atlas, now (and again at each resize). */
  setUi(level: UiLevel): void { this.uiLevel = level; if (this.W > 0) this.placeUi(); }
  get ui(): UiLevel { return this.uiLevel; }
  private placeUi(): void {
    const g = uiGrid(this.W, this.H, this.cwPx, this.uiLevel);
    this.uiCols = g.cols; this.uiRows = g.rows; this.uiCwPx = g.cw; this.uiChPx = g.ch; this.uiOx = g.ox; this.uiOy = g.oy;
    const key = g.cw + ':' + settings.weight;
    if (key === this.uiAtlasKey) return;
    const gl = this.gl;
    const atlas = this.atlasCache.get(key) ?? buildAtlas(g.cw, g.ch, settings.weight);
    this.atlasCache.set(key, atlas);
    gl.activeTexture(gl.TEXTURE13);
    this.uiAtlasTex ??= this.tex2d(); gl.bindTexture(gl.TEXTURE_2D, this.uiAtlasTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
    this.uiAtlasKey = key;
  }
  private checkFbo(name: string): void {
    const gl = this.gl, s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (s !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`${name} framebuffer incomplete: 0x${s.toString(16)}`);
  }

  private refreshAtlas(force = false): void {
    const gl = this.gl;
    if (force || this.lastWeight !== settings.weight || this.lastCell !== this.cwPx) {
      const key = this.cwPx + ':' + settings.weight;
      this.atlas = this.atlasCache.get(key) ?? buildAtlas(this.cwPx, this.chPx, settings.weight);
      this.atlasCache.set(key, this.atlas);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.sigTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 4, 8 * 256, 0, gl.RED, gl.UNSIGNED_BYTE, this.atlas.sig);
      this.lastWeight = settings.weight; this.lastCell = this.cwPx; this.lastRamp = -1;
    }
    if (this.lastRamp !== settings.ramp) {
      buildRampLut(settings.ramp, this.atlas.density, this.rampLut);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.rampTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 1, 0, gl.RED, gl.UNSIGNED_BYTE, this.rampLut);
      this.lastRamp = settings.ramp;
    }
  }

  // ------------------------------------------------------------------ tiles
  private startWorkers(): void {
    for (const w of this.workers) w.terminate();
    this.workers = []; this.inFlight.length = 0; this.layoutSent.length = 0;
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<TileReply>) => { this.inFlight[i]--; this.arrived.push(e.data); };
      w.onerror = e => { console.error('tile worker', e.message); terrainFailed(this.canvas); };
      this.workers.push(w); this.inFlight.push(0); this.layoutSent.push(false);
    }
  }

  /** Empties the tile cache, drops what is being built (the workers start over) and forgets the planet. */
  private releaseTiles(): void {
    for (const t of this.cache.values()) this.freeSlots.push(t.slot);
    this.cache.clear(); this.pendingKeys.clear(); this.pendingIds.clear(); this.arrived.length = 0; this.queue = [];
    if (!this.sync && this.planet) this.startWorkers();
    this.planet = null; this.planetSeen = null; this.planetKey = '';
    this.wanted = []; this.wantedKeys = []; this.keep.clear(); this.drawList = []; this.dirty = true;
    this.lastSelect.x = Infinity; this.stats.pending = 0;
  }

  /** Starts over for another planet: empties the cache and builds the six roots here and now. */
  private setPlanet(p: Planet): void {
    this.releaseTiles();
    this.planet = p;
    const roots = this.far.rootsOf(p);   // built ahead for a body of the system: nothing to build here
    for (let face = 0; face < 6; face++) {
      const id = { face, depth: 0, ix: 0, iy: 0 };
      this.insert(roots ? roots[face] : this.buildHere(id), id);
    }
  }

  private buildHere(id: TileId): TileMesh {
    const t0 = performance.now();
    const m = buildTile(this.planet!, id);
    this.noteBuild(performance.now() - t0);
    this.stats.syncBuilt++;
    return m;
  }
  private noteBuild(ms: number): void {
    this.buildN++; this.buildSum += ms;
    this.stats.buildMsMean = this.buildSum / this.buildN;
    this.stats.buildMsMax = Math.max(this.stats.buildMsMax, ms);
  }

  /** Puts a mesh into a GPU slot, evicting the least recently used unprotected tile if the cache is full. */
  private insert(m: TileMesh, id: TileId): void {
    const gl = this.gl;
    if (this.cache.has(m.key)) return;
    if (this.freeSlots.length === 0) {
      const entries = [...this.cache.values()];
      for (const k of evictKeys(entries, this.keep, MAX_TILES - 1)) {
        const t = this.cache.get(k)!; this.cache.delete(k); this.freeSlots.push(t.slot);
      }
      if (this.freeSlots.length === 0) return; // everything cached is in use: drop it, it will be asked for again
    }
    const slot = this.freeSlots.pop()!;
    let r2 = 0;
    for (let i = 0; i < m.pos.length; i += 3) r2 = Math.max(r2, m.pos[i] ** 2 + m.pos[i + 1] ** 2 + m.pos[i + 2] ** 2);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tilePos); gl.bufferSubData(gl.ARRAY_BUFFER, slot * VERTS * 12, m.pos);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tileNrm); gl.bufferSubData(gl.ARRAY_BUFFER, slot * VERTS * 12, m.nrm);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tileMat); gl.bufferSubData(gl.ARRAY_BUFFER, slot * VERTS, m.mat);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tileMorph); gl.bufferSubData(gl.ARRAY_BUFFER, slot * VERTS * 4, m.morph);
    const p = this.planet!, terrain = !p.kind;
    this.cache.set(m.key, {
      id, key: m.key, slot, center: v3(m.center.x, m.center.y, m.center.z), radius: Math.sqrt(r2),
      spacing: p.radius * Math.PI / 2 / 2 ** id.depth / TILE_N, last: this.frameNo,
      morph: terrain ? morphRange(p, id.depth) : NO_MORPH,
      sunFade: terrain && id.depth > 0 && sunLevel(p, id.depth) >= 0 && sunLevel(p, id.depth - 1) < 0,
    });
    this.dirty = true;
  }

  private tileDist = (t: TileId): number => {
    const n = 2 ** t.depth, p = this.planet!;
    faceDir(this.tmp, t.face, -1 + 2 * (t.ix + 0.5) / n, -1 + 2 * (t.iy + 0.5) / n);
    add(this.tmp, p.center, scale(this.tmp, this.tmp, p.radius));
    return len(sub(this.tmp, this.tmp, this.camPos));
  };
  private camPos = v3();

  private updateTiles(f: Frame3): void {
    const p = f.planet;
    if (p !== this.planetSeen) { // another planet object: start over only if it describes another planet
      this.planetSeen = p;
      const key = [p.seed, p.radius, p.atmo, p.relief, p.center.x, p.center.y, p.center.z, JSON.stringify(SCALE)].join('|');
      if (key !== this.planetKey) { this.setPlanet(p); this.planetKey = key; }
      this.planet = p; this.planetSeen = p;
    }
    this.camPos.x = f.camPos.x; this.camPos.y = f.camPos.y; this.camPos.z = f.camPos.z;

    // wanted set, again only once the camera has moved a little
    const alt = Math.max(1, len(sub(this.tmp, f.camPos, p.center)) - p.radius);
    if (len(sub(this.tmp, f.camPos, this.lastSelect)) > Math.max(1, alt * 0.01)) {
      this.lastSelect.x = f.camPos.x; this.lastSelect.y = f.camPos.y; this.lastSelect.z = f.camPos.z;
      const wanted = selectTiles(p, f.camPos);
      const keys = wanted.map(tileKey);
      if (keys.length !== this.wantedKeys.length || keys.some((k, i) => k !== this.wantedKeys[i])) {
        this.wanted = wanted; this.wantedKeys = keys; this.dirty = true;
        this.keep.clear();
        for (const t of wanted) {
          for (let up = 0; up <= t.depth; up++) {
            const k = tileKey({ face: t.face, depth: t.depth - up, ix: t.ix >> up, iy: t.iy >> up });
            if (this.keep.has(k)) break;
            this.keep.add(k);
          }
        }
        for (const k of this.keep) { const t = this.cache.get(k); if (t) t.last = this.frameNo; }
      }
    }

    const has = this.has;
    if (this.sync) {
      if (this.dirty) for (const id of requestOrder(this.wanted, has, never, this.tileDist, MAX_TILES)) this.insert(this.buildHere(id), id);
    } else {
      for (let n = 0; n < UPLOADS_PER_FRAME && this.arrived.length > 0; n++) {
        const m = this.arrived.shift()!;
        const k = m.key;
        if (!this.pendingKeys.delete(k)) continue; // stale: asked for another planet
        this.noteBuild(m.buildMs);
        this.stats.workerBuilt++;
        add(m.center, m.center, p.center);
        const id = this.pendingIds.get(k)!; this.pendingIds.delete(k);
        this.insert(m, id);
      }
      const capacity = this.workers.length * 4; // enough that no worker waits for the next frame
      let busy = 0;
      for (const n of this.inFlight) busy += n;
      if (busy < capacity) {
        if (this.queueDirty) this.queue = requestOrder(this.wanted, has, this.isPending, this.tileDist, MAX_TILES);
        this.queueDirty = false;
        while (busy < capacity && this.queue.length > 0) {
          const id = this.queue.shift()!, k = tileKey(id);
          if (this.cache.has(k) || this.pendingKeys.has(k)) continue;
          // by region (the depth-3 ancestor), so each worker fills its own part of the sun lattice once; the least
          // loaded one when the region's is two or more requests ahead of it
          let least = 0;
          for (let i = 1; i < this.workers.length; i++) if (this.inFlight[i] < this.inFlight[least]) least = i;
          const up = Math.max(0, id.depth - 3), region = ((id.face * 8 + (id.ix >> up)) * 8 + (id.iy >> up)) * 2654435761 >>> 0;
          let w = region % this.workers.length;
          if (this.inFlight[w] >= this.inFlight[least] + 2) w = least;
          const msg: TileRequest = { seed: p.seed, radius2d: p.radius / SCALE.radiusK, scale: { ...SCALE }, id };
          if (p.biome) msg.biome = p.biome;
          if (p.sun) msg.sun = p.sun;
          // the page's layout goes with each worker's first request, so no worker builds its own
          if (!this.layoutSent[w]) { if (!this.workersOwnLayout) msg.layout = sharedLayout(p); this.layoutSent[w] = true; }
          this.workers[w].postMessage(msg);
          this.inFlight[w]++; busy++;
          this.pendingKeys.add(k); this.pendingIds.set(k, id);
        }
      }
    }

    if (this.dirty) {
      this.queueDirty = true;
      this.drawList = resolveDrawList(this.wanted, has, finestDepth(p)).map(t => this.cache.get(tileKey(t))!);
      this.listVersion++;
      this.dirty = false;
    }
    let missing = 0;
    for (const k of this.wantedKeys) if (!this.cache.has(k)) missing++;
    this.stats.pending = this.sync ? 0 : Math.max(missing, this.pendingKeys.size + this.arrived.length);
  }
  private readonly pendingIds = new Map<number, TileId>();
  private planetSeen: Planet | null = null;
  private readonly has = (k: number): boolean => this.cache.has(k);
  private readonly isPending = (k: number): boolean => this.pendingKeys.has(k);

  /** True once every wanted tile is drawn at its own detail and nothing is being built. */
  get settled(): boolean {
    const scene = this.scene;
    if (!this.worldDrawn) return false;
    if (this.skyFace < 6) return false;   // the sky is still being drawn
    if (scene && !scene.settled) return false;
    if (scene && !scene.planetTiles) return true;
    return this.wantedKeys.length > 0 && this.stats.pending === 0 && this.wantedKeys.every(k => this.cache.has(k));
  }

  /** Boulders and trees near the camera (scatter.ts), with the rock program already in use; returns triangles. */
  private drawScenery(f: Frame3, p: Planet, tanY: number, aspect: number, cellK: number): number {
    const gl = this.gl;
    if (!this.scatter || this.scatter.planet !== p) this.scatter = new GroundScatter(p);
    this.scatter.update(f.camPos, len(this.planetRel) - p.radius - p.relief);
    this.sceneryCount.fill(0);
    const d = this.sceneryData;
    for (const r of this.scatter.items) {
      if (this.sceneryCount[r.kind] >= SCENERY_MAX) continue;
      sub(this.rel, r.pos, f.camPos);
      // only while at least about a cell wide: smaller ones would come and go between frames
      if ((r.kind === TREE ? 0.68 : 1.4) * r.size < SCENERY_MIN_CELLS * len(this.rel) * cellK) continue;
      if (!inView(qRotate(this.view, this.invQ, this.rel), r.size * 1.2, tanY, aspect, NEAR)) continue;
      const o = (r.kind * SCENERY_MAX + this.sceneryCount[r.kind]++) * 8;
      d[o] = this.rel.x; d[o + 1] = this.rel.y; d[o + 2] = this.rel.z; d[o + 3] = r.size;
      d[o + 4] = r.q.x; d[o + 5] = r.q.y; d[o + 6] = r.q.z; d[o + 7] = r.q.w;
    }
    let tris = 0, any = false;
    for (let k = 0; k <= TREE; k++) any ||= this.sceneryCount[k] > 0;
    if (!any) return 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sceneryInst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
    for (let k = 0; k <= TREE; k++) {
      if (this.sceneryCount[k] === 0) continue;
      gl.bindVertexArray(this.sceneryVao[k]);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, this.sceneryVerts[k], this.sceneryCount[k]);
      tris += this.sceneryVerts[k] / 3 * this.sceneryCount[k];
    }
    return tris;
  }

  // ------------------------------------------------------------------ rocks
  private placeRocks(p: Planet): void {
    const d0 = this.rocksDir;
    if (this.rocksFor === this.planetKey && d0.x === this.rockDir.x && d0.y === this.rockDir.y && d0.z === this.rockDir.z) return;
    this.rocksFor = this.planetKey; d0.x = this.rockDir.x; d0.y = this.rockDir.y; d0.z = this.rockDir.z;
    const r = rand(p.seed * 7919 + 17), dir = scale(v3(), this.rockDir, 1 / len(this.rockDir));
    const [t, b] = tangents(dir);
    this.rocks = [];
    for (let i = 0; i < ROCKS; i++) {
      const alt = 400 * (25000 / 400) ** r();
      const spread = 300 + alt * 0.6, a = r() * Math.PI * 2, d = spread * Math.sqrt(r());
      const pos = add(v3(), p.center, scale(v3(), dir, p.radius + p.relief + alt));
      pos.x += (t.x * Math.cos(a) + b.x * Math.sin(a)) * d;
      pos.y += (t.y * Math.cos(a) + b.y * Math.sin(a)) * d;
      pos.z += (t.z * Math.cos(a) + b.z * Math.sin(a)) * d;
      const qx = r() - 0.5, qy = r() - 0.5, qz = r() - 0.5, qw = r() - 0.5, ql = Math.hypot(qx, qy, qz, qw) || 1;
      this.rocks.push({
        pos, size: (3 + alt * 0.0015) * (0.5 + r()), kind: i % ROCK_KINDS,
        q: { x: qx / ql, y: qy / ql, z: qz / ql, w: qw / ql },
      });
    }
  }

  // ------------------------------------------------------------------ frame
  render(f: Frame3): void {
    const gl = this.gl, st = settings, p = f.planet;
    if (f.swarm && !this.swarmLayer) throw new Error('this renderer was made without room for a swarm');
    const sw = f.swarm ? this.swarmLayer : null;
    this.shown = sw;
    const dog = f.dog ?? null, dl = this.dogLayer;
    { const q = this.plShadow, pr = f.planet.radius; q[0] = f.planet.center.x - f.camPos.x; q[1] = f.planet.center.y - f.camPos.y; q[2] = f.planet.center.z - f.camPos.z; q[3] = f.planet.kind === 'gas' ? 0 : pr; }   // P8: eclipse: not a gas giant (its cloud tops are no solid shadow)
    { // P8: the frame's effect lights, camera-relative, shared by the hull passes and the terrain
      const sp = f.ship, fl = sp?.flare;
      if (sp && fl && fl.level > 0.05) { sub(this.rel, sp.pos, f.camPos); qRotate(this.axZ, sp.q, v3z); }
      this.fx.gather(dog ? null : f.fx ?? null, f.camPos.x, f.camPos.y, f.camPos.z, sp && fl ? fl.level : 0, this.rel.x + this.axZ.x * 6, this.rel.y + this.axZ.y * 6, this.rel.z + this.axZ.z * 6);
    }
    if (dog && !this.pShipDog) throw new Error('this renderer was made without room for the dogfight');
    if (f.overlay && !dl) throw new Error('this renderer was made without room for cells');
    this.frameNo++;
    if (this.sunStale.size) this.giveSun();
    this.timerBegin();
    this.refreshAtlas();
    const scene = this.scene;
    if (!scene || scene.planetTiles) this.updateTiles(f);
    if (!scene && !dog) this.placeRocks(p); // the default planet's floating rocks

    const { cols, rows } = this;
    const aspect = cols / (rows * 2), tanY = Math.tan(FOV_Y / 2);
    viewProj(this.vp, f.camQ, FOV_Y, aspect);
    const fc = FC, cellK = 2 * tanY / rows;
    this.invQ.x = -f.camQ.x; this.invQ.y = -f.camQ.y; this.invQ.z = -f.camQ.z; this.invQ.w = f.camQ.w;
    sub(this.planetRel, p.center, f.camPos);
    if (sw) {
      const v = this.swarmView;
      v.camPos = f.camPos; v.camQ = f.camQ; v.cols = cols; v.rows = rows; v.tanY = tanY; v.planet = p;
      sw.prepare(f.swarm!, v, f.ship);
    }

    // ---- pass 1: world at 2x4 samples per cell
    this.mark(0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.worldFbo); gl.viewport(0, 0, cols * 2, rows * 4);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.COLOR, 1, ZERO4); gl.clearBufferfv(gl.DEPTH, 0, ONE1);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.disable(gl.BLEND);

    // a planet with terrain, in any world, with or without a dogfight (the gas giant has no tiles)
    const terrain = !p.kind && (!scene || scene.planetTiles);
    let u = this.uTerrain;
    if (terrain) {
      gl.useProgram(this.pTerrain);
      gl.uniformMatrix4fv(u.uVP, false, this.vp);
      gl.uniform3f(u.uPlanet, this.planetRel.x, this.planetRel.y, this.planetRel.z);
      gl.uniform1f(u.uR, p.radius); gl.uniform1f(u.uFC, fc); gl.uniform1f(u.uCellK, cellK); gl.uniform1f(u.uRelief, p.relief);
      this.setBiome(BIOME_ID[p.biome ?? 'terran']);
      this.terrainLight(this.planetRel.x, this.planetRel.y, this.planetRel.z, !!p.dark);
      gl.uniform1f(u.uGain, reliefGain(len(this.planetRel) - p.radius));
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_3D, this.noiseTex); gl.uniform1i(u.uNoise, 10);
      // the ship's shadow on the ground (FS_TERRAIN): where it is and which way its wings and nose point
      if (f.ship) {
        sub(this.rel, f.ship.pos, f.camPos);
        qRotate(this.axX, f.ship.q, v3x); qRotate(this.axZ, f.ship.q, v3z);
        gl.uniform4f(u.uShipS, this.rel.x, this.rel.y, this.rel.z, 1);
        gl.uniform3f(u.uShipR, this.axX.x, this.axX.y, this.axX.z); gl.uniform3f(u.uShipF, this.axZ.x, this.axZ.y, this.axZ.z);
        // the engines' glow on the ground, by the flame's level (boost brighter): centred a little ahead of the ship,
        // so that from the chase view it shows round the ship and not only under it
        const fl = f.ship.flare, k = fl ? fl.level * (fl.boost ? -ENGINE_LIGHT * 1.15 : ENGINE_LIGHT) : 0;
        gl.uniform4f(u.uEngine, this.rel.x - this.axZ.x * ENGINE_AHEAD, this.rel.y - this.axZ.y * ENGINE_AHEAD, this.rel.z - this.axZ.z * ENGINE_AHEAD, k);
      } else { gl.uniform4f(u.uShipS, 0, 0, 0, 0); gl.uniform4f(u.uEngine, 0, 0, 0, 0); }
      gl.uniform4fv(u.uGxP, this.fx.pos, 0, FX_GROUND * 4); gl.uniform3fv(u.uGxC, this.fx.col, 0, FX_GROUND * 3);
      gl.uniform1f(u.uTime, f.time); gl.uniform1f(u.uAurora, AURORA);
    }
    let tiles = 0;
    if (terrain) for (let rep = 0; rep < this.repeat; rep++)
    for (const t of this.drawList) {
      t.last = this.frameNo;
      sub(this.rel, t.center, f.camPos);
      if (beyondHorizon(this.rel, t.radius, this.planetRel, p.radius)) continue;
      if (!inView(qRotate(this.view, this.invQ, this.rel), t.radius, tanY, aspect, NEAR)) continue;
      gl.uniform3f(u.uOff, this.rel.x, this.rel.y, this.rel.z);
      gl.uniform1f(u.uSpacing, t.spacing);
      gl.uniform2f(u.uMorphR, t.morph[0], t.morph[1]); gl.uniform1f(u.uSunFade, t.sunFade ? 1 : 0);
      gl.bindVertexArray(this.tileVao[t.slot]);
      gl.drawElements(gl.TRIANGLES, this.nIdx, gl.UNSIGNED_SHORT, 0);
      tiles++;
    }
    let tris = tiles * this.nIdx / 3;

    const rocks = !scene || !!dog;
    if (rocks) {
      // rocks (the dogfight's, or the default planet's field): cull on the processor, then one instanced draw per shape
      this.rockCount.fill(0);
      if (dog) this.fillDogRocks(dog, f.camPos, tanY, aspect, p);
      else for (const r of this.rocks) {
        sub(this.rel, r.pos, f.camPos);
        const br = r.size * 1.6;
        if (beyondHorizon(this.rel, br, this.planetRel, p.radius)) continue;
        if (!inView(qRotate(this.view, this.invQ, this.rel), br, tanY, aspect, NEAR)) continue;
        const o = (r.kind * ROCKS + this.rockCount[r.kind]++) * 8, d = this.rockData;
        d[o] = this.rel.x; d[o + 1] = this.rel.y; d[o + 2] = this.rel.z; d[o + 3] = r.size;
        d[o + 4] = r.q.x; d[o + 5] = r.q.y; d[o + 6] = r.q.z; d[o + 7] = r.q.w;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.rockInst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.rockData);
    }
    if (rocks || terrain) { // the rock program draws the rocks and the ground's scenery
      gl.useProgram(this.pRockT); u = this.uRockT;
      gl.uniformMatrix4fv(u.uVP, false, this.vp); gl.uniform1f(u.uFC, fc); gl.uniform1f(u.uCellK, cellK);
      gl.uniform1f(u.uSpacing, 1.5); gl.uniform1f(u.uR, p.radius); gl.uniform1f(u.uRelief, p.relief);
    }
    if (rocks) {
      for (let k = 0; k < ROCK_KINDS; k++) {
        if (this.rockCount[k] === 0) continue;
        gl.bindVertexArray(this.rockVao[k]);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, this.rockVerts[k], this.rockCount[k]);
        tris += this.rockVerts[k] / 3 * this.rockCount[k];
      }
    }
    if (terrain) tris += this.drawScenery(f, p, tanY, aspect, cellK);
    if (scene) {
      tris += scene.draw(this.sceneFrame(f, tanY, aspect, fc, cellK));
      this.stats.pending = (scene.planetTiles ? this.stats.pending : 0) + scene.pending;
    }
    if (this.system) {   // the other bodies of the system
      this.sceneFrame(f, tanY, aspect, fc, cellK);
      const ff = this.farFrame;
      ff.vp = this.vp; ff.camPos = f.camPos; ff.camQ = f.camQ; ff.time = f.time; ff.fc = fc; ff.cellK = cellK;
      tris += this.far.draw(ff, this.farRel, this.active, this.farTerrain);
    }

    // ---- pass 2: resolve, one pixel per cell
    this.mark(1);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    const hold = this.stepHistory(f);
    this.bandNow = 1 - this.bandNow;
    const skySeed = this.system ? this.system.skySeed : p.seed;   // a system's sky is the same from all its bodies
    if (this.skySeed !== skySeed) { this.skySeed = skySeed; this.skyFace = 0; palOfSeed(skySeed, this.palTo); }
    if (this.skyFace < 6 && this.bakeSky(skySeed, this.skyFace)) this.skyFace++;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.resolveFbo[this.bandNow]); gl.viewport(0, 0, cols, rows);
    // one resolve for every world: each draws its air and ring wherever the body is (bodyLook.ts)
    gl.useProgram(this.pResolveT);
    gl.bindVertexArray(this.vaoEmpty);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.worldCol);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.worldDep);
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, this.bandState[1 - this.bandNow]);
    u = this.uResolveT;
    gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, this.worldNrm);
    gl.uniform1i(u.uNrm, 9); gl.uniform1f(u.uFogK, TERRAIN_FOG);
    this.effectUniforms(u, f, p, tanY, aspect, cellK, !!dog);
    this.airUniforms(u, f, p);
    gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.skyTex);
    gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.starKTex);
    gl.uniform1i(u.uCol, 3); gl.uniform1i(u.uDep, 6); gl.uniform1i(u.uPrev, 8); gl.uniform1i(u.uSky, 11); gl.uniform1i(u.uStarK, 12);
    gl.uniform1f(u.uDither, f.stab === 0 ? DITHER : 0); // terrain has no screen dither, so its plain and dithered modes keep a small hold (a quarter of the held mode's):
    // five bands, six materials and the mottle would otherwise flip freely in low flight
    gl.uniform1f(u.uHold, !hold ? 0 : f.stab === 2 ? HOLD : terrain ? HOLD * PLAIN_HOLD_K : 0);
    gl.uniform2i(u.uCells, cols, rows);
    qRotate(this.axX, f.camQ, v3x); qRotate(this.axY, f.camQ, v3y); qRotate(this.axZ, f.camQ, v3z);
    this.rot[0] = this.axX.x; this.rot[1] = this.axX.y; this.rot[2] = this.axX.z;
    this.rot[3] = this.axY.x; this.rot[4] = this.axY.y; this.rot[5] = this.axY.z;
    this.rot[6] = this.axZ.x; this.rot[7] = this.axZ.y; this.rot[8] = this.axZ.z;
    gl.uniformMatrix3fv(u.uCamRot, false, this.rot);
    gl.uniform2f(u.uTan, tanY * aspect, tanY);
    gl.uniform3f(u.uEye, -this.planetRel.x, -this.planetRel.y, -this.planetRel.z);
    gl.uniform1f(u.uR, p.radius); gl.uniform1f(u.uAtmo, p.atmo); gl.uniform1f(u.uTime, f.time);
    gl.uniform1f(u.uSunK, st.sun); gl.uniform1fv(u.uG, this.G); gl.uniform1f(u.uFC, fc); gl.uniform1i(u.uDebug, this.debug);
    gl.uniform1f(u.uFight, dog ? 1 : 0);
    gl.uniform3fv(u.uTint, this.tint);
    for (let rep = 0; rep < this.repeat; rep++) gl.drawArrays(gl.TRIANGLES, 0, 3);

    // ---- pass 3: ships at 4x8 samples per cell, behind-world fragments dropped; then glyph matching
    const raiders = dog ? dl!.prepareShips(dog, f.camPos) : 0;
    if (raiders > 0) { // as the swarm's: first, into the cleared target
      this.mark(PASS_SWARM_SHIPS);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sprT!.fbo); gl.viewport(0, 0, cols * 4, rows * 8);
      gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.DEPTH, 0, ONE1);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
      const dens = atmoDensity(p, f.camPos);
      tris += dl!.drawShips(raiders, this.vp, fc, this.worldDep!, 0.05 + 0.25 * dens, 0.06 + 0.4 * dens, 0.09 + 0.7 * dens);
    }
    if (sw) { // the others first: the player's ship and the matching then share the target
      this.mark(PASS_SWARM_SHIPS);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sprT!.fbo); gl.viewport(0, 0, cols * 4, rows * 8);
      gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.DEPTH, 0, ONE1);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
      const dens = atmoDensity(p, f.camPos);
      tris += sw.drawShips(this.layerFrame(), 0.05 + 0.25 * dens, 0.06 + 0.4 * dens, 0.09 + 0.7 * dens);
    }
    this.mark(2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.matchFbo); gl.viewport(0, 0, cols, rows);
    const props = this.propLayer && f.props && f.props.n > 0 ? f.props : null;
    if (f.ship || sw || raiders > 0 || props) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sprT!.fbo); gl.viewport(0, 0, cols * 4, rows * 8);
      if (!sw && raiders === 0) { gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.DEPTH, 0, ONE1); }
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
      if (props) { // the station and the ambient ships, as the raiders
        const dens = atmoDensity(p, f.camPos);
        tris += this.propLayer!.draw(props, f.camPos, this.vp, fc, this.worldDep!, 0.05 + 0.25 * dens, 0.06 + 0.4 * dens, 0.09 + 0.7 * dens, this.fx, f.time, this.plShadow);
      }
      if (f.ship) {
        if (dog) { gl.useProgram(this.pShipDog); u = this.uShipDog; } else { gl.useProgram(this.pShip); u = this.uShip; }
        const q = f.ship.q;
        qRotate(this.axX, q, v3x); qRotate(this.axY, q, v3y); qRotate(this.axZ, q, v3z);
        const m = this.shipRot;
        m[0] = this.axX.x; m[1] = this.axX.y; m[2] = this.axX.z; m[3] = this.axY.x; m[4] = this.axY.y; m[5] = this.axY.z;
        m[6] = this.axZ.x; m[7] = this.axZ.y; m[8] = this.axZ.z;
        sub(this.rel, f.ship.pos, f.camPos);
        gl.uniformMatrix4fv(u.uVP, false, this.vp); gl.uniformMatrix3fv(u.uRot, false, m);
        gl.uniform3f(u.uOff, this.rel.x, this.rel.y, this.rel.z); gl.uniform1f(u.uFC, fc); gl.uniform1i(u.uDep, 6);
        const dens = atmoDensity(p, f.camPos);
        const pk = 0.16 * (1 - dens);   // P11: in space the fill light is the system's palette (as the grade's and the sky's), in air the sky's blue
        gl.uniform3f(u.uSky, 0.05 + 0.25 * dens + pk * this.palNow[0], 0.06 + 0.4 * dens + pk * this.palNow[1], 0.09 + 0.7 * dens + pk * this.palNow[2]);
        if (!dog) { gl.uniform4fv(u.uPl, this.plShadow); gl.uniform4fv(u.uFxP, this.fx.pos); gl.uniform3fv(u.uFxC, this.fx.col); }
        if (dog) {
          const g = dog.gunLight, k = g[3] > 0 ? Math.min(1, g[3]) : 0;
          gl.uniform4f(u.uGun, this.rel.x + g[0], this.rel.y + g[1], this.rel.z + g[2], k);
        }
        const hull = this.hulls[f.ship.hull ?? 0] ?? this.hulls[0];
        gl.bindVertexArray(hull.vao);
        gl.drawArrays(gl.TRIANGLES, 0, hull.verts);
        tris += hull.verts / 3;
        const flare = f.ship.flare;
        if (flare) { // the same frame, moved back to the engine exits and stretched to the flare's length
          const long = flare.level * FLARE_REACH * flameFlicker(f.time, flare.level), kind = flare.boost ? 1 : 0, swish = f.ship.swish;
          if (swish) {
            bendFlame(hull.flameBent, hull.flameBase[kind], swish, flare.level);
            gl.bindBuffer(gl.ARRAY_BUFFER, hull.flameBuf[kind]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, hull.flameBent);
          }
          m[6] *= long; m[7] *= long; m[8] *= long;
          gl.uniformMatrix3fv(u.uRot, false, m);
          gl.uniform3f(u.uOff, this.rel.x + this.axZ.x * hull.back, this.rel.y + this.axZ.y * hull.back,
            this.rel.z + this.axZ.z * hull.back);
          gl.bindVertexArray(hull.flameVao[kind]);
          gl.drawArrays(gl.TRIANGLES, 0, hull.flameVerts);
          tris += hull.flameVerts / 3;
        }
      }
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.matchFbo); gl.viewport(0, 0, cols, rows);
      gl.useProgram(this.pMatch); gl.bindVertexArray(this.vaoEmpty);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.sprT!.tex);
      gl.uniform1i(this.uMatch.uSpr, 6); gl.uniform1i(this.uMatch.uSig, 7);
      gl.uniform1iv(this.uMatch.uCand, MATCH_IDX); gl.uniform1i(this.uMatch.uNC, MATCH_N); gl.uniform1iv(this.uMatch.uFill, this.fill);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.COLOR, 1, ZERO4);
    }

    // ---- FS_ASCII: quiet zones off, dither off; the ship's halo first, once per cell
    this.mark(3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.haloT!.fbo); gl.viewport(0, 0, cols, rows);
    gl.useProgram(this.pHalo); gl.bindVertexArray(this.vaoEmpty);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.matchA);
    gl.uniform1i(this.uHalo.uMA, 4); gl.uniform2i(this.uHalo.uCells, cols, rows);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.compose!.fbo); gl.viewport(0, 0, this.W, this.H);
    gl.useProgram(this.pAscii); gl.bindVertexArray(this.vaoEmpty);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.resolveT!.tex);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.matchA);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.matchB);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.haloT!.tex);
    const a = this.uAscii;
    gl.uniform1i(a.uScene, 0); gl.uniform1i(a.uAtlas, 1); gl.uniform1i(a.uRamp, 2); gl.uniform1i(a.uMA, 4); gl.uniform1i(a.uMB, 5);
    gl.uniform2i(a.uCells, cols, rows); gl.uniform2i(a.uOrigin, this.ox, this.oy); gl.uniform2i(a.uCellPx, this.cwPx, this.chPx);
    gl.uniform1f(a.uExposure, st.exposure); gl.uniform1f(a.uDither, 0); gl.uniform1f(a.uBgK, st.bgK);
    gl.uniform1f(a.uFgBase, st.fgBase); gl.uniform1f(a.uFgGain, st.fgGain); gl.uniform1f(a.uTime, f.time);
    gl.uniform3f(a.uReveal, -1, 4, 0); gl.uniform1i(a.uLayers, 0); gl.uniform2i(a.uWorldCell, 0, 0);
    gl.uniform4fv(a.uQZ, QZ_NONE); gl.uniform1i(a.uQN, 0); gl.uniform1i(a.uHalo, 3); gl.uniform1iv(a.uHG, HULL_G);
    const bgX = S.BG_TERRAIN;   // every world: one resolve, one backdrop (a change of body keeps it)
    gl.uniform1f(a.uBgX, bgX); gl.uniform1f(a.uOver, dog ? DOG_OVER : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (sw) { // markers, bolts and particles over the characters, so that bloom takes them too
      this.mark(PASS_SWARM_CHARS);
      sw.drawPicture(this.layerFrame(), this.W, this.H, this.ox, this.oy, this.cwPx, this.chPx, this.resolveT!.tex, st.bgK);
      gl.bindVertexArray(this.vaoEmpty);
    }
    this.cellsShown = !!f.overlay;
    if (f.overlay) { // the cell canvas, likewise
      this.mark(PASS_SWARM_CHARS);
      dl!.uploadCells(f.overlay);
      // the cells' backdrop as the world's explicit cells have it (FS_DOG_GLYPH's 0.65 is BG_EXPLICIT): no darker box
      // round a dust mote over the terrain's day sky
      dl!.drawPicture(this.worldDep!, fc, this.W, this.H, this.ox, this.oy, this.cwPx, this.chPx, this.resolveT!.tex, st.bgK * bgX / S.BG_EXPLICIT);
      gl.bindVertexArray(this.vaoEmpty);
    }
    if (f.ui) { // the interface, over all of it: its own grid and atlas, never hidden by the world
      this.mark(PASS_SWARM_CHARS);
      dl!.uploadUi(f.ui);
      dl!.drawUi(this.W, this.H, this.uiOx, this.uiOy, this.uiCwPx, this.uiChPx, this.ox, this.oy, this.cwPx, this.chPx, cols, rows,
        this.worldDep!, fc, this.resolveT!.tex, st.bgK * bgX / S.BG_EXPLICIT, this.uiAtlasTex!);
      gl.bindVertexArray(this.vaoEmpty);
    }

    // ---- bloom (as the 2D renderer)
    this.mark(4);
    const bloomOn = st.bloom > 0.001, lv = Math.max(2, Math.min(BLOOM_LEVELS, st.bloomLevels | 0));
    if (bloomOn) {
      gl.useProgram(this.pDown);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.uDown.uSrc, 0); gl.uniform1f(this.uDown.uThr, st.bloomThr); gl.uniform1f(this.uDown.uKnee, 0.5);
      let src: Target = this.compose!;
      for (let i = 0; i < lv; i++) {
        const dst = this.bloom[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo); gl.viewport(0, 0, dst.w, dst.h);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform2f(this.uDown.uTexel, 1 / src.w, 1 / src.h); gl.uniform1f(this.uDown.uPre, i === 0 ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        src = dst;
      }
      gl.useProgram(this.pUp); gl.uniform1i(this.uUp.uSrc, 0); gl.uniform1f(this.uUp.uGain, 1.0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = lv - 1; i > 0; i--) {
        const s = this.bloom[i], d = this.bloom[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h);
        gl.bindTexture(gl.TEXTURE_2D, s.tex);
        gl.uniform2f(this.uUp.uTexel, 1 / s.w, 1 / s.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.BLEND);
    }

    // ---- composite to the screen
    this.mark(5);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.W, this.H);
    gl.useProgram(dog ? this.pCompDog : this.pComp);
    const c = dog ? this.uCompDog : this.uComp;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.compose!.tex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.bloom[0].tex);
    gl.uniform1i(c.uScene, 0); gl.uniform1i(c.uBloom, 3);
    gl.uniform2f(c.uCanvas, this.W, this.H); gl.uniform1f(c.uTime, f.time);
    gl.uniform1f(c.uBloomK, bloomOn ? st.bloom * 0.55 : 0); gl.uniform1f(c.uChroma, st.chroma * CHROMA_K); gl.uniform1f(c.uCurve, st.curve);
    gl.uniform1f(c.uScan, st.scan); gl.uniform1f(c.uVig, st.vig); gl.uniform1f(c.uFlash, 0); gl.uniform1f(c.uHit, 0);
    gl.uniform1f(c.uGrain, st.grain); gl.uniform4fv(c.uWarp, WARP_NONE);
    easeGrade(this.gradeNow, this.gradeTo, 0.04); gl.uniform3f(c.uGrade, this.gradeNow[0], this.gradeNow[1], this.gradeNow[2]);
    easeGrade(this.palNow, this.palTo, 0.04); gl.uniform3f(c.uPal, this.palNow[0], this.palNow[1], this.palNow[2]);
    if (dog) {
      const h = dog.hit, col = h.shield ? HIT_SHIELD : HIT_HULL, a = Number.isFinite(h.amount) ? Math.max(0, Math.min(1, h.amount)) : 0;
      gl.uniform1f(c.uHit, a);
      gl.uniform2f(c.uHitDir, Number.isFinite(h.x) ? h.x : 0, Number.isFinite(h.y) ? h.y : 0);
      gl.uniform3f(c.uHitCol, col[0], col[1], col[2]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    this.mark(SWARM_PASSES.length);
    this.timerEnd();

    this.stats.tiles = tiles; this.stats.tris = tris;
    this.worldDrawn = true;
    // after the first whole picture (or WARM_BY frames, should none come), so that nothing waits for it
    if (this.warming || this.cold.length) {
      this.firstWhole ||= this.settled || this.frameNo >= WARM_BY;
      if (this.firstWhole) this.warm();
    }
  }

  /** Section C's uniforms of the terrain resolve: the sun's place on screen for shafts (in the air, by day) and lens
   *  flare (by day, or in vacuum; not in a fight, where its ghosts would read as marks), the cloud layer, and the speed streaks from
   *  the camera's own motion between frames. */
  private effectUniforms(u: Loc, f: Frame3, p: Planet, tanY: number, aspect: number, cellK: number, fight: boolean): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_3D, this.noiseTex); gl.uniform1i(u.uNoise, 10);
    gl.uniform1f(u.uCellK2, cellK); gl.uniform3i(u.uFxN, 10, 4, 3);
    const alt = len(this.planetRel) - p.radius;
    const air = 1 - smoothstep(p.atmo * 0.6, p.atmo * 4, alt);
    const up = scale(this.tmp, this.planetRel, -1 / len(this.planetRel));
    const sun = this.sun, day = smoothstep(-0.05, 0.15, up.x * sun.x + up.y * sun.y + up.z * sun.z);
    const v = qRotate(this.view, this.invQ, sun);
    if (v.z < 0) {
      const x = v.x / -v.z / (tanY * aspect), y = v.y / -v.z / tanY, on = Math.max(Math.abs(x), Math.abs(y)) < 1.6 ? 1 : 0;
      const seen = Math.max(Math.abs(x), Math.abs(y)) < 1 ? 1 : 0;
      // the flare needs daylight only in the air: in vacuum a sun in view flares over the night side too
      // a gas giant's world: the flare only (in vacuum, as every world's), no shafts or streaks in its air
      gl.uniform4f(u.uSunS, x, y, p.kind ? 0 : SHAFTS * air * day * on, fight ? 0 : FLARE * (1 - air * (1 - day)) * seen);
    } else gl.uniform4f(u.uSunS, 0, 0, 0, 0);
    const cloudy = p.atmo > 0 && !p.kind && p.biome !== 'lava';   // white cloud reads wrong over lava
    gl.uniform4f(u.uCloud, p.relief * CLOUD_BASE, p.relief * CLOUD_TOP, CLOUD_COVER, cloudy ? 1 : 0);
    gl.uniform1f(u.uMote, p.kind ? 0 : (1 - air) * (fight ? 0 : 1));   // P8: dust motes in vacuum (the dogfight has its dust of its own, dogDust.ts)
    // speed from the camera's motion between frames (a jump or a still frame: none)
    const dt = f.time - this.lastTime;
    if (dt > 0 && dt < 0.1) {
      sub(this.motion, f.camPos, this.lastCam);
      const sp = len(this.motion) / dt;
      this.speed += (sp - this.speed) * 0.2;
      const m = qRotate(this.view, this.invQ, this.motion), k = streakStrength(this.speed, !!f.ship?.flare?.boost, fight, !!p.kind);   // air or vacuum alike (P1); P4: by speed in steps (speedFx.ts)
      if (m.z < -1e-6 && k > 0) gl.uniform4f(u.uStreak, m.x / -m.z / (tanY * aspect), m.y / -m.z / tanY, k, f.time);
      else gl.uniform4f(u.uStreak, 0, 0, 0, 0);
    } else { if (dt !== 0) this.speed = 0; gl.uniform4f(u.uStreak, 0, 0, 0, 0); }
    this.lastCam.x = f.camPos.x; this.lastCam.y = f.camPos.y; this.lastCam.z = f.camPos.z; this.lastTime = f.time;
  }
  /** The air of the active body and of every other body of the system, the same computation for each (bodyLook.ts),
   *  and the ring's haze wherever the ringed body is. */
  private airUniforms(u: Loc, f: Frame3, p: Planet): void {
    const gl = this.gl, sys = this.system, A = this.air;
    let n = 0;
    const own = airOf(p, sys && this.active >= 0 ? sys.bodies[this.active].kind : undefined);
    if (own) putAir(n++, -this.planetRel.x, -this.planetRel.y, -this.planetRel.z, p, own, p.kind === 'gas' ? gasDeep(p, f.camPos) : 0, A.e, A.a, A.z, A.h, A.f);
    let ring = this.scene instanceof RingLayer ? this.scene : null, rx = -this.planetRel.x, ry = -this.planetRel.y, rz = -this.planetRel.z, rr = p.radius;
    if (sys) for (let i = 0; i < sys.bodies.length && n < AIR_BODIES; i++) {
      if (i === this.active) continue;
      const w = sys.world(i), q = w.planet, r = this.farRel[i];
      const ex = f.camPos.x - r.x, ey = f.camPos.y - r.y, ez = f.camPos.z - r.z;
      const air = airOf(q, sys.bodies[i].kind);
      if (air) putAir(n++, ex, ey, ez, q, air, 0, A.e, A.a, A.z, A.h, A.f);
      const l = this.layers.get(w);
      if (!ring && l instanceof RingLayer) { ring = l; rx = ex; ry = ey; rz = ez; rr = q.radius; }
    }
    gl.uniform1i(u.uBN, n);
    gl.uniform4fv(u.uBE, A.e); gl.uniform4fv(u.uBA, A.a);
    gl.uniform3fv(u.uBZ, A.z); gl.uniform3fv(u.uBH, A.h); gl.uniform3fv(u.uBF, A.f);
    if (ring) ring.ringUniforms(u, rx, ry, rz, rr);
    else { gl.uniform1i(u.uRingOn, 0); gl.uniform1i(u.uDens, RING_UNIT); }   // never a unit a target of this pass is on
  }
  private readonly air = {
    e: new Float32Array(AIR_BODIES * 4), a: new Float32Array(AIR_BODIES * 4),
    z: new Float32Array(AIR_BODIES * 3), h: new Float32Array(AIR_BODIES * 3), f: new Float32Array(AIR_BODIES * 3),
  };
  private readonly forFar = {} as SceneFrame; private readonly farCam = v3();
  private readonly lastCam = v3(); private lastTime = -1; private speed = 0; private readonly motion = v3();

  /** The next frame starts without band history: for a jump the frames themselves may not show. */
  resetHistory(): void { this.hist = null; }

  /** Whether this frame may hold the last one's bands, and remembers this frame for the next. */
  private stepHistory(f: Frame3): boolean {
    if (this.carry) { carryHistory(this.hist, this.carry, this.planetKey); this.carry = null; }
    const now = this.keys[this.hist === this.keys[0] ? 1 : 0], v = now.view, p = f.camPos, q = f.camQ;
    now.stab = f.stab; now.time = f.time; now.planet = this.planetKey; now.tiles = this.listVersion;
    v[0] = p.x; v[1] = p.y; v[2] = p.z; v[3] = q.x; v[4] = q.y; v[5] = q.z; v[6] = q.w;
    const keep = keepsHistory(this.hist, now);
    this.hist = now;
    return keep;
  }

  /** The character index shown in each cell of the last frame, row by row from the top: the ship's or the
   *  world's explicit one, or for plain cells the luminance-ramp lookup FS_ASCII makes. `out` holds cols * rows. */
  readGlyphs(out: Uint8Array): void {
    const gl = this.gl, { cols, rows } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.glyphT!.fbo); gl.viewport(0, 0, cols, rows);
    gl.useProgram(this.pGlyphs); gl.bindVertexArray(this.vaoEmpty);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.resolveT!.tex);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.matchA);
    gl.uniform1i(this.uGlyphs.uScene, 0); gl.uniform1i(this.uGlyphs.uMA, 4); gl.uniform1i(this.uGlyphs.uRamp, 2);
    gl.uniform1f(this.uGlyphs.uExposure, settings.exposure);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.shown?.drawIndices(this.layerFrame()); // markers, bolts and particles, over what they cover
    if (this.cellsShown) this.dogLayer!.drawIndices(this.worldDep!, FC);
    gl.readPixels(0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, this.readBuf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) out[(rows - 1 - y) * cols + x] = this.readBuf[(y * cols + x) * 4];
  }

  // ------------------------------------------------------------------ world scene
  private readonly forScene = { vp: this.vp, invQ: this.invQ, planetRel: this.planetRel } as SceneFrame;
  private sceneFrame(f: Frame3, tanY: number, aspect: number, fc: number, cellK: number): SceneFrame {
    const s = this.forScene;
    s.camPos = f.camPos; s.camQ = f.camQ; s.planet = f.planet; s.time = f.time; s.cols = this.cols; s.rows = this.rows;
    s.tanY = tanY; s.aspect = aspect; s.fc = fc; s.cellK = cellK;
    return s;
  }

  // ------------------------------------------------------------------ swarm
  private readonly swarmView: SwarmView = { camPos: v3(), camQ: { x: 0, y: 0, z: 0, w: 1 }, cols: 0, rows: 0, tanY: 0, planet: null };
  private readonly forLayer = { vp: this.vp, fc: FC } as LayerFrame;
  private layerFrame(): LayerFrame { this.forLayer.worldDepth = this.worldDep!; return this.forLayer; }

  /** What of the last frame's swarm shows (null without one). Draws it again and reads it back: slow. */
  countSwarm(): SwarmCounts | null {
    if (!this.shown) return null;
    const counts = this.shown.count(this.layerFrame()), gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null);
    return counts;
  }
  /** Processor ms the last frame spent on the swarm's lists and uploads; 0 without one. */
  get swarmBuildMs(): number { return this.shown?.buildMs ?? 0; }
  /** False: world and ships hide no marker, bolt or particle (the occlusion check's control). */
  set swarmOcclude(on: boolean) { if (this.swarmLayer) this.swarmLayer.occlude = on; }
  /** The dogfight's rocks into the rock instances, culled as the field's. */
  private fillDogRocks(dog: DogFrame, cam: Vec3, tanY: number, aspect: number, p: Planet): void {
    const rk = dog.rocks, n = Math.min(rk.count, rk.r.length);
    for (let i = 0; i < n; i++) {
      const kind = rk.kind[i] % ROCK_KINDS, size = rk.r[i] / this.rockR[kind];
      if (!(size > 0) || this.rockCount[kind] >= ROCKS) continue;
      this.rel.x = rk.pos[i * 3] - cam.x; this.rel.y = rk.pos[i * 3 + 1] - cam.y; this.rel.z = rk.pos[i * 3 + 2] - cam.z;
      const br = rk.r[i] * 1.1;
      if (beyondHorizon(this.rel, br, this.planetRel, p.radius)) continue;
      if (!inView(qRotate(this.view, this.invQ, this.rel), br, tanY, aspect, NEAR)) continue;
      const o = (kind * ROCKS + this.rockCount[kind]++) * 8, d = this.rockData;
      d[o] = this.rel.x; d[o + 1] = this.rel.y; d[o + 2] = this.rel.z; d[o + 3] = size;
      d[o + 4] = rk.q[i * 4]; d[o + 5] = rk.q[i * 4 + 1]; d[o + 6] = rk.q[i * 4 + 2]; d[o + 7] = rk.q[i * 4 + 3];
    }
  }

  /** False: world and ships hide no cell of the overlay (the dogfight occlusion check's control). */
  set dogOcclude(on: boolean) { if (this.dogLayer) this.dogLayer.occlude = on; }

  /** A rock of the field, for the occlusion check. */
  rockAt(i: number): { pos: Vec3; size: number } | null { return this.rocks[i] ?? null; }

  // ------------------------------------------------------------------ GPU timing
  /** Called once for each frame whose graphics time came back, with that frame's number (see `frame`) and ms.
   *  Frames whose query was dropped, lost or read during a disjoint event never get a call. */
  onGpu: ((frame: number, ms: number) => void) | null = null;
  /** Number of the last frame rendered, as passed to onGpu. */
  get frame(): number { return this.frameNo; }
  /** The whole-frame timer's counts: delivered, dropped (no free query), discarded (disjoint), lost (never came). */
  get gpuCounts(): { delivered: number; dropped: number; discarded: number; lost: number } {
    const t = this.frameTimer;
    return t ? { delivered: t.delivered, dropped: t.dropped, discarded: t.discarded, lost: t.lost } : { delivered: 0, dropped: 0, discarded: 0, lost: 0 };
  }
  /** Per-pass graphics timing instead of the whole frame (prototype measurement; needs the timer extension).
   *  Set before the first frame. While it is on, onGpu is not called and stats.gpuMs is the sum of the passes. */
  profile = false;
  /** Measurement only (still.ts &repeat=): the ground tiles and the resolve are drawn this many times a frame, so
   *  their cost stands out of the timer noise. 1 otherwise. */
  repeat = 1;
  /** Smoothed graphics ms per pass, in passNames order, while profiling. */
  readonly passMs = new Float64Array(SWARM_PASSES.length);
  /** The names that go with passMs: the swarm's two only if there is room for a swarm. */
  get passNames(): readonly string[] { return this.swarmLayer || this.dogLayer ? SWARM_PASSES : PASSES; }
  private frameTimer: FrameTimer<WebGLQuery> | null = null;
  private passTimers: FrameTimer<WebGLQuery>[] = [];
  private markOpen = -1; private disjointNow = false;
  private readonly takeFrame = (frame: number, ms: number): void => {
    this.stats.gpuMs += (ms - this.stats.gpuMs) * 0.1;
    this.onGpu?.(frame, ms);
  };
  private readonly takePass = Array.from(SWARM_PASSES, (_, i) => (_frame: number, ms: number): void => {
    this.passMs[i] += (ms - this.passMs[i]) * 0.1;
    this.stats.gpuMs = shownGpuMs(true, 0, this.passMs);
  });
  private queryApi(ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }): QueryApi<WebGLQuery> {
    const gl = this.gl;
    return {
      create: () => gl.createQuery()!,
      remove: q => gl.deleteQuery(q),
      begin: q => gl.beginQuery(ext.TIME_ELAPSED_EXT, q),
      end: () => gl.endQuery(ext.TIME_ELAPSED_EXT),
      available: q => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) as boolean,
      resultNs: q => gl.getQueryParameter(q, gl.QUERY_RESULT) as number,
      disjoint: () => this.disjointNow, // read once per frame, shared by every timer
    };
  }
  private timerBegin(): void {
    const ext = this.timerExt;
    if (!ext) return;
    if (!this.frameTimer) {
      const api = this.queryApi(ext);
      const depth = this.timerDepth, wait = Math.max(60, 4 * depth); // frames before a query is given up
      this.frameTimer = new FrameTimer(api, depth, wait);
      this.passTimers = this.passNames.map(() => new FrameTimer(api, depth, wait));
    }
    if (!this.profile) this.frameTimer.begin(this.frameNo);
  }
  private timerEnd(): void {
    const ext = this.timerExt;
    if (!ext || !this.frameTimer) return;
    if (!this.profile) this.frameTimer.end();
    this.disjointNow = this.gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    this.frameTimer.poll(this.takeFrame);
    for (let i = 0; i < this.passTimers.length; i++) this.passTimers[i].poll(this.takePass[i]);
  }
  /** Ends the running pass timer and starts the one for pass `i` (past the last one: none, end of frame). */
  private mark(i: number): void {
    if (!this.profile || this.passTimers.length === 0) return;
    if (this.markOpen >= 0) { this.passTimers[this.markOpen].end(); this.markOpen = -1; }
    if (i < this.passTimers.length) { this.passTimers[i].begin(this.frameNo); this.markOpen = i; }
  }
  get hasTimer(): boolean { return this.timerExt !== null; }
}

const never = (): boolean => false;
const v3x = v3(1, 0, 0), v3y = v3(0, 1, 0), v3z = v3(0, 0, 1);
const QZ_NONE = new Float32Array(64);
const NO_MORPH: [number, number] = [1e9, 2e9];
const SHIP_UNIFORMS = ['uVP', 'uRot', 'uOff', 'uFC', 'uDep', 'uSky', 'uFxP', 'uFxC', 'uPl'];
const COMP_UNIFORMS = ['uGrade', 'uPal', 'uScene', 'uBloom', 'uCanvas', 'uTime', 'uBloomK', 'uChroma', 'uCurve', 'uScan', 'uVig', 'uFlash', 'uHit', 'uGrain', 'uWarp'];
const WARP_NONE = new Float32Array(24);
