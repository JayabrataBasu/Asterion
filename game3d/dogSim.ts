/** The dogfight without a browser (D 4.1, 4.3 protection, 4.4): the player's guns, target and lead, bolts swept
 *  against ships and rocks, shield and hull, ramming, death, restart and respawn. The enemies fly by an EnemyAi.
 *
 *  Each 60 Hz step comes after the caller's stepShip, so the ship's prevPos/prevQ -> pos/q is the move of this step
 *  (from t - dt to t). Deterministic from the seed and the per-step inputs; nothing allocates in step or view, and no
 *  reference to a ship is kept between calls. */
import { Rng } from '../src/core/util';
import { DT } from '../src/sim/sim';
import { addBolt, boltAt, moveBolt } from './dogBolts';
import { DOG, DOG_TIER, tierOf } from './dogConfig';
import { angleS, discDirS, distS, intercept, noseOf, qSlerpS, rightOf, sweptHit, turnTowardS, upOf } from './dogMath';
import { RockCache } from './dogRocks';
import {
  type Aim, type AiWorld, type Bolts, DogEv, type DogView, EState, type Enemy, type EnemyAi, type Events, type Player,
  ROOM, type Rocks, copyAim, copyEvents, copyPlayer, copyRocks, newAim, newBolts, newEnemy, newEvents, newPlayer,
  newRocks,
} from './dogTypes';
import type { ShipState } from './flight';
import type { Ground } from './gameGround';
import { type Quat, type Vec3, qIdentity, qRotate, v3 } from './math';
import { CANNONS, RAIDER } from './meshes';
import type { Planet } from './planet';
import { MODS } from './shipMods';

export { intercept, sweptHit } from './dogMath';

/** The flight's ship radius (flight.ts SHIP_R), for rocks. */
const SHIP_R = 5;

export interface DogOpts {
  /** Enemies, 1..ROOM.enemies. */
  foes: number;
  assist: boolean;
  /** Danger tier 0..3 (DOG_TIER): the damage of enemy bolts; 3 (the default) is the designed fight. */
  tier?: number;
  /** Spread of the player's bolts (radians); DOG.spread when absent. */
  spread?: number;
  /** False: no rocks (for tests). */
  rocks?: boolean;
  /** The world's solid things (gameGround.ts): bolts end on them and the fight's rocks keep out of them. */
  ground?: Ground;
}

// temporaries
const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3(), tN = v3(), tR = v3(), tU = v3();
const local = v3();

/** What the AI sees. One object for the life of the simulation. */
class World implements AiWorld {
  ship!: Readonly<ShipState>;
  playerAlive = true; t = 0; count: number;
  constructor(readonly enemies: readonly Enemy[], count: number, readonly rng: Rng, readonly rocks: Rocks,
    private readonly sim: DogSim) { this.count = count; }
  onScreen(p: Vec3): boolean {
    const s = this.ship;
    noseOf(tN, s.q); rightOf(tR, s.q); upOf(tU, s.q);
    // the chase camera, taken as turned with the ship
    const cx = s.pos.x + tU.x * DOG.camUp - tN.x * DOG.camBack, cy = s.pos.y + tU.y * DOG.camUp - tN.y * DOG.camBack;
    const cz = s.pos.z + tU.z * DOG.camUp - tN.z * DOG.camBack;
    const rx = p.x - cx, ry = p.y - cy, rz = p.z - cz;
    const depth = rx * tN.x + ry * tN.y + rz * tN.z;
    if (!(depth > 0.5)) return false;
    const tanY = DOG.screenTanY, tanX = tanY * DOG.screenAspect;
    return Math.abs(rx * tR.x + ry * tR.y + rz * tR.z) < depth * tanX && Math.abs(rx * tU.x + ry * tU.y + rz * tU.z) < depth * tanY;
  }
  shoot(i: number, dir: Vec3): void { this.sim.enemyShoot(i, dir); }
}

export class DogSim {
  /** The time at the end of the last step. */
  t = 0;
  readonly player: Player = newPlayer();
  readonly aim: Aim = newAim();
  readonly enemies: readonly Enemy[] = Array.from({ length: ROOM.enemies }, (_, i) => newEnemy(i));
  readonly count: number;
  readonly bolts: Bolts = newBolts();
  readonly rocks: Rocks = newRocks();
  readonly events: Events = newEvents();

  private readonly rng: Rng;
  private readonly world: World;
  /** May be changed while the fight runs. */
  assist: boolean;
  private readonly spread: number; private readonly useRocks: boolean; private readonly ground: Ground | null;
  /** The ship's ring-rock chips and crush damage (flight.ts) as last seen: new ones cost shield and hull. */
  private chips = 0; private crush = 0;
  private nextPair = 0; private pair = 0; private lastDt = DT;
  /** A target taken with cycleTarget is kept until it dies or goes out of range. */
  private manual = false;
  private wantCycle = false; private wantRestart = false; private started = false;
  private readonly startPos = v3(); private readonly startQ = qIdentity(); private readonly startVel = v3();
  private readonly ramAt = new Float64Array(ROOM.enemies);
  private readonly chargeWas = new Float64Array(ROOM.enemies);
  private t0 = 0;
  private readonly dmgK: number;
  /** The time of the last reset or restart (the opening's grace runs from it). */
  openedAt = 0;
  /** Made at reset, as it keeps the start clear. */
  private rockCache: RockCache | null = null;
  /** Shields are out for the player (an ion storm, dogHazards.ts): none, and no recharge, while true. */
  shieldsOut = false;
  /** Adds more rocks (a hazard belt's) to `rocks` after the seeded field is listed, each step; set by dogHazards.ts. */
  rockHook: ((rocks: Rocks, ship: Readonly<ShipState>) => void) | null = null;

  constructor(readonly planet: Planet, private readonly ai: EnemyAi, readonly seed: number, opts: DogOpts) {
    this.count = Math.max(1, Math.min(ROOM.enemies, Math.floor(opts.foes) || 1));
    this.dmgK = DOG_TIER.damage[tierOf(opts.tier ?? 3)];
    this.assist = opts.assist; this.spread = opts.spread ?? DOG.spread; this.useRocks = opts.rocks !== false;
    this.ground = opts.ground ?? null;
    this.rng = new Rng(Math.imul(seed >>> 0, 2654435761) ^ 0x5bd1e995);
    this.world = new World(this.enemies, this.count, new Rng(Math.imul(seed >>> 0, 2246822519) ^ 0x27d4eb2d), this.rocks, this);
  }

  /** Starts the fight now from where the ship is (that pose is also where restart puts it back): time 0, full
   *  shield and hull, protection, enemies placed by spawn(.., true), no bolts, and a Restart event. */
  reset(ship: ShipState): void {
    this.started = true; this.t = 0; this.t0 = 0;
    copy3(this.startPos, ship.pos); copyQ(this.startQ, ship.q); copy3(this.startVel, ship.vel);
    const g = this.ground;
    this.rockCache = this.useRocks
      ? new RockCache(this.seed, this.startPos, this.planet, g ? (x, y, z, r) => g.keepsOut(x, y, z, r) : undefined) : null;
    this.fresh(ship, 0);
  }

  /** Where restart() puts the ship from now on, in place of where reset() found it. */
  setHome(pos: Vec3, q: Quat, vel: Vec3): void { copy3(this.startPos, pos); copyQ(this.startQ, q); copy3(this.startVel, vel); }

  /** Takes the next target (in order of the target score) at the start of the next step. */
  cycleTarget(): void { this.wantCycle = true; }

  /** Puts the ship back where reset found it, now; the rest of the restart (as reset, but the clock runs on) is
   *  applied at the start of the next step. */
  restart(ship: ShipState): void {
    copy3(ship.pos, this.startPos); copy3(ship.prevPos, this.startPos);
    copyQ(ship.q, this.startQ); copyQ(ship.prevQ, this.startQ); copy3(ship.vel, this.startVel);
    ship.cruising = false;
    this.wantRestart = true;
  }

  /** The time to pass to view() for a frame `alpha` (0..1) of the way through the last step. */
  drawTime(alpha: number): number { return this.t - (1 - clamp01(alpha)) * this.lastDt; }

  /** One step of dt after the caller's stepShip. `trigger`: the fire button is held. */
  step(ship: ShipState, trigger: boolean, dt: number): void {
    if (!this.started) this.reset(ship);
    if (!(dt > 0)) return;
    const w = this.world;
    w.ship = ship;
    const t0 = this.t, t1 = t0 + dt;
    this.t0 = t0;
    if (this.wantRestart) { this.wantRestart = false; this.fresh(ship, t0); }
    if (this.wantCycle) { this.wantCycle = false; this.cycle(ship); }
    this.t = t1; this.lastDt = dt;
    w.t = t1; w.playerAlive = this.player.alive;

    if (this.rockCache) this.rockCache.fill(this.rocks, ship.pos); else this.rocks.count = 0;
    this.rockHook?.(this.rocks, ship);
    this.shipRocks(ship, t0);
    // a ring rock the flight struck hard this step, or time below a gas giant's crush depth (flight.ts counts both),
    // costs what a hard strike on one of the fight's rocks would
    if (ship.chips > this.chips || ship.crushDamage > this.crush) {
      tB.x = -ship.vel.x; tB.y = -ship.vel.y; tB.z = -ship.vel.z;
      this.damage(DOG.rockChip, t0, tB, -1, ship.pos.x, ship.pos.y, ship.pos.z, ship.vel.x, ship.vel.y, ship.vel.z);
    }
    this.chips = ship.chips; this.crush = ship.crushDamage;
    if (trigger && this.player.alive && t0 >= this.nextPair - 1e-9) this.firePair(ship, t0, dt);

    const n = this.count;
    for (let i = 0; i < n; i++) {
      const e = this.enemies[i];
      copy3(e.prevPos, e.pos); copyQ(e.prevQ, e.q);
      this.chargeWas[i] = e.charge;
    }
    this.ai.step(w, dt);
    for (let i = 0; i < n; i++) {
      const e = this.enemies[i];
      if (e.state === EState.Dead) continue;
      if (this.chargeWas[i] === 0 && e.charge > 0) this.emit(DogEv.EnemyCharge, t0, e.pos.x, e.pos.y, e.pos.z, 0, 0, 0, i);
    }

    this.moveBolts(ship, t0, t1, dt);
    this.rams(ship, t0, t1);

    const p = this.player;
    p.hitFlash *= Math.exp(-DOG.hitFlashDecay * dt);
    const fade = Math.exp(-DOG.enemyFlashDecay * dt);
    for (let i = 0; i < n; i++) this.enemies[i].flash *= fade;
    if (this.shieldsOut) p.shield = 0;
    if (p.alive) {
      if (!this.shieldsOut && t1 - p.lastHitAt > DOG.shieldDelay) p.shield = Math.min(DOG.shield, p.shield + DOG.shieldRegen * dt);
      if (t1 - p.lastHitAt > DOG.hullDelay) p.hull = Math.min(MODS.hullMax, p.hull + DOG.hullRegen * dt);
    }

    w.playerAlive = p.alive;
    for (let i = 0; i < n; i++) {
      const e = this.enemies[i];
      if (e.state !== EState.Dead || t1 < e.respawnAt) continue;
      this.ai.spawn(w, i, false);
      e.state = EState.Setup; e.hull = DOG.enemyHull; e.flash = 0; e.charge = 0; e.lastShotAt = -1e9;
      this.emit(DogEv.EnemySpawn, t0, e.pos.x, e.pos.y, e.pos.z, 0, 0, 0, i);
    }

    this.updateAim(ship, dt);
  }

  /** Fills `out` with the moment `alpha` (0..1) of the way through the last step; `time` is that moment's clock,
   *  normally drawTime(alpha): bolt heads are placed and aged by it, events are aged against it. The lead point is
   *  moved with the drawn ship. Changes nothing here. */
  view(out: DogView, ship: Readonly<ShipState>, alpha: number, time: number): void {
    const a = clamp01(alpha);
    out.time = time;
    lerp3(out.shipPos, ship.prevPos, ship.pos, a);
    qSlerpS(out.shipQ, ship.prevQ, ship.q, a);
    copy3(out.shipVel, ship.vel); out.burn = ship.burn;
    copyPlayer(out.player, this.player);
    copyAim(out.aim, this.aim);
    out.aim.lead.x += out.shipPos.x - ship.pos.x; out.aim.lead.y += out.shipPos.y - ship.pos.y; out.aim.lead.z += out.shipPos.z - ship.pos.z;
    for (let i = 0; i < ROOM.enemies; i++) {
      const e = this.enemies[i], o = out.enemies[i];
      o.state = e.state; o.hull = e.hull; o.flash = e.flash; o.charge = e.charge;
      o.respawnAt = e.respawnAt; o.lastShotAt = e.lastShotAt;
      lerp3(o.pos, e.prevPos, e.pos, a); qSlerpS(o.q, e.prevQ, e.q, a);
      copy3(o.prevPos, e.prevPos); copyQ(o.prevQ, e.prevQ); copy3(o.vel, e.vel);
    }
    out.foes = this.count;
    const b = this.bolts;
    out.boltCount = b.count;
    for (let i = 0; i < b.count; i++) {
      const age = Math.max(0, time - b.born[i]);
      for (let k = 0; k < 3; k++) {
        out.boltHead[i * 3 + k] = b.origin[i * 3 + k] + b.vel[i * 3 + k] * age;
        out.boltVel[i * 3 + k] = b.vel[i * 3 + k];
      }
      out.boltAge[i] = age; out.boltMine[i] = b.mine[i]; out.boltOwner[i] = b.owner[i];
    }
    copyRocks(out.rocks, this.rocks);
    copyEvents(out.events, this.events);
  }

  // ---------------------------------------------------------------- the AI's gun

  /** AiWorld.shoot: a bolt from enemy i's nose on its pose at the start of the step, along unit dir at
   *  DOG.eBoltSpeed plus its velocity. Refused while the player is dead, for a dead enemy, or before a full charge. */
  enemyShoot(i: number, dir: Vec3): void {
    if (!(i >= 0 && i < this.count) || !this.player.alive) return;
    const e = this.enemies[i];
    if (e.state === EState.Dead || !(e.charge >= 1)) return;
    const l = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
    if (!(l > 0)) return;
    const t0 = this.t0;
    local.x = RAIDER.nose[0]; local.y = RAIDER.nose[1]; local.z = RAIDER.nose[2];
    qRotate(tA, e.prevQ, local);
    const ox = e.prevPos.x + tA.x, oy = e.prevPos.y + tA.y, oz = e.prevPos.z + tA.z, s = DOG.eBoltSpeed / l;
    const vx = dir.x * s + e.vel.x, vy = dir.y * s + e.vel.y, vz = dir.z * s + e.vel.z;
    addBolt(this.bolts, ox, oy, oz, vx, vy, vz, t0, false, i);
    e.lastShotAt = t0;
    this.emit(DogEv.EnemyShot, t0, ox, oy, oz, vx, vy, vz, i);
  }

  // ---------------------------------------------------------------- inside a step

  /** Everything back to the start of a fight at time t (the ship stays where it is). */
  private fresh(ship: ShipState, t: number): void {
    this.openedAt = t;
    const p = this.player;
    p.hull = MODS.hullMax; p.shield = DOG.shield; p.alive = true; p.hitFlash = 0; p.lastHitAt = -1e9;
    p.hitFrom.x = 0; p.hitFrom.y = 0; p.hitFrom.z = -1; p.shieldHit = false;
    p.invulnUntil = t + DOG.protect; p.aliveSince = t; p.kills = 0; p.shots = 0; p.hits = 0;
    this.bolts.count = 0;
    this.chips = ship.chips; this.crush = ship.crushDamage;
    this.nextPair = t; this.pair = 0; this.manual = false; this.wantCycle = false;
    const a = this.aim;
    a.target = -1; a.range = 0; a.closing = 0; a.hasLead = false; a.converge = DOG.convDefault; copy3(a.lead, ship.pos);
    const w = this.world;
    w.ship = ship; w.t = t; w.playerAlive = true;
    this.ai.reset();
    for (let i = 0; i < ROOM.enemies; i++) {
      const e = this.enemies[i];
      e.flash = 0; e.charge = 0; e.lastShotAt = -1e9; e.respawnAt = 0; this.ramAt[i] = -1e9;
      if (i >= this.count) { e.state = EState.Dead; e.hull = 0; e.respawnAt = Infinity; continue; }
      this.ai.spawn(w, i, true);
      e.state = EState.Setup; e.hull = DOG.enemyHull; e.charge = 0;
    }
    if (this.rockCache) this.rockCache.fill(this.rocks, ship.pos); else this.rocks.count = 0;
    this.rockHook?.(this.rocks, ship);
    this.emit(DogEv.Restart, t, ship.pos.x, ship.pos.y, ship.pos.z, 0, 0, 0, -1);
    this.updateAim(ship, 0);
  }

  private firePair(ship: ShipState, t0: number, dt: number): void {
    const P = ship.prevPos, Q = ship.prevQ, a = this.aim;
    noseOf(tN, Q);
    const C = a.converge;
    const cx = P.x + tN.x * C, cy = P.y + tN.y * C, cz = P.z + tN.z * C;
    // the assist's weight, from where the lead point is off the nose
    let wgt = 0;
    if (this.assist && a.hasLead) {
      tE.x = a.lead.x - P.x; tE.y = a.lead.y - P.y; tE.z = a.lead.z - P.z;
      const off = angleS(tN, tE), d = Math.sqrt(tE.x * tE.x + tE.y * tE.y + tE.z * tE.z);
      if (off < DOG.assistCone && d < DOG.assistRange)
        wgt = off <= DOG.assistFull ? 1 : (DOG.assistCone - off) / (DOG.assistCone - DOG.assistFull);
    }
    for (let j = 0; j < 2; j++) {
      const k = this.pair * 2 + j, m = CANNONS[k];
      local.x = m[0]; local.y = m[1]; local.z = m[2];
      qRotate(tA, Q, local);
      const mx = P.x + tA.x, my = P.y + tA.y, mz = P.z + tA.z;
      tB.x = cx - mx; tB.y = cy - my; tB.z = cz - mz;
      normalise(tB);
      if (wgt > 0) {
        tC.x = a.lead.x - mx; tC.y = a.lead.y - my; tC.z = a.lead.z - mz;
        normalise(tC);
        turnTowardS(tB, tB, tC, Math.min(angleS(tB, tC), DOG.assistMax) * wgt);
      }
      discDirS(tB, tB, this.spread, this.rng);
      const vx = ship.vel.x + tB.x * DOG.boltSpeed, vy = ship.vel.y + tB.y * DOG.boltSpeed, vz = ship.vel.z + tB.z * DOG.boltSpeed;
      addBolt(this.bolts, mx, my, mz, vx, vy, vz, t0, true, k);
      this.player.shots++;
      this.emit(DogEv.PlayerShot, t0, mx, my, mz, vx, vy, vz, -1);
    }
    this.pair ^= 1;
    this.nextPair = Math.max(this.nextPair + DOG.pairEvery, t0 + DOG.pairEvery - dt * 0.5);
  }

  /** The ship against rocks, swept from prevPos to pos: it stops at the first it meets, bounces as off a ring rock
   *  and chips its hull when closing fast. */
  private shipRocks(ship: ShipState, t0: number): void {
    const r = this.rocks, P0 = ship.prevPos, P1 = ship.pos;
    let best = 2, hit = -1;
    for (let i = 0; i < r.count; i++) {
      const x = r.pos[i * 3], y = r.pos[i * 3 + 1], z = r.pos[i * 3 + 2];
      const s = sweptHit(P0.x - x, P0.y - y, P0.z - z, P1.x - x, P1.y - y, P1.z - z, r.r[i] + SHIP_R);
      if (s >= 0 && s < best) { best = s; hit = i; }
    }
    if (hit < 0) return;
    const x = r.pos[hit * 3], y = r.pos[hit * 3 + 1], z = r.pos[hit * 3 + 2], rr = r.r[hit] + SHIP_R;
    // where it touched, and out along the normal there
    tA.x = P0.x + (P1.x - P0.x) * best - x; tA.y = P0.y + (P1.y - P0.y) * best - y; tA.z = P0.z + (P1.z - P0.z) * best - z;
    if (!normalise(tA)) { tA.x = 0; tA.y = 1; tA.z = 0; }
    P1.x = x + tA.x * (rr + 1e-3); P1.y = y + tA.y * (rr + 1e-3); P1.z = z + tA.z * (rr + 1e-3);
    const closing = -(ship.vel.x * tA.x + ship.vel.y * tA.y + ship.vel.z * tA.z);
    if (closing <= 0) return;
    ship.vel.x += tA.x * DOG.rockBounce * closing; ship.vel.y += tA.y * DOG.rockBounce * closing; ship.vel.z += tA.z * DOG.rockBounce * closing;
    if (closing > DOG.rockChipSpeed) {
      tB.x = -tA.x; tB.y = -tA.y; tB.z = -tA.z;
      this.damage(DOG.rockChip, t0, tB, -1, x + tA.x * r.r[hit], y + tA.y * r.r[hit], z + tA.z * r.r[hit], ship.vel.x, ship.vel.y, ship.vel.z);
    }
  }

  /** Ages, sweeps and compacts the bolts over [t0, t1]. */
  private moveBolts(ship: ShipState, t0: number, t1: number, dt: number): void {
    const b = this.bolts, r = this.rocks, n = this.count, p = this.player;
    let keep = 0;
    for (let i = 0; i < b.count; i++) {
      const mine = b.mine[i] === 1, life = mine ? DOG.boltLife : DOG.eBoltLife, end = b.born[i] + life;
      if (t0 >= end) continue; // spent
      const ta = Math.max(t0, b.born[i]), tb = Math.min(t1, end), fa = (ta - t0) / dt, fb = (tb - t0) / dt;
      boltAt(b, i, ta, tA); boltAt(b, i, tb, tB);
      let best = 2, kind = 0, who = -1; // kind 1 enemy, 2 player, 3 rock
      if (mine) {
        for (let j = 0; j < n; j++) {
          const e = this.enemies[j];
          if (e.state === EState.Dead) continue;
          const s = this.sweepAgainst(e.prevPos, e.pos, fa, fb, DOG.enemyHitR);
          if (s >= 0 && s < best) { best = s; kind = 1; who = j; }
        }
      } else if (p.alive && t0 >= p.invulnUntil) {
        const s = this.sweepAgainst(ship.prevPos, ship.pos, fa, fb, DOG.playerHitR);
        if (s >= 0 && s < best) { best = s; kind = 2; who = b.owner[i]; }
      }
      // rocks stand still; a quick test on the segment's middle first
      const hx = (tB.x - tA.x) / 2, hy = (tB.y - tA.y) / 2, hz = (tB.z - tA.z) / 2, half = Math.sqrt(hx * hx + hy * hy + hz * hz);
      for (let k = 0; k < r.count; k++) {
        const x = r.pos[k * 3], y = r.pos[k * 3 + 1], z = r.pos[k * 3 + 2], rr = r.r[k];
        const mx = tA.x + hx - x, my = tA.y + hy - y, mz = tA.z + hz - z, reach = rr + half;
        if (mx * mx + my * my + mz * mz > reach * reach) continue;
        const s = sweptHit(tA.x - x, tA.y - y, tA.z - z, tB.x - x, tB.y - y, tB.z - z, rr);
        if (s >= 0 && s < best) { best = s; kind = 3; who = -1; }
      }
      if (this.ground) {
        const s = this.ground.blocks(tA, tB);
        if (s >= 0 && s < best) { best = s; kind = 3; who = -1; }
      }
      if (kind === 0) { moveBolt(b, keep++, i); continue; }
      const th = ta + (tb - ta) * best;
      boltAt(b, i, th, tC);
      const vx = b.vel[i * 3], vy = b.vel[i * 3 + 1], vz = b.vel[i * 3 + 2];
      if (kind === 1) {
        p.hits++;
        this.hurtEnemy(who, DOG.boltDamage, t0, tC.x, tC.y, tC.z, vx, vy, vz);
      } else if (kind === 2) {
        const e = who >= 0 && who < n ? this.enemies[who] : null;
        if (e) { tD.x = e.pos.x - ship.pos.x; tD.y = e.pos.y - ship.pos.y; tD.z = e.pos.z - ship.pos.z; }
        else { tD.x = -vx; tD.y = -vy; tD.z = -vz; }
        this.damage(DOG.eDamage * this.dmgK, t0, tD, who, tC.x, tC.y, tC.z, vx, vy, vz);
      } else this.emit(DogEv.RockHit, t0, tC.x, tC.y, tC.z, vx, vy, vz, -1);
    }
    b.count = keep;
  }

  /** First share in [0, 1] of the step at which the bolt (tA at share fa, tB at fb) is within r of a body moving
   *  straight from p0 (share 0) to p1 (share 1); -1 if never. */
  private sweepAgainst(p0: Vec3, p1: Vec3, fa: number, fb: number, r: number): number {
    const ax = tA.x - (p0.x + (p1.x - p0.x) * fa), ay = tA.y - (p0.y + (p1.y - p0.y) * fa), az = tA.z - (p0.z + (p1.z - p0.z) * fa);
    const bx = tB.x - (p0.x + (p1.x - p0.x) * fb), by = tB.y - (p0.y + (p1.y - p0.y) * fb), bz = tB.z - (p0.z + (p1.z - p0.z) * fb);
    return sweptHit(ax, ay, az, bx, by, bz, r);
  }

  /** Ramming: centres closer than DOG.ramDist during the step cost both ships, once per DOG.ramCooldown per enemy. */
  private rams(ship: ShipState, t0: number, t1: number): void {
    if (!this.player.alive) return;
    for (let i = 0; i < this.count; i++) {
      const e = this.enemies[i];
      if (e.state === EState.Dead || t1 - this.ramAt[i] < DOG.ramCooldown) continue;
      const s = sweptHit(e.prevPos.x - ship.prevPos.x, e.prevPos.y - ship.prevPos.y, e.prevPos.z - ship.prevPos.z,
        e.pos.x - ship.pos.x, e.pos.y - ship.pos.y, e.pos.z - ship.pos.z, DOG.ramDist);
      if (s < 0) continue;
      this.ramAt[i] = t1;
      const mx = (e.pos.x + ship.pos.x) / 2, my = (e.pos.y + ship.pos.y) / 2, mz = (e.pos.z + ship.pos.z) / 2;
      const vx = e.vel.x - ship.vel.x, vy = e.vel.y - ship.vel.y, vz = e.vel.z - ship.vel.z;
      tD.x = e.pos.x - ship.pos.x; tD.y = e.pos.y - ship.pos.y; tD.z = e.pos.z - ship.pos.z;
      this.damage(DOG.ramDamage, t0, tD, i, mx, my, mz, vx, vy, vz);
      this.hurtEnemy(i, DOG.ramDamage, t0, mx, my, mz, -vx, -vy, -vz);
    }
  }

  /** `loud` false: a hazard's steady damage, no flash or hit event. `credit` false: a kill is not the player's. */
  private hurtEnemy(i: number, d: number, t0: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, loud = true, credit = true): void {
    const e = this.enemies[i];
    if (e.state === EState.Dead) return;
    e.hull -= d;
    if (loud) { e.flash = 1; this.emit(DogEv.EnemyHit, t0, x, y, z, vx, vy, vz, i); }
    if (e.hull > 0) return;
    e.hull = 0; e.state = EState.Dead; e.charge = 0; e.respawnAt = this.t + DOG.respawn;
    if (credit) this.player.kills++;
    this.emit(DogEv.EnemyKill, t0, e.pos.x, e.pos.y, e.pos.z, e.vel.x, e.vel.y, e.vel.z, i);
    if (this.aim.target === i) { this.aim.target = -1; this.manual = false; }
  }

  /** The 2D damage rule: flat armour (never below a quarter), shield first, then hull. `from`: toward the shooter
   *  (any length). Nothing while dead or protected. */
  private damage(d: number, t0: number, from: Vec3, who: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const p = this.player;
    if (!p.alive || t0 < p.invulnUntil || !(d > 0)) return;
    d = Math.max(d * DOG.armorFloor, d - DOG.armor);
    const took = Math.min(p.shield, d);
    p.shield -= took; d -= took;
    p.hull -= d;
    p.lastHitAt = t0; p.hitFlash = 1; p.shieldHit = d <= 0;
    const l = Math.sqrt(from.x * from.x + from.y * from.y + from.z * from.z);
    if (l > 0) { p.hitFrom.x = from.x / l; p.hitFrom.y = from.y / l; p.hitFrom.z = from.z / l; }
    this.emit(DogEv.PlayerHit, t0, x, y, z, vx, vy, vz, who);
    if (p.hull > 0) return;
    this.down(t0);
  }

  private down(t0: number): void {
    const p = this.player;
    p.hull = 0; p.alive = false; this.world.playerAlive = false;
    const s = this.world.ship;
    this.emit(DogEv.PlayerDown, t0, s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.y, s.vel.z, -1);
  }

  /** A hazard's damage to the player (dogHazards.ts): shield first, then hull, no armour; nothing while dead or
   *  protected. `loud`: a hit with a flash and an event, `from` toward its source (a comet's touch); else steady, quiet. */
  hazardHurt(d: number, loud: boolean, fx = 0, fy = 0, fz = 0): void {
    const p = this.player, t0 = this.t0;
    if (!p.alive || t0 < p.invulnUntil || !(d > 0)) return;
    const took = Math.min(p.shield, d);
    p.shield -= took; d -= took;
    p.hull -= d; p.lastHitAt = this.t;
    if (loud) {
      p.hitFlash = 1; p.shieldHit = d <= 0;
      const l = Math.sqrt(fx * fx + fy * fy + fz * fz);
      if (l > 0) { p.hitFrom.x = fx / l; p.hitFrom.y = fy / l; p.hitFrom.z = fz / l; }
      this.emit(DogEv.PlayerHit, t0, this.world.ship.pos.x, this.world.ship.pos.y, this.world.ship.pos.z, 0, 0, 0, -1);
    }
    if (p.hull <= 0) this.down(t0);
  }

  /** A hazard's damage to enemy i; `loud` as for hazardHurt. */
  hazardHurtEnemy(i: number, d: number, loud: boolean): void {
    const e = this.enemies[i];
    if (!(d > 0) || e.state === EState.Dead) return;
    this.hurtEnemy(i, d, this.t0, e.pos.x, e.pos.y, e.pos.z, e.vel.x, e.vel.y, e.vel.z, loud, false);
  }

  private score(ship: Readonly<ShipState>, e: Enemy): number {
    if (e.state === EState.Dead) return Infinity;
    tE.x = e.pos.x - ship.pos.x; tE.y = e.pos.y - ship.pos.y; tE.z = e.pos.z - ship.pos.z;
    const d = Math.sqrt(tE.x * tE.x + tE.y * tE.y + tE.z * tE.z);
    if (!(d <= DOG.targetRange)) return Infinity;
    return angleS(tN, tE) * DOG.targetAngleK + d;
  }

  /** cycleTarget: the enemy with the next higher score after the target's, or the best after the last. */
  private cycle(ship: Readonly<ShipState>): void {
    noseOf(tN, ship.q);
    const a = this.aim, cur = a.target >= 0 ? this.score(ship, this.enemies[a.target]) : -Infinity;
    let next = -1, nextS = Infinity, best = -1, bestS = Infinity;
    for (let i = 0; i < this.count; i++) {
      const s = this.score(ship, this.enemies[i]);
      if (s === Infinity || i === a.target) continue;
      if (s < bestS) { bestS = s; best = i; }
      if ((s > cur || (s === cur && i > a.target)) && s < nextS) { nextS = s; next = i; }
    }
    const pick = next >= 0 ? next : best;
    if (pick >= 0) { a.target = pick; this.manual = true; }
  }

  /** Target, lead and convergence for the ship as it is now. */
  private updateAim(ship: Readonly<ShipState>, dt: number): void {
    const a = this.aim;
    noseOf(tN, ship.q);
    let cur = a.target >= 0 ? this.score(ship, this.enemies[a.target]) : Infinity;
    if (cur === Infinity) { a.target = -1; this.manual = false; }
    let best = -1, bestS = Infinity;
    for (let i = 0; i < this.count; i++) {
      const s = this.score(ship, this.enemies[i]);
      if (s < bestS) { bestS = s; best = i; }
    }
    if (a.target < 0 || (!this.manual && best >= 0 && bestS < cur * DOG.targetKeep)) { a.target = best; cur = bestS; }
    a.hasLead = false;
    let want: number = DOG.convDefault;
    if (a.target >= 0) {
      const e = this.enemies[a.target];
      const rx = e.pos.x - ship.pos.x, ry = e.pos.y - ship.pos.y, rz = e.pos.z - ship.pos.z;
      const wx = e.vel.x - ship.vel.x, wy = e.vel.y - ship.vel.y, wz = e.vel.z - ship.vel.z;
      const range = Math.sqrt(rx * rx + ry * ry + rz * rz);
      a.range = range; a.closing = range > 0 ? -(rx * wx + ry * wy + rz * wz) / range : 0;
      const t = intercept(rx, ry, rz, wx, wy, wz, DOG.boltSpeed);
      if (t > 0 && t <= DOG.boltLife) {
        a.hasLead = true;
        a.lead.x = e.pos.x + wx * t; a.lead.y = e.pos.y + wy * t; a.lead.z = e.pos.z + wz * t;
        tE.x = a.lead.x - ship.pos.x; tE.y = a.lead.y - ship.pos.y; tE.z = a.lead.z - ship.pos.z;
        if (angleS(tN, tE) < DOG.convCone) want = Math.min(DOG.convMax, Math.max(DOG.convMin, distS(a.lead, ship.pos)));
      }
    } else { a.range = 0; a.closing = 0; }
    if (!a.hasLead) copy3(a.lead, ship.pos);
    const most = DOG.convRate * dt, d = want - a.converge;
    a.converge += d > most ? most : d < -most ? -most : d;
  }

  private emit(kind: DogEv, t: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, who: number): void {
    const ev = this.events, n = ev.total % ROOM.events;
    ev.kind[n] = kind; ev.t[n] = t; ev.who[n] = who;
    ev.pos[n * 3] = x; ev.pos[n * 3 + 1] = y; ev.pos[n * 3 + 2] = z;
    ev.vel[n * 3] = vx; ev.vel[n * 3 + 1] = vy; ev.vel[n * 3 + 2] = vz;
    ev.total++;
  }
}

// ------------------------------------------------------------------ small helpers

function clamp01(a: number): number { return a > 0 ? (a < 1 ? a : 1) : 0; }
function copy3(o: Vec3, a: Vec3): void { o.x = a.x; o.y = a.y; o.z = a.z; }
function copyQ(o: Quat, a: Quat): void { o.x = a.x; o.y = a.y; o.z = a.z; o.w = a.w; }
function lerp3(o: Vec3, a: Vec3, b: Vec3, t: number): void {
  o.x = a.x + (b.x - a.x) * t; o.y = a.y + (b.y - a.y) * t; o.z = a.z + (b.z - a.z) * t;
}
/** In place; false (and unchanged) for a zero vector. */
function normalise(v: Vec3): boolean {
  const l = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (!(l > 0)) return false;
  v.x /= l; v.y /= l; v.z /= l;
  return true;
}
