/** Salvage and story sites (blueprint A9, M4 D6): the distress beacon (salvage, and half the time an ambush), the
 *  derelict (salvage along its hull, a ship log, maybe a lane fragment), derelict cargo caches seeded across the system,
 *  the nomad fleet (a slow neutral convoy). The quiet signal's fragment is D4's (sites.ts resolveSite).
 *  Pure: no DOM, no graphics; the page feeds `Salvage.step` the Voyage clock and the ship and applies what it finds
 *  (siteDraw.ts paints the staging). Deterministic from the galaxy seed, the system, the site's seed and the clock; a
 *  site's data is made when the ship comes within range and let go beyond it, all of it with the Game on a jump.
 *
 *  2D rules pinned (src/sim/sim.ts triggerPoi, seedCache):
 *    beacon    four scrap of 8 (32); an ambush of three drones when the site's seed is under 0.5
 *    derelict  eight scrap of 10 (80) along the hull
 *    cache     a sector holds one with chance 1 - 0.72; four scrap of 8 (32) and a repair of 2
 *    nomads    four slow haulers, neutral */
import { Rng, hash2 } from '../src/core/util';
import { COMMODITIES, Poi } from '../src/sim/galaxy';
import { axes, draw, segment } from './hazards';
import { type Vec3, v3 } from './math';
import { type Site, type Sites, VISIT_RANGE, salvagedKey, extentOf, keepOut, BeaconKind, beaconKindOf, beaconNeedsSalvage, vanishesWhenDone } from './sites';
import type { LocalSystem } from './system';
import { MODS } from './shipMods';

/** Scrap a beacon gives (2D: four pieces of 8) and the raiders of an ambush (2D: three drones). */
export const BEACON_SCRAP = 32, AMBUSH_FOES = 3;
/** The ambush: half the time, by the site's own seed (2D `seed < 0.5`). */
export const ambushAt = (seed: number): boolean => seed < 0.5;
/** A derelict: pieces of scrap along the hull (2D: eight of 10), one every PIECE_SECONDS near the hull. */
export const DERELICT_PIECES = 8, PIECE_SCRAP = 10, PIECE_SECONDS = 0.5;
export const DERELICT_SCRAP = DERELICT_PIECES * PIECE_SCRAP;
/** The piece at which a derelict also gives a repair, and its hull (pickups.ts delivers it; once per site, as the pieces are). */
export const DERELICT_REPAIR_AT = 4, DERELICT_REPAIR = 3;
/** The hull's length, and how near its axis counts as along it. */
export const HULL_LEN = 3200, HULL_NEAR = 700;
/** Caches: slots a system tries (each with 2D's chance), what one holds, and the magnet's reach. */
export const CACHE_SLOTS = 8, CACHE_CHANCE = 1 - 0.72, CACHE_SCRAP = 32, CACHE_HEAL = 2, CACHE_MAGNET = 400;
/** The scan-list keys (2D scanned list): a cache taken, a beacon salvaged. */
export const cacheKey = (n: number): number => -2000 - n;
export { salvagedKey };
/** The convoy: ships, the circle it keeps round its site, its speed (a third of the Wren's 118 u/s), the gap between ships,
 *  and how near counts as meeting it. */
export const CONVOY_SHIPS = 4, CONVOY_R = 5_000, CONVOY_SPEED = 40, CONVOY_GAP = 140, MEET_RANGE = 1_500;
/** Staging is made and drawn within this range of a site (let go beyond 1.25 times it). */
export const LIVE_RANGE: Readonly<Record<number, number>> = { [Poi.Beacon]: 60_000, [Poi.Derelict]: 80_000, [Poi.Nomads]: 80_000 };
export const CACHE_LIVE = 40_000;
export const isSalvageKind = (k: number): boolean => k === Poi.Beacon || k === Poi.Derelict || k === Poi.Nomads;

const TAU = Math.PI * 2;
const rngOf = (...n: number[]): Rng => {
  let h = 0x811c9dc5;
  for (const x of n) h = Math.imul(h ^ (x | 0), 0x01000193) ^ (h >>> 13);
  return new Rng((h >>> 0) || 1);
};

// ================================================================== caches
export interface Cache { readonly n: number; readonly pos: Readonly<Vec3> }

/** The system's cargo caches: slot `n` of CACHE_SLOTS holds one with chance CACHE_CHANCE; near a body or in open space,
 *  clear of every body and site. The same for the same galaxy seed and system. */
export function placeCaches(system: LocalSystem, sites: readonly Site[] = [], galaxySeed = system.galaxySeed): Cache[] {
  const out: Cache[] = [], extent = extentOf(system);
  for (let n = 0; n < CACHE_SLOTS; n++) {
    const r = rngOf(galaxySeed, system.id, n, 0xcac4e);
    if (r.next() >= CACHE_CHANCE) continue;
    const nearBody = r.next() < 0.5;
    for (let t = 0; t < 24; t++) {
      let x: number, y: number, z: number;
      const a = r.next() * TAU, u = r.next() * 2 - 1, s = Math.sqrt(1 - u * u);
      if (nearBody) {
        const b = system.bodies[Math.floor(r.next() * system.bodies.length)], d = keepOut(b) * (1.3 + r.next()) + 4_000 + r.next() * 6_000;
        x = b.pos.x + Math.cos(a) * s * d; y = b.pos.y + u * d * 0.5; z = b.pos.z + Math.sin(a) * s * d;
      } else {
        const d = extent * (0.15 + r.next() * 1.0);
        x = Math.cos(a) * d; y = (r.next() * 2 - 1) * 15_000; z = Math.sin(a) * d;
      }
      let ok = true;
      for (const b of system.bodies) if (Math.hypot(x - b.pos.x, y - b.pos.y, z - b.pos.z) < keepOut(b) + 1_500) { ok = false; break; }
      for (const q of sites) if (ok && Math.hypot(x - q.pos.x, y - q.pos.y, z - q.pos.z) < 6_000) ok = false;
      if (ok) { out.push({ n, pos: v3(Math.round(x), Math.round(y), Math.round(z)) }); break; }
    }
  }
  return out;
}

// ================================================================== convoy
const ca = v3(), cb = v3();
/** Ship `k` of a nomad convoy from its site's centre at clock `t`: a slow circle of CONVOY_R in a plane fixed by the
 *  site's seed, ships CONVOY_GAP apart along it, alternate ones a little off the plane. A function of the clock and the
 *  seed alone. */
export function convoyOffset(seed: number, t: number, k: number, out: Vec3): Vec3 {
  axes(seed, 8, ca, cb);
  const a = TAU * draw(seed, 10) + t * CONVOY_SPEED / CONVOY_R - k * CONVOY_GAP / CONVOY_R, c = Math.cos(a) * CONVOY_R, s = Math.sin(a) * CONVOY_R;
  const nx = ca.y * cb.z - ca.z * cb.y, ny = ca.z * cb.x - ca.x * cb.z, nz = ca.x * cb.y - ca.y * cb.x, off = k & 1 ? 70 : -70;
  out.x = ca.x * c + cb.x * s + nx * off; out.y = ca.y * c + cb.y * s + ny * off; out.z = ca.z * c + cb.z * s + nz * off;
  return out;
}

/** What a scanned nomad fleet says (the trade itself is trade.ts nomadTrade): the good it wants. */
export function tradeStub(seed: number): string {
  const c = COMMODITIES[Math.floor(hash2(Math.floor(seed * 1e6), 77) * COMMODITIES.length)];
  return `NOMADS WANT ${c}`;
}

// ================================================================== derelict
/** The hull's axis and its side (unit vectors, from the site's seed). */
export function hullAxes(seed: number, e1: Vec3, e2: Vec3): void { axes(seed, 9, e1, e2); }
const ha = v3(), hb = v3(), near = v3();
/** Distance from `pos` to the hull's axis segment, the hull centred on `centre`. */
export function hullDistance(seed: number, centre: Readonly<Vec3>, pos: Readonly<Vec3>): number {
  hullAxes(seed, ha, hb);
  const h = HULL_LEN / 2;
  return Math.sqrt(segment(centre.x - ha.x * h, centre.y - ha.y * h, centre.z - ha.z * h, centre.x + ha.x * h, centre.y + ha.y * h, centre.z + ha.z * h, pos.x, pos.y, pos.z, near));
}

// ================================================================== in a flight
export type AlertLevel = 'low' | 'critical';
export const ALERT = {
  beacon: 'DISTRESS BEACON - APPROACH TO SALVAGE',
  beaconSignal: 'DISTRESS BEACON - HOLD Q TO SCAN',
  beaconScanFirst: 'DISTRESS BEACON - SCAN IT FIRST (Q)',
  derelict: 'DERELICT AHEAD - FLY ALONG THE HULL',
  salvaging: 'SALVAGING - STAY CLOSE TO THE HULL',
  nomads: 'NOMAD FLEET - NEUTRAL, THEY WILL NOT FIRE',
  cache: 'CARGO CACHE NEARBY - FLY THROUGH IT',
} as const;
const NEAR_CUE = 20_000;

export class Salvage {
  /** What the last step found: scrap and hull to add, and events (site or cache index, -1 none). */
  scrap = 0; heal = 0;
  /** Where this step's derelict pieces are (between the hull and the ship). */
  readonly scrapAt = v3();
  beacon = -1; derelict = -1; nomad = -1; cache = -1;
  alert = ''; alertLevel: AlertLevel = 'low';
  readonly caches: readonly Cache[];
  /** Each cache's centre from the active body (look) and whether it is taken. */
  readonly cacheRel: readonly Vec3[];
  readonly cacheTaken: Uint8Array;
  /** Per site: in range (made and drawn); a beacon salvaged (the record's); the pieces of a derelict taken so far and the
   *  time toward the next. */
  readonly live: Uint8Array;
  readonly salvaged: Uint8Array;
  readonly pieces: Int32Array;
  readonly progress: Float32Array;
  /** Per site: its beacon or convoy already met this visit. */
  private readonly fired: Uint8Array;
  /** The derelicts' pieces already loaded from the Voyage's record (once a visit). */
  private loaded = false;
  /** A nomad fleet's ships from the active body, by site index: made in range, let go beyond it. */
  readonly ships: (Vec3[] | null)[];
  readonly liveCache: Uint8Array;
  private readonly prev = v3(); private havePrev = false;
  private readonly tmp = v3(); private readonly nr = v3();

  constructor(readonly sites: Sites, caches: readonly Cache[] = []) {
    const n = sites.count;
    this.caches = caches;
    this.cacheRel = caches.map(() => v3());
    this.cacheTaken = new Uint8Array(CACHE_SLOTS);
    this.live = new Uint8Array(n); this.salvaged = new Uint8Array(n); this.fired = new Uint8Array(n);
    this.pieces = new Int32Array(n); this.progress = new Float32Array(n);
    this.ships = sites.list.map(() => null);
    this.liveCache = new Uint8Array(caches.length);
  }

  /** The caches seen from a body at `origin`. Allocates nothing. */
  look(origin: Readonly<Vec3>): void {
    for (let i = 0; i < this.caches.length; i++) {
      const p = this.caches[i].pos, r = this.cacheRel[i];
      r.x = p.x - origin.x; r.y = p.y - origin.y; r.z = p.z - origin.z;
    }
  }

  /** What the Voyage's record says (its scan list for this system): caches taken, beacons salvaged. Allocates nothing. */
  sync(scanned: readonly number[]): void {
    for (let n = 0; n < CACHE_SLOTS; n++) this.cacheTaken[n] = scanned.includes(cacheKey(n)) ? 1 : 0;
    for (let i = 0; i < this.salvaged.length; i++) this.salvaged[i] = scanned.includes(salvagedKey(i)) ? 1 : 0;
  }

  /** Takes up the pieces of each derelict taken in earlier visits (once a visit; `saved(site)` is the Voyage's record). */
  loadPieces(saved: (site: number) => number): void {
    if (this.loaded) return;
    this.loaded = true;
    for (let i = 0; i < this.pieces.length; i++) if (this.sites.list[i].kind === Poi.Derelict) this.pieces[i] = Math.max(this.pieces[i], Math.min(DERELICT_PIECES, saved(i)));
  }

  idle(): void { this.scrap = 0; this.heal = 0; this.beacon = this.derelict = this.nomad = this.cache = -1; this.alert = ''; this.alertLevel = 'low'; this.havePrev = false; }

  /** A new voyage in the same Game: this visit's progress is forgotten. */
  reset(): void { this.loaded = false; this.fired.fill(0); this.pieces.fill(0); this.progress.fill(0); this.cacheTaken.fill(0); this.dispose(); this.idle(); }

  /** Lets go of every site's data (the Game ends: a jump). */
  dispose(): void { this.ships.fill(null); this.live.fill(0); this.liveCache.fill(0); }

  private offer(text: string, level: AlertLevel = 'low'): void { if (!this.alert || level === 'critical') { this.alert = text; this.alertLevel = level; } }

  /** One step of `dt` seconds at the Voyage clock `t`, the ship at `pos` (the active body's coordinates). Allocates nothing
   *  once a fleet's ships are made. */
  step(t: number, dt: number, pos: Readonly<Vec3>): void {
    this.scrap = 0; this.heal = 0; this.beacon = this.derelict = this.nomad = this.cache = -1; this.alert = ''; this.alertLevel = 'low';
    const sites = this.sites;
    if (!sites.enabled) { this.dispose(); this.havePrev = false; return; }
    const jx = pos.x - this.prev.x, jy = pos.y - this.prev.y, jz = pos.z - this.prev.z, far = 30_000 * dt + 50;
    if (!this.havePrev || jx * jx + jy * jy + jz * jz > far * far) { this.prev.x = pos.x; this.prev.y = pos.y; this.prev.z = pos.z; }
    this.havePrev = true;
    for (let i = 0; i < sites.count; i++) {
      const s = sites.list[i], kind = s.kind;
      if (!isSalvageKind(kind) || s.state === 'hidden') continue;
      if (vanishesWhenDone(kind) && s.state === 'resolved') { this.live[i] = 0; this.ships[i] = null; continue; }   // finished: gone
      const d = sites.distance(i, pos), range = LIVE_RANGE[kind];
      if (d < range) this.live[i] = 1; else if (d > range * 1.25) { this.live[i] = 0; this.ships[i] = null; }
      if (kind === Poi.Beacon) this.beaconAt(i, s, d);
      else if (kind === Poi.Derelict) this.derelictAt(i, s, d, dt, pos);
      else this.nomadAt(i, s, d, t, pos);
    }
    this.cachesAt(pos);
    this.prev.x = pos.x; this.prev.y = pos.y; this.prev.z = pos.z;
  }

  private beaconAt(i: number, s: Site, d: number): void {
    if (s.state === 'resolved') return;
    const bk = beaconKindOf(s.seed);
    if (!beaconNeedsSalvage(bk)) { if (d < NEAR_CUE * 2) this.offer(ALERT.beaconSignal); return; }   // a signal beacon: only the scan counts
    if (bk === BeaconKind.Both && s.state !== 'scanned') { if (d < NEAR_CUE * 2) this.offer(ALERT.beaconScanFirst); return; }   // salvage waits for the scan
    if (d < VISIT_RANGE) { if (!this.fired[i]) { this.fired[i] = 1; this.beacon = i; } }
    else if (d < NEAR_CUE * 2) this.offer(ALERT.beacon);
  }

  private derelictAt(i: number, s: Site, d: number, dt: number, pos: Readonly<Vec3>): void {
    if (s.state === 'resolved' || this.pieces[i] >= DERELICT_PIECES || d > NEAR_CUE * 2) return;
    if (hullDistance(s.seed, this.sites.rel[i], pos) > HULL_NEAR) { this.progress[i] = Math.max(0, this.progress[i] - dt * 0.5); this.offer(ALERT.derelict); return; }
    this.offer(ALERT.salvaging);
    this.scrapAt.x = (near.x + pos.x) / 2; this.scrapAt.y = (near.y + pos.y) / 2; this.scrapAt.z = (near.z + pos.z) / 2;
    this.progress[i] += dt;
    while (this.progress[i] >= PIECE_SECONDS && this.pieces[i] < DERELICT_PIECES) {
      this.progress[i] -= PIECE_SECONDS; this.pieces[i]++; this.scrap += PIECE_SCRAP;
      if (this.pieces[i] === DERELICT_REPAIR_AT) this.heal += DERELICT_REPAIR;
      if (this.pieces[i] >= DERELICT_PIECES) this.derelict = i;
    }
  }

  /** The convoy's ships at clock `t` (made in range, `ships[i]`); met when the ship is within MEET_RANGE of one. */
  private nomadAt(i: number, s: Site, d: number, t: number, pos: Readonly<Vec3>): void {
    if (!this.live[i]) return;
    let a = this.ships[i];
    if (!a) { a = []; for (let k = 0; k < CONVOY_SHIPS; k++) a.push(v3()); this.ships[i] = a; }
    const r = this.sites.rel[i], o = this.tmp;
    let met = false;
    for (let k = 0; k < CONVOY_SHIPS; k++) {
      convoyOffset(s.seed, t, k, o);
      const p = a[k]; p.x = r.x + o.x; p.y = r.y + o.y; p.z = r.z + o.z;
      const dx = p.x - pos.x, dy = p.y - pos.y, dz = p.z - pos.z;
      if (dx * dx + dy * dy + dz * dz < MEET_RANGE * MEET_RANGE) met = true;
    }
    if (d < NEAR_CUE * 2) this.offer(ALERT.nomads);
    if (met && s.state !== 'resolved' && !this.fired[i]) { this.fired[i] = 1; this.nomad = i; }
  }

  private cachesAt(pos: Readonly<Vec3>): void {
    const p = this.prev;
    for (let i = 0; i < this.caches.length; i++) {
      const c = this.caches[i];
      if (this.cacheTaken[c.n]) { this.liveCache[i] = 0; continue; }
      const r = this.cacheRel[i], dx = r.x - pos.x, dy = r.y - pos.y, dz = r.z - pos.z, d2 = dx * dx + dy * dy + dz * dz;
      this.liveCache[i] = d2 < CACHE_LIVE * CACHE_LIVE ? 1 : 0;
      if (!this.liveCache[i]) continue;
      // swept, so a cruise step cannot skip it
      if (segment(p.x, p.y, p.z, pos.x, pos.y, pos.z, r.x, r.y, r.z, this.nr) < (CACHE_MAGNET * MODS.magnet) * (CACHE_MAGNET * MODS.magnet)) {
        this.cacheTaken[c.n] = 1; this.cache = c.n; this.scrap += CACHE_SCRAP; this.heal += CACHE_HEAL;
      } else if (d2 < NEAR_CUE * NEAR_CUE) this.offer(ALERT.cache);
    }
  }
}
