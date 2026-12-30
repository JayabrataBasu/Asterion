/** Enemies in Voyage (M6 I4): live hostile ships in the system flown, outside any F fight. Pirates come in packs by the
 *  system's danger (foeTable.ts packAt: decided by the galaxy seed, the system and the Voyage clock's epoch, so a reload
 *  agrees), at most SPAWN.cap at once, never in the first seconds after arrival nor near the station; the station's
 *  turrets fire on any hostile that comes inside its safe zone. The faction's ambient patrols (traffic.ts) turn on the
 *  pilot when standing is HOSTILE (or the pilot shot one of its ships in this visit), and come to help against pirates
 *  when it is FRIENDLY: such a patrol is taken out of the traffic plan and flown here, and given back afterwards.
 *
 *  Flight is kinematic, as the dogfight's raiders (dogAi.ts): the nose is the way of travel, turned toward a wanted
 *  direction no faster than its sideways thrust allows at its speed (missile.ts steer, the same great-circle turn), with the dogfight's states reduced
 *  to what each kind needs: attack runs (at the lead point, two at a
 *  time while the rest hold a flank, line abreast or a pincer; off again across the line of fire), an orbit at a held
 *  distance with a turret, a run across the pilot's path laying mines, a stand-off with a charged shot, a ram, the
 *  pack's healer, the capital's broadside and its drones. Their bolts are swept against the pilot (and allies) as the
 *  dogfight sweeps its enemies' bolts; the pilot's weapons strike them through Weapon.hostile (this class is the hook).
 *
 *  Positions are in the system's coordinates (as traffic.ts `sys`); `rel` is from the active body (`look`). Pure: no
 *  DOM, no graphics (foeDraw.ts paints, the page applies damage and rewards). Every array is made in the constructor;
 *  a step allocates nothing (names are made at a spawn, a rare event). */
import { type Vec3, v3 } from './math';
import { blastDamage, coneScore, steer } from './missile';
import { Tactic, interceptTime, leanFrom, stays, turnCap, waitAt } from './npcSteer';
import { carryUp, levelUp } from './shipMotion';
import {
  CLEAR_PAY, FOES, FoeKind, type Hp, PACK_MAX, TELE, TIER_AIM, TIER_DMG, Relation, SPAWN, Style, applyDamage, dangerTier, epochOf, hash4, maySpawn, newPack, packAt,
} from './foeTable';
import { DANGERS, GROW_S, Role, TRAFFIC_CAP, type Traffic, newShipPose, poseAt } from './traffic';
import type { HostileHook, Weapon } from './weapon';
import { SAFE_RANGE } from './weapon';
import { Dmg } from './weaponTable';

export const FOE_CAP = 14, FOE_BOLTS = 220, MINES = 24, DEBRIS = 160, KILL_RING = 16;
/** The pilot's hit sphere; a mine's trigger and blast; seconds a mine lives. */
export const PLAYER_R = 16, MINE_TRIGGER = 90, MINE_DAMAGE = 14, MINE_LIFE = 50, MINE_R = 10;
/** The station's turrets: reach past the safe zone, seconds between shots, damage, bolt speed. */
export const TURRET = Object.freeze({ reach: SAFE_RANGE + 1_500, every: 0.45, dmg: 14, speed: 1_500 });
/** Hostiles keep out of this distance from the station (they turn away); a ram's damage to the pilot and itself. */
/** A hostile keeps this far above the ground (plus its own radius), and looks this many seconds ahead for a hill (B3). */
export const GROUND = Object.freeze({ clear: 80, look: 1.2 });
export const STATION_KEEP = 6_500, RAM_DAMAGE = 16, RAM_SELF = 8;
/** Allies: how far a friendly patrol comes from to help, how near pirates must be to the pilot, how many at once, how long
 *  with no pirate near before it goes back, and the reach it is given back to its route at. */
export const ALLY = Object.freeze({ call: 10_000, threat: 4_000, most: 2, calm: 10, rejoin: 900, drop: 30_000 });
/** A hostile-standing patrol engages within this. */
export const ENGAGE = 7_000;
const RUN = Object.freeze({ passNear: 160, extend: 1.5, offset: 90, sep: 60 });
/** What a hostile is doing (P2 N9): the run at its target, the break off it, holding its place in the pack's shape until its turn, a ram's wind-up and locked
 *  run, a hurt ship's flight, and its way back to the pack. No state but a ram's is left before MIND.least seconds. */
export const enum St { Attack = 0, Break = 1, Hold = 2, Wind = 3, Lock = 4, Retreat = 5, Regroup = 6 }
/** How many run at one target at once while the rest hold their places; the longest run; how far off, and how far apart, they hold; the fire (`heat`) that breaks
 *  a run off; how far a hurt one flees, for how long at most, and how long it regroups. */
export const MIND = Object.freeze({ least: 1.5, runs: 2, longest: 11, off: 850, gap: 230, heat: 0.7, flee: 2_600, fleeFor: 14, regroup: 5 });
/** A rammer's attack: wind-up distance, the wind-up (it slows, turns to the pilot and glows), the locked run's length in seconds. */
export const RAM = Object.freeze({ windAt: 700, wind: 0.9, run: 2.0 });
const CALLSIGNS = ['RAZOR', 'JACKAL', 'VIPER', 'HYENA', 'CROW', 'SKULL', 'MAKO', 'WASP', 'GHOUL', 'RUST'] as const;

export class Foes implements HostileHook {
  /** The page sets it: a Voyage in its own system, not docked or in a fight. Off, everything goes. */
  enabled = false;
  configured = false;
  /** The galaxy seed, the system, its danger tier and faction (index and short word), and the pilot's standing with it. */
  seed = 1; system = -1; tier = 0; faction = 0; factionWord = '';
  relation: Relation = Relation.Neutral;
  /** The pilot shot one of the faction's ships in this visit: its patrols fight (the page reads it for the relation). */
  flagged = false;
  // ---- slots
  readonly live = new Uint8Array(FOE_CAP);
  readonly kind = new Uint8Array(FOE_CAP);
  /** 0 hostile, 1 on the pilot's side. */
  readonly side = new Uint8Array(FOE_CAP);
  readonly pos: Vec3[] = Array.from({ length: FOE_CAP }, () => v3());
  readonly vel: Vec3[] = Array.from({ length: FOE_CAP }, () => v3());
  readonly fwd: Vec3[] = Array.from({ length: FOE_CAP }, () => v3(1, 0, 0));
  readonly rel: Vec3[] = Array.from({ length: FOE_CAP }, () => v3());
  readonly hp: Hp[] = Array.from({ length: FOE_CAP }, () => ({ hull: 0, shield: 0 }));
  readonly flash = new Float32Array(FOE_CAP); readonly bank = new Float32Array(FOE_CAP);
  /** The picture's part, set each frame by props.ts sizeFoes: how much larger the hull is drawn (the size floor; 0 beyond its
   *  reach, the speck) and how far it is leaned about its heading toward the camera. Nothing in the fight reads them. */
  readonly boost = new Float32Array(FOE_CAP).fill(1); readonly roll = new Float32Array(FOE_CAP);
  /** The hull's up, carried along with the nose (shipMotion.ts: no flip in a steep pass); the share of its size it is drawn at (one that comes in
   *  sight grows, L1); its turn rate now (radians a second: it winds into a turn and out of it). */
  readonly upv: Vec3[] = Array.from({ length: FOE_CAP }, () => v3(0, 1, 0)); readonly fade = new Float32Array(FOE_CAP).fill(1);
  private readonly grow = new Float32Array(FOE_CAP).fill(1); private readonly rate = new Float32Array(FOE_CAP);
  /** 0..1: a sniper's charge glowing before its shot. */
  readonly charge = new Float32Array(FOE_CAP);
  /** A rammer's locked run: the way fixed at the end of its wind-up. */
  private readonly lockx = new Float32Array(FOE_CAP); private readonly locky = new Float32Array(FOE_CAP); private readonly lockz = new Float32Array(FOE_CAP);
  readonly state = new Uint8Array(FOE_CAP);
  /** Seconds in this state; the fire it has been under (rises with each hit, fades); whether it has fled once; the way round it circles (1, -1); a number of its own (0..1). */
  readonly held = new Float32Array(FOE_CAP); private readonly heat = new Float32Array(FOE_CAP); private readonly fled = new Uint8Array(FOE_CAP); private readonly sense = new Int8Array(FOE_CAP).fill(1); private readonly nerve = new Float32Array(FOE_CAP);
  /** The shape the pack that is out holds, and its side. */
  tactic: Tactic = Tactic.Flank; private flank = 1;
  private readonly timer = new Float32Array(FOE_CAP);
  private readonly fireCd = new Float32Array(FOE_CAP); private readonly burst = new Uint8Array(FOE_CAP);
  private readonly ramCd = new Float32Array(FOE_CAP); private readonly mineCd = new Float32Array(FOE_CAP);
  private readonly away = new Float32Array(FOE_CAP); private readonly hitCd = new Float32Array(FOE_CAP);
  /** The traffic plan's entry a patrol was taken from (-1 a pirate), its faction (-1 pirates), its seed, a spawn count. */
  readonly def = new Int16Array(FOE_CAP).fill(-1);
  readonly owner = new Int8Array(FOE_CAP).fill(-1);
  readonly seedOf = new Int32Array(FOE_CAP);
  readonly gen = new Uint16Array(FOE_CAP);
  readonly name: string[] = Array.from({ length: FOE_CAP }, () => '');
  /** Distance from the pilot (Infinity for a free slot or an ally), for T and the readouts. */
  readonly dist = new Float64Array(FOE_CAP).fill(Infinity);
  // ---- their bolts (and the station's and the allies')
  bc = 0;
  readonly bx = new Float64Array(FOE_BOLTS); readonly by = new Float64Array(FOE_BOLTS); readonly bz = new Float64Array(FOE_BOLTS);
  readonly bvx = new Float32Array(FOE_BOLTS); readonly bvy = new Float32Array(FOE_BOLTS); readonly bvz = new Float32Array(FOE_BOLTS);
  readonly bage = new Float32Array(FOE_BOLTS); readonly blife = new Float32Array(FOE_BOLTS); readonly bdmg = new Float32Array(FOE_BOLTS);
  /** 0 a hostile's (hits the pilot and allies), 1 the pilot's side (hits hostiles); `bheavy` a sniper's. */
  readonly bside = new Uint8Array(FOE_BOLTS); readonly bheavy = new Uint8Array(FOE_BOLTS);
  // ---- mines (time left 0: free)
  readonly mx = new Float64Array(MINES); readonly my = new Float64Array(MINES); readonly mz = new Float64Array(MINES); readonly mt = new Float32Array(MINES);
  // ---- debris of kills (life left 0: free), their colour's kind
  readonly dx = new Float64Array(DEBRIS); readonly dy = new Float64Array(DEBRIS); readonly dz = new Float64Array(DEBRIS);
  private readonly dvx = new Float32Array(DEBRIS); private readonly dvy = new Float32Array(DEBRIS); private readonly dvz = new Float32Array(DEBRIS);
  readonly dlife = new Float32Array(DEBRIS); readonly dkind = new Uint8Array(DEBRIS);
  debris = 0;
  // ---- kills: a ring the page reads with its own cursor (kind, where in the system's coordinates, faction -1 pirates, side)
  kills = 0;
  readonly killKind = new Uint8Array(KILL_RING); readonly killOwner = new Int8Array(KILL_RING); readonly killSide = new Uint8Array(KILL_RING);
  readonly killX = new Float64Array(KILL_RING); readonly killY = new Float64Array(KILL_RING); readonly killZ = new Float64Array(KILL_RING);
  /** By the pilot's weapons (a station turret's or an ally's kill is not). */
  readonly killMine = new Uint8Array(KILL_RING);
  // ---- what happened to the pilot this step (the page takes `damage`): from where (unit, toward the shooter), a counter
  /** The kind of the hostile that last hurt the pilot (a ram: exact; a bolt: the nearest hostile; a mine: the minelayer), -1 none yet. */
  lastBy = -1;
  damage = 0; hits = 0; /** Bolts fired by hostiles and allies (a rising counter, for tests). */ fired = 0; readonly hitFrom = v3(0, 0, -1);
  /** Standing hits the pilot made on ships not at war (the page lowers the standing by them): a rising counter. */
  penalties = 0;
  /** Lines for the page to show once: a pack's arrival, a dreadnought's warning, a patrol's radio. */
  news = ''; radio = '';
  // ---- figures after a step
  /** A pack cleared whole (P3): a counter, and what it pays in scrap (the page takes it); the pack's size and the kills of it so far. */
  clears = 0; clearPay = 0; /** Hostiles the pilot's own weapons destroyed (a rising counter). */ mineKills = 0; private packN = 0; private packKills = 0;
  hostiles = 0; allies = 0; nearest = Infinity; nearestSlot = -1; lastMs = 0;
  /** Seconds this visit has run, since the last pack was cleared, the epoch last rolled; shots of the station's turrets. */
  private since = 0; private cleared = 1e9; private lastEpoch = -1; private turretCd = 0; turretShots = 0;
  /** The last epoch each system sent its pack in, kept by the Voyage (voyage.ts packs) across visits, Continue and relaunch, so
   *  leaving and coming back in the same epoch does not send the same pack again. Null: none kept (tests, Free flight). */
  spent: Map<number, number> | null = null;
  private readonly pack = newPack();
  private rng = 0x2545f491;
  /** Sortie (P7b): a scripted run sends its own packs (`deploy`): no natural pack comes and no patrol is taken. `hpMul` multiplies the hull and
   *  shield of every ship made by `deploy` (hard mode). */
  scripted = false; hpMul = 1;
  readonly org = v3();
  /** The pilot (system coordinates) and velocity, and the station's centre (null: none) as of the last step. */
  /** The height of a system point over the active world's ground or sea (Infinity far from it) and, in `up`, the unit way up there; null: no ground (Free flight's dogfight, tests). */
  ground: ((x: number, y: number, z: number, up: Vec3) => number) | null = null;
  private readonly gu = v3();
  readonly player = v3(); readonly playerVel = v3(); private station: Vec3 | null = null; private readonly st = v3();
  /** Set by the game: the weapon the sparks and markers go to, and the traffic patrols are taken from. */
  weapon: Weapon | null = null;
  traffic: Traffic | null = null;
  /** The beam's end on a hostile (active body's coordinates) after a strike that hit. */
  readonly hit = v3();
  private readonly t1 = v3(); private readonly t2 = v3(); private readonly t3 = v3(); private readonly tp = newShipPose();
  private beamSparks = 0;

  private rnd(): number { let s = this.rng; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.rng = s >>> 0 || 1; return (this.rng >>> 8) / 16777216; }

  /** The system flown (once a visit; again after a relaunch). */
  configure(seed: number, system: number, piracy: number, faction: number, factionWord: string): void {
    this.dispose();
    this.seed = seed; this.system = system; this.tier = dangerTier(piracy); this.faction = faction; this.factionWord = factionWord;
    this.configured = true; this.flagged = false; this.since = 0; this.cleared = 1e9; this.lastEpoch = this.spent?.get(system) ?? -1;
    this.rng = (Math.imul(seed ^ 0x9e3779b9, 31) + system * 7919) >>> 0 || 1;
  }

  /** Everything let go (a jump, a death, a new voyage); patrols back to the traffic. */
  dispose(): void {
    const tr = this.traffic;
    for (let i = 0; i < FOE_CAP; i++) { if (this.live[i] && this.def[i] >= 0 && tr) tr.taken[this.def[i]] = 0; this.live[i] = 0; this.def[i] = -1; this.dist[i] = Infinity; }
    this.bc = 0; this.mt.fill(0); this.dlife.fill(0); this.debris = 0; this.damage = 0;
    if (tr) tr.dangerN = 0;
    this.hostiles = this.allies = 0; this.nearest = Infinity; this.nearestSlot = -1; this.news = ''; this.radio = '';
  }
  reset(): void { this.dispose(); this.configured = false; this.flagged = false; }
  /** A new arrival in the same system (a relaunch): the grace starts again. */
  arrive(): void { this.since = 0; }

  /** An id that tells a slot's spawns apart (the missile's lock holds it). */
  idOf(i: number): number { return i + FOE_CAP * (this.gen[i] % 2000); }
  slotOf(id: number): number { const i = id % FOE_CAP; return i >= 0 && this.live[i] && this.idOf(i) === id ? i : -1; }
  /** Whether slot i holds a hostile. */
  isHostile(i: number): boolean { return i >= 0 && i < FOE_CAP && this.live[i] === 1 && this.side[i] === 0; }

  private free(): number { for (let i = 0; i < FOE_CAP; i++) if (!this.live[i]) return i; return -1; }

  /** Puts a ship of `kind` at (x, y, z) heading along (fx, fy, fz); side 0 hostile. Returns its slot or -1. */
  spawn(kind: FoeKind, x: number, y: number, z: number, fx: number, fy: number, fz: number, side = 0, def = -1, owner = -1, seed = 0): number {
    const i = this.free();
    if (i < 0) return -1;
    const d = FOES[kind], l = Math.hypot(fx, fy, fz) || 1;
    this.live[i] = 1; this.kind[i] = kind; this.side[i] = side; this.def[i] = def; this.owner[i] = owner; this.seedOf[i] = seed | 0; this.gen[i]++;
    this.pos[i].x = x; this.pos[i].y = y; this.pos[i].z = z;
    this.fwd[i].x = fx / l; this.fwd[i].y = fy / l; this.fwd[i].z = fz / l;
    this.vel[i].x = this.fwd[i].x * d.speed; this.vel[i].y = this.fwd[i].y * d.speed; this.vel[i].z = this.fwd[i].z * d.speed;
    this.hp[i].hull = d.hull; this.hp[i].shield = d.shield;
    levelUp(this.upv[i], this.fwd[i]); this.grow[i] = 0; this.fade[i] = 0.02; this.rate[i] = 0;
    this.flash[i] = 0; this.bank[i] = 0; this.charge[i] = 0; this.state[i] = St.Attack; this.held[i] = 0; this.heat[i] = 0; this.fled[i] = 0; this.sense[i] = i % 2 ? 1 : -1; this.nerve[i] = hash4(this.seed, this.gen[i], i, seed + 77); this.timer[i] = 0; this.lockx[i] = 0; this.locky[i] = 0; this.lockz[i] = 0;
    this.fireCd[i] = 1 + this.rnd() * 1.5; this.burst[i] = 0; this.ramCd[i] = 0; this.mineCd[i] = 1; this.away[i] = 0; this.hitCd[i] = 0;
    return i;
  }

  private nameFor(i: number, n: number): void {
    const k = this.kind[i];
    if (this.def[i] >= 0) return;   // a patrol keeps the traffic's name (set by the taker)
    this.name[i] = k === FoeKind.Dreadnought ? `MARAUDER ${CALLSIGNS[n % CALLSIGNS.length]}` : `${CALLSIGNS[n % CALLSIGNS.length]}-${1 + (n * 7 + k * 3) % 89}`;
  }

  /** One step of `dt` s at the Voyage clock `clock`: the pilot at `p` (system coordinates) moving at `pv`, the station's
   *  centre `station` (null: none shown). */
  step(dt: number, clock: number, p: Readonly<Vec3>, pv: Readonly<Vec3>, station: Readonly<Vec3> | null): void {
    this.damage = 0;
    if (!this.enabled || !this.configured) { if (this.hostiles + this.allies > 0 || this.bc > 0) this.dispose(); return; }
    const t0 = performance.now();
    this.player.x = p.x; this.player.y = p.y; this.player.z = p.z; this.playerVel.x = pv.x; this.playerVel.y = pv.y; this.playerVel.z = pv.z;
    if (station) { this.st.x = station.x; this.st.y = station.y; this.st.z = station.z; this.station = this.st; } else this.station = null;
    if (dt <= 0) { this.figures(); return; }
    this.since += dt; this.cleared += dt;
    this.spawnPack(clock);
    this.takePatrols();
    for (let i = 0; i < FOE_CAP; i++) if (this.live[i]) this.fly(i, dt);
    this.turrets(dt);
    this.stepBolts(dt);
    this.stepMines(dt);
    this.stepDebris(dt);
    this.prune(dt); this.cool(dt);
    const before = this.hostiles;
    this.figures();
    if (before > 0 && this.hostiles === 0) {
      this.cleared = 0;
      if (this.packN > 0 && this.packKills >= this.packN) { this.clears++; this.clearPay = CLEAR_PAY[this.tier] * this.packN; }
      this.packN = 0; this.packKills = 0;
    }
    this.lastMs = performance.now() - t0;
  }

  /** The active body's origin: every `rel`. */
  look(origin: Readonly<Vec3>): void {
    this.org.x = origin.x; this.org.y = origin.y; this.org.z = origin.z;
    for (let i = 0; i < FOE_CAP; i++) { const r = this.rel[i], s = this.pos[i]; r.x = s.x - origin.x; r.y = s.y - origin.y; r.z = s.z - origin.z; }
  }

  private figures(): void {
    let h = 0, a = 0, near = Infinity, ns = -1;
    const p = this.player;
    for (let i = 0; i < FOE_CAP; i++) {
      if (!this.live[i]) { this.dist[i] = Infinity; continue; }
      const s = this.pos[i], d = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z);
      if (this.side[i] === 0) { h++; this.dist[i] = d; if (d < near) { near = d; ns = i; } } else { a++; this.dist[i] = Infinity; }
    }
    this.hostiles = h; this.allies = a; this.nearest = near; this.nearestSlot = ns;
    // the traffic flees them
    const tr = this.traffic;
    if (tr) { let n = 0; for (let i = 0; i < FOE_CAP && n < DANGERS; i++) if (this.live[i] && this.side[i] === 0) { const s = this.pos[i], q = 3 * n++; tr.dangers[q] = s.x; tr.dangers[q + 1] = s.y; tr.dangers[q + 2] = s.z; } tr.dangerN = n; }
  }

  // ------------------------------------------------------------------ spawning
  private spawnPack(clock: number): void {
    const p = this.player, s = this.station, sd = s ? Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z) : Infinity;
    const e = epochOf(clock);
    let pirates = 0;
    for (let i = 0; i < FOE_CAP; i++) if (this.live[i] && this.side[i] === 0 && this.def[i] < 0) pirates++;
    if (this.scripted) return;
    if (!maySpawn(this.since, this.cleared, pirates, sd, e, this.lastEpoch)) return;
    this.lastEpoch = e; this.spent?.set(this.system, e);
    const pk = this.pack;
    if (!packAt(this.seed, this.system, e, this.tier, pk)) return;
    // where: a bearing from the epoch, mostly ahead of the pilot's way, never toward the station
    const v = this.playerVel, vl = Math.hypot(v.x, v.y, v.z);
    let ax = vl > 1 ? v.x / vl : 0, ay = vl > 1 ? v.y / vl : 0, az = vl > 1 ? v.z / vl : 1;
    const a = (hash4(this.seed, this.system, e, 100) - 0.5) * 2.4, b = (hash4(this.seed, this.system, e, 101) - 0.5) * 0.9;
    // turn the way about the system's up by a, and lift it by b
    const ca = Math.cos(a), sa = Math.sin(a), nx = ax * ca + az * sa, nz = -ax * sa + az * ca;
    ax = nx; az = nz; ay = ay + b;
    let l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l;
    const dist = SPAWN.near + (SPAWN.far - SPAWN.near) * hash4(this.seed, this.system, e, 102);
    let cx = p.x + ax * dist, cy = p.y + ay * dist, cz = p.z + az * dist;
    if (s && Math.hypot(cx - s.x, cy - s.y, cz - s.z) < STATION_KEEP + 1_500) { cx = p.x - ax * dist; cy = p.y - ay * dist; cz = p.z - az * dist; }
    this.tactic = Math.floor(hash4(this.seed, this.system, e, 103) * 3) as Tactic; this.flank = hash4(this.seed, this.system, e, 104) < 0.5 ? -1 : 1;
    let n = 0;
    const room = SPAWN.cap - this.hostiles;
    for (let k = 0; k < pk.n && n < room; k++) {
      const kind = pk.kinds[k] as FoeKind;
      if (kind === FoeKind.Dreadnought && this.hasKind(FoeKind.Dreadnought)) continue;   // one at a time
      const r = kind === FoeKind.Dreadnought ? 0 : 160 + 90 * k, th = k * 2.39996;
      const ox = Math.cos(th) * r, oy = (k % 3 - 1) * 60, oz = Math.sin(th) * r;
      const i = this.spawn(kind, cx + ox, cy + oy, cz + oz, p.x - cx, p.y - cy, p.z - cz, 0, -1, -1, e * 31 + k);
      if (i < 0) break;
      this.nameFor(i, e * 13 + k); n++;
    }
    if (n === 0) return;
    this.packN = n; this.packKills = 0;
    this.news = pk.dread ? 'WARNING: PIRATE DREADNOUGHT IN SYSTEM' : `HOSTILES INBOUND: ${n} PIRATE${n > 1 ? 'S' : ''}`;
    void PACK_MAX;
  }

  /** Sortie: sends `n` ships of `kinds` as one pack round (cx, cy, cz), heading at the pilot, laid out as a natural pack is (a ring of
   *  160 + 90 k). `key` varies the names and the pack's shape. Returns the slot of the first ship made (-1: none made); the others follow it
   *  in `made` (the slots, `n` at most, filled from 0) and `madeN` counts them. A dreadnought is made at the centre. */
  readonly made = new Int16Array(PACK_MAX); madeN = 0;
  deploy(kinds: ArrayLike<number>, n: number, cx: number, cy: number, cz: number, key: number): number {
    const p = this.player;
    this.tactic = Math.floor(hash4(this.seed, this.system, key, 103) * 3) as Tactic; this.flank = hash4(this.seed, this.system, key, 104) < 0.5 ? -1 : 1;
    this.madeN = 0;
    for (let k = 0; k < n && this.madeN < PACK_MAX; k++) {
      const kind = kinds[k] as FoeKind;
      const r = kind === FoeKind.Dreadnought ? 0 : 160 + 90 * k, th = k * 2.39996;
      const i = this.spawn(kind, cx + Math.cos(th) * r, cy + (k % 3 - 1) * 60, cz + Math.sin(th) * r, p.x - cx, p.y - cy, p.z - cz, 0, -1, -1, key * 31 + k);
      if (i < 0) break;
      if (this.hpMul !== 1) { this.hp[i].hull *= this.hpMul; this.hp[i].shield *= this.hpMul; }
      this.nameFor(i, key * 13 + k);
      this.made[this.madeN++] = i;
    }
    this.packN += this.madeN;
    return this.madeN > 0 ? this.made[0] : -1;
  }
  /** Sortie: every hostile let go at once (a stage ends: the rest of the raiders fly off). Not counted as kills. */
  releaseHostiles(): void { for (let i = 0; i < FOE_CAP; i++) if (this.live[i] && this.side[i] === 0) { this.live[i] = 0; this.dist[i] = Infinity; } this.packN = 0; this.packKills = 0; this.figures(); }

  hasKind(k: FoeKind): boolean { for (let i = 0; i < FOE_CAP; i++) if (this.live[i] && this.kind[i] === k) return true; return false; }

  /** The faction's patrols near the pilot: taken to fight him (hostile standing) or to help him (friendly, pirates near). */
  private takePatrols(): void {
    const tr = this.traffic;
    if (!tr || !tr.enabled || this.scripted) return;
    const p = this.player, rel = this.relation;
    if (rel === Relation.Neutral) return;
    let threat = false;
    if (rel === Relation.Friendly) {
      if (this.allies >= ALLY.most) return;
      for (let i = 0; i < FOE_CAP; i++) if (this.live[i] && this.side[i] === 0 && this.def[i] < 0 && this.dist2Player(i) < ALLY.threat) { threat = true; break; }
      if (!threat) return;
    }
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!tr.isShown(k) || tr.role[k] !== Role.Patrol) continue;
      const s = tr.sys[k], d = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z);
      const def = tr.ship[k], dd = tr.def(k);
      if (!dd || def < 0) continue;
      if (rel === Relation.Hostile && (d > ENGAGE || this.hostiles >= SPAWN.cap)) continue;
      if (rel === Relation.Friendly && d > ALLY.call) continue;
      const f = tr.fwd[k], side = rel === Relation.Friendly ? 1 : 0;
      const i = this.spawn(FoeKind.Patrol, s.x, s.y, s.z, f.x, f.y, f.z, side, def, dd.faction, dd.seed);
      if (i < 0) return;
      this.name[i] = dd.name; tr.taken[def] = 1;
      // it goes on as the traffic flew it: its speed, its up, its lean, its size
      const tv = tr.vel[k], sp = Math.max(20, Math.min(FOES[FoeKind.Patrol].sprint, Math.hypot(tv.x, tv.y, tv.z)));
      this.vel[i].x = this.fwd[i].x * sp; this.vel[i].y = this.fwd[i].y * sp; this.vel[i].z = this.fwd[i].z * sp;
      this.upv[i].x = tr.upv[k].x; this.upv[i].y = tr.upv[k].y; this.upv[i].z = tr.upv[k].z; this.bank[i] = tr.bank[k]; this.grow[i] = 1; this.fade[i] = tr.fade[k];
      this.radio = side ? `PATROL ${dd.name}: WE SEE THEM, PILOT. ENGAGING.` : `PATROL ${dd.name}: YOU ARE NOT WELCOME HERE. WEAPONS FREE.`;
      if (side) { this.allies++; if (this.allies >= ALLY.most) return; }
      else this.hostiles++;
    }
  }

  // ------------------------------------------------------------------ flight
  /** The target of slot i: the pilot or the nearest ally for a hostile (into t1, velocity t2); the nearest hostile for an
   *  ally. False: none (an ally then goes home). */
  private targetOf(i: number): boolean {
    const me = this.pos[i], t = this.t1, tv = this.t2;
    if (this.side[i] === 0) {
      const p = this.player;
      let best = Math.hypot(p.x - me.x, p.y - me.y, p.z - me.z) * 1.3, bj = -1;
      for (let j = 0; j < FOE_CAP; j++) {
        if (!this.live[j] || this.side[j] !== 1) continue;
        const o = this.pos[j], d = Math.hypot(o.x - me.x, o.y - me.y, o.z - me.z);
        if (d < best) { best = d; bj = j; }
      }
      if (bj < 0) { t.x = p.x; t.y = p.y; t.z = p.z; tv.x = this.playerVel.x; tv.y = this.playerVel.y; tv.z = this.playerVel.z; }
      else { t.x = this.pos[bj].x; t.y = this.pos[bj].y; t.z = this.pos[bj].z; tv.x = this.vel[bj].x; tv.y = this.vel[bj].y; tv.z = this.vel[bj].z; }
      return true;
    }
    let best: number = ALLY.call, bj = -1;
    for (let j = 0; j < FOE_CAP; j++) {
      if (!this.live[j] || this.side[j] !== 0) continue;
      const o = this.pos[j], d = Math.hypot(o.x - me.x, o.y - me.y, o.z - me.z);
      if (d < best) { best = d; bj = j; }
    }
    if (bj < 0) return false;
    t.x = this.pos[bj].x; t.y = this.pos[bj].y; t.z = this.pos[bj].z; tv.x = this.vel[bj].x; tv.y = this.vel[bj].y; tv.z = this.vel[bj].z;
    return true;
  }

  private fly(i: number, dt: number): void {
    const d = FOES[this.kind[i]], me = this.pos[i], f = this.fwd[i], want = this.t3;
    if (this.grow[i] < 1) this.grow[i] = Math.min(1, this.grow[i] + dt / GROW_S);
    { const g = this.grow[i]; this.fade[i] = Math.max(0.02, g * g * (3 - 2 * g)); }
    if (this.flash[i] > 0) this.flash[i] = Math.max(0, this.flash[i] - 6 * dt);
    if (this.ramCd[i] > 0) this.ramCd[i] -= dt;
    if (this.hitCd[i] > 0) this.hitCd[i] -= dt;
    this.held[i] += dt; if (this.heat[i] > 0) this.heat[i] = Math.max(0, this.heat[i] - 0.4 * dt);
    const has = this.targetOf(i), T = this.t1, TV = this.t2;
    let speed = d.speed;
    // an ally with nothing to fight goes back to its route and is given back near it
    if (!has) {
      if (this.side[i] === 1 && this.def[i] >= 0 && this.traffic) {
        this.timer[i] += dt;
        const plan = this.traffic.plan()[this.def[i]];
        if (plan && this.timer[i] > ALLY.calm) {
          poseAt(plan, this.traffic.clock, this.tp);
          const gx = this.tp.x - me.x, gy = this.tp.y - me.y, gz = this.tp.z - me.z, gd = Math.hypot(gx, gy, gz);
          if (gd < ALLY.rejoin || this.dist2Player(i) > ALLY.drop) { this.letGo(i); return; }
          want.x = gx; want.y = gy; want.z = gz; speed = d.sprint;
        } else { want.x = f.x; want.y = f.y; want.z = f.z; }
      } else { want.x = f.x; want.y = f.y; want.z = f.z; }
      this.move(i, dt, speed);
      return;
    }
    if (this.side[i] === 1) this.timer[i] = 0;
    const tx = T.x - me.x, ty = T.y - me.y, tz = T.z - me.z, dist = Math.hypot(tx, ty, tz) || 1;
    const st = this.state[i], hurt = d.bail > 0 && this.fled[i] === 0 && this.hp[i].hull < d.bail * d.hull && this.nerve[i] < 0.6;
    if (hurt && st <= St.Hold) { this.fled[i] = 1; this.enter(i, St.Retreat); }
    if (this.state[i] === St.Retreat) {
      // away from the target at full speed, weaving, until it is far or tired of it
      const w = Math.sin(this.held[i] * 2.1 + this.nerve[i] * 6) * 0.55, l = Math.hypot(tx, tz) || 1;
      want.x = -tx / dist - tz / l * w; want.y = -ty / dist + 0.25 * Math.sin(this.held[i] * 1.3 + i); want.z = -tz / dist + tx / l * w; speed = d.sprint;
      if (!stays(true, dist, MIND.flee / 1.3, this.held[i], MIND.least) || this.held[i] > MIND.fleeFor) this.enter(i, St.Regroup);
    } else if (this.state[i] === St.Regroup) {
      // back to its pack (the tender first), or round where it is
      const m = this.mate(i); speed = d.speed;
      if (m >= 0) { const o = this.pos[m]; want.x = o.x - me.x; want.y = o.y - me.y; want.z = o.z - me.z; } else { want.x = f.x - f.z * 0.5 * this.sense[i]; want.y = 0; want.z = f.z + f.x * 0.5 * this.sense[i]; }
      if (this.held[i] > MIND.regroup) this.enter(i, St.Hold);
    } else switch (d.style) {
      case Style.Runs: case Style.Ram: case Style.Layer: {
        const ram = d.style === Style.Ram, layer = d.style === Style.Layer;
        const pass = ram ? d.radius + PLAYER_R : RUN.passNear + d.radius * 0.6;
        if (st === St.Wind) {
          // wind-up: nearly stops, turns its nose square to the pilot, glows (the charge) so the run is seen coming
          const lt = dist / d.sprint;
          want.x = tx + TV.x * lt; want.y = ty + TV.y * lt; want.z = tz + TV.z * lt;
          speed = 40; this.timer[i] -= dt; this.charge[i] = Math.min(1, 1 - this.timer[i] / RAM.wind);
          if (this.timer[i] <= 0) {
            const l = Math.hypot(want.x, want.y, want.z) || 1;
            this.lockx[i] = want.x / l; this.locky[i] = want.y / l; this.lockz[i] = want.z / l;
            this.enter(i, St.Lock); this.timer[i] = RAM.run; this.charge[i] = 0;
          }
        } else if (st === St.Lock) {
          // the run: along the way fixed at the end of the wind-up, whatever the pilot does after
          want.x = this.lockx[i]; want.y = this.locky[i]; want.z = this.lockz[i];
          speed = d.sprint; this.timer[i] -= dt;
          if (this.timer[i] <= 0 || dist > 2200) { this.enter(i, St.Break); this.timer[i] = RUN.extend + 0.6 + this.rnd() * 0.8; }
        } else if (this.state[i] === St.Attack) {
          // pursuit with lead: at where the target will be; beside it at the end (a pack does not fly one line, a ram aims dead on)
          const lt = layer ? 2.6 : ram ? Math.min(2, dist / d.sprint) : interceptTime(tx, ty, tz, TV.x, TV.y, TV.z, Math.max(d.boltSpeed, 300), 2);
          const side = ram ? 0 : this.sense[i] * (RUN.offset + 40 + d.radius) * Math.max(0, 1 - dist / 600), l = Math.hypot(tx, tz) || 1;
          want.x = tx + TV.x * lt - tz / l * side; want.y = ty + TV.y * lt; want.z = tz + TV.z * lt + tx / l * side;
          speed = dist > 1_100 || ram ? d.sprint : Math.min(d.sprint, Math.max(d.speed, 1.12 * Math.hypot(TV.x, TV.y, TV.z)));
          if (ram && dist < RAM.windAt) { this.enter(i, St.Wind); this.timer[i] = RAM.wind; }
          else if (!ram && (dist < pass || (layer && dist < 260) || (this.held[i] > MIND.least && (this.heat[i] > MIND.heat || (this.held[i] > MIND.longest && dist < 1_500))))) {
            this.enter(i, St.Break); this.timer[i] = RUN.extend + this.rnd() * 0.8; this.heat[i] = 0;
          }
        } else if (this.state[i] === St.Break) {
          // off the line of fire: across it and away, up or down, with a jink
          const w = this.sense[i] * (0.9 + 0.5 * Math.sin(this.held[i] * 3 + i)), l = Math.hypot(tx, tz) || 1;
          want.x = f.x * 1.6 - 0.9 * tx / dist - tz / l * w; want.y = f.y * 1.2 - 0.6 * ty / dist + 0.5 * (i % 3 - 1); want.z = f.z * 1.6 - 0.9 * tz / dist + tx / l * w;
          speed = d.sprint; this.timer[i] -= dt;
          if (this.held[i] > MIND.least && ((this.timer[i] <= 0 && dist > pass * 1.6) || dist > 2_200 || this.timer[i] < -4)) this.enter(i, ram ? St.Attack : St.Hold);
        } else {
          // holds its place in the pack's shape until there is room for its run
          speed = this.hold(i, T, TV, dt);
          if (this.held[i] > MIND.least && dist > 450 && this.myTurn(i, layer)) { this.enter(i, St.Attack); this.sense[i] = this.rnd() < 0.5 ? -1 : 1; }
        }
        if (layer) this.layMines(i, dt, dist);
        if (ram && dist < pass && this.ramCd[i] <= 0 && this.side[i] === 0 && this.targetIsPlayer(T)) {
          this.ramCd[i] = 1.5; this.hurtPlayer(RAM_DAMAGE, -tx / dist, -ty / dist, -tz / dist, this.kind[i]);
          this.damageFoe(i, RAM_SELF, Dmg.Kinetic, false);
          if (!this.live[i]) return;
          this.enter(i, St.Break); this.timer[i] = RUN.extend + 0.6 + this.rnd() * 0.8;   // recovery: on away, then round again
        }
        break;
      }
      default: {
        // orbit at the kind's distance: along the tangent, in or out by the error; a capital closes slowly first
        const hold = d.hold, rx = -tx / dist, ry = -ty / dist, rz = -tz / dist;
        // under fire it turns its circle about (a capital does not)
        if (this.heat[i] > MIND.heat && d.style !== Style.Capital && this.held[i] > 3) { this.sense[i] = -this.sense[i]; this.heat[i] = 0; this.held[i] = 0; }
        const sg = this.sense[i];
        let gx = -rz * sg, gy = 0.15 * sg, gz = rx * sg;
        const gl = Math.hypot(gx, gy, gz) || 1; gx /= gl; gy /= gl; gz /= gl;
        const k = Math.max(-1.5, Math.min(1.5, (hold - dist) / Math.max(200, hold * 0.5)));
        want.x = gx + rx * k; want.y = gy + ry * k; want.z = gz + rz * k;
        speed = dist > hold * 1.8 ? d.sprint : d.speed;
        // the circle goes along with a target that flies
        { const wl = Math.hypot(want.x, want.y, want.z) || 1, q = speed * (d.style === Style.Capital ? 1 : 0.8) / wl; want.x = want.x * q + TV.x; want.y = want.y * q + TV.y; want.z = want.z * q + TV.z; speed = Math.max(0.5 * d.speed, Math.min(d.sprint, Math.hypot(want.x, want.y, want.z))); }
        // a sniper stands off and turns its nose to the pilot to take the shot, then shifts to another place
        if (d.style === Style.Stand && dist < d.range * 0.95 && !(this.state[i] === St.Break && this.held[i] < 2.6)) {
          if (this.state[i] === St.Break) this.enter(i, St.Attack);
          if (dist < hold * 0.5) { want.x = rx; want.y = ry; want.z = rz; speed = d.sprint; }   // too close: back off
          else { want.x = tx / dist; want.y = ty / dist; want.z = tz / dist; speed = dist > hold * 1.15 ? d.sprint : dist > hold ? d.speed * 0.6 : 20; }   // else hang and aim
        }
        if (d.style === Style.Heal) this.heal(i, dt);
        if (d.style === Style.Capital) this.launch(i, dt);
      }
    }
    // the way wanted, as a unit: what follows leans it, whatever the distance it was measured over (an approach is a long vector and drowned the rest)
    { const l = Math.hypot(want.x, want.y, want.z); if (l > 1e-6) { want.x /= l; want.y /= l; want.z /= l; } }
    // keep out of the station's safe zone
    const s = this.station;
    if (s && this.side[i] === 0) {
      const sx = me.x - s.x, sy = me.y - s.y, sz = me.z - s.z, sd = Math.hypot(sx, sy, sz) || 1;
      if (sd < STATION_KEEP) { const k = (STATION_KEEP - sd) / STATION_KEEP * 4; want.x += sx / sd * k * 3; want.y += sy / sd * k * 3; want.z += sz / sd * k * 3; }
    }
    // keep apart from each other
    for (let j = 0; j < FOE_CAP; j++) {
      if (j === i || !this.live[j]) continue;
      const o = this.pos[j], ox = me.x - o.x, oy = me.y - o.y, oz = me.z - o.z, od = Math.hypot(ox, oy, oz) || 1, keep = d.radius + FOES[this.kind[j]].radius + RUN.sep;
      if (od < keep) { const k = (keep - od) / keep * 2; want.x += ox / od * k; want.y += oy / od * k; want.z += oz / od * k; }
    }
    this.move(i, dt, speed);
    this.fire(i, dt, T, TV, dist);
  }

  private enter(i: number, st: St): void { this.state[i] = st; this.held[i] = 0; }
  /** The nearest of its side to go back to: a tender if there is one, else any; -1 none. */
  private mate(i: number): number {
    const me = this.pos[i]; let best = -1, bd = Infinity;
    for (let j = 0; j < FOE_CAP; j++) {
      if (j === i || !this.live[j] || this.side[j] !== this.side[i] || this.state[j] === St.Retreat) continue;
      const o = this.pos[j], q = Math.hypot(o.x - me.x, o.y - me.y, o.z - me.z) * (this.kind[j] === FoeKind.Tender ? 0.2 : 1);
      if (q < bd) { bd = q; best = j; }
    }
    return best;
  }
  /** Whether a waiting ship may start its run: fewer than MIND.runs of its side are at it and none has waited longer. */
  private myTurn(i: number, layer: boolean): boolean {
    if (layer) return true;
    let runs = 0;
    for (let j = 0; j < FOE_CAP; j++) {
      if (j === i || !this.live[j] || this.side[j] !== this.side[i] || FOES[this.kind[j]].style !== Style.Runs) continue;
      if (this.state[j] === St.Attack) runs++;
      else if (this.state[j] === St.Hold && (this.held[j] > this.held[i] || (this.held[j] === this.held[i] && j < i))) return false;
    }
    return runs < MIND.runs;
  }
  /** Its place in the pack's shape about the target at T moving at TV, as the way wanted (t3); returns the speed. The shape turns slowly about a target at rest. */
  private hold(i: number, T: Readonly<Vec3>, TV: Readonly<Vec3>, _dt: number): number {
    const d = FOES[this.kind[i]], me = this.pos[i], want = this.t3; let n = 0, of = 0;
    for (let j = 0; j < FOE_CAP; j++) if (this.live[j] && this.side[j] === this.side[i] && this.state[j] === St.Hold) { if (j < i) n++; of++; }
    const v = Math.hypot(TV.x, TV.y, TV.z); let hx: number, hy: number, hz: number, w = 0;
    if (v > 60) { hx = TV.x / v; hy = TV.y / v; hz = TV.z / v; } else { w = 0.75 * d.speed / MIND.off * this.flank; const a = this.since * w; hx = Math.cos(a); hy = 0; hz = Math.sin(a); }
    waitAt(this.tactic, n, of, hx, hy, hz, this.flank, MIND.gap, MIND.off, want);
    // toward the place, with the place's own velocity (the target's, and the shape's turning)
    const px = want.x, pz = want.z, ex = T.x + px - me.x, ey = T.y + want.y - me.y, ez = T.z + pz - me.z, el = Math.hypot(ex, ey, ez), k = Math.min(0.6, d.sprint / Math.max(el, 1));
    want.x = TV.x - pz * w + ex * k; want.y = TV.y + ey * k; want.z = TV.z + px * w + ez * k;
    return Math.max(0.55 * d.speed, Math.min(d.sprint, Math.hypot(want.x, want.y, want.z)));
  }

  private targetIsPlayer(T: Readonly<Vec3>): boolean { const p = this.player; return T.x === p.x && T.y === p.y && T.z === p.z; }
  private dist2Player(i: number): number { const s = this.pos[i], p = this.player; return Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z); }

  /** Turns the velocity toward t3 at the kind's turn rate and eases the speed; moves; the bank follows the turn. */
  private move(i: number, dt: number, speed: number): void {
    const d = FOES[this.kind[i]], v = this.vel[i], f = this.fwd[i], me = this.pos[i], want = this.t3;
    const ovx = v.x, ovy = v.y, ovz = v.z, cur = Math.hypot(v.x, v.y, v.z) || 1, sp = cur + Math.max(-1.2 * d.aFwd * dt, Math.min(d.aFwd * dt, speed - cur));
    if (Math.hypot(want.x, want.y, want.z) < 1e-6) { want.x = f.x; want.y = f.y; want.z = f.z; }
    const gnd = this.ground, gu = this.gu, keep = GROUND.clear + d.radius;
    // a hill or the sea ahead: the wanted way leans up in good time (B3)
    if (gnd) {
      const ahead = gnd(me.x + v.x * GROUND.look, me.y + v.y * GROUND.look, me.z + v.z * GROUND.look, gu);
      if (ahead < keep * 3) {
        const k = Math.min(2, (keep * 3 - ahead) / (keep * 1.5)), wl0 = Math.hypot(want.x, want.y, want.z) || 1;
        want.x = want.x / wl0 + gu.x * k; want.y = want.y / wl0 + gu.y * k; want.z = want.z / wl0 + gu.z * k;
      }
    }
    // the turn rate winds up and eases off as the nose comes round (L1: full rate or none, step by step, made a nervous, twitching ship)
    const wl = Math.hypot(want.x, want.y, want.z), ang = Math.acos(Math.max(-1, Math.min(1, (want.x * v.x + want.y * v.y + want.z * v.z) / (wl * cur))));
    const cap = turnCap(d.aLat, d.turn, cur), aim = Math.min(cap, ang * 4), wind = cap * 5 * dt;   // (N10: the faster it flies the wider it turns)
    this.rate[i] = Math.min(cap, this.rate[i] + Math.max(-wind * 2, Math.min(wind, aim - this.rate[i])));
    steer(v, want, Math.min(this.rate[i] * dt, ang), sp, v);
    const l = Math.hypot(v.x, v.y, v.z) || 1;
    f.x = v.x / l; f.y = v.y / l; f.z = v.z / l;
    // the lean: from the whole sideways acceleration, in the hull's own frame (N11)
    { const q = 1 / Math.max(dt, 1e-3), k = sp / cur, tgt = leanFrom((v.x - ovx * k) * q, (v.y - ovy * k) * q, (v.z - ovz * k) * q, f, this.upv[i], 60, 1.1); this.bank[i] += (tgt - this.bank[i]) * (1 - Math.exp(-4 * dt)); }
    me.x += v.x * dt; me.y += v.y * dt; me.z += v.z * dt;
    if (gnd) {   // never under the ground or the sea: lifted to the clearance, its way down taken out
      const alt = gnd(me.x, me.y, me.z, gu);
      if (alt < keep) {
        me.x += gu.x * (keep - alt); me.y += gu.y * (keep - alt); me.z += gu.z * (keep - alt);
        const vd = v.x * gu.x + v.y * gu.y + v.z * gu.z;
        if (vd < 0) { v.x -= gu.x * vd; v.y -= gu.y * vd; v.z -= gu.z * vd; }
      }
    }
    carryUp(this.upv[i], f, 1.5, dt);
  }

  /** Fire at the target when in range and inside the gun's arc: bursts led on its velocity, with the kind's error; a
   *  sniper glows for a second first. */
  private fire(i: number, dt: number, T: Readonly<Vec3>, TV: Readonly<Vec3>, dist: number): void {
    const d = FOES[this.kind[i]];
    if (d.dmg <= 0) return;
    const me = this.pos[i], f = this.fwd[i];
    this.fireCd[i] -= dt;
    if (dist > d.range) { if (this.charge[i] > 0) this.charge[i] = Math.max(0, this.charge[i] - dt); return; }
    // where it leaves: a capital's four turrets in turn, else ahead of the nose
    let ox = me.x + f.x * d.radius * 0.6, oy = me.y + f.y * d.radius * 0.6, oz = me.z + f.z * d.radius * 0.6;
    if (d.style === Style.Capital) { const k = this.burst[i] % 4, al2 = (k < 2 ? 0.3 : -0.25) * d.length, sd = (k % 2 ? 1 : -1) * d.length * 0.09; ox = me.x + f.x * al2 - f.z * sd; oy = me.y + f.y * al2 + d.length * 0.05; oz = me.z + f.z * al2 + f.x * sd; }
    // the lead: where bolt and target meet, from where the bolt leaves (a big hull's gun is far off its centre), less the share of its own way the bolt keeps
    const mv = this.vel[i], qx = TV.x - 0.3 * mv.x, qy = TV.y - 0.3 * mv.y, qz = TV.z - 0.3 * mv.z, lt = interceptTime(T.x - ox, T.y - oy, T.z - oz, qx, qy, qz, d.boltSpeed, 3);
    let ax = T.x + qx * lt - ox, ay = T.y + qy * lt - oy, az = T.z + qz * lt - oz;
    const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
    if (ax * f.x + ay * f.y + az * f.z < Math.cos(d.turret)) { if (this.charge[i] > 0) this.charge[i] = Math.max(0, this.charge[i] - dt * 2); return; }
    // the warning before a burst (P3): the gun glows for TELE[kind] seconds on the pilot before the first bolt, so a big shot can be dodged
    const tele = TELE[this.kind[i]];
    if (tele > 0 && this.burst[i] === 0 && this.fireCd[i] <= 0) {
      this.charge[i] += dt / tele;
      if (this.charge[i] < 1) return;
      this.charge[i] = 0; this.burst[i] = d.burst;
    } else if (this.burst[i] === 0 && this.fireCd[i] <= 0) this.burst[i] = d.burst;
    if (this.burst[i] === 0 || this.fireCd[i] > 0) return;
    // error over a disc about the aim
    const pirate = this.side[i] === 0 && this.def[i] < 0, e = d.err * (pirate ? TIER_AIM[this.tier] : 1) * Math.sqrt(this.rnd()), th = this.rnd() * 6.2832;
    let ux = -az, uy = 0, uz = ax;
    const ul = Math.hypot(ux, uz);
    if (ul < 1e-6) { ux = 1; uz = 0; } else { ux /= ul; uz /= ul; }
    const wx = ay * uz - az * uy, wy = az * ux - ax * uz, wz = ax * uy - ay * ux, c = Math.cos(th) * e, s = Math.sin(th) * e;
    const dx = ax + ux * c + wx * s, dy = ay + uy * c + wy * s, dz = az + uz * c + wz * s, dl = Math.hypot(dx, dy, dz) || 1;
    this.bolt(ox, oy, oz, dx / dl * d.boltSpeed + this.vel[i].x * 0.3, dy / dl * d.boltSpeed + this.vel[i].y * 0.3, dz / dl * d.boltSpeed + this.vel[i].z * 0.3,
      (d.range * 1.15) / d.boltSpeed, d.dmg * (pirate ? TIER_DMG[this.tier] : 1), this.side[i], this.kind[i] === FoeKind.Sniper ? 1 : 0);
    this.burst[i]--;
    if (this.kind[i] === FoeKind.Sniper && this.state[i] === St.Attack) { this.enter(i, St.Break); this.sense[i] = -this.sense[i]; }   // it does not shoot twice from one place
    this.fireCd[i] = this.burst[i] > 0 ? d.gap : d.rest * (0.8 + 0.4 * this.rnd());
  }

  private bolt(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, dmg: number, side: number, heavy: number): void {
    let i = this.bc;
    if (i >= FOE_BOLTS) { i = 0; for (let k = 1; k < FOE_BOLTS; k++) if (this.bage[k] > this.bage[i]) i = k; } else this.bc++;
    this.fired++;
    this.bx[i] = x; this.by[i] = y; this.bz[i] = z; this.bvx[i] = vx; this.bvy[i] = vy; this.bvz[i] = vz;
    this.bage[i] = 0; this.blife[i] = life; this.bdmg[i] = dmg; this.bside[i] = side; this.bheavy[i] = heavy;
  }
  private removeBolt(i: number): void {
    const l = --this.bc;
    if (i === l) return;
    this.bx[i] = this.bx[l]; this.by[i] = this.by[l]; this.bz[i] = this.bz[l]; this.bvx[i] = this.bvx[l]; this.bvy[i] = this.bvy[l]; this.bvz[i] = this.bvz[l];
    this.bage[i] = this.bage[l]; this.blife[i] = this.blife[l]; this.bdmg[i] = this.bdmg[l]; this.bside[i] = this.bside[l]; this.bheavy[i] = this.bheavy[l];
  }

  /** A minelayer drops a mine every 2.2 s near the pilot. */
  private layMines(i: number, dt: number, dist: number): void {
    this.mineCd[i] -= dt;
    if (this.mineCd[i] > 0 || dist > 1_800 || this.side[i] !== 0) return;
    this.mineCd[i] = 2.2;
    for (let m = 0; m < MINES; m++) if (this.mt[m] <= 0) {
      const s = this.pos[i], f = this.fwd[i], r = FOES[this.kind[i]].radius;
      this.mx[m] = s.x - f.x * r; this.my[m] = s.y - f.y * r; this.mz[m] = s.z - f.z * r; this.mt[m] = MINE_LIFE;
      return;
    }
  }

  /** A tender mends hostiles within 900 that are not being shot (the 2D rule: no healing a unit under fire). */
  private heal(i: number, dt: number): void {
    const me = this.pos[i];
    for (let j = 0; j < FOE_CAP; j++) {
      if (j === i || !this.live[j] || this.side[j] !== this.side[i] || this.flash[j] > 0.05) continue;
      const o = this.pos[j], max = FOES[this.kind[j]].hull;
      if (this.hp[j].hull >= max || Math.hypot(o.x - me.x, o.y - me.y, o.z - me.z) > 900) continue;
      this.hp[j].hull = Math.min(max, this.hp[j].hull + 5 * dt);
    }
  }

  /** A dreadnought launches two drones every 25 s while there is room. */
  private launch(i: number, dt: number): void {
    this.mineCd[i] -= dt;
    if (this.mineCd[i] > 0) return;
    this.mineCd[i] = 25;
    const s = this.pos[i], f = this.fwd[i], L = FOES[FoeKind.Dreadnought].length;
    for (let k = 0; k < 2 && this.hostiles < SPAWN.cap; k++) {
      const j = this.spawn(FoeKind.Drone, s.x - f.x * L * 0.2 + (k ? 60 : -60), s.y - L * 0.08, s.z - f.z * L * 0.2, f.x, f.y - 0.3, f.z, 0, -1, -1, this.gen[i] * 3 + k);
      if (j < 0) return;
      this.nameFor(j, this.gen[i] + k + 3); this.hostiles++;
    }
  }

  /** The station's turrets: a bolt every TURRET.every at the nearest hostile inside their reach. */
  private turrets(dt: number): void {
    const s = this.station;
    if (!s) return;
    this.turretCd -= dt;
    if (this.turretCd > 0) return;
    let bj = -1, bd = TURRET.reach;
    for (let j = 0; j < FOE_CAP; j++) {
      if (!this.live[j] || this.side[j] !== 0) continue;
      const o = this.pos[j], d = Math.hypot(o.x - s.x, o.y - s.y, o.z - s.z);
      if (d < bd) { bd = d; bj = j; }
    }
    if (bj < 0) { this.turretCd = 0.2; return; }
    this.turretCd = TURRET.every;
    const o = this.pos[bj], lt = bd / TURRET.speed, ax = o.x + this.vel[bj].x * lt - s.x, ay = o.y + this.vel[bj].y * lt - s.y, az = o.z + this.vel[bj].z * lt - s.z, al = Math.hypot(ax, ay, az) || 1;
    // from the station's hull toward it (the hull is about 600 across)
    this.bolt(s.x + ax / al * 700, s.y + ay / al * 700, s.z + az / al * 700, ax / al * TURRET.speed, ay / al * TURRET.speed, az / al * TURRET.speed, (TURRET.reach + 600) / TURRET.speed, TURRET.dmg, 1, 0);
    this.turretShots++;
  }

  private stepBolts(dt: number): void {
    const p = this.player;
    for (let b = this.bc - 1; b >= 0; b--) {
      const ax = this.bx[b], ay = this.by[b], az = this.bz[b];
      const bx = ax + this.bvx[b] * dt, by = ay + this.bvy[b] * dt, bz = az + this.bvz[b] * dt;
      this.bx[b] = bx; this.by[b] = by; this.bz[b] = bz; this.bage[b] += dt;
      if (this.bside[b] === 0) {
        if (segDist2(ax, ay, az, bx, by, bz, p.x, p.y, p.z) < PLAYER_R * PLAYER_R) {
          const l = Math.hypot(this.bvx[b], this.bvy[b], this.bvz[b]) || 1;
          this.hurtPlayer(this.bdmg[b], -this.bvx[b] / l, -this.bvy[b] / l, -this.bvz[b] / l);
          this.removeBolt(b); continue;
        }
      }
      let hitJ = -1;
      for (let j = 0; j < FOE_CAP; j++) {
        if (!this.live[j] || this.side[j] === this.bside[b]) continue;
        const o = this.pos[j], r = FOES[this.kind[j]].radius + (this.bside[b] === 1 ? 10 : 0);   // the pilot's side's gunners are good
        if (segDist2(ax, ay, az, bx, by, bz, o.x, o.y, o.z) < r * r) { hitJ = j; break; }
      }
      if (hitJ >= 0) { this.damageFoe(hitJ, this.bdmg[b], Dmg.Kinetic, false); this.removeBolt(b); continue; }
      if (this.bage[b] >= this.blife[b]) this.removeBolt(b);
    }
  }

  private stepMines(dt: number): void {
    const p = this.player;
    for (let m = 0; m < MINES; m++) {
      if (this.mt[m] <= 0) continue;
      this.mt[m] -= dt;
      if (Math.hypot(this.mx[m] - p.x, this.my[m] - p.y, this.mz[m] - p.z) < MINE_TRIGGER) {
        const dx = this.mx[m] - p.x, dy = this.my[m] - p.y, dz = this.mz[m] - p.z, l = Math.hypot(dx, dy, dz) || 1;
        this.hurtPlayer(MINE_DAMAGE, dx / l, dy / l, dz / l, FoeKind.Minelayer);
        this.mineBoom(m);
      }
    }
  }
  private mineBoom(m: number): void {
    this.mt[m] = 0;
    this.burstDebris(this.mx[m], this.my[m], this.mz[m], 10, 30, FoeKind.Minelayer);
    const w = this.weapon;
    if (w) w.boom(this.mx[m] - this.org.x, this.my[m] - this.org.y, this.mz[m] - this.org.z, MINE_TRIGGER, false, false);
  }

  private stepDebris(dt: number): void {
    if (this.debris <= 0) return;
    const k = Math.exp(-0.6 * dt);
    for (let i = 0; i < DEBRIS; i++) {
      if (this.dlife[i] <= 0) continue;
      this.dlife[i] -= dt;
      if (this.dlife[i] <= 0) { this.debris--; continue; }
      this.dvx[i] *= k; this.dvy[i] *= k; this.dvz[i] *= k;
      this.dx[i] += this.dvx[i] * dt; this.dy[i] += this.dvy[i] * dt; this.dz[i] += this.dvz[i] * dt;
    }
  }
  /** A blast of `n` pieces at a point of the system (the pilot's own ship coming apart). */
  wreckBlast(x: number, y: number, z: number, n: number, speed: number): void { this.burstDebris(x, y, z, n, speed, FoeKind.Gunship); }
  private burstDebris(x: number, y: number, z: number, n: number, speed: number, kind: number): void {
    for (let k = 0; k < n; k++) {
      let j = -1;
      for (let m = 0; m < DEBRIS; m++) if (this.dlife[m] <= 0) { j = m; break; }
      if (j < 0) return;
      const a = this.rnd() * 6.2832, u = this.rnd() * 2 - 1, s = Math.sqrt(1 - u * u), sp = speed * (0.3 + this.rnd());
      this.dx[j] = x; this.dy[j] = y; this.dz[j] = z;
      this.dvx[j] = Math.cos(a) * s * sp; this.dvy[j] = u * sp; this.dvz[j] = Math.sin(a) * s * sp;
      this.dlife[j] = 1.5 + this.rnd() * 2.5; this.dkind[j] = kind; this.debris++;
    }
  }

  /** The pilot takes `dmg` from the way (x, y, z) (unit, toward the source). */
  private hurtPlayer(dmg: number, x: number, y: number, z: number, by = -1): void {
    this.damage += dmg; this.hits++;
    if (by < 0) { let best = 1e18; for (let i = 0; i < FOE_CAP; i++) if (this.live[i] && this.side[i] === 0) { const d = this.dist2Player(i); if (d < best) { best = d; by = this.kind[i]; } } }
    if (by >= 0) this.lastBy = by;
    this.hitFrom.x = x; this.hitFrom.y = y; this.hitFrom.z = z;
  }

  /** Damage to slot i; `mine`: by the pilot's weapon. A kill goes into the ring, with its debris and boom. */
  damageFoe(i: number, amount: number, type: number, mine: boolean): boolean {
    if (!this.live[i]) return false;
    applyDamage(this.hp[i], this.kind[i] as FoeKind, amount, type);
    this.flash[i] = 1; this.heat[i] = Math.min(1.5, this.heat[i] + (amount < 3 ? 0.05 : 0.4));
    if (this.hp[i].hull > 0) return false;
    this.kill(i, mine);
    return true;
  }

  private kill(i: number, mine: boolean): void {
    const k = this.kind[i] as FoeKind, s = this.pos[i], d = FOES[k], r = this.kills % KILL_RING;
    this.killKind[r] = k; this.killOwner[r] = this.owner[i]; this.killSide[r] = this.side[i]; this.killMine[r] = mine ? 1 : 0;
    this.killX[r] = s.x; this.killY[r] = s.y; this.killZ[r] = s.z; this.kills++;
    this.live[i] = 0; this.dist[i] = Infinity;
    if (mine && this.side[i] === 0) this.mineKills++;
    if (mine && this.side[i] === 0 && this.def[i] < 0) this.packKills++;
    if (this.def[i] >= 0 && this.traffic) this.traffic.taken[this.def[i]] = 2;   // gone for this visit
    this.def[i] = -1;
    this.burstDebris(s.x, s.y, s.z, k === FoeKind.Dreadnought ? 60 : k === FoeKind.Patrol ? 40 : 14 + (d.radius >> 2), 60 + d.radius * 1.5, k);
    const w = this.weapon;
    if (w) w.boom(s.x - this.org.x, s.y - this.org.y, s.z - this.org.z, d.radius * 2.2, false, false);
    // a splitter breaks into two drones
    if (k === FoeKind.Splitter && this.side[i] === 0) {
      const f = this.fwd[i];
      for (let q = 0; q < 2; q++) {
        const j = this.spawn(FoeKind.Drone, s.x + (q ? 40 : -40), s.y, s.z, f.x + (q ? 0.6 : -0.6), f.y, f.z, 0, -1, -1, this.gen[i] * 5 + q);
        if (j >= 0) { this.nameFor(j, this.gen[i] + q + 7); this.hp[j].hull = FOES[FoeKind.Drone].hull * 0.6; }
      }
    }
  }

  /** Gives a patrol back to the traffic (it eases onto its route from where it is: traffic.ts handBack). */
  private letGo(i: number): void {
    if (this.def[i] >= 0 && this.traffic) { const s = this.pos[i]; this.traffic.handBack(this.def[i], s.x, s.y, s.z, this.fwd[i], this.upv[i]); }
    this.live[i] = 0; this.def[i] = -1; this.dist[i] = Infinity;
  }

  /** Hostiles that have stayed beyond SPAWN.leave for SPAWN.leaveFor are let go (a patrol back to its route). */
  prune(dt: number): void {
    for (let i = 0; i < FOE_CAP; i++) {
      if (!this.live[i] || this.side[i] !== 0) continue;
      if (this.dist2Player(i) > SPAWN.leave) { this.away[i] += dt; if (this.away[i] > SPAWN.leaveFor) this.letGo(i); } else this.away[i] = 0;
    }
  }

  // ------------------------------------------------------------------ the pilot's weapons (weapon.ts HostileHook)
  /** A bolt's step from a to b (active body's coordinates): the nearest hostile (or a mine, or a ship not at war: standing
   *  lost, the faction's patrols turn) it touches takes the damage, with sparks and the marker; true: the bolt ends. */
  strike(ax: number, ay: number, az: number, bx: number, by: number, bz: number, damage: number, kind = 0): boolean {
    const g = this.seg; g[0] = ax; g[1] = ay; g[2] = az; g[3] = bx; g[4] = by; g[5] = bz; g[6] = damage;
    return this.strikeSeg(g, kind);
  }
  private readonly seg = new Float64Array(7);
  /** As `strike`, the segment and the damage in `g` (ax ay az bx by bz damage): the hot callers fill it in place, so no number
   *  is passed (and boxed) per bolt and step. */
  strikeSeg(g: Float64Array, kind = 0): boolean {
    const ax = g[0], ay = g[1], az = g[2], bx = g[3], by = g[4], bz = g[5], damage = g[6];
    if (!this.enabled) return false;
    const o = this.org, Ax = ax + o.x, Ay = ay + o.y, Az = az + o.z, Bx = bx + o.x, By = by + o.y, Bz = bz + o.z;
    const dx = Bx - Ax, dy = By - Ay, dz = Bz - Az, l2 = dx * dx + dy * dy + dz * dz;
    let best = Infinity, bi = -1, what = 0;
    for (let i = 0; i < FOE_CAP; i++) {
      if (!this.live[i]) continue;
      const s = this.pos[i], r = FOES[this.kind[i]].radius, t = segT(Ax, Ay, Az, dx, dy, dz, l2, s.x, s.y, s.z);
      const qx = Ax + dx * t - s.x, qy = Ay + dy * t - s.y, qz = Az + dz * t - s.z;
      if (qx * qx + qy * qy + qz * qz < r * r && t < best) { best = t; bi = i; what = 1; }
    }
    for (let m = 0; m < MINES; m++) {
      if (this.mt[m] <= 0) continue;
      const t = segT(Ax, Ay, Az, dx, dy, dz, l2, this.mx[m], this.my[m], this.mz[m]);
      const qx = Ax + dx * t - this.mx[m], qy = Ay + dy * t - this.my[m], qz = Az + dz * t - this.mz[m];
      if (qx * qx + qy * qy + qz * qz < (MINE_R + 6) * (MINE_R + 6) && t < best) { best = t; bi = m; what = 2; }
    }
    const tr = this.traffic;
    if (tr && tr.enabled) for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!tr.isShown(k)) continue;
      const s = tr.sys[k], r = Math.max(16, tr.len[k] * 0.22), t = segT(Ax, Ay, Az, dx, dy, dz, l2, s.x, s.y, s.z);
      const qx = Ax + dx * t - s.x, qy = Ay + dy * t - s.y, qz = Az + dz * t - s.z;
      if (qx * qx + qy * qy + qz * qz < r * r && t < best) { best = t; bi = k; what = 3; }
    }
    if (what === 0) return false;
    const hx = ax + dx * best, hy = ay + dy * best, hz = az + dz * best, w = this.weapon;
    this.hit.x = hx; this.hit.y = hy; this.hit.z = hz;
    const beam = kind === Dmg.Thermal && damage < 3;
    if (what === 2) { this.mineBoom(bi); if (w) w.impact(hx, hy, hz, dx, dy, dz, true, 6); return true; }
    if (what === 3) {   // a ship not at war: sparks, standing lost (once a second a ship), the faction's patrols turn
      if (w && (!beam || this.beamSparks <= 0)) { w.impact(hx, hy, hz, dx, dy, dz, false, 5, false); this.beamSparks = 0.08; }
      this.offend(bi); if (tr) tr.shot[bi] = 8;
      return true;
    }
    if (this.side[bi] === 1) { this.offend(-1); this.side[bi] = 0; this.radio = `PATROL ${this.name[bi]}: CEASE FIRE! YOU ARE MARKED HOSTILE.`; }
    const dead = this.damageFoe(bi, damage, kind, true);
    if (w) {
      if (dead) w.impact(hx, hy, hz, dx, dy, dz, true);
      else if (!beam) w.impact(hx, hy, hz, dx, dy, dz, false);
      else if (this.beamSparks <= 0) { w.impact(hx, hy, hz, dx, dy, dz, false, 4, false); this.beamSparks = 0.07; w.markT = Math.max(w.markT, 0.06); w.markKill = false; }
    }
    return true;
  }
  /** The beam's sparks' pace (strike is called once a frame by it). */
  tickBeam(dt: number): void { if (this.beamSparks > 0) this.beamSparks -= dt; }

  private offendCd = 0;
  /** A hit on a ship not at war: once a second, standing is lost and the visit is flagged. */
  private offend(_slot: number): void {
    if (this.offendCd > 0) return;
    this.offendCd = 1; this.penalties++;
    if (!this.flagged) { this.flagged = true; this.news = 'YOU FIRED ON A FACTION SHIP - ITS PATROLS ARE HOSTILE'; }
  }
  cool(dt: number): void { if (this.offendCd > 0) this.offendCd -= dt; this.tickBeam(dt); }

  /** A missile's blast at (x, y, z) (active body's coordinates): every hostile in reach takes kinetic and EM damage
   *  falling with distance; mines in it go off. */
  blast(x: number, y: number, z: number, radius: number, kinetic: number, em: number): boolean {
    if (!this.enabled) return false;
    const o = this.org, X = x + o.x, Y = y + o.y, Z = z + o.z;
    let hit = false, kill = false;
    for (let i = 0; i < FOE_CAP; i++) {
      if (!this.live[i] || this.side[i] !== 0) continue;
      const s = this.pos[i], r = FOES[this.kind[i]].radius, d = Math.hypot(s.x - X, s.y - Y, s.z - Z);
      if (d >= radius + r) continue;
      const k = blastDamage(1, d, radius, r);
      hit = true;
      this.damageFoe(i, kinetic * k, Dmg.Kinetic, true);
      if (this.live[i]) { if (this.damageFoe(i, em * k, Dmg.Em, true)) kill = true; } else kill = true;
    }
    for (let m = 0; m < MINES; m++) if (this.mt[m] > 0 && Math.hypot(this.mx[m] - X, this.my[m] - Y, this.mz[m] - Z) < radius + MINE_R) { this.mineBoom(m); hit = true; }
    if (kill && this.weapon) this.weapon.impact(x, y, z, 0, 0, 0, true, 0, true);
    return hit;
  }

  /** The best hostile in the missile's lock cone from (px, py, pz) (active body's coordinates) along the unit nose: its id,
   *  or -1. `score` gets the cone's score (higher nearer the crosshair). */
  score = -2;
  scan(px: number, py: number, pz: number, nx: number, ny: number, nz: number, half: number, reach: number): number {
    let best = -2, id = -1;
    if (!this.enabled) return -1;
    for (let i = 0; i < FOE_CAP; i++) {
      if (!this.live[i] || this.side[i] !== 0) continue;
      const r = this.rel[i], c = coneScore(nx, ny, nz, r.x - px, r.y - py, r.z - pz, FOES[this.kind[i]].radius, half, reach);
      if (c > best) { best = c; id = this.idOf(i); }
    }
    this.score = best;
    return id;
  }
  /** Where the hostile with lock id `id` is now (active body's coordinates), into `out`; false if it is gone. */
  where(id: number, out: Vec3): boolean {
    const i = this.slotOf(id);
    if (i < 0) return false;
    const r = this.rel[i]; out.x = r.x; out.y = r.y; out.z = r.z;
    return true;
  }
  /** The hit radius of lock id `id` (0 if gone). */
  radiusOf(id: number): number { const i = this.slotOf(id); return i < 0 ? 0 : FOES[this.kind[i]].radius; }
}

/** The parameter t (0..1) of the point of segment a + d t nearest to (x, y, z). */
function segT(ax: number, ay: number, az: number, dx: number, dy: number, dz: number, l2: number, x: number, y: number, z: number): number {
  if (l2 <= 0) return 0;
  const t = ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / l2;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}
/** Squared distance from (x, y, z) to the segment a-b. */
export function segDist2(ax: number, ay: number, az: number, bx: number, by: number, bz: number, x: number, y: number, z: number): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az, t = segT(ax, ay, az, dx, dy, dz, dx * dx + dy * dy + dz * dz, x, y, z);
  const qx = ax + dx * t - x, qy = ay + dy * t - y, qz = az + dz * t - z;
  return qx * qx + qy * qy + qz * qz;
}
