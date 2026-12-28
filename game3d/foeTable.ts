/** Enemies in Voyage (M6 I4), the pure part: the eight kinds of the 2D roster (src/sim/ships.ts ENEMY, their order and
 *  relative numbers) plus the faction patrol that turns on the pilot, their numbers in 3D units, damage types against
 *  shields and hulls, what a kill leaves, the threat and the hint of a scan card, how dangerous a system is and which
 *  pack it sends when, how a faction stands with the pilot, and the order T takes hostiles in. No state, nothing per
 *  frame is made here except where a function says it fills an `out`.
 *
 *  Units: lengths in world units (the Wren is about 20 long, a traffic patrol 90), speeds in units a second (the Wren
 *  flies at 206 and boosts to about 330), damage against the Voyage hull (100 hull, 20 shield on a plain Wren). */
import { ENEMY } from '../src/sim/ships';
import { Dmg } from './weaponTable';

export const enum FoeKind { Drone = 0, Gunship = 1, Minelayer = 2, Sniper = 3, Splitter = 4, Rammer = 5, Tender = 6, Dreadnought = 7, Patrol = 8 }
export const FOE_KINDS = 9;
/** How a kind flies: attack runs at the target, an orbit about it at `hold`, a run across its path laying mines, a long
 *  stand-off with a charged shot, a ram, the pack's healer, the capital's broadside. */
export const enum Style { Runs = 0, Orbit = 1, Layer = 2, Stand = 3, Ram = 4, Heal = 5, Capital = 6 }

export interface FoeDef {
  readonly kind: FoeKind; readonly name: string; readonly style: Style;
  /** The 2D roster's name of the kind (src/sim/ships.ts ENEMY), for the tests. */
  readonly src: string;
  /** Hull length (the mesh is scaled to it) and the hit sphere's radius. */
  readonly length: number; readonly radius: number;
  readonly hull: number; readonly shield: number;
  /** Hull resists by damage type (Dmg order: kinetic, thermal, EM); negative is a weakness. */
  readonly resist: readonly [number, number, number];
  /** Cruise and top speed, turn rate (rad/s). */
  readonly speed: number; readonly sprint: number; readonly turn: number;
  /** Its sideways and its forward thrust (units a second squared): it turns at `aLat / speed` at most, and never faster than `turn` (P2 N10). */
  readonly aLat: number; readonly aFwd: number;
  /** Under this share of its hull it may break off, once, and come back after it has regrouped (0: never). */
  readonly bail: number;
  /** Its guns: damage a bolt, bolt speed, range, bolts a burst, seconds between bolts and between bursts, aim error (rad).
   *  `turret`: fires off the nose within this half angle (rad). 0 damage: no gun. */
  readonly dmg: number; readonly boltSpeed: number; readonly range: number; readonly burst: number; readonly gap: number; readonly rest: number;
  readonly err: number; readonly turret: number;
  /** The distance an Orbit, Stand or Heal kind keeps. */
  readonly hold: number;
  /** 1 (a nuisance) to 5 (run unless ready). */
  readonly threat: number;
  readonly hint: string;
  /** The kind's own colour (its accent on the hull and the brackets' tag). */
  readonly rgb: readonly [number, number, number];
}

const R = (k: number, t: number, e: number): readonly [number, number, number] => [k, t, e];

/** By FoeKind. Hull and speeds follow the 2D table's order (a drone is the fastest and weakest, a dreadnought the
 *  slowest and strongest), scaled to the 3D guns (a pulse bolt does 10). */
export const FOES: readonly FoeDef[] = [
  { kind: FoeKind.Drone, name: 'DRONE', src: 'drone', style: Style.Runs, length: 40, radius: 17, hull: 20, shield: 0, resist: R(0, 0, 0),
    speed: 230, sprint: 300, turn: 2.4, aLat: 260, aFwd: 170, bail: 0.55, dmg: 3, boltSpeed: 760, range: 700, burst: 4, gap: 0.13, rest: 1.5, err: 0.065, turret: 0.16, hold: 0,
    threat: 1, hint: 'LIGHT HULL - ANY GUN; SPREAD UP CLOSE', rgb: [1.6, 0.6, 0.15] },
  { kind: FoeKind.Gunship, name: 'GUNSHIP', src: 'gunship', style: Style.Orbit, length: 90, radius: 36, hull: 90, shield: 40, resist: R(0.3, 0, 0),
    speed: 170, sprint: 230, turn: 1.3, aLat: 95, aFwd: 90, bail: 0.3, dmg: 3, boltSpeed: 720, range: 950, burst: 6, gap: 0.12, rest: 2.8, err: 0.05, turret: 1.9, hold: 600,
    threat: 3, hint: 'SHIELDED, ARMOURED - MISSILES (EM) STRIP SHIELDS', rgb: [1.5, 1.25, 0.2] },
  { kind: FoeKind.Minelayer, name: 'MINELAYER', src: 'minelayer', style: Style.Layer, length: 95, radius: 38, hull: 60, shield: 0, resist: R(0.2, 0, 0),
    speed: 150, sprint: 200, turn: 1.0, aLat: 80, aFwd: 80, bail: 0.35, dmg: 3, boltSpeed: 650, range: 600, burst: 3, gap: 0.2, rest: 2.4, err: 0.08, turret: 0.8, hold: 700,
    threat: 2, hint: 'LAYS MINES ACROSS YOUR PATH - SHOOT THE MINES, THEN IT', rgb: [1.4, 0.75, 0.25] },
  { kind: FoeKind.Sniper, name: 'SNIPER', src: 'sniper', style: Style.Stand, length: 100, radius: 30, hull: 50, shield: 10, resist: R(0, 0.2, 0),
    speed: 150, sprint: 220, turn: 0.9, aLat: 80, aFwd: 90, bail: 0.4, dmg: 14, boltSpeed: 1700, range: 2400, burst: 1, gap: 0, rest: 4.2, err: 0.02, turret: 0.5, hold: 1600,
    threat: 3, hint: 'FRAGILE - CLOSE IN FAST; DODGE WHEN IT GLOWS', rgb: [0.3, 1.4, 1.8] },
  { kind: FoeKind.Splitter, name: 'SPLITTER', src: 'splitter', style: Style.Runs, length: 60, radius: 25, hull: 30, shield: 0, resist: R(0, 0, 0),
    speed: 210, sprint: 280, turn: 2.0, aLat: 230, aFwd: 160, bail: 0.4, dmg: 3, boltSpeed: 740, range: 700, burst: 4, gap: 0.14, rest: 1.6, err: 0.065, turret: 0.16, hold: 0,
    threat: 2, hint: 'BREAKS INTO TWO DRONES - SPREAD FINISHES BOTH', rgb: [0.6, 1.7, 0.3] },
  { kind: FoeKind.Rammer, name: 'RAMMER', src: 'rammer', style: Style.Ram, length: 50, radius: 21, hull: 25, shield: 0, resist: R(0.5, 0, 0),
    speed: 240, sprint: 430, turn: 2.0, aLat: 260, aFwd: 190, bail: 0, dmg: 0, boltSpeed: 0, range: 0, burst: 0, gap: 0, rest: 0, err: 0, turret: 0, hold: 0,
    threat: 2, hint: 'ARMOURED RAM - IT GLOWS, THEN RUNS STRAIGHT: SIDESTEP; THE BEAM CUTS IT', rgb: [1.8, 0.35, 0.3] },
  { kind: FoeKind.Tender, name: 'TENDER', src: 'tender', style: Style.Heal, length: 110, radius: 40, hull: 80, shield: 30, resist: R(0, -0.25, 0),
    speed: 150, sprint: 210, turn: 1.1, aLat: 90, aFwd: 90, bail: 0.5, dmg: 2, boltSpeed: 650, range: 650, burst: 3, gap: 0.2, rest: 2.4, err: 0.07, turret: 1.9, hold: 520,
    threat: 2, hint: 'REPAIRS ITS PACK - KILL IT FIRST; WEAK TO THE BEAM', rgb: [0.4, 1.5, 1.3] },
  { kind: FoeKind.Dreadnought, name: 'DREADNOUGHT', src: 'boss', style: Style.Capital, length: 560, radius: 190, hull: 1100, shield: 400, resist: R(0.35, 0.1, 0),
    speed: 75, sprint: 95, turn: 0.22, aLat: 16, aFwd: 20, bail: 0, dmg: 5, boltSpeed: 800, range: 1900, burst: 3, gap: 0.15, rest: 2.2, err: 0.04, turret: 3.2, hold: 1300,
    threat: 5, hint: 'CAPITAL SHIP - MISSILES FOR THE SHIELD, BEAM THE HULL; KEEP MOVING', rgb: [1.3, 0.4, 1.6] },
  { kind: FoeKind.Patrol, name: 'PATROL', src: 'none', style: Style.Runs, length: 90, radius: 40, hull: 160, shield: 60, resist: R(0.2, 0.2, 0.1),
    speed: 220, sprint: 300, turn: 0.9, aLat: 170, aFwd: 130, bail: 0.3, dmg: 3, boltSpeed: 900, range: 1300, burst: 5, gap: 0.12, rest: 2.8, err: 0.05, turret: 1.0, hold: 0,
    threat: 3, hint: 'FACTION PATROL - WELL ARMED; STANDING DECIDES IF IT FIGHTS', rgb: [0.85, 0.9, 1.2] },
];

/** The 2D roster entry of a kind (or null for the patrol, which the 2D game has not). */
export const srcOf = (k: FoeKind): (typeof ENEMY)[number] | null => ENEMY.find(e => e.name === FOES[k].src) ?? null;

/** What a lone hostile of each kind does in a minute to a pilot in the plain Wren (P2; foesBands.test.ts holds it to this): bolts fired (or rams, mines),
 *  and damage done, least and most, to one who sits still and to one who weaves at top speed. The Wren holds 100 hull and 20 shield. */
export interface Band { readonly shots: readonly [number, number]; readonly still: readonly [number, number]; readonly weave: readonly [number, number] }
export const BANDS: readonly Band[] = [
  { shots: [15, 60], still: [12, 45], weave: [12, 60] },       // drone
  { shots: [50, 130], still: [30, 90], weave: [10, 45] },      // gunship
  { shots: [8, 40], still: [15, 75], weave: [5, 35] },         // minelayer (its guns and its mines)
  { shots: [5, 16], still: [50, 140], weave: [0, 25] },        // sniper: sit still and it does not miss; move and it does
  { shots: [15, 60], still: [10, 45], weave: [12, 55] },       // splitter
  { shots: [0, 0], still: [20, 110], weave: [0, 40] },          // rammer (its rams; no gun)
  { shots: [20, 90], still: [6, 35], weave: [2, 25] },         // tender
  { shots: [80, 260], still: [60, 230], weave: [20, 80] },     // dreadnought
  { shots: [25, 80], still: [30, 110], weave: [25, 95] },      // patrol
];
/** Seconds a kind's gun glows on the pilot before a burst (P3): the warning that lets a big shot be dodged. A drone's fire needs none (a nuisance). */
export const TELE: readonly number[] = [0, 0.5, 0, 1.2, 0, 0, 0.3, 1.0, 0.35];
/** What a pirate's gun does and how well it aims, by the danger tier of the system (P3: danger scales the fights, not only the packs; lawless space is the baseline of BANDS). */
export const TIER_DMG: readonly number[] = [0.7, 0.8, 0.9, 1], TIER_AIM: readonly number[] = [1.3, 1.2, 1.1, 1];
/** Scrap a ship of a pack that was cleared entirely pays on top of its loot, by tier (a bounty for the whole pack). */
export const CLEAR_PAY: readonly number[] = [3, 5, 8, 14];
/** The line the HUD shows while a hostile's gun glows on the pilot (or a ram winds up). */
export const WARN_LINE: readonly string[] = ['DRONE', 'GUNSHIP LOCKED ON - BREAK', 'MINELAYER - MINES AHEAD', 'SNIPER CHARGING - DODGE NOW', 'SPLITTER', 'RAMMER RUNNING - SIDESTEP', 'TENDER GUNS - MOVE', 'DREADNOUGHT BROADSIDE - BREAK AWAY', 'PATROL LOCKED ON - EVADE'];
// ------------------------------------------------------------------ damage
/** What a damage type does to a shield: kinetic glances off, the beam's heat is even, EM tears it. */
export const SHIELD_MULT: readonly [number, number, number] = [0.7, 1.0, 2.2];

/** A target's hull and shield as damage changes them. */
export interface Hp { hull: number; shield: number }
/** Applies `amount` of damage type `type` (Dmg) to a target of kind `kind`: the shield first (by SHIELD_MULT), what gets
 *  through goes to the hull less its resist. Returns the hull damage done. */
export function applyDamage(hp: Hp, kind: FoeKind, amount: number, type: number): number {
  if (!(amount > 0) || hp.hull <= 0) return 0;
  const t = type === Dmg.Thermal ? 1 : type === Dmg.Em ? 2 : 0;
  let left = amount;
  if (hp.shield > 0) {
    const m = SHIELD_MULT[t], took = Math.min(hp.shield, left * m);
    hp.shield -= took; left -= took / m;
    if (hp.shield < 1e-6) hp.shield = 0;
  }
  if (left <= 1e-9) return 0;
  const d = left * (1 - FOES[kind].resist[t]);
  hp.hull = Math.max(0, hp.hull - d);
  return d;
}

// ------------------------------------------------------------------ loot
export interface Loot { scrap: number; ore: number; data: number; relics: number }
export const newLoot = (): Loot => ({ scrap: 0, ore: 0, data: 0, relics: 0 });
/** Scrap a kill always leaves, by kind. */
export const SCRAP: readonly number[] = [4, 12, 9, 8, 5, 4, 10, 60, 16];
/** Ore from the rock-like carriers (a minelayer's ore for mines, a splitter's ballast, a dreadnought's hold). */
export const ORE: readonly number[] = [0, 0, 4, 0, 2, 0, 0, 20, 0];
/** A tender's (and a dreadnought's) chance of DATA, and how much; RELICS only from a dreadnought, rarely. */
export const DATA_CHANCE = 0.3, DATA_N = 3, RELIC_CHANCE = 0.35;
/** What a kill of `kind` leaves, with two rolls in 0..1. Fills `out`. */
/** Scrap by the danger of the system (P3: the same kill pays more where it is riskier), pirate space the baseline. */
export const TIER_LOOT: readonly number[] = [0.8, 0.9, 1, 1.35];
export function lootOf(kind: FoeKind, a: number, b: number, out: Loot, tier = 2): Loot {
  out.scrap = Math.round(SCRAP[kind] * (TIER_LOOT[tier] ?? 1)) + (a < 0.3 ? 1 : 0); out.ore = ORE[kind]; out.data = 0; out.relics = 0;
  if ((kind === FoeKind.Tender || kind === FoeKind.Dreadnought) && a < DATA_CHANCE) out.data = kind === FoeKind.Dreadnought ? DATA_N * 3 : DATA_N;
  if (kind === FoeKind.Dreadnought && b < RELIC_CHANCE) out.relics = 1;
  return out;
}

// ------------------------------------------------------------------ standing
export const enum Relation { Neutral = 0, Hostile = 1, Friendly = 2 }
/** The faction's patrols attack at standing HOSTILE (the station's word, src/game/contracts.ts repLabel: -0.6 and under)
 *  and help from FRIENDLY (0.25 and over). A pilot flagged in this visit (shot one of its ships) is fought regardless. */
export const HOSTILE_AT = -0.6, FRIENDLY_AT = 0.25;
export function relationOf(rep: number, flagged = false): Relation {
  if (flagged || rep <= HOSTILE_AT) return Relation.Hostile;
  return rep >= FRIENDLY_AT ? Relation.Friendly : Relation.Neutral;
}
export const RELATION_WORD = ['NEUTRAL', 'HOSTILE', 'FRIENDLY'] as const;
/** Radar and readout colours: hostile red, friendly green, neutral grey. */
export const RELATION_RGB: readonly (readonly [number, number, number])[] = [[0.62, 0.68, 0.78], [1.9, 0.3, 0.25], [0.4, 1.7, 0.55]];
/** Standing lost for a hit on a ship of a faction not at war with the pilot (at most once a second a ship), and won for
 *  each pirate destroyed in its space (a dreadnought more). */
export const SHOT_COST = 0.06, KILL_GAIN = 0.015, DREAD_GAIN = 0.1;

// ------------------------------------------------------------------ danger and packs
/** A system's danger tier from its piracy (0..1): 0 safe, 1 raided, 2 pirate, 3 lawless. */
/** The galaxy's piracy runs 0.1 to 0.6 (never the 0.7 this once asked): the top ~4% of systems are lawless. */
export const LAWLESS_AT = 0.575;
export function dangerTier(piracy: number): number { return piracy < 0.2 ? 0 : piracy < 0.45 ? 1 : piracy < LAWLESS_AT ? 2 : 3; }
export const TIER_WORD = ['SAFE', 'RAIDED', 'PIRATE SPACE', 'LAWLESS'] as const;

export const SPAWN = Object.freeze({
  /** The Voyage clock is cut into epochs; an epoch sends at most one pack, decided by the seed, system and epoch alone. */
  epoch: 70,
  /** No pack in the first `grace` seconds after arrival (or a reload, or a relaunch), nor within `respawn` of the last
   *  pack being cleared; none while the pilot is within `stationClear` of the station. */
  grace: 20, respawn: 30, stationClear: 9_000,
  /** A pack arrives this far from the pilot, and its ships are let go beyond `leave` for `leaveFor` seconds. */
  near: 3_000, far: 4_600, leave: 24_000, leaveFor: 8,
  /** At most this many hostiles live at once (a splitter's halves and a dreadnought's drones included). */
  cap: 10,
  /** The chance of a pack in an epoch, by tier. */
  chance: [0.12, 0.45, 0.8, 0.95] as readonly number[],
});
export const PACK_MAX = 8;
export interface Pack { n: number; readonly kinds: Uint8Array; dread: boolean }
export const newPack = (): Pack => ({ n: 0, kinds: new Uint8Array(PACK_MAX), dread: false });

/** A small seeded hash in 0..1 of (a, b, c, d). */
export function hash4(a: number, b: number, c: number, d: number): number {
  let h = 0x811c9dc5;
  h = Math.imul(h ^ (a | 0), 0x01000193); h ^= h >>> 13;
  h = Math.imul(h ^ (b | 0), 0x01000193); h ^= h >>> 15;
  h = Math.imul(h ^ (c | 0), 0x01000193); h ^= h >>> 13;
  h = Math.imul(h ^ (d | 0), 0x85ebca6b); h ^= h >>> 16; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** The pack of epoch `epoch` in system `system` of the galaxy `seed` at danger `tier`, into `out`; false (n 0) when the
 *  epoch sends none. Safe systems: now and then one or two drones. Raided: two to four of drones, rammers, splitters.
 *  Pirate space: three to six drones and gunships, now and then a minelayer, sniper or tender. Lawless: the same, and
 *  sometimes a dreadnought leads it (only there). Pure: the same arguments give the same pack. */
export function packAt(seed: number, system: number, epoch: number, tier: number, out: Pack): boolean {
  out.n = 0; out.dread = false;
  const t = Math.max(0, Math.min(3, tier | 0)), r = (k: number): number => hash4(seed, system, epoch, k);
  // not empty: past tier 0, a third quiet epoch in a row sends its pack anyway (the quiet is rolled on the same hash as the pack)
  const rolled = (e: number): boolean => hash4(seed, system, e, 0) < SPAWN.chance[t];
  const forced = t >= 1 && epoch >= 2 && !rolled(epoch - 1) && !rolled(epoch - 2);
  if (!rolled(epoch) && !forced) return false;
  const add = (k: FoeKind): void => { if (out.n < PACK_MAX) out.kinds[out.n++] = k; };
  if (t === 0) { add(FoeKind.Drone); if (r(1) < 0.4) add(FoeKind.Drone); return true; }
  if (t === 1) {
    const n = 2 + Math.floor(r(1) * 3);
    for (let i = 0; i < n; i++) { const x = r(10 + i); add(x < 0.55 ? FoeKind.Drone : x < 0.78 ? FoeKind.Rammer : FoeKind.Splitter); }
    if (n >= 3 && r(3) < 0.25) out.kinds[0] = FoeKind.Minelayer;
    return true;
  }
  // named recipes (P6): each support kind leads a pack that suits it, so a fight has a shape worth reading
  const rec = r(3);
  const fill = (n: number, from: number): void => { for (let i = 0; i < n; i++) { const x = i === 0 ? 0 : r(from + i); add(x < 0.7 ? FoeKind.Drone : x < 0.85 ? FoeKind.Rammer : FoeKind.Splitter); } };
  if (t === 3 && r(2) < 0.3) { add(FoeKind.Dreadnought); out.dread = true; }
  const size = t === 2 ? 3 + Math.floor(r(1) * 3) : 4 + Math.floor(r(1) * 3);
  if (rec < 0.21) { add(FoeKind.Sniper); fill(size - 1, 10); }                                           // the sniper's cover: drones to keep the pilot moving
  else if (rec < 0.47) { add(FoeKind.Gunship); add(FoeKind.Tender); fill(size - 2, 10); }                // the hospital: a gunship the tender mends
  else if (rec < 0.68) { add(FoeKind.Minelayer); fill(size - 1, 10); }                                   // the minefield
  else if (rec < 0.74) { add(FoeKind.Rammer); add(FoeKind.Rammer); fill(size - 2, 10); }                 // the wolves
  else if (rec < 0.80) { add(FoeKind.Gunship); add(FoeKind.Gunship); fill(size - 2, 10); }               // the line
  else { let guns = 0; for (let i = 0; i < size; i++) { const x = r(10 + i); if (x < 0.25 && guns < 2) { add(FoeKind.Gunship); guns++; } else add(x < 0.8 ? FoeKind.Drone : x < 0.9 ? FoeKind.Rammer : FoeKind.Splitter); } }
  if (t === 3 && out.n < PACK_MAX && r(5) < 0.5) add(r(6) < 0.5 ? FoeKind.Sniper : FoeKind.Tender);
  return true;
}

/** The epoch of the Voyage clock `t`. */
export const epochOf = (t: number): number => Math.floor(Math.max(0, t) / SPAWN.epoch);

/** Whether a new pack may come now: past the arrival grace and the respawn wait, nothing hostile alive, the pilot well
 *  away from the station, and this epoch not yet used. */
export function maySpawn(sinceArrival: number, sinceCleared: number, live: number, stationDist: number, epoch: number, lastEpoch: number): boolean {
  return sinceArrival >= SPAWN.grace && sinceCleared >= SPAWN.respawn && live === 0 && stationDist > SPAWN.stationClear && epoch !== lastEpoch;
}

// ------------------------------------------------------------------ the HUD's words
/** Hostiles within this range turn the HUD's border to DANGER; T takes hostiles first within TARGET_FIRST. */
export const DANGER_RANGE = 5_000, TARGET_FIRST = 8_000;
/** The HUD's state while fighting: 'calm' none near, 'danger' hostiles within DANGER_RANGE. */
export const dangerState = (count: number, nearest: number): 'calm' | 'danger' => count > 0 && nearest <= DANGER_RANGE ? 'danger' : 'calm';

/** The threat's stars, five places: '★★★☆☆'. */
export const stars = (n: number): string => '★★★★★'.slice(0, Math.max(0, Math.min(5, n))) + '☆☆☆☆☆'.slice(0, 5 - Math.max(0, Math.min(5, n)));

/** A pirate's or a patrol's scan card: its name and line, then the lines (a cold path: a finished scan). */
export function foeCard(kind: FoeKind, name: string, owner: string, hp: Readonly<Hp>, hostile: boolean): { name: string; body: string; lines: string[] } {
  const d = FOES[kind];
  return {
    name, body: `${owner} ${d.name}`,
    lines: [
      `HULL ${Math.ceil(hp.hull)}/${d.hull}${d.shield > 0 ? `  SHIELD ${Math.ceil(hp.shield)}/${d.shield}` : ''}`,
      `THREAT ${stars(d.threat)}  ${hostile ? 'HOSTILE' : 'FRIENDLY'}`,
      `RESISTS ${resistWord(d.resist)}`,
      d.hint,
    ],
  };
}
function resistWord(r: readonly [number, number, number]): string {
  const names = ['KINETIC', 'THERMAL', 'EM'], out: string[] = [];
  for (let i = 0; i < 3; i++) if (r[i] >= 0.15) out.push(`${names[i]} ${Math.round(r[i] * 100)}%`); else if (r[i] <= -0.1) out.push(`WEAK TO ${names[i]}`);
  return out.length ? out.join(', ') : 'NONE';
}

/** The kill feed's line for a kill of `kind` that left `loot`. */
export function killLine(kind: FoeKind, owner: string, loot: Readonly<Loot>): string {
  let s = `${owner} ${FOES[kind].name} DESTROYED  +${loot.scrap} SCRAP`;
  if (loot.ore > 0) s += ` +${loot.ore} ORE`;
  if (loot.data > 0) s += ` +${loot.data} DATA`;
  if (loot.relics > 0) s += ` +${loot.relics} RELIC`;
  return s;
}

/** T with hostiles near: the next hostile after `current` in order of distance (nearest first, wrapping), among slots whose
 *  `dist` is finite and within `range`; -1 when none. `current` -1 (or not a hostile) gives the nearest. Allocates nothing. */
export function nextHostile(dist: ArrayLike<number>, current: number, range = TARGET_FIRST): number {
  const n = dist.length, dc = current >= 0 && current < n && dist[current] <= range ? dist[current] : -1;
  let best = -1, bd = Infinity, first = -1, fd = Infinity;
  for (let i = 0; i < n; i++) {
    const d = dist[i];
    if (!(d <= range)) continue;
    if (d < fd || (d === fd && i < first)) { fd = d; first = i; }
    if (dc >= 0 && i !== current && (d > dc || (d === dc && i > current)) && (d < bd || (d === bd && i < best))) { bd = d; best = i; }
  }
  return dc < 0 ? first : best >= 0 ? best : first;
}
