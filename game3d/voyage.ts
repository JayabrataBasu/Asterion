/** A Voyage (blueprint A2, M3 T2): the persistent game state of the 3D game: a Galaxy (seed, current system and the
 *  visited / known fog are its state), the fuel, the ship and the pilot clock. Saved under its own key; the 2D save is
 *  never read or written. Serialising and parsing are pure; the storage is passed in. */
import { Galaxy } from '../src/sim/galaxy';
import { type Hull, HULL_MAX, SHIELD_MAX, newHull, relaunch } from './voyageHull';

export const SAVE_KEY = 'asterion3d.voyage.v1';
export const BACKUP_PREFIX = 'asterion3d.voyage.v1.bak.';
/** 2: data, scrap, hull and shield (M4 D1); a version 1 save has none and loads with 0 and a whole ship. */
export const SAVE_VERSION = 2;
/** The Wren's tank: the 2D value (src/sim/ships.ts WREN.fuelMax, pinned by a test). */
export const WREN_FUEL = 100;
export const SHIPS: readonly string[] = ['wren'];
/** The most one stretch between two stamps adds to the pilot clock (a sleeping tab does not count), seconds. */
export const CLOCK_STRETCH = 120;
/** The galaxy a new voyage has unless the page asks for another. */
export const DEFAULT_SEED = 1;

export class Voyage {
  readonly galaxy: Galaxy;
  fuel = WREN_FUEL;
  ship = 'wren';
  /** Pilot clock: seconds played. */
  clock = 0;
  /** Unsold survey data (lost on destruction) and scrap (kept); both spent or sold in M5. */
  data = 0;
  scrap = 0;
  /** The ship's hull and shield (voyageHull.ts). */
  readonly hull: Hull = newHull();
  private last = -1;

  constructor(seed: number, saved?: unknown) { this.galaxy = new Galaxy(seed, saved); }

  /** Moves the clock on to `nowMs` (the page's clock), counting at most CLOCK_STRETCH seconds since the last stamp. */
  stamp(nowMs: number): void {
    if (this.last >= 0) this.clock += Math.max(0, Math.min(CLOCK_STRETCH, (nowMs - this.last) / 1000));
    this.last = nowMs;
  }
}

export function newVoyage(seed = DEFAULT_SEED): Voyage { return new Voyage(seed); }

export function serialiseVoyage(v: Voyage): string {
  return JSON.stringify({ v: SAVE_VERSION, seed: v.galaxy.seed, galaxy: v.galaxy.state(), fuel: v.fuel, ship: v.ship, clock: v.clock,
    data: v.data, scrap: v.scrap, hull: v.hull.hull, shield: v.hull.shield });
}

export type Parsed = { kind: 'ok'; voyage: Voyage } | { kind: 'corrupt' } | { kind: 'newer' };

/** Older versions are brought up to the current one here (none exist yet). */
function migrate(o: Record<string, unknown>): Record<string, unknown> {
  if (o.v === 1) return { ...o, v: 2, data: 0, scrap: 0, hull: HULL_MAX, shield: SHIELD_MAX };
  return o;
}

const stock = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, x) : 0);

export function parseVoyage(text: string): Parsed {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { kind: 'corrupt' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { kind: 'corrupt' };
  const o = raw as Record<string, unknown>;
  if (typeof o.v !== 'number' || !Number.isInteger(o.v) || o.v < 1) return { kind: 'corrupt' };
  if (o.v > SAVE_VERSION) return { kind: 'newer' };
  const m = migrate(o);
  const { seed, galaxy, fuel, ship, clock } = m;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || !galaxy || typeof galaxy !== 'object') return { kind: 'corrupt' };
  if ((galaxy as { seed?: unknown }).seed !== seed || (galaxy as { gv?: unknown }).gv !== 1) return { kind: 'corrupt' };
  if (typeof ship !== 'string' || !SHIPS.includes(ship) || typeof fuel !== 'number' || typeof clock !== 'number') return { kind: 'corrupt' };
  if (!Number.isFinite(fuel) || !Number.isFinite(clock)) return { kind: 'corrupt' };
  const v = new Voyage(seed, galaxy);
  v.ship = ship;
  v.fuel = Math.min(WREN_FUEL, Math.max(0, fuel));
  v.clock = Math.max(0, clock);
  v.data = stock(m.data); v.scrap = stock(m.scrap);
  // a hull of 0 was never saved (a destruction relaunches at once); a hand-made one is made live
  v.hull.hull = typeof m.hull === 'number' && Number.isFinite(m.hull) ? Math.min(HULL_MAX, Math.max(1, m.hull)) : HULL_MAX;
  v.hull.shield = typeof m.shield === 'number' && Number.isFinite(m.shield) ? Math.min(SHIELD_MAX, Math.max(0, m.shield)) : SHIELD_MAX;
  v.hull.calm = 0; // loading heals nothing: the waits start again
  return { kind: 'ok', voyage: v };
}

/** The part of localStorage used. */
export interface VoyageStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type Loaded =
  | { kind: 'none' }
  | { kind: 'ok'; voyage: Voyage }
  /** The save could not be used; its text is kept at `backupKey` (null: the copy failed) and the save itself is left as it was. */
  | { kind: 'aside'; reason: 'corrupt' | 'newer'; backupKey: string | null };

/** Copies `text` to a backup key not yet used (the same text again reuses its key). Null if the store refuses. */
function keepAside(s: VoyageStorage, text: string): string | null {
  try {
    for (let n = 1; n < 1000; n++) {
      const key = BACKUP_PREFIX + n, had = s.getItem(key);
      if (had === text) return key;
      if (had === null) { s.setItem(key, text); return key; }
    }
  } catch { /* full or refused */ }
  return null;
}

export function loadVoyage(s: VoyageStorage): Loaded {
  let text: string | null;
  try { text = s.getItem(SAVE_KEY); } catch { return { kind: 'none' }; }
  if (text === null) return { kind: 'none' };
  const r = parseVoyage(text);
  if (r.kind === 'ok') return r;
  return { kind: 'aside', reason: r.kind, backupKey: keepAside(s, text) };
}

/** Writes the save. False if the store refused. */
export function saveVoyage(s: VoyageStorage, v: Voyage): boolean {
  try { s.setItem(SAVE_KEY, serialiseVoyage(v)); return true; } catch { return false; }
}

/** Removes the save (never a backup). */
export function eraseVoyage(s: VoyageStorage): void {
  try { s.removeItem(SAVE_KEY); } catch { /* nothing to do */ }
}

// ---- save hooks: each stamps the clock, then writes. `nowMs`: the page's clock.
export function onArrive(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }
export function onJump(v: Voyage, s: VoyageStorage, to: number, nowMs: number): boolean {
  v.galaxy.arrive(to);
  v.stamp(nowMs);
  return saveVoyage(s, v);
}
/** A scan was recorded: the data and the galaxy's scanned list are saved at once. */
export function onScan(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }
export function onPause(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }
export function onLeave(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }

/** The ship is destroyed: unsold data is lost (scrap and everything else stay), the ship is back at HELIX with hull and
 *  shield refilled and a reserve tank, and the voyage is saved at once. */
export function onDestroyed(v: Voyage, s: VoyageStorage, nowMs: number): boolean {
  v.data = 0;
  v.fuel = relaunch(v.hull, v.fuel);
  v.galaxy.arrive(0); // HELIX (system.ts HOME_SYSTEM, not imported to keep this module light)
  v.stamp(nowMs);
  return saveVoyage(s, v);
}
