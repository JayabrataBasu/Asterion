/** Sites (blueprint A9, M4 D4): the galaxy's points of interest of a system (2D `StarSystem.pois`), placed in 3D among
 *  its bodies, with what a Voyage knows of each. The sites themselves; each kind's staging and effects are in hazards, salvage, largeSites and surfaceSignals.
 *
 *  Placement is deterministic from the galaxy seed, the system and the site's own seed: the 2D bearing of the site from
 *  the star, its 2D distance read as a share of the system's extent (the farthest body), a height off the plane from
 *  its seed; then, if that spot is too near a body (its ring, its moon's orbit) or another site, turned round the star
 *  and moved in or out by draws from the site's own generator until it is clear. Positions are in the system's
 *  coordinates, as the bodies' (system.ts); a flight reads them from the active body (`Sites.look`), as SystemFlight's
 *  `rel` reads the bodies, so they stay right across a change of body.
 *
 *  A Voyage keeps what it learned in the galaxy's scan list as 2D does: -1 - i a site scanned, -1000 - i a site
 *  resolved (visited). A quiet signal is hidden until heard: hold the scan key near it (LISTEN_RANGE) for LISTEN_TIME.
 *  Pure: no DOM, no graphics; nothing is made per frame. */
import { Rng, hash2 } from '../src/core/util';
import { FRAGMENTS, type Galaxy, POI_NAME, POI_VALUE, Poi, type PoiDef } from '../src/sim/galaxy';
import { type Vec3, v3 } from './math';
import { MOON_RADIUS2D, ORBIT_RADII } from './moon';
import { OUTER_RADII } from './ring';
import { SCALE } from './scale';
import type { Body, LocalSystem } from './system';

/** What is known of a site. */
export type SiteState = 'hidden' | 'known' | 'scanned' | 'resolved';

export interface Site {
  /** Its index in the system's `pois`: its id. */
  readonly index: number;
  /** Poi (src/sim/galaxy.ts). */
  readonly kind: number;
  /** Where it is in the system's coordinates. */
  readonly pos: Readonly<Vec3>;
  readonly seed: number;
  /** A wormhole's far system, else -1. */
  readonly link: number;
  state: SiteState;
}

/** The radar's and the world marker's glyph per kind (Poi order), from the atlas's set, each its own and none the
 *  radar's own marks (● body, ○ moon, ◉ target, ◆ course, ▪ far, ▲ ship). */
export const SITE_GLYPH: readonly string[] = ['!', '□', '✦', '◇', '@', '≈', '%', '*', '»', '¤', '?'];
/** The marker's colour per kind (above 1 glows). */
export const SITE_RGB: readonly (readonly [number, number, number])[] = [
  [2.2, 0.6, 0.4], [1.2, 1.2, 1.4], [1.4, 1.6, 2.4], [0.8, 0.9, 1.3], [2.0, 0.6, 2.2], [0.8, 1.4, 2.4],
  [1.9, 1.3, 0.6], [1.6, 2.0, 2.2], [1.0, 1.9, 1.0], [2.2, 2.0, 1.2], [0.7, 1.8, 1.6],
];

/** A site's centre stands at least this far out from a body's keep-out (keepOut). Wider than a deep-space arrival
 *  (7 radii, hyperspace.ts) of every land world. */
export const SITE_CLEAR = 60_000;
/** Two sites at least this far apart. */
export const SITE_APART = 50_000;
/** Heights off the plane, at most. */
export const SITE_HEIGHT = 40_000;
/** The 2D distances of a site from its star (galaxy.ts: 900 to 2900) map onto these shares of the system's extent. */
export const NEAR_SHARE = 0.3, FAR_SHARE = 1.1;
/** A site is scanned from this near (a third of a body's sensor range, scan.ts 90 000 from the surface). */
export const SITE_SCAN_RANGE = 30_000;
/** A quiet signal is heard with the scan key held this near, for this long. */
export const LISTEN_RANGE = 60_000, LISTEN_TIME = 1.5;
/** A known site is reached (resolved) this near. */
export const VISIT_RANGE = 2_500;
const TRIES = 96;
/** A rogue planet is reached this many of its radii over its surface (low over its land). */
export const ROGUE_REACH_K = 1.15;

/** What placing needs of a system: its id, bodies, sites and galaxy seed (a LocalSystem, or one being made). Rogue
 *  planets (bodies standing at their sites) are not counted. */
export type SiteSystem = Pick<LocalSystem, 'id' | 'bodies' | 'pois' | 'galaxySeed'>;

/** How far round a body nothing else may be: its ring's outer edge, its moon's orbit and the moon, else itself. */
export function keepOut(b: Body): number {
  const moon = b.moon ? ORBIT_RADII * b.radius + MOON_RADIUS2D * SCALE.radiusK : 0;
  const ring = b.ring ? OUTER_RADII * b.radius : 0;
  return Math.max(b.radius, moon, ring);
}

/** The system's extent: its farthest body's distance from the star, in the plane. */
export function extentOf(system: SiteSystem): number {
  let e = 1;
  for (const b of system.bodies) if (b.rogue === undefined) e = Math.max(e, Math.hypot(b.pos.x, b.pos.z));
  return e;
}

/** Whether a point is clear of every body and of the sites placed so far. */
export function clearAt(system: SiteSystem, placed: readonly Site[], x: number, y: number, z: number): boolean {
  for (const b of system.bodies) {
    if (b.rogue !== undefined) continue;   // a rogue planet stands at its own site (system.ts)
    if (Math.hypot(x - b.pos.x, y - b.pos.y, z - b.pos.z) < keepOut(b) + SITE_CLEAR) return false;
  }
  for (const s of placed) if (Math.hypot(x - s.pos.x, y - s.pos.y, z - s.pos.z) < SITE_APART) return false;
  return true;
}

/** The sites of a system, placed. Every one is 'known' but a quiet signal ('hidden'); a Voyage's record sets them on
 *  (stateFrom). The same for the same galaxy seed, system and POIs. */
export function placeSites(system: SiteSystem, pois: readonly PoiDef[] = system.pois, galaxySeed = system.galaxySeed): Site[] {
  const extent = extentOf(system), out: Site[] = [];
  pois.forEach((p, i) => {
    const r = new Rng((Math.imul(galaxySeed ^ 0x51ed27, 0x9e3779b1) ^ Math.imul(system.id + 1, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35)
      ^ Math.floor(p.seed * 0x7fffffff)) >>> 0);
    const d2 = Math.hypot(p.x, p.y), share = Math.max(0, Math.min(1, (d2 - 900) / 2000));
    let a = Math.atan2(p.y, p.x), d = extent * (NEAR_SHARE + (FAR_SHARE - NEAR_SHARE) * share);
    let h = (r.next() * 2 - 1) * SITE_HEIGHT;
    let x = Math.cos(a) * d, z = Math.sin(a) * d;
    for (let t = 0; t < TRIES && !clearAt(system, out, x, h, z); t++) {
      // round the star by a golden turn, and in or out within the extent
      a += 2.39996; d = extent * (NEAR_SHARE + (FAR_SHARE - NEAR_SHARE) * r.next()); h = (r.next() * 2 - 1) * SITE_HEIGHT;
      x = Math.cos(a) * d; z = Math.sin(a) * d;
    }
    out.push({ index: i, kind: p.kind, pos: v3(Math.round(x), Math.round(h), Math.round(z)), seed: p.seed, link: p.link,
      state: p.kind === Poi.Signal ? 'hidden' : 'known' });
  });
  return out;
}

/** A distress beacon's tasks (M5d H1), decided by its seed: SALVAGE only (fly close and salvage it), SIGNAL only (scan it: its
 *  data or lore is its pay) or both (scan to reveal, then salvage; finished when both are done). A finished one is gone. */
export const enum BeaconKind { Salvage = 0, Signal = 1, Both = 2 }
export const BEACON_TAG: readonly string[] = ['! SALVAGE', '! SIGNAL', '! SIGNAL+SALVAGE'];
export function beaconKindOf(seed: number): BeaconKind { return Math.min(2, Math.floor(hash2(Math.floor(seed * 1e6) + 1, 0xbea) * 3)) as BeaconKind; }
export const beaconNeedsScan = (k: BeaconKind): boolean => k !== BeaconKind.Salvage;
export const beaconNeedsSalvage = (k: BeaconKind): boolean => k !== BeaconKind.Signal;
/** The kinds that leave the world once their tasks are done (a distress beacon, a derelict: scrap picked, log read). */
export const vanishesWhenDone = (kind: number): boolean => kind === Poi.Beacon || kind === Poi.Derelict;
/** The tint of each beacon kind (above 1 glows): salvage green, signal violet, both pink-white. */
export const BEACON_RGB: readonly (readonly [number, number, number])[] = [[0.6, 1.9, 0.7], [1.7, 0.8, 2.3], [2.3, 1.6, 1.8]];
/** The colour of a site's marker (a beacon's by its kind, else the kind's). */
export const siteTint = (kind: number, seed: number): readonly [number, number, number] =>
  kind === Poi.Beacon ? BEACON_RGB[beaconKindOf(seed)] : SITE_RGB[kind] ?? SITE_RGB[10];
/** "! SALVAGE", "! SIGNAL", "! SIGNAL+SALVAGE" for a beacon, else ''. */
export const siteTag = (kind: number, seed: number): string => kind === Poi.Beacon ? BEACON_TAG[beaconKindOf(seed)] : '';

/** The scan-list key of a site scanned, and of one resolved (2D explore.ts). */
export const siteKey = (i: number): number => -1 - i;
export const resolvedKey = (i: number): number => -1000 - i;
/** A distress beacon salvaged (salvage.ts re-exports it): the beacon is finished for good, with or without its resolve. */
export const salvagedKey = (i: number): number => -3000 - i;
/** The site index of a scan key that is a site's (scanned), else -1. */
export function siteOfKey(key: number): number { return key < 0 && key > -1000 ? -1 - key : -1; }

/** What a Voyage's record says of site `i` of `kind`: `heard` for a quiet signal heard this visit. */
export function stateFrom(kind: number, i: number, scanned: readonly number[], heard: boolean, seed = 0): SiteState {
  if (scanned.includes(resolvedKey(i))) return 'resolved';
  if (kind === Poi.Beacon) {
    // done by its kind's tasks, whether or not the page has settled it (a fight or a jump came between)
    const bk = beaconKindOf(seed), sc = scanned.includes(siteKey(i)), sv = scanned.includes(salvagedKey(i));
    if (bk === BeaconKind.Salvage ? sv : bk === BeaconKind.Signal ? sc : sc && sv) return 'resolved';
  }
  if (scanned.includes(siteKey(i))) return 'scanned';
  return kind === Poi.Signal && !heard ? 'hidden' : 'known';
}

/** A site's name and data value (2D POI_NAME, POI_VALUE). */
export const siteName = (kind: number): string => POI_NAME[kind] ?? 'SIGNAL';
export const siteValue = (kind: number): number => POI_VALUE[kind] ?? 30;

/** A system's sites in a flight: their states, where they are from the active body, listening and visiting. */
export class Sites {
  readonly list: readonly Site[];
  /** Each site's centre from the active body (look): the same vectors for the whole flight. */
  readonly rel: readonly Vec3[];
  /** Set by the page in a Voyage of this system; off (Free flight), nothing of the sites shows or acts. */
  enabled = false;
  /** Kinds that are not resolved by arriving: their own staging decides (salvage.ts: the beacon, the derelict, the nomads). */
  readonly manual = new Set<number>();
  /** Quiet signals heard this visit, and the seconds listened to each so far. */
  private readonly heard: Uint8Array;
  private readonly listened: Float32Array;
  /** The marker names (`QUIET SIGNAL`), made once. */
  readonly names: readonly string[];
  /** A rogue planet's radius by site (the body standing there, system.ts), else 0: it is scanned and reached from its
   *  surface, as a body is. */
  readonly radius: Float32Array;

  constructor(readonly system: LocalSystem, list: readonly Site[] = placeSites(system)) {
    this.list = list;
    this.rel = list.map(() => v3());
    this.heard = new Uint8Array(list.length);
    this.listened = new Float32Array(list.length);
    this.names = list.map(s => siteName(s.kind));
    this.radius = new Float32Array(list.length);
    for (const b of system.bodies) if (b.rogue !== undefined && b.rogue < list.length) this.radius[b.rogue] = b.radius;
  }

  get count(): number { return this.list.length; }

  /** The sites seen from a body at `origin` (system coordinates). Allocates nothing. */
  look(origin: Readonly<Vec3>): void {
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i].pos, r = this.rel[i];
      r.x = p.x - origin.x; r.y = p.y - origin.y; r.z = p.z - origin.z;
    }
  }

  /** The states from the Voyage's record of this system. Allocates nothing. */
  sync(scanned: readonly number[]): void {
    for (let i = 0; i < this.list.length; i++) { const s = this.list[i] as Site; s.state = stateFrom(s.kind, i, scanned, this.heard[i] === 1, s.seed); }
  }

  /** Shown (radar, map, marker, target, scan) when enabled and not hidden. A finished distress beacon or derelict is gone from
   *  all of them, for good: the state is read from the saved record at every visit. */
  shown(i: number): boolean {
    if (!this.enabled || i < 0 || i >= this.list.length) return false;
    const s = this.list[i];
    return s.state !== 'hidden' && !(s.state === 'resolved' && vanishesWhenDone(s.kind));
  }

  /** Whether a scan can be offered for site `i`: a SALVAGE-only beacon has nothing to read. */
  scannable(i: number): boolean {
    const s = this.list[i];
    return !!s && !(s.kind === Poi.Beacon && !beaconNeedsScan(beaconKindOf(s.seed)));
  }

  /** Listening: `held` the scan key, `pos` the ship (active body's coordinates). Returns a quiet signal just heard,
   *  else -1. Allocates nothing. */
  listen(dt: number, held: boolean, pos: Readonly<Vec3>): number {
    if (!this.enabled) return -1;
    for (let i = 0; i < this.list.length; i++) {
      const s = this.list[i];
      if (s.state !== 'hidden') continue;
      const near = this.distance(i, pos) < LISTEN_RANGE;
      if (held && near) this.listened[i] += dt;
      else this.listened[i] = Math.max(0, this.listened[i] - dt);
      if (this.listened[i] >= LISTEN_TIME) { this.heard[i] = 1; (s as Site).state = 'known'; return i; }
    }
    return -1;
  }

  /** How far a listen has come, 0..1, for the most heard hidden signal (the radar's ring while listening). */
  listening(): number {
    let f = 0;
    for (let i = 0; i < this.list.length; i++) if (this.list[i].state === 'hidden') f = Math.max(f, this.listened[i] / LISTEN_TIME);
    return Math.min(1, f);
  }

  /** A known or scanned site the ship at `pos` has reached, not yet resolved, else -1. Wormholes are left to largeSites (a
   *  wormhole throws the ship on). Allocates nothing. */
  reached(pos: Readonly<Vec3>): number {
    if (!this.enabled) return -1;
    for (let i = 0; i < this.list.length; i++) {
      const s = this.list[i];
      if ((s.state !== 'known' && s.state !== 'scanned') || s.kind === Poi.Wormhole || this.manual.has(s.kind)) continue;
      if (this.distance(i, pos) < VISIT_RANGE + this.radius[i] * ROGUE_REACH_K) return i;
    }
    return -1;
  }

  /** Distance from `pos` to site `i`. */
  distance(i: number, pos: Readonly<Vec3>): number {
    const r = this.rel[i], x = r.x - pos.x, y = r.y - pos.y, z = r.z - pos.z;
    return Math.sqrt(x * x + y * y + z * z);   // not Math.hypot: it is called every frame
  }
}

/** What reaching a site gave: a lore fragment (its index, -1 none), a ship log ('' none), and the line to show. */
export interface Resolved { frag: number; log: string; text: string }

/** Site `i` of the flown system reached in a Voyage: recorded as resolved (it stays so on later visits, 2D's -1000 - i),
 *  and its lore taken (Galaxy.lore: quiet signals and some derelicts give fragments, derelicts logs; both kept in the
 *  galaxy's state, which the save holds). Null when the galaxy is elsewhere or the site was already resolved. */
export function resolveSite(g: Galaxy, system: LocalSystem, i: number): Resolved | null {
  const def = system.pois[i];
  if (!def || g.st.current !== system.id || !g.recordScan(resolvedKey(i))) return null;
  const lore = g.lore(def, system.id);
  const text = lore.frag >= 0 ? `FRAGMENT RECOVERED ${g.st.frags.length} OF ${FRAGMENTS.length}`
    : lore.log ? 'SHIP LOG RECOVERED' : `${siteName(def.kind)} REACHED`;
  return { frag: lore.frag, log: lore.log, text };
}
