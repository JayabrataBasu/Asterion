/** The dogfight's instruments (D 5 "Instruments", lean set): the aim cross with an empty centre, the lead diamond,
 *  corner brackets on every enemy, the target box with range and closing speed, arrows toward off-screen enemies,
 *  the hit marker, shield and hull bars, kills and time alive, and the death text. Incoming-fire arcs and the
 *  `full` extras beyond ranges on every arrow are T13's. Pure painter over a DogView; no allocation per frame. */
import { COLOUR, CRISP, type CellCanvas, DARK, NEVER_HIDDEN, Pri, type Projector, type Rgb, Role } from './dogCells';
import { DOG } from './dogConfig';
import { noseOf } from './dogMath';
import { DogEv, type DogView, EState, ROOM, evSlot } from './dogTypes';
import { v3 } from './math';
import { RAIDER } from './meshes';

export type HudMode = 'min' | 'full';

export const HUD = Object.freeze({
  /** The target readout changes at most this often (4 a second). */
  refresh: 0.25,
  /** The hit marker × shows this long after your last hit. */
  hitFor: 0.15,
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
});

export interface HudState {
  /** The readout as shown, and when it was last refreshed (target -1: none shown). */
  shownTarget: number; range: number; closing: number; shownAt: number;
  /** Events read so far, the time of the last frame, when the hit marker goes, time alive at death. */
  cursor: number; lastTime: number; hitUntil: number; aliveFor: number;
}
export function newHudState(): HudState {
  return { shownTarget: -1, range: 0, closing: 0, shownAt: -Infinity, cursor: 0, lastTime: -Infinity, hitUntil: -Infinity, aliveFor: 0 };
}

const FLAGS = NEVER_HIDDEN | CRISP | DARK;
const pa = { x: 0, y: 0, depth: 0 }, pb = { x: 0, y: 0, depth: 0 };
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

/** Whether enemy i is alive and in play. */
const alive = (view: DogView, i: number): boolean => i >= 0 && i < view.foes && i < ROOM.enemies && view.enemies[i].state !== EState.Dead;

export function paintHud(canvas: CellCanvas, proj: Projector, view: DogView, state: HudState, mode: HudMode): void {
  readEvents(view, state);
  const aim = view.aim, target = alive(view, aim.target) ? aim.target : -1;
  const hasCross = crossCell(proj, view, pb);
  const cx = pb.x, cy = pb.y;

  // lead diamond first, so the cross never replaces it (a tie keeps the first)
  if (target >= 0 && aim.hasLead && view.player.alive && proj.project(aim.lead, pa)) {
    const solid = hasCross && Math.abs(Math.floor(pa.x) - cx) <= HUD.solidCells && Math.abs(Math.floor(pa.y) - cy) <= HUD.solidCells
      && aim.range < HUD.solidRange;
    canvas.put(pa.x, pa.y, solid ? '◆' : '◇', Pri.Hud, Role.Hud, solid ? COLOUR.hudSel : COLOUR.hud, 1, 0, FLAGS);
  }
  if (hasCross && view.player.alive) {
    const g = DOG.crossGapCols, r = DOG.crossGapRows;
    canvas.put(cx - g, cy, '─', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, FLAGS);
    canvas.put(cx + g, cy, '─', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, FLAGS);
    canvas.put(cx, cy + r, '│', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, FLAGS);
    canvas.put(cx, cy - r, '│', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, FLAGS);
    if (view.time < state.hitUntil) {
      for (let k = 0; k < 4; k++) canvas.put(cx + (k & 1 ? 1 : -1), cy + (k & 2 ? 1 : -1), '×', Pri.Hud, Role.Hit, COLOUR.hit, 1, 0, FLAGS);
    }
  }

  // brackets on every enemy on screen, the target's box with its readout; arrows for the rest
  refreshReadout(view, state, target);
  for (let i = 0; i < view.foes && i < ROOM.enemies; i++) {
    const e = view.enemies[i];
    if (e.state === EState.Dead) continue;
    const front = proj.project(e.pos, pa);
    const on = front && pa.x >= 0 && pa.x < proj.cols && pa.y >= 0 && pa.y < proj.rows;
    const isTarget = i === target, warm = e.charge > 0;
    if (on) brackets(canvas, proj, pa.x, pa.y, pa.depth, isTarget, warm, state);
    else arrow(canvas, proj, e.pos, isTarget || mode === 'full', isTarget, warm, aimRange(view, i));
  }

  bars(canvas, view, state);
}

/** The distance to enemy i (the target's from the aim record). */
function aimRange(view: DogView, i: number): number {
  const e = view.enemies[i], dx = e.pos.x - view.shipPos.x, dy = e.pos.y - view.shipPos.y, dz = e.pos.z - view.shipPos.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function readEvents(view: DogView, state: HudState): void {
  const ev = view.events;
  if (view.time < state.lastTime) { state.cursor = ev.total; state.hitUntil = -Infinity; state.shownAt = -Infinity; }
  state.lastTime = view.time;
  if (ev.total < state.cursor) state.cursor = ev.total;
  if (ev.total - state.cursor > ROOM.events) state.cursor = ev.total - ROOM.events;
  for (; state.cursor < ev.total; state.cursor++) {
    const s = evSlot(state.cursor), k = ev.kind[s];
    if (k === DogEv.Restart) { state.hitUntil = -Infinity; state.shownAt = -Infinity; state.shownTarget = -1; }
    else if ((k === DogEv.EnemyHit || k === DogEv.EnemyKill) && ev.who[s] >= 0) state.hitUntil = Math.max(state.hitUntil, ev.t[s] + HUD.hitFor);
  }
}

function refreshReadout(view: DogView, state: HudState, target: number): void {
  if (target !== state.shownTarget || view.time - state.shownAt >= HUD.refresh) {
    state.shownTarget = target; state.shownAt = view.time;
    state.range = Math.round(view.aim.range); state.closing = Math.round(view.aim.closing);
  }
}

function brackets(canvas: CellCanvas, proj: Projector, x: number, y: number, depth: number, isTarget: boolean, warm: boolean, state: HudState): void {
  const cells = RAIDER.radius * proj.rows / (proj.tanY * depth);       // columns of the radius
  const m = isTarget ? 1 : 0;
  const hw = Math.max((DOG.bracketCols - 1) / 2, Math.ceil(cells)) + m;
  const hh = Math.max((DOG.bracketRows - 1) / 2, Math.ceil(cells / 2)) + m;
  const cx = Math.floor(x), cy = Math.floor(y);
  const rgb: Rgb = warm ? COLOUR.enemyFire : isTarget ? COLOUR.hudSel : COLOUR.hud;
  const k = isTarget || warm ? 1 : HUD.otherK;
  const flags = isTarget ? FLAGS : CRISP, d = isTarget ? 0 : depth - RAIDER.radius;
  canvas.put(cx - hw, cy + hh, '┌', Pri.Hud, Role.Hud, rgb, k, d, flags);
  canvas.put(cx + hw, cy + hh, '┐', Pri.Hud, Role.Hud, rgb, k, d, flags);
  canvas.put(cx - hw, cy - hh, '└', Pri.Hud, Role.Hud, rgb, k, d, flags);
  canvas.put(cx + hw, cy - hh, '┘', Pri.Hud, Role.Hud, rgb, k, d, flags);
  if (!isTarget) return;
  // readout under the box (over it when there is no room): range, then ▼ closing / ▲ opening
  const c = state.closing, arrowCh = c > HUD.closingDead ? '▼' : c < -HUD.closingDead ? '▲' : '';
  const wR = digitCount(state.range), wC = digitCount(Math.abs(c)), width = wR + 1 + (arrowCh ? 1 : 0) + wC;
  const row = cy - hh - 1 >= 0 ? cy - hh - 1 : cy + hh + 1;
  let col = cx - Math.floor(width / 2);
  col += canvas.digits(col, row, state.range, Pri.Hud, Role.Hud, COLOUR.hudSel, 1, FLAGS) + 1;
  const crgb = c >= -HUD.closingDead ? COLOUR.hudSel : COLOUR.hud, ck = c >= -HUD.closingDead ? 1 : HUD.otherK;
  if (arrowCh) canvas.put(col++, row, arrowCh, Pri.Hud, Role.Hud, crgb, ck, 0, FLAGS);
  canvas.digits(col, row, Math.abs(c), Pri.Hud, Role.Hud, crgb, ck, FLAGS);
}

/** The arrow cell for a direction (tw: camera-space unit x, y), on the ellipse inside the edges, into pb. */
export function arrowCell(proj: Projector, dx: number, dy: number, out: { x: number; y: number }): void {
  const A = proj.cols / 2 - HUD.arrowInCols, B = (proj.rows / 2 - HUD.arrowInRows) * 2; // square units (a row is 2)
  const r = 1 / Math.sqrt((dx / A) ** 2 + (dy / B) ** 2);
  out.x = Math.floor(proj.cols / 2 + r * dx); out.y = Math.floor(proj.rows / 2 + r * dy / 2);
}

function arrow(canvas: CellCanvas, proj: Projector, p: { x: number; y: number; z: number }, range: boolean,
  isTarget: boolean, warm: boolean, dist: number): void {
  proj.toward(p, tw);
  arrowCell(proj, tw.x, tw.y, pb);
  const side = Math.abs(tw.x) >= Math.abs(tw.y);
  const g = side ? (tw.x > 0 ? '▶' : '◀') : (tw.y > 0 ? '▲' : '▼');
  const rgb = warm ? COLOUR.enemyFire : isTarget ? COLOUR.hudSel : COLOUR.arrow;
  canvas.put(pb.x, pb.y, g, Pri.Hud, Role.Hud, rgb, 1, 0, FLAGS);
  if (!range) return;
  const w = digitCount(dist);
  if (side) canvas.digits(tw.x > 0 ? pb.x - 1 - w : pb.x + 2, pb.y, dist, Pri.Hud, Role.Hud, rgb, 1, FLAGS);
  else canvas.digits(pb.x - Math.floor(w / 2), tw.y > 0 ? pb.y - 1 : pb.y + 1, dist, Pri.Hud, Role.Hud, rgb, 1, FLAGS);
}

/** Empty dark cells in [c0, c1) of a row where no instrument is. */
function gaps(canvas: CellCanvas, c0: number, c1: number, row: number): void {
  for (let c = c0; c < c1; c++) canvas.gap(c, row, Pri.Hud, Role.Hud, FLAGS);
}

function bars(canvas: CellCanvas, view: DogView, state: HudState): void {
  const pl = view.player, n = HUD.barCells;
  const sh = Math.round(n * Math.max(0, Math.min(1, pl.shield / DOG.shield)));
  const hl = pl.hull > 0 ? Math.max(1, Math.round(n * Math.min(1, pl.hull / DOG.hull))) : 0;
  canvas.text(1, 2, 'SH', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  canvas.text(1, 1, 'HL', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  for (let i = 0; i < n; i++) {
    canvas.put(4 + i, 2, i < sh ? '█' : '░', Pri.Hud, Role.Hud, COLOUR.hud, i < sh ? 1 : 0.5, 0, FLAGS);
    canvas.put(4 + i, 1, i < hl ? '█' : '░', Pri.Hud, Role.Hud, hl <= n * 0.3 ? COLOUR.hit : COLOUR.hud, i < hl ? 1 : 0.5, 0, FLAGS);
  }
  const top = canvas.rows - 2;
  canvas.text(1, top, 'KILLS', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  const w = canvas.digits(7, top, pl.kills, Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  canvas.text(9 + w, top, 'TIME', Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  if (pl.alive) state.aliveFor = Math.max(0, view.time - pl.aliveSince);
  const tw = canvas.digits(14 + w, top, Math.floor(state.aliveFor), Pri.Hud, Role.Hud, COLOUR.hud, 1, FLAGS);
  // the gaps between words: dark, so the world does not show through them
  gaps(canvas, 1, 4 + n, 2); gaps(canvas, 1, 4 + n, 1); gaps(canvas, 1, 14 + w + tw, top);
  if (!pl.alive) {
    const s = HUD.death, c = Math.floor((canvas.cols - s.length) / 2), r = Math.floor(canvas.rows / 2) + 3;
    canvas.text(c, r, s, Pri.Hud, Role.Hit, COLOUR.hit, 1, FLAGS);
    gaps(canvas, c, c + s.length, r);
  }
}
