/** The dogfight's instruments (D 5 "Instruments"): the aim cross with an empty centre, the lead diamond, corner
 *  brackets on every enemy, the target box with range and closing speed, arrows toward off-screen enemies, magenta
 *  arcs round the cross toward whoever is shooting at you (R-R B5; steady, no flashing: D 5 allows no pulse above
 *  3 Hz), the hit marker, shield and hull bars, kills and time alive, and the death text. `full` adds ranges on
 *  every arrow and hull pips on the target. Pure painter over a DogView; no allocation per frame. */
import { paintHitMarker } from './boltLook';
import { COLOUR, CRISP, type CellCanvas, DARK, INK, NEVER_HIDDEN, Pri, type Projector, type Rgb, Role } from './dogCells';
import { DOG } from './dogConfig';
import { DEG, noseOf } from './dogMath';
import { DogEv, type DogView, EState, ROOM, evSlot } from './dogTypes';
import { v3 } from './math';
import { RAIDER } from './meshes';

export type HudMode = 'min' | 'full';

export const HUD = Object.freeze({
  /** The target readout changes at most this often (4 a second). */
  refresh: 0.25,
  /** The hit marker × shows this long after your last hit. */
  hitFor: 0.15, killFor: 0.3,
  /** The lead diamond turns solid when the cross is within this many cells of it and the range is under solidRange. */
  solidCells: 1, solidRange: 600,
  /** Closing faster than this shows ▼ (nearer), opening faster ▲; between, no arrow. */
  closingDead: 5,
  /** Bars: cells each. */
  barCells: 10,
  /** Off-screen arrows: on an ellipse this many columns and rows inside the edges. */
  arrowInCols: 3, arrowInRows: 2.5,
  /** Brightness of the brackets of enemies other than the target. */
  otherK: 0.6,
  death: 'DESTROYED - press B',
  /** Incoming-fire arc (R-R B5): when an enemy fires with you inside arcCone of its bolt's path, or one of its bolts
   *  will pass within arcPass in the next arcAhead seconds; shown while that lasts and arcHold after, dimmed to
   *  arcHoldK once arcFresh has passed. On an ellipse round the cross, arcCols x arcRows (half sizes), smaller on a
   *  small screen. */
  arcCone: 10 * DEG, arcPass: 40, arcAhead: 1, arcHold: 1, arcFresh: 0.1, arcHoldK: 0.6, arcCols: 34, arcRows: 14,
  /** ?hud=full: hull pips on the target, each this much hull. */
  pipHull: 3,
});

export interface HudState {
  /** The readout as shown, and when it was last refreshed (target -1: none shown). */
  shownTarget: number; range: number; closing: number; shownAt: number;
  /** Events read so far, the time of the last frame, when the hit marker goes, time alive at death. */
  cursor: number; lastTime: number; hitUntil: number; killUntil: number; aliveFor: number;
  /** Per enemy: when it was last seen shooting at you (-Infinity: never since the last Restart). */
  readonly firedAt: Float64Array;
}
export function newHudState(): HudState {
  return {
    shownTarget: -1, range: 0, closing: 0, shownAt: -Infinity, cursor: 0, lastTime: -Infinity, hitUntil: -Infinity, killUntil: -Infinity, aliveFor: 0,
    firedAt: new Float64Array(ROOM.enemies).fill(-Infinity),
  };
}

/** Whether enemy i is shown as shooting at you (its arc, magenta brackets or arrow). */
export function underFire(view: DogView, state: HudState, i: number): boolean {
  return view.time - state.firedAt[i] <= HUD.arcHold && alive(view, i);
}

const FLAGS = NEVER_HIDDEN | CRISP | DARK;
/** The aiming marks: thin lines, which over a bright sky read as dark ink and not as light on a dark box. */
const AIM = FLAGS | INK;
const pa = { x: 0, y: 0, depth: 0 }, pb = { x: 0, y: 0, depth: 0 }, pc = { x: 0, y: 0, depth: 0 };
const ac = { x: 0, y: 0 };
const tw = { x: 0, y: 0, behind: false };
const wa = v3();

/** Columns String(round(v)) takes. */
export function digitCount(v: number): number {
  if (!Number.isFinite(v)) return 0;
  let n = Math.abs(Math.round(v)), w = n === 0 ? 1 : 0;
  for (; n >= 1; n = Math.floor(n / 10)) w++;
  return w + (Math.round(v) < 0 ? 1 : 0);
}

/** Where the aim cross's centre cell is this frame (false when the convergence point is behind the camera). */
export function crossCell(proj: Projector, view: DogView, out: { x: number; y: number; depth: number }): boolean {
  noseOf(wa, view.shipQ);
  const c = view.aim.converge;
  wa.x = view.shipPos.x + wa.x * c; wa.y = view.shipPos.y + wa.y * c; wa.z = view.shipPos.z + wa.z * c;
  if (!proj.project(wa, out)) return false;
  out.x = Math.floor(out.x); out.y = Math.floor(out.y);
  return true;
}

/** The block round the cross where your tracers are cut to their first 3 cells and engine trails are not drawn (but a
 *  far target's newest 0.2 s): T13 crowding, fix 2. Half sizes in cells. */
export const QUIET = Object.freeze({ cols: 7, rows: 3 });
/** The cross's cell for the quiet block, or on = false when there is no cross (destroyed, or behind the camera). */
export interface Quiet { x: number; y: number; depth: number; on: boolean }
export function newQuiet(): Quiet { return { x: 0, y: 0, depth: 0, on: false }; }
export function setQuiet(q: Quiet, proj: Projector, view: DogView): Quiet {
  q.on = view.player.alive && crossCell(proj, view, q);
  return q;
}
/** Whether cell (col, row) lies in the quiet block. */
export function inQuiet(q: Quiet, col: number, row: number): boolean {
  return q.on && Math.abs(Math.floor(col) - q.x) <= QUIET.cols && Math.abs(Math.floor(row) - q.y) <= QUIET.rows;
}

/** Whether enemy i is alive and in play. */
const alive = (view: DogView, i: number): boolean => i >= 0 && i < view.foes && i < ROOM.enemies && view.enemies[i].state !== EState.Dead;

export function paintHud(canvas: CellCanvas, proj: Projector, view: DogView, state: HudState, mode: HudMode, ownBars = true, text?: CellCanvas): void {
  readEvents(view, state);
  watchBolts(view, state);
  const aim = view.aim, target = alive(view, aim.target) ? aim.target : -1;
  const hasCross = crossCell(proj, view, pb);
  const cx = pb.x, cy = pb.y;

  // lead diamond first, so the cross never replaces it (a tie keeps the first)
  if (target >= 0 && aim.hasLead && view.player.alive && proj.project(aim.lead, pa)) {
    const solid = hasCross && Math.abs(Math.floor(pa.x) - cx) <= HUD.solidCells && Math.abs(Math.floor(pa.y) - cy) <= HUD.solidCells
      && aim.range < HUD.solidRange;
    canvas.put(pa.x, pa.y, solid ? '◆' : '◇', Pri.Hud, Role.Hud, solid ? COLOUR.hudSel : COLOUR.hud, 1, 0, AIM);
  }
  if (hasCross && view.player.alive) {
    const g = DOG.crossGapCols, r = DOG.crossGapRows;
    canvas.put(cx - g, cy, '─', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, AIM);
    canvas.put(cx + g, cy, '─', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, AIM);
    canvas.put(cx, cy + r, '│', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, AIM);
    canvas.put(cx, cy - r, '│', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, AIM);
    if (view.time < state.hitUntil) { // the Voyage's hit marker (boltLook.ts): four slashes, red and wider for a kill
      const kill = view.time < state.killUntil;
      paintHitMarker(canvas, cx, cy, Math.min(1, (kill ? state.killUntil - view.time : state.hitUntil - view.time) / (kill ? HUD.killFor : HUD.hitFor)), kill, FLAGS);
    }
    for (let i = 0; i < view.foes && i < ROOM.enemies; i++) if (underFire(view, state, i)) arc(canvas, proj, view, state, i, cx, cy);
  }

  // brackets on every enemy on screen, the target's box with its readout; arrows for the rest
  refreshReadout(view, state, target);
  for (let i = 0; i < view.foes && i < ROOM.enemies; i++) {
    const e = view.enemies[i];
    if (e.state === EState.Dead) continue;
    const front = proj.project(e.pos, pa);
    const on = front && pa.x >= 0 && pa.x < proj.cols && pa.y >= 0 && pa.y < proj.rows;
    const isTarget = i === target, warm = e.charge > 0 || underFire(view, state, i);
    if (on) brackets(canvas, proj, pa.x, pa.y, pa.depth, isTarget, warm, state, mode === 'full' ? e.hull : -1, text);
    else arrow(canvas, proj, e.pos, isTarget || mode === 'full', isTarget, warm, aimRange(view, i), text);
  }

  bars(text ?? canvas, view, state, ownBars);   // the figures are the interface's: its own grid where the page has one
}

/** The distance to enemy i (the target's from the aim record). */
function aimRange(view: DogView, i: number): number {
  const e = view.enemies[i], dx = e.pos.x - view.shipPos.x, dy = e.pos.y - view.shipPos.y, dz = e.pos.z - view.shipPos.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function readEvents(view: DogView, state: HudState): void {
  const ev = view.events;
  if (view.time < state.lastTime) { state.cursor = ev.total; state.hitUntil = state.killUntil = -Infinity; state.shownAt = -Infinity; state.firedAt.fill(-Infinity); }
  state.lastTime = view.time;
  if (ev.total < state.cursor) state.cursor = ev.total;
  if (ev.total - state.cursor > ROOM.events) state.cursor = ev.total - ROOM.events;
  for (; state.cursor < ev.total; state.cursor++) {
    const s = evSlot(state.cursor), k = ev.kind[s];
    if (k === DogEv.Restart) { state.hitUntil = state.killUntil = -Infinity; state.shownAt = -Infinity; state.shownTarget = -1; state.firedAt.fill(-Infinity); }
    else if (k === DogEv.EnemyShot) shotAtYou(view, state, s);
    else if ((k === DogEv.EnemyHit || k === DogEv.EnemyKill) && ev.who[s] >= 0) {
      state.hitUntil = Math.max(state.hitUntil, ev.t[s] + (k === DogEv.EnemyKill ? HUD.killFor : HUD.hitFor));
      if (k === DogEv.EnemyKill) state.killUntil = Math.max(state.killUntil, ev.t[s] + HUD.killFor);
    }
  }
}

/** An enemy shot (event slot s): its shooter is shooting at you when you are inside HUD.arcCone of the bolt's own
 *  path (its velocity less the shooter's). */
function shotAtYou(view: DogView, state: HudState, s: number): void {
  const ev = view.events, i = ev.who[s];
  if (i < 0 || i >= ROOM.enemies || !view.player.alive) return;
  const e = view.enemies[i];
  const dx = ev.vel[s * 3] - e.vel.x, dy = ev.vel[s * 3 + 1] - e.vel.y, dz = ev.vel[s * 3 + 2] - e.vel.z;
  const px = view.shipPos.x - ev.pos[s * 3], py = view.shipPos.y - ev.pos[s * 3 + 1], pz = view.shipPos.z - ev.pos[s * 3 + 2];
  const dl = Math.sqrt(dx * dx + dy * dy + dz * dz), pl = Math.sqrt(px * px + py * py + pz * pz);
  if (dl > 0 && pl > 0 && (dx * px + dy * py + dz * pz) / (dl * pl) >= Math.cos(HUD.arcCone)) state.firedAt[i] = Math.max(state.firedAt[i], ev.t[s]);
}

/** Enemy bolts that will pass within HUD.arcPass of you in the next HUD.arcAhead seconds mark their shooter. */
function watchBolts(view: DogView, state: HudState): void {
  if (!view.player.alive) return;
  const sp = view.shipPos, sv = view.shipVel, r2 = HUD.arcPass * HUD.arcPass;
  for (let b = 0; b < view.boltCount; b++) {
    const i = view.boltOwner[b];
    if (view.boltMine[b] || i < 0 || i >= ROOM.enemies) continue;
    const rx = view.boltHead[b * 3] - sp.x, ry = view.boltHead[b * 3 + 1] - sp.y, rz = view.boltHead[b * 3 + 2] - sp.z;
    const wx = view.boltVel[b * 3] - sv.x, wy = view.boltVel[b * 3 + 1] - sv.y, wz = view.boltVel[b * 3 + 2] - sv.z;
    const ww = wx * wx + wy * wy + wz * wz;
    const t = ww > 0 ? Math.min(HUD.arcAhead, Math.max(0, -(rx * wx + ry * wy + rz * wz) / ww)) : 0;
    const x = rx + wx * t, y = ry + wy * t, z = rz + wz * t;
    if (x * x + y * y + z * z < r2) state.firedAt[i] = view.time;
  }
}

/** The arc cell round the cross (cx, cy) for a direction (dx, dy in square units: a row is two columns), into out. */
export function arcCell(proj: Projector, cx: number, cy: number, dx: number, dy: number, out: { x: number; y: number }): void {
  const A = Math.min(HUD.arcCols, proj.cols / 2 - 4), B = Math.min(HUD.arcRows, proj.rows / 2 - 3) * 2;
  const r = 1 / Math.sqrt((dx / A) ** 2 + (dy / B) ** 2);
  out.x = Math.floor(cx + 0.5 + r * dx); out.y = Math.floor(cy + 0.5 + r * dy / 2);
}

/** The direction from the cross (cx, cy) toward enemy i, in square units, into ac: through its projected cell when it
 *  is in front, else the camera-space direction (works behind you). */
function shooterDir(proj: Projector, view: DogView, i: number, cx: number, cy: number): void {
  const p = view.enemies[i].pos;
  if (proj.project(p, pc)) { ac.x = pc.x - (cx + 0.5); ac.y = (pc.y - (cy + 0.5)) * 2; }
  else { proj.toward(p, tw); ac.x = tw.x; ac.y = tw.y; }
  if (!(ac.x * ac.x + ac.y * ac.y > 1e-9)) { ac.x = 0; ac.y = -1; }
}

/** The incoming-fire arc toward enemy i: ▲ ▼ ◀ ▶ with a • either side, magenta; dimmed once the fire has stopped. */
function arc(canvas: CellCanvas, proj: Projector, view: DogView, state: HudState, i: number, cx: number, cy: number): void {
  shooterDir(proj, view, i, cx, cy);
  const dx = ac.x, dy = ac.y;
  arcCell(proj, cx, cy, dx, dy, ac);
  const side = Math.abs(dx) >= Math.abs(dy), k = view.time - state.firedAt[i] <= HUD.arcFresh ? 1 : HUD.arcHoldK;
  const g = side ? (dx > 0 ? '▶' : '◀') : (dy > 0 ? '▲' : '▼');
  canvas.put(ac.x, ac.y, g, Pri.Hud, Role.Hud, COLOUR.enemyFire, k, 0, FLAGS);
  const sx = side ? 0 : 1, sy = side ? 1 : 0;
  canvas.put(ac.x - sx, ac.y - sy, '•', Pri.Hud, Role.Hud, COLOUR.enemyFire, k, 0, FLAGS);
  canvas.put(ac.x + sx, ac.y + sy, '•', Pri.Hud, Role.Hud, COLOUR.enemyFire, k, 0, FLAGS);
}

function refreshReadout(view: DogView, state: HudState, target: number): void {
  if (target !== state.shownTarget || view.time - state.shownAt >= HUD.refresh) {
    state.shownTarget = target; state.shownAt = view.time;
    state.range = Math.round(view.aim.range); state.closing = Math.round(view.aim.closing);
  }
}

/** Brackets on an enemy; on the target its readout, and with `hull` >= 0 (?hud=full) its hull pips on the other side. */
function brackets(canvas: CellCanvas, proj: Projector, x: number, y: number, depth: number, isTarget: boolean, warm: boolean,
  state: HudState, hull: number, text?: CellCanvas): void {
  const cells = RAIDER.radius * proj.rows / (proj.tanY * depth);       // columns of the radius
  const m = isTarget ? 1 : 0;
  const hw = Math.max((DOG.bracketCols - 1) / 2, Math.ceil(cells)) + m;
  const hh = Math.max((DOG.bracketRows - 1) / 2, Math.ceil(cells / 2)) + m;
  const cx = Math.floor(x), cy = Math.floor(y);
  const rgb: Rgb = warm ? COLOUR.enemyFire : isTarget ? COLOUR.hudSel : COLOUR.hud;
  const k = isTarget || warm ? 1 : HUD.otherK;
  const flags = isTarget ? AIM : CRISP | INK, d = isTarget ? 0 : depth - RAIDER.radius;
  canvas.put(cx - hw, cy + hh, '┌', Pri.Hud, Role.Hud, rgb, k, d, flags);
  canvas.put(cx + hw, cy + hh, '┐', Pri.Hud, Role.Hud, rgb, k, d, flags);
  canvas.put(cx - hw, cy - hh, '└', Pri.Hud, Role.Hud, rgb, k, d, flags);
  canvas.put(cx + hw, cy - hh, '┘', Pri.Hud, Role.Hud, rgb, k, d, flags);
  if (!isTarget) return;
  // readout under the box (over it when there is no room): range, then ▼ closing / ▲ opening
  const c = state.closing, arrowCh = c > HUD.closingDead ? '▼' : c < -HUD.closingDead ? '▲' : '';
  const wR = digitCount(state.range), wC = digitCount(Math.abs(c)), width = wR + 1 + (arrowCh ? 1 : 0) + wC;
  const below = cy - hh - 1 >= 0;
  // the figures are the interface's (its bigger cells) where the page has a grid for it: placed by the box's screen position
  const t = text ?? canvas, rx = t.cols / canvas.cols, ry = t.rows / canvas.rows;
  const row = text ? (below ? Math.floor((cy - hh) * ry) - 1 : Math.floor((cy + hh + 1) * ry) + 1) : below ? cy - hh - 1 : cy + hh + 1;
  let col = (text ? Math.floor((cx + 0.5) * rx) : cx) - Math.floor(width / 2);
  col += t.digits(col, row, state.range, Pri.Hud, Role.Hud, COLOUR.hudSel, 1, FLAGS) + 1;
  const crgb = c >= -HUD.closingDead ? COLOUR.hudSel : COLOUR.hud, ck = c >= -HUD.closingDead ? 1 : HUD.otherK;
  if (arrowCh) t.put(col++, row, arrowCh, Pri.Hud, Role.Hud, crgb, ck, 0, FLAGS);
  t.digits(col, row, Math.abs(c), Pri.Hud, Role.Hud, crgb, ck, FLAGS);
  if (hull < 0) return;
  const n = Math.ceil(DOG.enemyHull / HUD.pipHull), on = Math.ceil(Math.max(0, hull) / HUD.pipHull);
  const prow = row < cy ? cy + hh + 1 : cy - hh - 1, p0 = cx - Math.floor(n / 2);
  for (let j = 0; j < n; j++) canvas.put(p0 + j, prow, j < on ? '█' : '░', Pri.Hud, Role.Hud, COLOUR.hud, j < on ? 0.8 : 0.5, 0, FLAGS);
}

/** The arrow cell for a direction (tw: camera-space unit x, y), on the ellipse inside the edges, into pb. */
export function arrowCell(proj: Projector, dx: number, dy: number, out: { x: number; y: number }): void {
  const A = proj.cols / 2 - HUD.arrowInCols, B = (proj.rows / 2 - HUD.arrowInRows) * 2; // square units (a row is 2)
  const r = 1 / Math.sqrt((dx / A) ** 2 + (dy / B) ** 2);
  out.x = Math.floor(proj.cols / 2 + r * dx); out.y = Math.floor(proj.rows / 2 + r * dy / 2);
}

function arrow(canvas: CellCanvas, proj: Projector, p: { x: number; y: number; z: number }, range: boolean,
  isTarget: boolean, warm: boolean, dist: number, text?: CellCanvas): void {
  proj.toward(p, tw);
  arrowCell(proj, tw.x, tw.y, pb);
  const side = Math.abs(tw.x) >= Math.abs(tw.y);
  const g = side ? (tw.x > 0 ? '▶' : '◀') : (tw.y > 0 ? '▲' : '▼');
  const rgb = warm ? COLOUR.enemyFire : isTarget ? COLOUR.hudSel : COLOUR.arrow;
  canvas.put(pb.x, pb.y, g, Pri.Hud, Role.Hud, rgb, 1, 0, FLAGS);
  if (!range) return;
  const w = digitCount(dist), t = text ?? canvas;
  const x = text ? Math.floor((pb.x + 0.5) * t.cols / canvas.cols) : pb.x, y = text ? Math.floor((pb.y + 0.5) * t.rows / canvas.rows) : pb.y;
  if (side) t.digits(tw.x > 0 ? x - 1 - w : x + 2, y, dist, Pri.Hud, Role.Hud, rgb, 1, FLAGS);
  else t.digits(x - Math.floor(w / 2), tw.y > 0 ? y - 1 : y + 1, dist, Pri.Hud, Role.Hud, rgb, 1, FLAGS);
}

/** Empty dark cells in [c0, c1) of a row where no instrument is. */
function gaps(canvas: CellCanvas, c0: number, c1: number, row: number): void {
  for (let c = c0; c < c1; c++) canvas.gap(c, row, Pri.Hud, Role.Hud, FLAGS);
}

/** `own`: the shield and hull bars here (the old pages); the joined game's status block (flightHud.ts) has them otherwise. */
function bars(canvas: CellCanvas, view: DogView, state: HudState, own: boolean): void {
  const pl = view.player, n = HUD.barCells;
  if (own) {
    const sh = Math.round(n * Math.max(0, Math.min(1, pl.shield / DOG.shield)));
    const hl = pl.hull > 0 ? Math.max(1, Math.round(n * Math.min(1, pl.hull / DOG.hull))) : 0;
    canvas.text(1, 2, 'SH', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
    canvas.text(1, 1, 'HL', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
    for (let i = 0; i < n; i++) {
      canvas.put(4 + i, 2, i < sh ? '█' : '░', Pri.Hud, Role.Hud, COLOUR.hud, i < sh ? 1 : 0.5, 0, FLAGS);
      canvas.put(4 + i, 1, i < hl ? '█' : '░', Pri.Hud, Role.Hud, hl <= n * 0.3 ? COLOUR.hit : COLOUR.hud, i < hl ? 1 : 0.5, 0, FLAGS);
    }
  gaps(canvas, 1, 4 + n, 2); gaps(canvas, 1, 4 + n, 1);
  }
  const top = canvas.rows - 2;
  canvas.text(1, top, 'KILLS', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  const w = canvas.digits(7, top, pl.kills, Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  canvas.text(9 + w, top, 'TIME', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  if (pl.alive) state.aliveFor = Math.max(0, view.time - pl.aliveSince);
  const tw = canvas.digits(14 + w, top, Math.floor(state.aliveFor), Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  // the gaps between words: dark, so the world does not show through them
  gaps(canvas, 1, 14 + w + tw, top);
  if (!pl.alive) {
    const s = HUD.death, c = Math.floor((canvas.cols - s.length) / 2), r = Math.floor(canvas.rows / 2) + 3;
    canvas.text(c, r, s, Pri.Hud, Role.Hit, COLOUR.hit, 1, FLAGS);
    gaps(canvas, c, c + s.length, r);
  }
}

// ------------------------------------------------------------------ the opening countdown (P14b)
/** "RAIDERS INBOUND  CONTACT IN n", one string a second (none made per frame), up to 12 s. */
const GRACE_TEXT: readonly string[] = Array.from({ length: 13 }, (_, n) => `RAIDERS INBOUND  CONTACT IN ${n}`);
/** The line to show with `left` seconds of grace left ('' when none). */
export function graceLine(left: number): string {
  return left > 0 ? GRACE_TEXT[Math.min(12, Math.ceil(left))] : '';
}
/** The countdown, centred about a third of the way down (rows count from the bottom); red in the last second. */
export function paintGrace(canvas: CellCanvas, left: number): void {
  const t = graceLine(left);
  if (!t || canvas.rows < 6) return;
  const x = Math.max(0, (canvas.cols - t.length) >> 1), y = Math.max(1, canvas.rows - 1 - Math.floor(canvas.rows * 0.3));
  canvas.text(x, y, t, Pri.Hud, Role.Hud, left <= 1 ? COLOUR.enemyFire : COLOUR.hudSel, 1, FLAGS);
  for (let j = -1; j <= t.length; j++) canvas.gap(x + j, y, Pri.Hud, Role.Hud, FLAGS);
}
