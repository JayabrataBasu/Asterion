/** A Voyage (blueprint A2, M3 T2): the persistent game state of the 3D game: a Galaxy (seed, current system and the
 *  visited / known fog are its state), the fuel, the ship and the pilot clock. Saved under its own key; the 2D save is
 *  never read or written. Serialising and parsing are pure; the storage is passed in. */
import { Galaxy, COMMODITIES } from '../src/sim/galaxy';
import { WREN, shipById } from '../src/sim/ships';
import { type Hull, HULL_MAX, SHIELD_MAX, newHull, relaunch } from './voyageHull';
import { cleanAch } from './achievements';
import { NAME_MAX, cleanName, nameId } from './naming';
import { type Lots, cleanLots, newLots } from './lots';
import { type Job, cleanDone, cleanJobs, cleanRep, newRep } from './jobSave';
import { RICH_KEPT, richnessOf } from './richness';
import { loadoutFor } from './weaponTable';
import { type GuideSave, cleanGuide, guideForOld, newGuide } from './onboard';
import { type Base, RESPAWN_LEVEL, cleanBase, cleanVaults } from './homeBase';
import { type Prices, cleanPrices, noteMarket, pricesToJson } from './priceMemory';
import { EPOCH_S } from './market';
import { type LifeStats, MODULE_MAX, MODULE_N, moduleMult, newLevels, newLifeStats, parseLifeStats } from './economy';

export const SAVE_KEY = 'asterion3d.voyage.v1';
export const BACKUP_PREFIX = 'asterion3d.voyage.v1.bak.';
/** 2: data, scrap, hull and shield (M4 D1); a version 1 save has none and loads with 0 and a whole ship. 3: the names given
 *  to discoveries and the order systems were last scanned in (M4 D3); an older save has none and loads with none. */
export const SAVE_VERSION = 16;
/** (Version 4, M4 F: per site progress that outlives a visit, `Voyage.taken`: derelict pieces 'p', belt scrap 'b'; an
 *  older save loads with none.) (Version 5, M5 E2: `docked` at the current system's station and `docks`, the systems
 *  whose station was docked at; an older save loads flying, with none.) */
/** (Version 6, M5 E3: `stats`, the lifetime figures the ship unlocks read, with the jumps made; an older save has them
 *  worked out from what it holds: systems visited and scans recorded, the rest 0. E4 adds module levels and parts.) */
/** (Version 7, M5 E4: `levels`, the level 0-5 of each of the ten modules (economy.ts order), and `parts`, the salvage parts held; an
 *  older save has none and loads with 0.) */
/** (Version 8, M5 E5: `cargo`, the units held of each of the six goods, and `paid`, the scrap paid for what is held (for the average price shown);
 *  an older save has none and loads with an empty hold.) */
/** (Version 16, P15b: `prices`, the buy and sell price of each good last seen at each station with the pilot clock of the sighting (priceMemory.ts); an older save has none and learns them again on its next docks. The market's drift reads `galaxy.tick`, set from the clock.) */
/** (Version 15, P7c: `vol` and `crys`, the volatiles and crystals carried, `vaults`, the materials stored at each station, and `base`, the home base (homeBase.ts; null until claimed); an older save has none of them and loads with 0, no vault and no base.) */
/** (Version 14, P7a: `owned`, the hulls bought (the Wren always), `ship` is now the one flown, `ach`, the achievements unlocked, and the lifetime stats gain
 *  `distance`, `trades`, `deaths` and `earned`; an older save owns the Wren, has none of the new figures, and its already earned achievements are marked seen silently.) */
/** (Version 13, P5: `guide`, the first-hour guide's steps seen done, tips shown and switch (onboard.ts); an older save of a pilot who has played gets all of them done, a fresh one starts the guide.) */
/** (Version 12, M6 I3: `missiles`, the missiles in the magazine; an older save has none and loads with 0 (its weapon modules were at level
 *  0, as they were not for sale). It is cut to the magazine the module levels give.) */
/** (Version 11, M6 I1: `ore`, the ore held, and `rich`, the ore each system's rocks have already given (richness.ts); an older save has
 *  none and loads with 0 ore and untouched rocks. Migration only adds; a save is never rewritten before it is loaded and played.) */
/** (Version 10, fix I3: `lots`, where each good held was bought, so a delivery needs goods from elsewhere; an older save has them unrecorded, which count as from elsewhere.) */
/** (Version 9, M5 E6: `rep`, the standing with the four factions (-1 to 1), `jobs`, the active contracts, and `done`, the offers
 *  already done or turned away; an older save has none and loads with neutral standing and no jobs.) */
/** The most names a save keeps. */
export const NAMES_MAX = 500;
/** The most site progress entries a save keeps. */
export const TAKEN_MAX = 2000;
/** The Wren's tank: the 2D value (src/sim/ships.ts WREN.fuelMax, pinned by a test). */
export const WREN_FUEL = 100;
export const SHIPS: readonly string[] = ['wren', 'needle', 'anvil', 'sextant', 'mule', 'shade', 'magpie', 'hive'];
/** The most one stretch between two stamps adds to the pilot clock (a sleeping tab does not count), seconds. */
export const CLOCK_STRETCH = 120;
/** The galaxy a new voyage has unless the page asks for another. */
export const DEFAULT_SEED = 1;

/** A fresh galaxy seed (1 to 999999: short enough to read out and type). `rnd`: a number in [0, 1). */
export function randomSeed(rnd: number = Math.random()): number { return 1 + Math.min(999_998, Math.floor(rnd * 999_999)); }
/** The seed a typed text stands for: digits are the number itself (1 to 2^31-1), anything else is hashed (FNV-1a); none for empty text. */
export function parseSeed(text: string): number | null {
  const t = text.trim().toUpperCase();
  if (!t) return null;
  if (/^\d{1,9}$/.test(t)) { const n = Number(t); return n >= 1 && n <= 2_147_483_647 ? n : null; }
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 1) || 1;
}

/** The lifetime stats of a Voyage (economy.ts) and the jumps made. */
export type VoyageStats = LifeStats & {
  jumps: number;
  /** P7a: world units flown, goods units bought and sold, ships lost, and every scrap that came in (gross: found, sold, paid). */
  distance: number; trades: number; deaths: number; earned: number;
};
export const newVoyageStats = (): VoyageStats => ({ ...newLifeStats(), systems: 1, jumps: 0, distance: 0, trades: 0, deaths: 0, earned: 0 });
const pos0 = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(1e9, Math.floor(n)) : 0);

/** The hold of the Wren (src/sim/ships.ts cargo). */
export const HOLD_CAP = WREN.cargo;
export const GOODS = COMMODITIES.length;

/** Module indices (economy.ts MODULE_DEFS `up`). */
const HULL_PLATING = 1, TANKS = 9;

export class Voyage {
  readonly galaxy: Galaxy;
  fuel = WREN_FUEL;
  ship = 'wren';
  /** Pilot clock: seconds played. */
  clock = 0;
  /** Unsold survey data (lost on destruction) and scrap (kept); both spent or sold in M5. */
  data = 0;
  /** Scrap held; every rise is counted into `stats.earned` (a gross figure: found, sold, paid, refunded). */
  get scrap(): number { return this.scrapHeld; }
  set scrap(n: number) { if (n > this.scrapHeld && this.counting) this.stats.earned += Math.floor(n - this.scrapHeld); this.scrapHeld = n; }
  private scrapHeld = 0;
  /** False while a save is being read, so that loading counts no income. */
  counting = true;
  /** Ore from shattered rocks (M6 I1): sold at a station; since P7c it shares the materials bay and is lost on destruction unless stored in a vault. */
  ore = 0;
  /** P7c materials: volatiles (comets, gas scoops) and crystals (pulsar, ion storm, rogue finds, dreadnoughts). Ore, volatiles and crystals share the MATERIALS
   *  BAY (`bayCap`); all three are lost on destruction like cargo, unless stored in a vault. */
  volatiles = 0;
  crystals = 0;
  /** Materials stored per station (by system id) as [ore, volatiles, crystals]: free, unlimited, safe (progression design section 8). */
  readonly vaults = new Map<number, [number, number, number]>();
  /** P15b: the prices last seen at each station's board (priceMemory.ts), by system. */
  prices: Prices = new Map();
  /** The home base (homeBase.ts), null until claimed. */
  base: Base | null = null;
  /** The missiles in the magazine (M6 I3): refilled at a station for scrap, cut to the magazine the Missiles module gives. */
  missiles = 0;
  /** Per system, the ore its rocks have given so far (richness.ts); never lowered, so re-entering does not refill it. */
  readonly rich = new Map<number, number>();
  /** The epoch each system last sent a pirate pack in (foes.ts spent); not saved: only for this page's life. */
  readonly packs = new Map<number, number>();
  /** The ship's hull and shield (voyageHull.ts). */
  readonly hull: Hull = newHull();
  /** The names the pilot gave discoveries, by `nameId(system, scan key)`; a catalogue name stays where there is none. */
  readonly names = new Map<string, string>();
  /** The systems scanned in, the one scanned in last at the end (the codex lists the newest first). */
  readonly recent: number[] = [];
  /** Per site progress that outlives a visit, by `${system}:${tag}${site}`: a derelict's pieces taken (tag 'p'), the scrap a
   *  belt has given for good (tag 'b'). */
  readonly taken = new Map<string, number>();
  /** Docked at the station of the current system (stations.ts): Continue opens there. A new voyage begins docked at
   *  HELIX's (blueprint A4). */
  docked = false;
  /** The systems whose station has been docked at, in the order first docked. */
  readonly docks: number[] = [];
  /** Salvage parts held (derelicts, wrecks, megastructures; spent on module levels 4 and 5). */
  parts = 0;
  /** The units held of each good (COMMODITIES order) and the scrap paid for them; lost on destruction, kept on Continue. */
  readonly cargo: number[] = new Array(GOODS).fill(0);
  readonly paid: number[] = new Array(GOODS).fill(0);
  /** Where the goods held were bought, per good (lots.ts; version 10): a delivery takes only goods from outside its destination. */
  lots: Lots = newLots(GOODS);
  /** Standing with the four factions, -1 to 1 (jobs.ts). */
  rep: number[] = newRep();
  /** The active contracts (at most three) and the offers already done or turned away (kept so a board does not repeat them). */
  jobs: Job[] = [];
  done: string[] = [];
  /** The level 0-5 of each module (economy.ts MODULE_DEFS order). */
  readonly levels: number[] = newLevels();
  /** Lifetime figures (scans, survey data sold, scrap collected, systems visited, jumps): kept and saved. */
  readonly stats: VoyageStats = newVoyageStats();
  /** The hulls owned (the Wren always, first) and the achievements unlocked (achievements.ts ids, in the order earned). */
  owned: string[] = ['wren'];
  ach: string[] = [];
  /** The first-hour guide's progress (onboard.ts). */
  guide: GuideSave = newGuide();
  /** Counts the changes of `names`, for the page's flight to see (not saved). */
  namesRev = 0;
  private last = -1;

  constructor(seed: number, saved?: unknown) { this.galaxy = new Galaxy(seed, saved); }

  /** The most fuel the tank holds with the fuel tanks installed. */
  get fuelMax(): number { return Math.round(shipById(this.ship).fuelMax * moduleMult(TANKS, this.levels[TANKS])); }
  /** The most hull with the hull plating installed. */
  get hullMax(): number { return Math.round(shipById(this.ship).hullMax * moduleMult(HULL_PLATING, this.levels[HULL_PLATING])); }
  /** The shield of the hull flown, and its hold. */
  get shieldMax(): number { return shipById(this.ship).shieldMax; }
  get holdCap(): number { return shipById(this.ship).cargo; }

  /** Salvage parts found: added. */
  findParts(n: number): void { if (n > 0 && Number.isFinite(n)) this.parts += Math.floor(n); }

  /** Scrap found (a pickup, a salvage, a find): added, and counted as collected. Selling data does not count. */
  collect(n: number): void {
    if (!(n > 0) || !Number.isFinite(n)) return;
    this.scrap += n; this.stats.scrap += Math.floor(n);
  }

  /** The materials bay (design section 8): the Wren 40 units in all, +8 per hull plating level; other hulls twice their hold (at least 24). */
  get bayCap(): number { return Math.max(24, shipById(this.ship).cargo * 2) + 8 * (this.levels[HULL_PLATING] ?? 0); }
  get bayUsed(): number { return this.ore + this.volatiles + this.crystals; }
  get bayRoom(): number { return Math.max(0, this.bayCap - this.bayUsed); }
  /** Ore found (a pickup): added as far as the bay has room; the units kept are returned. */
  collectOre(n: number): number { if (!(n > 0) || !Number.isFinite(n)) return 0; const k = Math.min(n, this.bayRoom); this.ore += k; return k; }
  /** Volatiles and crystals found: whole units, as far as the bay has room; the units kept are returned. */
  collectVolatiles(n: number): number { const k = Math.min(Math.max(0, Math.floor(n)), Math.floor(this.bayRoom)); this.volatiles += k; return k; }
  collectCrystals(n: number): number { const k = Math.min(Math.max(0, Math.floor(n)), Math.floor(this.bayRoom)); this.crystals += k; return k; }
  /** The ore the rocks of `system` still hold. */
  richLeft(system: number): number { return Math.max(0, richnessOf(this.galaxy.seed, system) - (this.rich.get(system) ?? 0)); }
  /** Records `n` ore given by the rocks of `system` (capped at what is left, so the figure never passes the pool). */
  spendRich(system: number, n: number): void {
    if (!(n > 0) || !Number.isFinite(n) || (!this.rich.has(system) && this.rich.size >= RICH_KEPT)) return;
    this.rich.set(system, (this.rich.get(system) ?? 0) + Math.min(n, this.richLeft(system)));
  }

  /** The progress held for a site (0 when none). */
  takenAt(system: number, tag: 'p' | 'b' | 'n', site: number): number { return this.taken.get(`${system}:${tag}${site}`) ?? 0; }
  /** Keeps a site's progress (never lowered: what was given stays given). */
  setTaken(system: number, tag: 'p' | 'b' | 'n', site: number, n: number): void {
    const k = `${system}:${tag}${site}`;
    if (n > (this.taken.get(k) ?? 0)) this.taken.set(k, n);
  }

  /** Docked at the station of the current system: kept, and the station noted as visited. */
  dock(): void {
    this.docked = true;
    const at = this.galaxy.st.current;
    if (!this.docks.includes(at)) this.docks.push(at);
    noteMarket(this);
  }

  /** A scan was made in `system`: it is now the last scanned in. */
  noteScan(system: number): void {
    const i = this.recent.indexOf(system);
    if (i >= 0) this.recent.splice(i, 1);
    this.recent.push(system);
  }

  /** Names a discovery (a cleaned, non-empty name; false otherwise or when the scan was never made). The 2D `named`
   *  counter counts each world once, however often it is renamed. */
  rename(system: number, key: number, name: string): boolean {
    const clean = cleanName(name), id = nameId(system, key);
    if (!clean || !(this.galaxy.st.scanned[system] ?? []).includes(key)) return false;
    if (!this.names.has(id)) {
      if (this.names.size >= NAMES_MAX) return false;
      this.galaxy.st.named++;
    }
    this.names.set(id, clean); this.namesRev++;
    return true;
  }

  /** Moves the clock on to `nowMs` (the page's clock), counting at most CLOCK_STRETCH seconds since the last stamp. */
  stamp(nowMs: number): void {
    if (this.last >= 0) this.clock += Math.max(0, Math.min(CLOCK_STRETCH, (nowMs - this.last) / 1000));
    this.last = nowMs;
    this.galaxy.st.tick = Math.floor(this.clock / EPOCH_S);   // P15b: the market's drift reads it
  }
}

/** A new voyage begins docked at HELIX's station (blueprint A4). */
/** Scrap a new voyage starts with (enough for fuel and a first cargo; a save keeps its own). */
export const START_SCRAP = 60;
export function newVoyage(seed = DEFAULT_SEED): Voyage { const v = new Voyage(seed); v.counting = false; v.scrap = START_SCRAP; v.counting = true; v.dock(); return v; }

export function serialiseVoyage(v: Voyage): string {
  return JSON.stringify({ v: SAVE_VERSION, seed: v.galaxy.seed, galaxy: v.galaxy.state(), fuel: v.fuel, ship: v.ship, clock: v.clock,
    data: v.data, scrap: v.scrap, owned: v.owned, ach: v.ach, ore: v.ore, vol: v.volatiles, crys: v.crystals, vaults: Object.fromEntries(v.vaults), base: v.base, prices: pricesToJson(v.prices), missiles: v.missiles, rich: Object.fromEntries(v.rich), hull: v.hull.hull, shield: v.hull.shield, names: Object.fromEntries(v.names), recent: v.recent, taken: Object.fromEntries(v.taken),
    docked: v.docked, docks: v.docks, stats: v.stats, levels: v.levels, parts: v.parts, cargo: v.cargo, paid: v.paid, lots: v.lots, rep: v.rep, jobs: v.jobs, done: v.done, guide: v.guide });
}

export type Parsed = { kind: 'ok'; voyage: Voyage } | { kind: 'corrupt' } | { kind: 'newer' };

/** Older versions are brought up to the current one here, one step at a time. */
function migrate(old: Record<string, unknown>): Record<string, unknown> {
  let o = old;
  if (o.v === 1) o = { ...o, v: 2, data: 0, scrap: 0, hull: HULL_MAX, shield: SHIELD_MAX };
  if (o.v === 2) o = { ...o, v: 3, names: {}, recent: null };
  if (o.v === 3) o = { ...o, v: 4, taken: {} };
  if (o.v === 4) o = { ...o, v: 5, docked: false, docks: [] };
  if (o.v === 5) o = { ...o, v: 6, stats: null };
  if (o.v === 6) o = { ...o, v: 7, levels: null, parts: 0 };
  if (o.v === 7) o = { ...o, v: 8, cargo: null, paid: null };
  if (o.v === 8) o = { ...o, v: 9, rep: null, jobs: null, done: null };
  if (o.v === 9) o = { ...o, v: 10, lots: null };
  if (o.v === 10) o = { ...o, v: 11, ore: 0, rich: null };
  if (o.v === 11) o = { ...o, v: 12, missiles: 0 };
  if (o.v === 12) o = { ...o, v: 13, guide: null };
  if (o.v === 13) o = { ...o, v: 14, owned: null, ach: null };
  if (o.v === 14) o = { ...o, v: 15, vol: 0, crys: 0, vaults: null, base: null };
  if (o.v === 15) o = { ...o, v: 16, prices: null };
  return o;
}

/** The hulls of a save: known ids, once each, the Wren first, and the hull flown is always among them. */
function cleanOwned(raw: unknown, flown: string): string[] {
  const out = ['wren'];
  if (Array.isArray(raw)) for (const id of raw) if (typeof id === 'string' && SHIPS.includes(id) && !out.includes(id)) out.push(id);
  if (!out.includes(flown)) out.push(flown);
  return out;
}

const stock = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, x) : 0);

/** The module levels of a save: whole numbers 0 to 5, ten of them; anything else is 0. */
function loadLevels(v: Voyage, raw: unknown): void {
  if (!Array.isArray(raw)) return;
  for (let i = 0; i < MODULE_N; i++) { const n = raw[i]; v.levels[i] = typeof n === 'number' && Number.isFinite(n) ? Math.min(MODULE_MAX, Math.max(0, Math.floor(n))) : 0; }
}

/** The hold of a save: whole counts, the whole hold within HOLD_CAP (filled in order); the price paid only where goods are held. */
function loadCargo(v: Voyage, raw: unknown, paid: unknown): void {
  if (!Array.isArray(raw)) return;
  let room = v.holdCap;
  for (let i = 0; i < GOODS; i++) {
    const n = Math.min(room, pos0(raw[i])), p = Array.isArray(paid) ? pos0(paid[i]) : 0;
    v.cargo[i] = n; room -= n; v.paid[i] = n > 0 ? p : 0;
  }
}

/** The names of a save: only well formed ones of scans the galaxy holds. */
function loadNames(v: Voyage, raw: unknown): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  for (const [id, name] of Object.entries(raw)) {
    const m = /^(\d+):(\d+)$/.exec(id), clean = cleanName(name);
    if (!m || !clean || v.names.size >= NAMES_MAX || name !== clean || clean.length > NAME_MAX) continue;
    if ((v.galaxy.st.scanned[Number(m[1])] ?? []).includes(Number(m[2]))) v.names.set(id, clean);
  }
}

/** The scan order of a save; one without it (older) has the systems that hold scans, by their number. */
function loadRecent(v: Voyage, raw: unknown): void {
  const held = (id: number): boolean => (v.galaxy.st.scanned[id] ?? []).length > 0;
  if (Array.isArray(raw)) for (const id of raw) if (Number.isInteger(id) && held(id) && !v.recent.includes(id)) v.recent.push(id);
  // never in the order: counted as the oldest, by number
  const missing = Object.keys(v.galaxy.st.scanned).map(Number).filter(id => held(id) && !v.recent.includes(id)).sort((a, b) => a - b);
  v.recent.unshift(...missing);
}

/** The ore given so far per system: only systems the galaxy has, whole counts, never more than the pool. */
function loadRich(v: Voyage, raw: unknown): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  for (const [k, n] of Object.entries(raw)) {
    const id = Number(k);
    if (v.rich.size >= RICH_KEPT) return;
    if (/^\d+$/.test(k) && id < v.galaxy.systems.length && typeof n === 'number' && Number.isFinite(n) && n > 0)
      v.rich.set(id, Math.min(richnessOf(v.galaxy.seed, id), Math.floor(n)));
  }
}

/** The progress of a save: only well formed keys and whole, bounded counts. */
function loadTaken(v: Voyage, raw: unknown): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  for (const [k, n] of Object.entries(raw)) {
    if (v.taken.size >= TAKEN_MAX) return;
    if (/^\d+:[pbn]\d+$/.test(k) && typeof n === 'number' && Number.isFinite(n)) v.taken.set(k, Math.min(1000, Math.max(0, Math.floor(n))));
  }
}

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
  v.counting = false;
  v.ship = ship;
  v.owned = cleanOwned(m.owned, ship);
  v.hull.hull = v.hullMax; v.hull.shield = v.shieldMax;
  v.rep = cleanRep(m.rep); v.jobs = cleanJobs(m.jobs, v.galaxy.systems.length, GOODS); v.done = cleanDone(m.done);
  loadLevels(v, m.levels); v.parts = pos0(m.parts); loadCargo(v, m.cargo, m.paid); v.lots = cleanLots(m.lots, v.cargo, v.galaxy.systems.length);
  v.fuel = Math.min(v.fuelMax, Math.max(0, fuel));
  v.clock = Math.max(0, clock); v.galaxy.st.tick = Math.floor(v.clock / EPOCH_S);
  v.prices = cleanPrices(m.prices, v.galaxy.systems.length);
  v.data = stock(m.data); v.scrap = stock(m.scrap); v.ore = Math.min(1e9, Math.floor(stock(m.ore))); loadRich(v, m.rich);
  v.volatiles = Math.min(1e6, Math.floor(stock(m.vol))); v.crystals = Math.min(1e6, Math.floor(stock(m.crys)));
  cleanVaults(v.vaults, m.vaults, v.galaxy.systems.length); v.base = cleanBase(m.base, v.galaxy.systems.length, GOODS);
  v.missiles = Math.min(loadoutFor(v.levels).missile.cap, Math.floor(stock(m.missiles)));
  // a hull of 0 was never saved (a destruction relaunches at once); a hand-made one is made live
  v.hull.hull = typeof m.hull === 'number' && Number.isFinite(m.hull) ? Math.min(v.hullMax, Math.max(1, m.hull)) : v.hullMax;
  v.hull.shield = typeof m.shield === 'number' && Number.isFinite(m.shield) ? Math.min(v.shieldMax, Math.max(0, m.shield)) : v.shieldMax;
  v.hull.calm = 0; // loading heals nothing: the waits start again
  loadNames(v, m.names); loadRecent(v, m.recent); loadTaken(v, m.taken);
  v.docked = m.docked === true;
  if (Array.isArray(m.docks)) for (const id of m.docks) if (Number.isInteger(id) && id >= 0 && id < v.galaxy.systems.length && !v.docks.includes(id)) v.docks.push(id);
  // stats: as saved; a version 5 save (none) has them worked out from what it holds
  const st = m.stats && typeof m.stats === 'object' && !Array.isArray(m.stats) ? m.stats : null;
  const sr = st as Record<string, unknown> | null;
  Object.assign(v.stats, parseLifeStats(st), { jumps: pos0(sr?.jumps), distance: pos0(sr?.distance), trades: pos0(sr?.trades), deaths: pos0(sr?.deaths), earned: pos0(sr?.earned) });
  if (!st) {
    v.stats.systems = v.galaxy.st.visited.length;
    v.stats.scans = Object.values(v.galaxy.st.scanned).reduce((n, a) => n + a.length, 0);
  } else v.stats.systems = Math.max(1, v.stats.systems);
  v.guide = m.guide === null || m.guide === undefined ? guideForOld(v) : cleanGuide(m.guide);
  v.ach = cleanAch(m.ach, v);
  v.counting = true;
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
  if (r.kind === 'ok') {
    // an older save is kept as it was (a copy) before the first save in this version writes over it
    try { if ((JSON.parse(text) as { v?: unknown }).v !== SAVE_VERSION) keepAside(s, text); } catch { /* the copy is a courtesy */ }
    return r;
  }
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
/** `quiet`: the arrival of Continue in a system other than HELIX, which is not a jump the pilot made (no jump counted). */
export function onJump(v: Voyage, s: VoyageStorage, to: number, nowMs: number, quiet = false): boolean {
  if (!v.galaxy.st.visited.includes(to)) v.stats.systems++;
  if (!quiet) v.stats.jumps++;
  v.galaxy.arrive(to);
  v.stamp(nowMs);
  return saveVoyage(s, v);
}
/** A scan was recorded: the data and the galaxy's scanned list are saved at once. */
export function onScan(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }
export function onPause(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }
export function onLeave(v: Voyage, s: VoyageStorage, nowMs: number): boolean { v.stamp(nowMs); return saveVoyage(s, v); }

/** The ship is destroyed: unsold data is lost (scrap and everything else stay), the ship is back at HELIX, docked at its
 *  station, with hull and shield refilled and a reserve tank, and the voyage is saved at once. */
export function onDestroyed(v: Voyage, s: VoyageStorage, nowMs: number): boolean {
  v.stats.deaths++;
  v.data = 0; v.cargo.fill(0); v.paid.fill(0); v.lots = newLots(GOODS);
  v.ore = 0; v.volatiles = 0; v.crystals = 0;   // P7c: the bay's materials are lost like cargo (the vaults keep theirs)
  v.fuel = relaunch(v.hull, v.fuel, v.hullMax, v.fuelMax);
  v.galaxy.arrive(v.base && v.base.level >= RESPAWN_LEVEL ? v.base.system : 0); // the base (core level 2) or HELIX (system.ts HOME_SYSTEM, not imported to keep this module light)
  v.dock();
  v.stamp(nowMs);
  return saveVoyage(s, v);
}
