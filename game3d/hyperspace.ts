/** Hyperspace (blueprint A5, M3 T5): what follows a finished charge. A flash, then a tunnel of characters while the
 *  destination system is made ready behind it (its worlds, sky, far layer and first terrain), then the arrival in
 *  deep space facing the new star with its first body ahead. Pure: the phases and their times, the tunnel's cells and
 *  the arrival's place; gamePage.ts makes the system and draws the cells. */
import { type Vec3, cross, norm, v3 } from './math';

/** Seconds of the white flash that starts a jump. */
export const FLASH_S = 0.35;
/** The tunnel lasts at least this long, and as long as the destination takes to be ready... */
export const TUNNEL_MIN_S = 3;
/** ...but no longer than this: a destination still not ready is arrived at anyway (its tiles keep coming). */
export const TUNNEL_MAX_S = 12;
/** Seconds the tunnel takes to fade out over the new system. */
export const EXIT_S = 0.4;
/** The arrival's distance from the first body's centre, in its radii, and how far off the star's line it lies. */
export const ARRIVE_RADII = 7;
export const ARRIVE_OFF = 0.42;

/** How the ship goes: by its own drive (a charge, fuel spent), or thrown by a wormhole (D7: no fuel, a twisting violet
 *  tunnel, the arrival by the far end when there is one). */
export type HyperKind = 'jump' | 'wormhole';

export type Hyper =
  | { readonly phase: 'idle' }
  /** `to`: the system jumped to; `quiet`: no flash nor tunnel (a voyage continued in another system: only the cover). */
  | { readonly phase: 'flash'; readonly t: number; readonly to: number; readonly quiet: boolean; readonly kind: HyperKind }
  | { readonly phase: 'tunnel'; readonly t: number; readonly to: number; readonly quiet: boolean; readonly kind: HyperKind }
  | { readonly phase: 'exit'; readonly t: number };

export const HYPER_IDLE: Hyper = { phase: 'idle' };

/** A jump to system `to` begins (the charge has just ended). Quiet: the flash is skipped (its first step swaps) and
 *  the tunnel has no least time. */
export function startHyper(to: number, quiet = false, kind: HyperKind = 'jump'): Hyper {
  return { phase: 'flash', t: quiet ? FLASH_S : 0, to, quiet, kind };
}
/** Whether a jump under way spends fuel: a drive's (not a wormhole's, not a quiet continue). */
export function spendsFuel(h: Hyper): boolean { return h.phase === 'tunnel' && !h.quiet && h.kind === 'jump'; }

/** What a step asks of the page: 'swap' make the destination (now hidden behind the flash), 'arrive' show it. */
export type HyperEvent = 'swap' | 'arrive' | null;

/** `dt` seconds on; `ready`: the destination is whole (asked only in the tunnel). A quiet jump swaps on its first
 *  step and arrives as soon as it is ready. */
export function stepHyper(h: Hyper, dt: number, ready: boolean): { hyper: Hyper; event: HyperEvent } {
  const d = Math.max(0, dt);
  switch (h.phase) {
    case 'idle': return { hyper: h, event: null };
    case 'flash': {
      const t = h.t + d;
      if (t < FLASH_S) return { hyper: { ...h, t }, event: null };
      return { hyper: { phase: 'tunnel', t: 0, to: h.to, quiet: h.quiet, kind: h.kind }, event: 'swap' };
    }
    case 'tunnel': {
      const t = h.t + d, least = h.quiet ? 0 : TUNNEL_MIN_S;
      if ((t >= least && ready) || t >= TUNNEL_MAX_S) return { hyper: { phase: 'exit', t: 0 }, event: 'arrive' };
      return { hyper: { ...h, t }, event: null };
    }
    case 'exit': {
      const t = h.t + d;
      return { hyper: t >= EXIT_S ? HYPER_IDLE : { phase: 'exit', t }, event: null };
    }
  }
}

/** The flight stands (and the page's own keys wait) from the flash until the tunnel has faded. */
export function hyperBusy(h: Hyper): boolean { return h.phase !== 'idle'; }
/** The destination is behind the cover: the picture must not be shown. */
export function hyperCovers(h: Hyper): boolean { return h.phase === 'flash' || h.phase === 'tunnel'; }

/** The resources of the system left behind that a jump releases, given what the renderer holds now: every world
 *  layer that is not of a world of the new system, the tiles, the far layer and its worker. Pure over ids. */
export function staleWorlds<W>(held: Iterable<W>, next: ReadonlySet<W>): W[] {
  const out: W[] = [];
  for (const w of held) if (!next.has(w)) out.push(w);
  return out;
}

// ------------------------------------------------------------------ the tunnel's cells

const STREAKS = 90;
const RAMP = ' .:-=+*#';
/** Each streak's angle and phase, the same for every jump to a system (`seed`). */
function streak(seed: number, i: number): [number, number, number] {
  const h = (k: number): number => {
    let x = Math.imul(seed ^ 0x2545f491, 0x9e3779b1) ^ Math.imul(i * 4 + k + 1, 0x85ebca6b);
    x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12;
    return (x >>> 0) / 4294967296;
  };
  return [h(0) * Math.PI * 2, h(1), 0.6 + h(2) * 0.8];
}

/** The cell levels, kept between frames (grown when the screen is). */
let GRID = new Uint8Array(0);

/** The tunnel at `t` seconds for a grid of `cols` x `rows` cells (each twice as tall as wide): star lines rushing out
 *  from the vanishing point, faster the further out, and `label` written across the middle. One string per row.
 *  `twist` (radians a second; a wormhole's): the lines wind round the vanishing point, more near it. */
export function tunnelRows(cols: number, rows: number, t: number, seed: number, label = '', twist = 0, warp = 1): string[] {
  if (cols * rows > GRID.length) GRID = new Uint8Array(cols * rows);
  const grid = GRID.fill(0, 0, Math.max(0, cols * rows));
  const cx = cols / 2, cy = rows / 2, reach = Math.hypot(cx, cy * 2);
  for (let i = 0; i < STREAKS; i++) {
    const [a0, phase, speed] = streak(seed, i);
    const u = (phase + t * speed * 0.55) % 1, a = a0 + twist * t * (1.2 - u);
    // out from the middle ever faster: r grows as u squared, the line longer the further out
    const r0 = 2 + u * u * reach, r1 = r0 + 1 + u * u * reach * 0.35 * (0.3 + 0.7 * warp);   // P6b: short while the drive spins up
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let r = r0; r < r1; r += 0.7) {
      const x = Math.floor(cx + ca * r), y = Math.floor(cy + sa * r / 2);
      if (x < 0 || y < 0 || x >= cols || y >= rows) break;
      const k = 1 + Math.min(RAMP.length - 2, Math.floor((r - r0) / (r1 - r0 + 1e-6) * 2 + u * 5));
      if (k > grid[y * cols + x]) grid[y * cols + x] = k;
    }
  }
  // the glow at the vanishing point
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const d = Math.hypot(x + 0.5 - cx, (y + 0.5 - cy) * 2);
    if (d < 3) grid[y * cols + x] = Math.max(grid[y * cols + x], d < 1.5 ? 7 : 5);
  }
  const out: string[] = [];
  for (let y = 0; y < rows; y++) {
    let s = '';
    for (let x = 0; x < cols; x++) s += RAMP[grid[y * cols + x]];
    out.push(s);
  }
  if (label && rows > 4) {
    const y = Math.min(rows - 2, Math.floor(rows * 0.72)), text = ` ${label} `.slice(0, cols);
    const x0 = Math.max(0, Math.floor((cols - text.length) / 2));
    out[y] = out[y].slice(0, x0) + text + out[y].slice(x0 + text.length);
  }
  return out;
}

// ------------------------------------------------------------------ the arrival

export interface Arrival { readonly pos: Vec3; readonly fwd: Vec3; readonly up: Vec3 }

/** Where a ship arrives at a body of radius `radius` (centre at the origin), the star in direction `sun`: in deep space
 *  ARRIVE_RADII out on the far side from the star, a little off its line so the body is seen beside the star, nose
 *  to the star. */
export function arrivalPose(radius: number, sun: Readonly<Vec3>): Arrival {
  const s = norm(v3(), v3(sun.x, sun.y, sun.z));
  const helper = Math.abs(s.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const side = norm(v3(), cross(v3(), s, helper));
  const d = radius * ARRIVE_RADII;
  const pos = v3((-s.x + side.x * ARRIVE_OFF) * d, (-s.y + side.y * ARRIVE_OFF) * d, (-s.z + side.z * ARRIVE_OFF) * d);
  const k = d / Math.hypot(pos.x, pos.y, pos.z);
  pos.x *= k; pos.y *= k; pos.z *= k;
  const up = norm(v3(), cross(v3(), side, s));
  return { pos, fwd: s, up };
}

// ------------------------------------------------------------------ P6b: the tunnel's ease and colour

/** Seconds the tunnel takes to reach full speed. */
export const WARP_IN_S = 1.2;
/** How far into its speed the tunnel is at `t` seconds: 0.35 at the start, 1 from WARP_IN_S on (a linear ramp). */
export function warpAt(t: number): number { return 0.35 + 0.65 * Math.max(0, Math.min(1, t / WARP_IN_S)); }
/** The tunnel's own clock: the integral of warpAt, so the lines speed up without a jump. */
export function warpTime(t: number): number {
  const x = Math.max(0, t);
  return 0.35 * x + 0.65 * (x < WARP_IN_S ? x * x / (2 * WARP_IN_S) : x - WARP_IN_S / 2);
}
/** The tunnel's colour for a star tint (STAR_TINT): the 'r,g,b' text of the characters (bright) and of their glow,
 *  pulled toward the star's colour from the default blue-white. */
export function tunnelColours(tint: ArrayLike<number>): { fg: string; glow: string } {
  const c = (i: number): number => Math.max(0.4, Math.min(1.6, tint[i] || 1));
  const mix = (base: number, i: number, k: number): number => Math.max(0, Math.min(255, Math.round(base * (1 + (c(i) - 1) * k))));
  return { fg: `rgb(${mix(170, 0, 0.9)},${mix(205, 1, 0.9)},${mix(255, 2, 0.9)})`, glow: `rgb(${mix(58, 0, 1.4)},${mix(92, 1, 1.4)},${mix(255, 2, 1.4)})` };
}
