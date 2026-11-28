/** The dogfight's shared types (the frozen contract of the plan). The simulation (dogSim.ts) owns every record here;
 *  the enemy AI writes only what EnemyAi says; painters, sound and the renderer read only a DogView. */
import type { Rng } from '../../src/core/util';
import type { ShipState } from './flight';
import { type Quat, type Vec3, qIdentity, v3 } from './math';

export const ROOM = { enemies: 8, bolts: 384, rocks: 96, events: 256, cells: 8192, swish: 24 } as const;
export const enum EState { Setup, Attack, Pass, Extend, TurnBack, Evade, Break, Dead }

export interface Enemy {
  readonly id: number; state: EState; hull: number;
  /** 0..1, 1 at a hit, decaying. */ flash: number;
  /** 0..1 warm-up of the current burst: bolts leave only after 1. */ charge: number;
  readonly pos: Vec3; readonly prevPos: Vec3; readonly q: Quat; readonly prevQ: Quat; readonly vel: Vec3;
  respawnAt: number; lastShotAt: number;
}
export interface Player {
  hull: number; shield: number; alive: boolean; hitFlash: number; lastHitAt: number;
  /** Unit direction from the ship to the last shooter. */ readonly hitFrom: Vec3; shieldHit: boolean;
  invulnUntil: number; aliveSince: number; kills: number; shots: number; hits: number;
}
/** Struct of arrays, live entries 0..count-1; position at t = origin + vel * (t - born).
 *  owner: enemy id, or for the player's bolts the cannon 0..3 (index into meshes.ts CANNONS).
 *  A bolt fired in the step from t - DT to t has born = t - DT and origin = its cannon on the ship's pose at t - DT
 *  (prevPos, prevQ); hit tests sweep it from born. */
export interface Bolts {
  count: number;
  readonly origin: Float64Array; readonly vel: Float64Array; readonly born: Float64Array;
  readonly mine: Uint8Array; readonly owner: Int8Array;
}
/** Live entries 0..count-1. pos: x, y, z each; r: radius as drawn and hit now (grows in with distance); kind: which
 *  rock mesh (0..255, take it modulo the meshes there are); q: x, y, z, w each. */
export interface Rocks { count: number; readonly pos: Float64Array; readonly r: Float32Array; readonly kind: Uint8Array; readonly q: Float32Array }

export const enum DogEv { PlayerShot, EnemyShot, EnemyCharge, EnemyHit, EnemyKill, EnemySpawn, PlayerHit, PlayerDown, RockHit, Restart }
/** A ring: entry n is at n % ROOM.events. `total` never decreases, not even on reset or restart, which both append
 *  Restart. Readers keep a cursor; they drop all state older than the last Restart, drop everything if view.time went
 *  back, and if lapped jump to total - ROOM.events. t = start of the step that made it; readers clamp age to >= 0.
 *  pos / vel: shots: muzzle / bolt velocity. Hits and RockHit: impact / bolt velocity. Kill: the enemy's.
 *  Spawn, Charge: the enemy's / 0. PlayerDown: the player's. Restart: the player's / 0.
 *  who: enemy concerned; for PlayerHit the shooter; -1 the player or none. */
export interface Events {
  total: number;
  readonly kind: Uint8Array; readonly t: Float64Array; readonly pos: Float64Array; readonly vel: Float64Array;
  readonly who: Int8Array;
}
export interface Aim {
  target: number;                    // enemy id, -1 none
  range: number; closing: number;    // closing > 0: getting nearer
  /** The intercept point in the ship's frame of motion: target + (vTarget - vShip) * t, t the smallest positive
   *  flight time at bolt speed. false when none within the bolt's life. */
  hasLead: boolean; readonly lead: Vec3;
  /** Distance C. The aim cross is drawn at the DRAWN pose: view.shipPos + nose(view.shipQ) * converge. */
  converge: number;
}
export interface AiWorld {
  readonly enemies: readonly Enemy[]; readonly count: number;
  /** The player as of this step; never stored by the callee. */ ship: Readonly<ShipState>;
  playerAlive: boolean;
  /** The time at the end of the step being made (sim.t after it); bolts shot in it are born at t - dt. */
  t: number;
  readonly rng: Rng; readonly rocks: Rocks;
  /** True when that point is inside the player's view cone (for the off-screen rule). */
  onScreen(p: Vec3): boolean;
  /** The only way the AI shoots: one bolt from enemy i along unit `dir`, its velocity added. It leaves RAIDER.nose on
   *  the enemy's pose at the start of the step (prevPos, prevQ). Refused while the player is dead, for a dead enemy
   *  and while charge < 1. */
  shoot(i: number, dir: Vec3): void;
}
/** Order each step: the simulation copies pos->prevPos and q->prevQ for every enemy, then calls step. The AI writes
 *  pos, q, vel, state (never Dead) and charge and shoots only through shoot(). The simulation then sweeps bolts and
 *  writes hull, flash, lastShotAt, Dead and respawnAt, and emits events (EnemyCharge when charge leaves 0). When
 *  t >= respawnAt it calls spawn(w, i, false), which sets pos, prevPos, q, prevQ, vel, state = Setup, charge = 0;
 *  the simulation restores hull and emits EnemySpawn. */
export interface EnemyAi { spawn(w: AiWorld, i: number, first: boolean): void; step(w: AiWorld, dt: number): void; reset(): void }

/** The drawn moment, filled in place; painters, sound and renderer read only this. Its enemies are its own records:
 *  view() never changes simulation state. */
export interface DogView {
  time: number;
  readonly shipPos: Vec3; readonly shipQ: Quat; readonly shipVel: Vec3; burn: number;
  readonly player: Player; readonly aim: Aim;
  readonly enemies: readonly Enemy[]; foes: number;
  boltCount: number; readonly boltHead: Float64Array; readonly boltVel: Float64Array;
  readonly boltAge: Float32Array; readonly boltMine: Uint8Array; readonly boltOwner: Int8Array;
  readonly rocks: Rocks; readonly events: Events;
}

// ------------------------------------------------------------------ makers (each array at its ROOM size)

export function newEnemy(id: number): Enemy {
  return {
    id, state: EState.Setup, hull: 0, flash: 0, charge: 0,
    pos: v3(), prevPos: v3(), q: qIdentity(), prevQ: qIdentity(), vel: v3(), respawnAt: 0, lastShotAt: -1e9,
  };
}
export function newPlayer(): Player {
  return {
    hull: 0, shield: 0, alive: true, hitFlash: 0, lastHitAt: -1e9, hitFrom: v3(0, 0, -1), shieldHit: false,
    invulnUntil: 0, aliveSince: 0, kills: 0, shots: 0, hits: 0,
  };
}
export function newAim(): Aim { return { target: -1, range: 0, closing: 0, hasLead: false, lead: v3(), converge: 350 }; }
export function newBolts(): Bolts {
  const n = ROOM.bolts;
  return {
    count: 0, origin: new Float64Array(n * 3), vel: new Float64Array(n * 3), born: new Float64Array(n),
    mine: new Uint8Array(n), owner: new Int8Array(n),
  };
}
export function newRocks(): Rocks {
  const n = ROOM.rocks;
  return { count: 0, pos: new Float64Array(n * 3), r: new Float32Array(n), kind: new Uint8Array(n), q: new Float32Array(n * 4) };
}
export function newEvents(): Events {
  const n = ROOM.events;
  return { total: 0, kind: new Uint8Array(n), t: new Float64Array(n), pos: new Float64Array(n * 3), vel: new Float64Array(n * 3), who: new Int8Array(n) };
}
export function newView(): DogView {
  const n = ROOM.bolts;
  return {
    time: 0, shipPos: v3(), shipQ: qIdentity(), shipVel: v3(), burn: 0,
    player: newPlayer(), aim: newAim(),
    enemies: Array.from({ length: ROOM.enemies }, (_, i) => newEnemy(i)), foes: 0,
    boltCount: 0, boltHead: new Float64Array(n * 3), boltVel: new Float64Array(n * 3),
    boltAge: new Float32Array(n), boltMine: new Uint8Array(n), boltOwner: new Int8Array(n),
    rocks: newRocks(), events: newEvents(),
  };
}

/** Where event number n (0 <= n < total) is in the ring. */
export const evSlot = (n: number): number => n % ROOM.events;

/** Copies one player record into another (hitFrom by value). */
export function copyPlayer(o: Player, a: Readonly<Player>): void {
  o.hull = a.hull; o.shield = a.shield; o.alive = a.alive; o.hitFlash = a.hitFlash; o.lastHitAt = a.lastHitAt;
  o.hitFrom.x = a.hitFrom.x; o.hitFrom.y = a.hitFrom.y; o.hitFrom.z = a.hitFrom.z; o.shieldHit = a.shieldHit;
  o.invulnUntil = a.invulnUntil; o.aliveSince = a.aliveSince; o.kills = a.kills; o.shots = a.shots; o.hits = a.hits;
}
export function copyAim(o: Aim, a: Readonly<Aim>): void {
  o.target = a.target; o.range = a.range; o.closing = a.closing; o.hasLead = a.hasLead;
  o.lead.x = a.lead.x; o.lead.y = a.lead.y; o.lead.z = a.lead.z; o.converge = a.converge;
}
export function copyRocks(o: Rocks, a: Readonly<Rocks>): void {
  const n = o.count = a.count; // loops, as subarray() would make objects
  for (let i = 0; i < n * 3; i++) o.pos[i] = a.pos[i];
  for (let i = 0; i < n * 4; i++) o.q[i] = a.q[i];
  for (let i = 0; i < n; i++) { o.r[i] = a.r[i]; o.kind[i] = a.kind[i]; }
}
export function copyEvents(o: Events, a: Readonly<Events>): void {
  o.total = a.total; o.kind.set(a.kind); o.t.set(a.t); o.pos.set(a.pos); o.vel.set(a.vel); o.who.set(a.who);
}
