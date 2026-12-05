/** The dogfight's marks on the enemies and the shots (D 5 "Your shots", "Enemy shots", "Enemies"): tracers drawn
 *  along each bolt's own path as seen from the ship, heads, muzzle flashes, enemy lights and the far-range [◆]
 *  marker; and the enemy hull meshes near enough to draw, for the renderer's swarm. Pure painters over a DogView:
 *  nothing here changes the view, and nothing allocates per frame (module scratch only). */
import { DT } from '../src/sim/sim';
import { BOLT_K, FLASH_LIFE, FOE_LOOK, PULSE_LOOK, paintMuzzleFlash, tracerGlyph, trailGlyph } from './boltLook';
import type { Swarm } from './combat';
import { DOG } from './dogConfig';
import { COLOUR, CRISP, type CellCanvas, DARK, INK, NOT_BY_SHIP, Pri, type Projector, Role } from './dogCells';
import { inQuiet, newQuiet, setQuiet } from './dogHud';
import { EState, type DogView, ROOM } from './dogTypes';
import { type Quat, type Vec3, v3 } from './math';
import { CANNONS, RAIDER } from './meshes';

/** Per enemy: drawn as the [◆] marker (1), as its hull (0), or not yet decided (2: first sight decides at 7). */
export interface MarkState {
  readonly marker: Uint8Array; lastTime: number;
  /** Your tracers shorten in the quiet block round the cross (dogHud QUIET, MARK.quietKeep); false draws them whole. */
  quiet: boolean;
}
export function newMarkState(quiet = true): MarkState {
  return { marker: new Uint8Array(ROOM.enemies).fill(UNKNOWN), lastTime: -Infinity, quiet };
}

const HULL = 0, MARKER = 1, UNKNOWN = 2;
/** Frames (60 Hz) in which a new bolt's streak runs from its muzzle; the player's muzzle flash lasts one, an enemy's
 *  two (they are farther away). */
export const MARK = Object.freeze({
  joinAge: DOG.tracerMuzzleFrames * DT, mineFlashAge: FLASH_LIFE, enemyFlashAge: FLASH_LIFE,
  /** Most cells a muzzle join may take. */
  joinMaxCells: 24,
  /** The enemy head turns to ◉ ("coming at you") when its tail would project shorter than this many cells. */
  incomingCells: 1.5,
  /** Brightness of the last cell of a tracer (the head is 1). */
  tailK: 0.35,
  /** Marker centre shows a light when the nose and the engine differ this much in depth (else ◆). */
  facingDepth: 8,
  /** In the quiet block round the cross your tracer keeps its first this many cells, head included (D 5's least). */
  quietKeep: DOG.tracerMinCells,
  /** The trail behind a tracer: a share of its length, at most this many cells. */
  trailShare: 0.6, trailMax: 6,
});

/** The span of a raider at this view depth, in columns. */
export function raiderCols(proj: Projector, depth: number): number {
  return depth > 0 ? RAIDER.span * proj.rows / (proj.tanY * depth) : Infinity;
}

const pc = { x: 0, y: 0, depth: 0 }, pn = { x: 0, y: 0, depth: 0 }, pe = { x: 0, y: 0, depth: 0 };
const ph = { x: 0, y: 0, depth: 0 }, pt = { x: 0, y: 0, depth: 0 };
const wa = v3(), wb = v3();
const mix: [number, number, number] = [0, 0, 0];
/** The block round the cross where your tracers are cut to MARK.quietKeep cells: see dogHud QUIET. */
const quiet = newQuiet();

/** Applies the marker rule (in below DOG.markerIn columns, out above DOG.markerOut) for every enemy. Idempotent for
 *  one view, so paintMarks and fillSwarm may both call it. */
export function updateMarkers(state: MarkState, view: DogView, proj: Projector): void {
  if (view.time < state.lastTime) state.marker.fill(UNKNOWN);
  state.lastTime = view.time;
  for (let i = 0; i < ROOM.enemies; i++) {
    const e = view.enemies[i];
    if (i >= view.foes || e.state === EState.Dead) { state.marker[i] = UNKNOWN; continue; }
    proj.project(e.pos, pc);
    const cols = raiderCols(proj, pc.depth), m = state.marker[i];
    if (m === UNKNOWN) state.marker[i] = cols < (DOG.markerIn + DOG.markerOut) / 2 ? MARKER : HULL;
    else if (m === MARKER && cols > DOG.markerOut) state.marker[i] = HULL;
    else if (m === HULL && cols < DOG.markerIn) state.marker[i] = MARKER;
  }
}

/** A point of a pose in the ship frame (x right, y up, z back) into `o`. */
function local(o: Vec3, pos: Vec3, q: Quat, x: number, y: number, z: number): Vec3 {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o.x = pos.x + x + qw * tx + (qy * tz - qz * ty);
  o.y = pos.y + y + qw * ty + (qz * tx - qx * tz);
  o.z = pos.z + z + qw * tz + (qx * ty - qy * tx);
  return o;
}

/** The cell length of the last tracerEnds' 30-unit tail before the 3..12 cell rule (joined bolts: their join). */
let rawCells = 0;


/** The screen ends of bolt i's tracer (D 5): head into `head`, and the cell vector from the head to the tail end into
 *  `tail` (x, y; its longer axis is the cell count less one; depth is the tail's). Returns the cell count, 0 when the
 *  head is not in front of the camera. Joined bolts (the first frames) run to their muzzle instead. */
export function tracerEnds(proj: Projector, view: DogView, i: number, head: { x: number; y: number; depth: number },
  tail: { x: number; y: number; depth: number }): number {
  const hv = view.boltHead, bv = view.boltVel;
  wa.x = hv[i * 3]; wa.y = hv[i * 3 + 1]; wa.z = hv[i * 3 + 2];
  if (!proj.project(wa, head)) return 0;
  const mine = view.boltMine[i] === 1;
  if (mine && view.boltAge[i] < MARK.joinAge) {
    const cn = CANNONS[view.boltOwner[i] & 3];
    local(wb, view.shipPos, view.shipQ, cn[0], cn[1], cn[2]);
    if (!proj.project(wb, tail)) return 1;
    tail.x -= head.x; tail.y -= head.y;
    const big = rawCells = Math.max(Math.abs(tail.x), Math.abs(tail.y));
    const n = Math.min(MARK.joinMaxCells, Math.round(big));
    if (big > 0) { tail.x *= n / big; tail.y *= n / big; }
    return n + 1;
  }
  let rx = bv[i * 3] - view.shipVel.x, ry = bv[i * 3 + 1] - view.shipVel.y, rz = bv[i * 3 + 2] - view.shipVel.z;
  const rl = Math.sqrt(rx * rx + ry * ry + rz * rz);
  if (!(rl > 1e-9)) { rx = 0; ry = 0; rz = 1; } else { rx /= rl; ry /= rl; rz /= rl; }
  let n = rawCells = tailVector(proj, head, tail, rx, ry, rz, DOG.tracerMinUnits);
  if (!(n > 1e-3)) { // end on: take the side the far path runs to
    n = tailVector(proj, head, tail, rx, ry, rz, DOG.tracerMinUnits * 40);
    if (!(n > 1e-3)) { tail.x = 0; tail.y = -1; n = 1; }
    tail.x /= n; tail.y /= n; n = 0;
  }
  const cells = Math.min(DOG.tracerMaxCells, Math.max(DOG.tracerMinCells, Math.round(n) + 1));
  const want = cells - 1, big = Math.max(Math.abs(tail.x), Math.abs(tail.y));
  tail.x *= want / big; tail.y *= want / big;
  return cells;
}

/** Projects head - dir * units (clipped to the near plane) into `tail` as a vector from `head`; its longer axis. */
function tailVector(proj: Projector, head: { x: number; y: number; depth: number }, tail: { x: number; y: number; depth: number },
  dx: number, dy: number, dz: number, units: number): number {
  wb.x = wa.x - dx * units; wb.y = wa.y - dy * units; wb.z = wa.z - dz * units;
  if (!proj.project(wb, tail)) {
    const s = tail.depth < head.depth ? (head.depth - 1) / (head.depth - tail.depth) : 0;
    wb.x = wa.x - dx * units * s; wb.y = wa.y - dy * units * s; wb.z = wa.z - dz * units * s;
    if (!proj.project(wb, tail)) return 0;
  }
  tail.x -= head.x; tail.y -= head.y;
  return Math.max(Math.abs(tail.x), Math.abs(tail.y));
}

/** Paints every bolt and every enemy's lights or marker into `canvas`. */
export function paintMarks(canvas: CellCanvas, proj: Projector, view: DogView, state: MarkState): void {
  updateMarkers(state, view, proj);
  setQuiet(quiet, proj, view);
  quiet.on &&= state.quiet;
  paintBolts(canvas, proj, view);
  paintEnemies(canvas, proj, view, state);
}

/** The cell run of a bolt from its head: the tracer's body in blocks (a thin cell above each one for the player's) running to
 *  the tail, then the short trail past it, as the Voyage's bolt (boltLook.ts). `cells` counts the head; the body is cells 1 on.
 *  Your cells are cut in the quiet block round the cross as before (MARK.quietKeep). */
function tracer(c: CellCanvas, x0: number, y0: number, vx: number, vy: number, cells: number, d0: number, d1: number, mine: boolean,
  withTrail: boolean): void {
  const last = Math.max(1, cells - 1), look = mine ? PULSE_LOOK : FOE_LOOK, pri = mine ? Pri.MineTracer : Pri.EnemyTracer, role = mine ? Role.Mine : Role.EnemyFire;
  const flags = mine ? NOT_BY_SHIP | CRISP : CRISP, k0 = mine ? BOLT_K.tracer0 : 3.0, k1 = mine ? BOLT_K.tracer1 : 1.6;
  for (let j = 1; j < cells; j++) {
    const s = j / last, x = x0 + vx * s, y = y0 + vy * s;
    if (mine && j >= MARK.quietKeep && inQuiet(quiet, x, y)) continue;
    const k = k0 + (k1 - k0) * s, d = d0 + (d1 - d0) * s;
    c.put(x, y, tracerGlyph(j - 1), pri, role, look.tracer, k, d, flags);
    if (mine) { // the body is two cells thick: a thin cell beside each, above a flatter run and to the right of a steeper one
      const tx = Math.abs(vx) >= Math.abs(vy) ? x : x + 1, ty = Math.abs(vx) >= Math.abs(vy) ? y + 1 : y;
      if (!inQuiet(quiet, tx, ty)) c.put(tx, ty, '·', Pri.Trail, Role.Trail, look.tracer, k * 0.5, d, flags);   // under the body's own cells
    }
  }
  if (!withTrail) return;
  const n = Math.min(MARK.trailMax, Math.ceil(last * MARK.trailShare));
  for (let m = 1; m <= n; m++) {
    const s = (last + m) / last, x = x0 + vx * s, y = y0 + vy * s, u = m / n;
    if (mine && inQuiet(quiet, x, y)) continue;
    c.put(x, y, trailGlyph(m), mine ? Pri.Trail : Pri.EnemyTracer, mine ? Role.Trail : Role.EnemyFire, look.trail,
      BOLT_K.trail0 + (BOLT_K.trail1 - BOLT_K.trail0) * u, d0 + (d1 - d0) * s, flags);
  }
}

function paintBolts(canvas: CellCanvas, proj: Projector, view: DogView): void {
  for (let i = 0; i < view.boltCount; i++) {
    const cells = tracerEnds(proj, view, i, ph, pt);
    if (cells === 0) continue;
    const age = view.boltAge[i];
    if (view.boltMine[i] === 1) {
      const joined = age < MARK.joinAge;
      if (cells > 1) tracer(canvas, ph.x, ph.y, pt.x, pt.y, cells, ph.depth, pt.depth, true, !joined);
      if (age < MARK.mineFlashAge) { // the flash at the gun, over the cannon's place on the ship now
        const cn = CANNONS[view.boltOwner[i] & 3];
        local(wb, view.shipPos, view.shipQ, cn[0], cn[1], cn[2]);
        if (proj.project(wb, pn)) paintMuzzleFlash(canvas, pn.x, pn.y, pn.depth, 1 - age / MARK.mineFlashAge, PULSE_LOOK, Pri.MineHead, Role.Mine, NOT_BY_SHIP | CRISP);
      }
      canvas.put(ph.x, ph.y, '●', Pri.MineHead, Role.Mine, PULSE_LOOK.head, BOLT_K.head, ph.depth, NOT_BY_SHIP | CRISP | DARK);
    } else {
      // incoming: its own tail would be under MARK.incomingCells long and it is getting nearer
      const bv = view.boltVel, cam = proj.camPos;
      const toCam = (cam.x - view.boltHead[i * 3]) * (bv[i * 3] - view.shipVel.x)
        + (cam.y - view.boltHead[i * 3 + 1]) * (bv[i * 3 + 1] - view.shipVel.y)
        + (cam.z - view.boltHead[i * 3 + 2]) * (bv[i * 3 + 2] - view.shipVel.z);
      const short = rawCells < MARK.incomingCells;
      tracer(canvas, ph.x, ph.y, pt.x, pt.y, cells, ph.depth, pt.depth, false, true);
      canvas.put(ph.x, ph.y, short && toCam > 0 ? '◉' : '●', Pri.EnemyHead, Role.EnemyFire, FOE_LOOK.head, BOLT_K.head, ph.depth, CRISP | DARK);
      const who = view.boltOwner[i];
      if (age < MARK.enemyFlashAge && who >= 0 && who < ROOM.enemies) {
        const e = view.enemies[who];
        local(wb, e.pos, e.q, RAIDER.nose[0], RAIDER.nose[1], RAIDER.nose[2]);
        if (proj.project(wb, pn)) paintMuzzleFlash(canvas, pn.x, pn.y, pn.depth - RAIDER.radius, 1 - age / MARK.enemyFlashAge, FOE_LOOK, Pri.EnemyHead, Role.EnemyFire, CRISP);
      }
    }
  }
}

function paintEnemies(canvas: CellCanvas, proj: Projector, view: DogView, state: MarkState): void {
  for (let i = 0; i < view.foes && i < ROOM.enemies; i++) {
    const e = view.enemies[i];
    if (e.state === EState.Dead || !proj.project(e.pos, pc)) continue;
    const nose = local(wa, e.pos, e.q, RAIDER.nose[0], RAIDER.nose[1], RAIDER.nose[2]);
    const engine = local(wb, e.pos, e.q, RAIDER.engine[0], RAIDER.engine[1], RAIDER.engine[2]);
    const noseOn = proj.project(nose, pn), engineOn = proj.project(engine, pe);
    const noseRgb = e.charge > 0 ? COLOUR.enemyFire : COLOUR.noseLight;
    if (state.marker[i] === MARKER) {
      const f = Math.min(1, Math.max(0, e.flash)), h = COLOUR.enemyHull, w = COLOUR.hit;
      mix[0] = h[0] + (w[0] - h[0]) * f; mix[1] = h[1] + (w[1] - h[1]) * f; mix[2] = h[2] + (w[2] - h[2]) * f;
      const x = Math.floor(pc.x), d = pc.depth - RAIDER.radius;
      canvas.put(x - 1, pc.y, '[', Pri.Hull, Role.Enemy, mix, 1, d, INK);
      canvas.put(x + 1, pc.y, ']', Pri.Hull, Role.Enemy, mix, 1, d, INK);
      const facing = noseOn && (!engineOn || pn.depth < pe.depth - MARK.facingDepth);
      const away = engineOn && (!noseOn || pe.depth < pn.depth - MARK.facingDepth);
      if (facing) canvas.put(x, pc.y, '□', Pri.Hull, Role.Enemy, noseRgb, 1, d, CRISP);
      else if (away) canvas.put(x, pc.y, '▪', Pri.Hull, Role.Enemy, COLOUR.engineLight, 1, d, CRISP);
      else canvas.put(x, pc.y, '◆', Pri.Hull, Role.Enemy, e.charge > 0 ? COLOUR.enemyFire : mix, 1, d, INK);
      continue;
    }
    if (noseOn) canvas.put(pn.x, pn.y, '□', Pri.Hull, Role.Enemy, noseRgb, 1, pn.depth - RAIDER.radius, CRISP);
    if (engineOn) canvas.put(pe.x, pe.y, '▪', Pri.Hull, Role.Enemy, COLOUR.engineLight, 1, pe.depth - RAIDER.radius, CRISP);
  }
}

/** The enemy hulls to draw as meshes this frame, compacted from swarm entry 0: position and right, up, back axes in
 *  `swarm`, hit flash in `flash`. Skips dead enemies, markers and those wholly off screen. Returns how many. */
export function fillSwarm(swarm: Swarm, flash: Float32Array, view: DogView, proj: Projector, state: MarkState): number {
  updateMarkers(state, view, proj);
  let n = 0;
  for (let i = 0; i < view.foes && i < ROOM.enemies && n < swarm.ships && n < flash.length; i++) {
    const e = view.enemies[i];
    if (e.state === EState.Dead || state.marker[i] === MARKER) continue;
    const front = proj.project(e.pos, pc);
    if (pc.depth < -RAIDER.radius) continue;
    if (front) {
      const m = RAIDER.radius * proj.rows / (proj.tanY * Math.max(pc.depth, 1e-6));
      if (pc.x < -m || pc.x > proj.cols + m || pc.y < -m / 2 || pc.y > proj.rows + m / 2) continue;
    }
    const { x, y, z, w } = e.q, p = swarm.shipPos, r = swarm.shipRot, o = n * 9;
    p[n * 3] = e.pos.x; p[n * 3 + 1] = e.pos.y; p[n * 3 + 2] = e.pos.z;
    r[o] = 1 - 2 * (y * y + z * z); r[o + 1] = 2 * (x * y + w * z); r[o + 2] = 2 * (x * z - w * y);
    r[o + 3] = 2 * (x * y - w * z); r[o + 4] = 1 - 2 * (x * x + z * z); r[o + 5] = 2 * (y * z + w * x);
    r[o + 6] = 2 * (x * z + w * y); r[o + 7] = 2 * (y * z - w * x); r[o + 8] = 1 - 2 * (x * x + y * y);
    flash[n] = e.flash;
    n++;
  }
  return n;
}
