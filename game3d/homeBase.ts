/** P7c: the home base (progression design sections 8 and 9), pure over a Voyage; the page saves after each operation.
 *
 *  A player-owned base at one station of the Voyage (not HELIX's home depot). It has a CORE level 1-3 and five rooms, each level 1-3 and never above the core:
 *  - HANGAR BAY: hull prices at the base are 10 / 20 / 30 % lower; flying a hull whose hold is smaller than the cargo carried stows the surplus in the vault.
 *  - VAULT: goods (cargo) stored safe at the base, 40 / 80 / 160 units; the base's materials vault is unlimited like every station's.
 *  - WORKSHOP (materials bay): consumables from volatiles and ore (level 1), and REFIT of a module to level 2 (workshop 2) or 3 (workshop 3) from materials
 *    only, at the design's 10 / 20 / 40 of the module's material (crystals at a fifth of that: they are the rare one).
 *  - TROPHY ROOM: shelves for 4 / 8 / 14 of the achievements earned, the records.
 *  - COMMAND TABLE: the galaxy's progress; level 2 marks the stations known, level 3 names the nearest system worth flying to next.
 *  Core level 2 makes the base the respawn point (a destroyed ship relaunches docked there instead of at HELIX). The core's level sets how the base looks
 *  (stationShape.ts: a bronze drum, a teal ringed station, a violet crown) and its name tag.
 *  Every station has a VAULT for the three materials (ore, volatiles, crystals): free, unlimited, safe; the bay carries 40 (voyage.ts `bayCap`).
 *  No module here touches src/. */
import { MODULE_DEFS, moduleDef, MODULE_MAX } from './economy';
import { priceOf } from './hulls';
import { hasStation } from './stations';
import { ACHIEVEMENTS } from './achievements';
import { loadoutFor } from './weaponTable';
import type { Voyage } from './voyage';

export const ROOM_IDS = ['hangar', 'vault', 'workshop', 'trophy', 'table'] as const;
export type RoomId = typeof ROOM_IDS[number];
export const ROOM_NAME: Readonly<Record<RoomId, string>> = { hangar: 'HANGAR BAY', vault: 'VAULT', workshop: 'WORKSHOP', trophy: 'TROPHY ROOM', table: 'COMMAND TABLE' };
export const MAX_LEVEL = 3;
/** Core level from which a destroyed ship relaunches at the base. */
export const RESPAWN_LEVEL = 2;
/** The claim: scrap, and the stations docked at so far (the pilot has chosen among some). */
export const CLAIM_SCRAP = 400, CLAIM_DOCKS = 3;
/** Material names and the index in a vault entry. */
export const MATERIALS = ['ORE', 'VOLATILES', 'CRYSTALS'] as const;
export const HANGAR_DISCOUNT = [0, 0.1, 0.2, 0.3] as const;
export const VAULT_GOODS = [0, 40, 80, 160] as const;
export const SHELVES = [0, 4, 8, 14] as const;

export interface Base { system: number; level: number; rooms: number[]; goods: number[]; paid: number[] }
export interface Cost { scrap: number; ore?: number; vol?: number; crys?: number; data?: number }

const whole = (x: unknown, hi = 1e6): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(0, Math.floor(x))) : 0);
const lvl = (x: unknown, fallback = 1): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(MAX_LEVEL, Math.max(1, Math.floor(x))) : fallback);

/** The base of a save: a known system, levels 1-3 with no room above the core, goods within the vault. */
export function cleanBase(raw: unknown, systems: number, goods: number): Base | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!Number.isInteger(r.system) || (r.system as number) <= 0 || (r.system as number) >= systems) return null;
  const level = lvl(r.level), rooms = ROOM_IDS.map((_, i) => Math.min(level, lvl(Array.isArray(r.rooms) ? r.rooms[i] : 1)));
  const b: Base = { system: r.system as number, level, rooms, goods: new Array(goods).fill(0), paid: new Array(goods).fill(0) };
  let room = VAULT_GOODS[rooms[1]];
  if (Array.isArray(r.goods)) for (let c = 0; c < goods; c++) {
    const n = Math.min(room, whole(r.goods[c])), p = Array.isArray(r.paid) ? whole(r.paid[c]) : 0;
    b.goods[c] = n; b.paid[c] = n > 0 ? p : 0; room -= n;
  }
  return b;
}
/** The vaults of a save: known systems, three whole counts each, at most 500. */
export function cleanVaults(into: Map<number, [number, number, number]>, raw: unknown, systems: number): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  for (const [k, a] of Object.entries(raw)) {
    const id = Number(k);
    if (into.size >= 500 || !/^\d+$/.test(k) || id >= systems || !Array.isArray(a)) continue;
    const e: [number, number, number] = [whole(a[0]), whole(a[1]), whole(a[2])];
    if (e[0] + e[1] + e[2] > 0) into.set(id, e);
  }
}

// ------------------------------------------------------------------ where and what
export const atBase = (v: Pick<Voyage, 'base' | 'galaxy'>): boolean => !!v.base && v.base.system === v.galaxy.st.current;
export const baseLevelHere = (v: Pick<Voyage, 'base' | 'galaxy'>): number => (atBase(v) ? v.base!.level : 0);
const roomLevel = (v: Voyage, r: RoomId): number => v.base?.rooms[ROOM_IDS.indexOf(r)] ?? 0;
/** The hangar's discount on a hull's list price while docked at the base. */
export function hullPrice(v: Voyage, id: string): number {
  const d = atBase(v) && v.docked ? HANGAR_DISCOUNT[roomLevel(v, 'hangar')] ?? 0 : 0;
  return Math.round(priceOf(id) * (1 - d));
}

// ------------------------------------------------------------------ costs and payment
/** The vault's entry of a system (made when first stored in). */
export function vaultAt(v: Pick<Voyage, 'vaults'>, system: number): [number, number, number] {
  let e = v.vaults.get(system);
  if (!e) { e = [0, 0, 0]; v.vaults.set(system, e); }
  return e;
}
const carried = (v: Voyage, k: 0 | 1 | 2): number => (k === 0 ? v.ore : k === 1 ? v.volatiles : v.crystals);
const setCarried = (v: Voyage, k: 0 | 1 | 2, n: number): void => { if (k === 0) v.ore = n; else if (k === 1) v.volatiles = n; else v.crystals = n; };
/** What the pilot can spend here: the bay and this station's vault. */
function have(v: Voyage, k: 0 | 1 | 2): number { return Math.floor(carried(v, k)) + (v.vaults.get(v.galaxy.st.current)?.[k] ?? 0); }

function short(v: Voyage, c: Cost): string {
  if (v.scrap < c.scrap) return `NEEDS ${c.scrap} SCRAP`;
  if ((c.ore ?? 0) > have(v, 0)) return `NEEDS ${c.ore} ORE`;
  if ((c.vol ?? 0) > have(v, 1)) return `NEEDS ${c.vol} VOLATILES`;
  if ((c.crys ?? 0) > have(v, 2)) return `NEEDS ${c.crys} CRYSTALS`;
  if ((c.data ?? 0) > Math.floor(v.data)) return `NEEDS ${c.data} DATA`;
  return '';
}
/** Takes the cost: the bay first, then the vault here. Assumes `short` said nothing. */
function pay(v: Voyage, c: Cost): void {
  v.scrap -= c.scrap; v.data -= c.data ?? 0;
  const want = [c.ore ?? 0, c.vol ?? 0, c.crys ?? 0];
  for (const k of [0, 1, 2] as const) {
    const fromBay = Math.min(want[k], Math.floor(carried(v, k)));
    setCarried(v, k, carried(v, k) - fromBay);
    if (want[k] > fromBay) vaultAt(v, v.galaxy.st.current)[k] -= want[k] - fromBay;
  }
}
export const costText = (c: Cost): string => [c.scrap ? `${c.scrap} SCRAP` : '', c.ore ? `${c.ore} ORE` : '', c.vol ? `${c.vol} VOL` : '', c.crys ? `${c.crys} CRYS` : '', c.data ? `${c.data} DATA` : ''].filter(Boolean).join(' ');

/** Upgrading the core from level `from` (1-2) to `from + 1`. */
export const coreCost = (from: number): Cost => (from <= 1 ? { scrap: 350, ore: 25 } : { scrap: 900, ore: 50, crys: 6 });
/** Upgrading room `r` from level `from` (1-2): scrap and the room's own material, the top level adds crystals. */
export function roomCost(r: RoomId, from: number): Cost {
  const top = from >= 2;
  const c: Cost = { scrap: top ? 400 : 150 };
  if (r === 'workshop') c.vol = top ? 30 : 12; else if (r === 'trophy') c.crys = top ? 4 : 2; else if (r === 'table') c.data = top ? 100 : 40; else c.ore = top ? 30 : 12;
  if (top && r !== 'trophy') c.crys = 2;
  return c;
}

// ------------------------------------------------------------------ claim and upgrades
export interface Check { ok: boolean; why: string }
const no = (why: string): Check => ({ ok: false, why });
/** Whether the base can be claimed at this station (the page says the pilot is docked at a station of the Voyage). */
export function canClaim(v: Voyage): Check {
  if (v.base) return no('YOU ALREADY HAVE A BASE');
  if (!v.docked) return no('DOCK FIRST');
  if (v.galaxy.st.current === 0 || !hasStation(v.galaxy.seed, v.galaxy.st.current)) return no('NOT AT HELIX: CHOOSE ANOTHER STATION');
  if (v.docks.length < CLAIM_DOCKS) return no(`DOCK AT ${CLAIM_DOCKS} STATIONS FIRST (${v.docks.length} SO FAR)`);
  if (v.scrap < CLAIM_SCRAP) return no(`NEEDS ${CLAIM_SCRAP} SCRAP`);
  return { ok: true, why: '' };
}
export function claim(v: Voyage): Check {
  const c = canClaim(v);
  if (!c.ok) return c;
  v.scrap -= CLAIM_SCRAP;
  v.base = { system: v.galaxy.st.current, level: 1, rooms: ROOM_IDS.map(() => 1), goods: new Array(v.cargo.length).fill(0), paid: new Array(v.cargo.length).fill(0) };
  return { ok: true, why: 'BASE CLAIMED' };
}
export function canUpgradeCore(v: Voyage): Check {
  if (!v.base || !atBase(v) || !v.docked) return no('DOCK AT YOUR BASE');
  if (v.base.level >= MAX_LEVEL) return no('CORE AT LEVEL 3');
  const w = short(v, coreCost(v.base.level));
  return w ? no(w) : { ok: true, why: '' };
}
export function upgradeCore(v: Voyage): Check {
  const c = canUpgradeCore(v);
  if (!c.ok) return c;
  pay(v, coreCost(v.base!.level)); v.base!.level++;
  return { ok: true, why: `BASE CORE LEVEL ${v.base!.level}${v.base!.level >= RESPAWN_LEVEL ? ': YOU RELAUNCH HERE NOW' : ''}` };
}
export function canUpgradeRoom(v: Voyage, r: RoomId): Check {
  if (!v.base || !atBase(v) || !v.docked) return no('DOCK AT YOUR BASE');
  const l = roomLevel(v, r);
  if (l >= MAX_LEVEL) return no('ROOM AT LEVEL 3');
  if (l >= v.base.level) return no(`UPGRADE THE CORE FIRST (ROOMS CANNOT PASS IT)`);
  const w = short(v, roomCost(r, l));
  return w ? no(w) : { ok: true, why: '' };
}
export function upgradeRoom(v: Voyage, r: RoomId): Check {
  const c = canUpgradeRoom(v, r);
  if (!c.ok) return c;
  pay(v, roomCost(r, roomLevel(v, r))); v.base!.rooms[ROOM_IDS.indexOf(r)]++;
  return { ok: true, why: `${ROOM_NAME[r]} LEVEL ${v.base!.rooms[ROOM_IDS.indexOf(r)]}` };
}

// ------------------------------------------------------------------ vaults
/** Stores `n` (-1: all) units of material `k` in this station's vault (docked). Returns the units moved. */
export function storeMaterial(v: Voyage, k: 0 | 1 | 2, n: number): number {
  if (!v.docked) return 0;
  const m = Math.min(n < 0 ? 1e9 : n, Math.floor(carried(v, k)));
  if (m <= 0) return 0;
  setCarried(v, k, carried(v, k) - m); vaultAt(v, v.galaxy.st.current)[k] += m;
  return m;
}
/** Takes `n` (-1: all) units out of this station's vault as far as the bay has room. */
export function takeMaterial(v: Voyage, k: 0 | 1 | 2, n: number): number {
  if (!v.docked) return 0;
  const e = v.vaults.get(v.galaxy.st.current);
  if (!e) return 0;
  const m = Math.min(n < 0 ? 1e9 : n, e[k], Math.floor(v.bayRoom));
  if (m <= 0) return 0;
  e[k] -= m; setCarried(v, k, carried(v, k) + m);
  if (e[0] + e[1] + e[2] <= 0) v.vaults.delete(v.galaxy.st.current);
  return m;
}
export const vaultTotals = (v: Voyage): [number, number, number] => { const e = v.vaults.get(v.galaxy.st.current); return e ? [e[0], e[1], e[2]] : [0, 0, 0]; };
export const goodsStored = (b: Base): number => b.goods.reduce((a, x) => a + x, 0);
export const goodsCap = (v: Voyage): number => (v.base ? VAULT_GOODS[v.base.rooms[1]] : 0);

/** Moves up to `n` units of good `com` from the hold to the base vault (at the base, docked). Returns the units moved. */
export function storeGood(v: Voyage, com: number, n: number): number {
  if (!v.base || !atBase(v) || !v.docked || !(com >= 0 && com < v.cargo.length)) return 0;
  const m = Math.min(n < 0 ? 1e9 : n, v.cargo[com], goodsCap(v) - goodsStored(v.base));
  if (m <= 0) return 0;
  const had = v.cargo[com], p = had > 0 ? Math.round(v.paid[com] * m / had) : 0;
  v.cargo[com] = had - m; v.paid[com] = had - m <= 0 ? 0 : Math.max(0, v.paid[com] - p);
  v.base.goods[com] += m; v.base.paid[com] += p;
  // the lots follow the hold: the units are simply no longer there (syncLots by the page's next sale); the record is trimmed here
  trimLots(v, com, m);
  return m;
}
function trimLots(v: Voyage, com: number, n: number): void {
  const r = v.lots[com]; let left = n;
  for (const k of Object.keys(r).map(Number)) { const t = Math.min(left, r[k]); if (t > 0) { r[k] -= t; left -= t; if (r[k] <= 0) delete r[k]; } }
}
/** Moves up to `n` units of good `com` from the base vault to the hold (as far as the hold has room). */
export function takeGood(v: Voyage, com: number, n: number): number {
  if (!v.base || !atBase(v) || !v.docked || !(com >= 0 && com < v.cargo.length)) return 0;
  const free = v.holdCap - v.cargo.reduce((a, x) => a + x, 0), have = v.base.goods[com];
  const m = Math.min(n < 0 ? 1e9 : n, have, free);
  if (m <= 0) return 0;
  const p = Math.round(v.base.paid[com] * m / have);
  v.base.goods[com] -= m; v.base.paid[com] = have - m <= 0 ? 0 : Math.max(0, v.base.paid[com] - p);
  v.cargo[com] += m; v.paid[com] += p; v.lots[com][-1] = (v.lots[com][-1] ?? 0) + m;
  return m;
}
/** Hangar bay: before flying a hull with a hold of `cap`, stows the surplus cargo (the cheapest-paid goods last) in the base vault; returns the units stowed. */
export function stowSurplus(v: Voyage, cap: number): number {
  if (!v.base || !atBase(v) || !v.docked) return 0;
  let used = v.cargo.reduce((a, x) => a + x, 0), stowed = 0;
  if (used - cap > goodsCap(v) - goodsStored(v.base)) return 0;   // it would not all fit: nothing moves, the switch is refused as before
  for (let c = v.cargo.length - 1; c >= 0 && used > cap; c--) {
    const m = storeGood(v, c, used - cap);
    used -= m; stowed += m;
  }
  return stowed;
}

// ------------------------------------------------------------------ the workshop
/** The material a module's refit takes (design section 8): frames and hulls ore, boost and engines volatiles, sensors data, reactor crystals. */
export const REFIT_MATERIAL: readonly (0 | 1 | 2 | 3)[] = [0, 0, 1, 1, 1, 0, 0, 2, 3, 0];
const REFIT_AMOUNT = [0, 10, 20, 40] as const;
/** The materials a refit to `target` (1-3) of module `i` costs. */
export function refitCost(i: number, target: number): Cost {
  const n = REFIT_AMOUNT[target] ?? 0, m = REFIT_MATERIAL[i] ?? 0;
  return m === 0 ? { scrap: 0, ore: n } : m === 1 ? { scrap: 0, vol: n } : m === 2 ? { scrap: 0, crys: Math.round(n / 5) } : { scrap: 0, data: n };
}
export interface Recipe { id: string; name: string; cost: Cost; gives: string }
export const RECIPES: readonly Recipe[] = [
  { id: 'cell', name: 'FUEL CELL', cost: { scrap: 0, vol: 2 }, gives: '+30 FUEL' },
  { id: 'pack', name: 'MISSILE PACK', cost: { scrap: 0, vol: 2, ore: 2 }, gives: '+6 MISSILES' },
];
/** Crafts a recipe (workshop level 1+, docked at the base). `fuelMax` is the tank. */
export function craft(v: Voyage, id: string, fuelMax: number): Check {
  const r = RECIPES.find(x => x.id === id);
  if (!r || !v.base || !atBase(v) || !v.docked) return no('DOCK AT YOUR BASE');
  if (id === 'cell' && v.fuel >= fuelMax) return no('TANK FULL');
  if (id === 'pack' && (!loadoutFor(v.levels).missiles || v.missiles >= loadoutFor(v.levels).missile.cap)) return no(loadoutFor(v.levels).missiles ? 'MAGAZINE FULL' : 'NEEDS THE MISSILES MODULE');
  const w = short(v, r.cost);
  if (w) return no(w);
  pay(v, r.cost);
  if (id === 'cell') v.fuel = Math.min(fuelMax, v.fuel + 30); else v.missiles = Math.min(loadoutFor(v.levels).missile.cap, v.missiles + 6);
  return { ok: true, why: `CRAFTED ${r.name}: ${r.gives}` };
}
/** The level a refit may reach at the workshop's level (none at 1). */
export const refitTop = (workshop: number): number => (workshop >= 2 ? Math.min(3, workshop) : 0);
export function canRefit(v: Voyage, i: number): Check {
  if (!v.base || !atBase(v) || !v.docked) return no('DOCK AT YOUR BASE');
  const d = moduleDef(i), l = v.levels[i] ?? 0;
  if (!d) return no('NOT AVAILABLE');
  if (l >= MODULE_MAX) return no('FULLY UPGRADED');
  if (l >= 3) return no('LEVELS 4-5 NEED RELICS AT A STATION');
  if (l + 1 > refitTop(roomLevel(v, 'workshop'))) return no('UPGRADE THE WORKSHOP');
  const w = short(v, refitCost(i, l + 1));
  return w ? no(w) : { ok: true, why: '' };
}
/** Raises module `i` one level from materials only. */
export function refit(v: Voyage, i: number): Check {
  const c = canRefit(v, i);
  if (!c.ok) return c;
  pay(v, refitCost(i, v.levels[i] + 1)); v.levels[i]++;
  return { ok: true, why: `REFIT ${moduleDef(i)!.name} TO LEVEL ${v.levels[i]}` };
}

// ------------------------------------------------------------------ the rooms as screens (words only; gameScreens.ts draws them)
export interface HomeAction { id: string; label: string; ok: boolean; why: string }
export interface HomeRoom { id: string; title: string; level: number; lines: readonly string[]; actions: readonly HomeAction[] }
export interface HomeView {
  /** 'none': no base yet (claim offer or reason); 'away': a base elsewhere; 'here': docked at it. */
  state: 'none' | 'away' | 'here';
  head: readonly string[];
  level: number;
  claim: { ok: boolean; why: string; cost: number };
  /** Rooms of the base (when here) with their level; the vault room is also offered at a plain station. */
  rooms: readonly { id: string; name: string; level: number; line: string }[];
  core: { level: number; next: string; ok: boolean; why: string };
  room: Readonly<Record<string, HomeRoom>>;
}

const bar = (l: number): string => '■'.repeat(l) + '□'.repeat(MAX_LEVEL - l);
const up = (name: string, v: Voyage, r: RoomId): HomeAction => {
  const id = `up:${ROOM_IDS.indexOf(r)}`;
  const l = roomLevel(v, r), c = canUpgradeRoom(v, r);
  return { id, ok: c.ok, why: c.why, label: l >= MAX_LEVEL ? `${name} IS AT THE TOP LEVEL` : `UPGRADE TO LEVEL ${l + 1}: ${costText(roomCost(r, l))}` };
};

/** What the station's HOME and VAULT screens show; `systemName` the system's name, `names` the galaxy's system names (for the table). */
export function homeView(v: Voyage, systemName: string): HomeView {
  const b = v.base, here = atBase(v);
  const cc = canClaim(v), core = b ? canUpgradeCore(v) : no('');
  const state: HomeView['state'] = !b ? 'none' : here ? 'here' : 'away';
  const room: Record<string, HomeRoom> = {};
  const [vo, vv, vc] = vaultTotals(v);
  const matLines = [`CARRIED  ORE ${Math.floor(v.ore)}  VOL ${v.volatiles}  CRYS ${v.crystals}   BAY ${Math.floor(v.bayUsed)}/${v.bayCap}`, `VAULT    ORE ${vo}  VOL ${vv}  CRYS ${vc}   (UNLIMITED)`];
  const matActions: HomeAction[] = ([0, 1, 2] as const).flatMap((k): HomeAction[] => [
    ...(carried(v, k) >= 1 ? [{ id: `store:${k}`, label: `STORE ALL ${MATERIALS[k]} (${Math.floor(carried(v, k))})`, ok: true, why: '' }] : []),
    ...([vo, vv, vc][k] > 0 ? [{ id: `take:${k}`, label: `TAKE ALL ${MATERIALS[k]} (${[vo, vv, vc][k]})`, ok: v.bayRoom >= 1, why: 'BAY FULL' }] : []),
  ]);
  const vlvl = roomLevel(v, 'vault');
  const goodsActions: HomeAction[] = [];
  if (here && b) for (let c = 0; c < v.cargo.length; c++) {
    if (v.cargo[c] > 0) goodsActions.push({ id: `gstore:${c}`, label: `STORE ALL ${GOOD_SHORT[c]} (${v.cargo[c]})`, ok: goodsStored(b) < goodsCap(v), why: 'VAULT FULL' });
    if (b.goods[c] > 0) goodsActions.push({ id: `gtake:${c}`, label: `TAKE ALL ${GOOD_SHORT[c]} (${b.goods[c]})`, ok: v.cargo.reduce((a, x) => a + x, 0) < v.holdCap, why: 'HOLD FULL' });
  }
  room.vault = {
    id: 'vault', title: here ? `VAULT  LEVEL ${vlvl}` : `STATION VAULT  ${systemName}`, level: here ? vlvl : 0,
    lines: [...matLines, ...(here && b ? [`GOODS    ${goodsStored(b)}/${goodsCap(v)} STORED: ${b.goods.map((n, c) => (n ? `${n} ${GOOD_SHORT[c]}` : '')).filter(Boolean).join(' ') || 'NONE'}`] : [])],
    actions: [...matActions, ...goodsActions, ...(here && b ? [up('VAULT', v, 'vault')] : [])],
  };
  if (b && here) {
    const hl = roomLevel(v, 'hangar');
    room.hangar = { id: 'hangar', title: `HANGAR BAY  LEVEL ${hl}`, level: hl, lines: [`HULLS ${v.owned.length} OWNED   FLYING ${v.ship.toUpperCase()}`, `HULL PRICES -${Math.round(HANGAR_DISCOUNT[hl] * 100)}% HERE`, 'A SMALLER HOLD STOWS THE SURPLUS CARGO IN THE VAULT'], actions: [{ id: 'open', label: 'OPEN THE HANGAR', ok: true, why: '' }, up('HANGAR', v, 'hangar')] };
    const wl = roomLevel(v, 'workshop');
    room.workshop = {
      id: 'workshop', title: `WORKSHOP  LEVEL ${wl}`, level: wl,
      lines: [`CARRIED  ORE ${Math.floor(v.ore)}  VOL ${v.volatiles}  CRYS ${v.crystals}  DATA ${Math.floor(v.data)}`, `VAULT    ORE ${vo}  VOL ${vv}  CRYS ${vc}`, `REFIT: MODULE LEVELS UP TO ${refitTop(wl)} FROM MATERIALS ALONE`],
      actions: [
        ...RECIPES.map((r): HomeAction => { const w = short(v, r.cost); return { id: `craft:${r.id}`, label: `${r.name}  ${costText(r.cost)} = ${r.gives}`, ok: !w, why: w }; }),
        ...MODULE_DEFS.filter(d => d.workFrom <= 6).map((d): HomeAction => {
          const l = v.levels[d.up] ?? 0, c = canRefit(v, d.up), cost = l < MODULE_MAX ? refitCost(d.up, l + 1) : null;
          return { id: `refit:${d.up}`, label: `REFIT ${d.name} ${l}>${Math.min(MODULE_MAX, l + 1)}${cost && l < 3 ? `  ${costText(cost)}` : ''}`, ok: c.ok, why: c.why };
        }),
        up('WORKSHOP', v, 'workshop'),
      ],
    };
    const tl = roomLevel(v, 'trophy'), got = ACHIEVEMENTS.filter(a => v.ach.includes(a.id)), shown = got.slice(-SHELVES[tl]).reverse();
    room.trophy = {
      id: 'trophy', title: `TROPHY ROOM  LEVEL ${tl}`, level: tl,
      lines: [`${got.length} OF ${ACHIEVEMENTS.length} ACHIEVEMENTS   SHELVES ${shown.length}/${SHELVES[tl]}`, ...shown.map(a => `* ${a.name}`), ...Array.from({ length: Math.max(0, SHELVES[tl] - shown.length) }, () => '  (EMPTY SHELF)'),
        `HULLS ${v.owned.length}/8  KILLS ${v.stats.kills}  DREADNOUGHTS ${v.stats.bosses}  JUMPS ${v.stats.jumps}`],
      actions: [up('TROPHY ROOM', v, 'trophy')],
    };
    const gl = roomLevel(v, 'table');
    room.table = { id: 'table', title: `COMMAND TABLE  LEVEL ${gl}`, level: gl, lines: tableLines(v, gl), actions: [up('COMMAND TABLE', v, 'table')] };
  }
  const rooms = b && here ? ROOM_IDS.map(id => ({ id, name: ROOM_NAME[id], level: roomLevel(v, id), line: roomBlurb(v, id) })) : [];
  return {
    state, level: b?.level ?? 0, rooms, room,
    head: b ? [`HOME BASE  CORE ${bar(b.level)}  ${systemLabel(v, b.system)}`] : [],
    claim: { ok: cc.ok, why: cc.why, cost: CLAIM_SCRAP },
    core: { level: b?.level ?? 0, ok: core.ok, why: core.why, next: b && b.level < MAX_LEVEL ? `UPGRADE CORE TO LEVEL ${b.level + 1}: ${costText(coreCost(b.level))}` : 'CORE AT THE TOP LEVEL' },
  };
}
const GOOD_SHORT: readonly string[] = ['FOOD', 'FUEL', 'ORE', 'TECH', 'MEDS', 'LUXURY'];
const systemLabel = (v: Voyage, id: number): string => (v.galaxy.systems[id]?.name ?? `SYSTEM ${id}`).toUpperCase();
function roomBlurb(v: Voyage, id: RoomId): string {
  const l = roomLevel(v, id);
  switch (id) {
    case 'hangar': return `HULLS -${Math.round(HANGAR_DISCOUNT[l] * 100)}%`;
    case 'vault': return `GOODS ${v.base ? goodsStored(v.base) : 0}/${VAULT_GOODS[l]}`;
    case 'workshop': return `REFIT TO ${refitTop(l)}`;
    case 'trophy': return `${SHELVES[l]} SHELVES`;
    default: return l >= 3 ? 'NEXT STOP' : l >= 2 ? 'STATIONS' : 'PROGRESS';
  }
}

/** The command table: galaxy progress as lines; a small star map (the visited systems, the base, known stations at level 2), a hint at level 3. */
export function tableLines(v: Voyage, level: number): string[] {
  const g = v.galaxy, n = g.systems.length, vis = g.st.visited.length;
  const stationsKnown = g.systems.filter(s => g.known(s.id) > 0 && hasStation(g.seed, s.id)).length;
  const lines = [`SYSTEMS VISITED ${vis}/${n}   STATIONS DOCKED ${v.docks.length}`, `SCANS ${v.stats.scans}   JUMPS ${v.stats.jumps}   FLOWN ${(v.stats.distance / 1000).toFixed(0)} KM`];
  const W = 34, H = 9;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const s of g.systems) { x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y); }
  const grid: string[][] = Array.from({ length: H }, () => new Array(W).fill(' '));
  const rank = (ch: string): number => ' ·╬o◆@'.indexOf(ch);
  for (const s of g.systems) {
    const fog = g.known(s.id);
    if (fog === 0) continue;
    const cx = Math.min(W - 1, Math.floor((s.x - x0) / (x1 - x0 + 1e-9) * W)), cy = Math.min(H - 1, Math.floor((s.y - y0) / (y1 - y0 + 1e-9) * H));
    let ch = fog === 2 ? 'o' : '·';
    if (level >= 2 && hasStation(g.seed, s.id) && fog > 0) ch = '╬';
    if (v.base && v.base.system === s.id) ch = '◆';
    if (s.id === g.st.current) ch = '@';
    if (rank(ch) > rank(grid[cy][cx])) grid[cy][cx] = ch;
  }
  lines.push('', ...grid.map(r => r.join('').trimEnd() || ' '), `@ YOU  ◆ BASE  o VISITED  · SEEN${level >= 2 ? '  ╬ STATION' : ''}${v.base && v.base.system === g.st.current ? '   (YOU ARE AT THE BASE)' : ''}`);
  if (level >= 2) lines.push(`STATIONS KNOWN ${stationsKnown}   SYSTEMS SEEN ${g.systems.filter(s => g.known(s.id) > 0).length}`);
  if (level >= 3) {
    let best = -1, bd = 1e9;
    for (const s of g.systems) if (g.known(s.id) === 1 && hasStation(g.seed, s.id)) { const d = g.dist(g.st.current, s.id); if (d < bd) { bd = d; best = s.id; } }
    if (best < 0) for (const s of g.systems) if (g.known(s.id) === 1) { const d = g.dist(g.st.current, s.id); if (d < bd) { bd = d; best = s.id; } }
    lines.push(best >= 0 ? `NEXT: SYSTEM SIGNAL ${best}, ${bd.toFixed(0)} LY AWAY${hasStation(g.seed, best) ? ', HAS A STATION' : ''}` : 'NEXT: EVERY SIGNAL IN RANGE IS VISITED');
  }
  return lines;
}

// ------------------------------------------------------------------ the page's one entry
export interface HomeResult { ok: boolean; note: string }
/** Runs a screen operation (`op` with `arg`) and says what happened. `fuelMax`: the tank. */
export function homeOp(v: Voyage, op: string, arg: string, fuelMax: number): HomeResult {
  const n = Number(arg), done = (c: Check): HomeResult => ({ ok: c.ok, note: c.why });
  switch (op) {
    case 'claim': return done(claim(v));
    case 'core': return done(upgradeCore(v));
    case 'up': return done(upgradeRoom(v, ROOM_IDS[n] ?? 'hangar'));
    case 'store': { const m = storeMaterial(v, n as 0 | 1 | 2, -1); return { ok: m > 0, note: m > 0 ? `STORED ${m} ${MATERIALS[n]}` : 'NOTHING TO STORE' }; }
    case 'take': { const m = takeMaterial(v, n as 0 | 1 | 2, -1); return { ok: m > 0, note: m > 0 ? `TOOK ${m} ${MATERIALS[n]}` : 'NOTHING TO TAKE' }; }
    case 'gstore': { const m = storeGood(v, n, -1); return { ok: m > 0, note: m > 0 ? `STORED ${m} ${GOOD_SHORT[n]}` : 'CANNOT STORE' }; }
    case 'gtake': { const m = takeGood(v, n, -1); return { ok: m > 0, note: m > 0 ? `TOOK ${m} ${GOOD_SHORT[n]}` : 'CANNOT TAKE' }; }
    case 'craft': return done(craft(v, arg, fuelMax));
    case 'refit': return done(refit(v, n));
    default: return { ok: false, note: 'UNKNOWN' };
  }
}
