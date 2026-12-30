/** P7b Sortie: a scored run of the Voyage's own flight and combat (blueprint A2). Pure and deterministic: `planSortie` lays out eight stages from a
 *  seed, and `SortieRun` is the director that plays them on a `Foes` (foes.ts `deploy`; the packs are foeTable.ts `packAt`'s recipes, so the hostile
 *  kinds and the tier scaling of P3 are the Voyage's). The six objectives are the 2D game's (src/sim/sim.ts: hostiles, scrap, asteroids, seconds,
 *  defend, escort) made for flight in 3D: ELIMINATE, SURVIVE, ASSASSINATE, RETRIEVE, DEFEND, ESCORT. Nothing here allocates per step; scratch is
 *  at module level. The page (gamePage.ts) feeds it the pilot and takes its words and drops. */
import { FOES, FoeKind, PACK_MAX, hash4, newPack, packAt } from './foeTable';
import { FOE_CAP, type Foes } from './foes';
import type { Vec3 } from './math';
import { PickKind } from './pickups';

export type Difficulty = 'normal' | 'hard';
export const STAGES = 8;
export const enum Obj { Eliminate = 0, Survive = 1, Assassinate = 2, Retrieve = 3, Defend = 4, Escort = 5 }
export const OBJ_NAME = ['ELIMINATE', 'SURVIVE', 'ASSASSINATE', 'RETRIEVE', 'DEFEND', 'ESCORT'] as const;
export const OBJ_LINE = [
  'DESTROY EVERY HOSTILE',
  'HOLD OUT UNTIL THE CLOCK RUNS DOWN',
  'DESTROY THE FLAGSHIP',
  'FLY THROUGH EVERY CARGO POD',
  'STAY IN THE RING UNTIL THE BEACON IS UP',
  'STAY CLOSE: THE CONVOY MOVES WHEN YOU DO',
] as const;

/** Seconds: the pause before stage 0, before the others, a wave's warning, a stage's cap, the run's par time. */
export const T = Object.freeze({ first: 7, breather: 11, telegraph: 3.2, cap: 170, par: 600, withdraw: 3, comboWindow: 4 });
/** Per kill: points, by FoeKind. */
export const KILL_SCORE: readonly number[] = [100, 300, 250, 400, 150, 120, 350, 2500, 300];
export const COMBO_STEP = 0.1, COMBO_MAX = 2;
export const HARD_MULT = 1.5, HARD_HP = 1.4, FLAG_HP = 2.5;
export const POD_R = 160, RING_R = 1100, CONVOY_NEAR = 1800, CONVOY_LOST = 4500, CONVOY_LOST_S = 15, CONVOY_HULL = 100, CONVOY_SPEED = 95, CONVOY_BITE = 3, CONVOY_BITE_R = 700;
export const BEACON_AT = 2600, POD_MAX = 6;

export interface Stage {
  readonly index: number; readonly obj: Obj;
  /** The hostiles' damage tier (foes.ts `tier`: TIER_DMG, TIER_AIM, loot) and the tier their packs are drawn at (foeTable.ts packAt). */
  readonly tier: number; readonly packTier: number;
  /** Eliminate: packs in all. Survive and Defend: seconds. Retrieve: pods. Escort: the road, in units. */
  readonly size: number;
  /** The flagship's kind (Assassinate) and whether this is the finale. */
  readonly flagship: FoeKind; readonly finale: boolean;
}
const FLAG_KINDS: readonly FoeKind[] = [FoeKind.Gunship, FoeKind.Sniper, FoeKind.Gunship];   // not a tender: it mends the pack and the stage would drag

/** The eight stages of a run. Stage 0 is always ELIMINATE (an easy start), the next five hold the other five objectives in a seeded order, stage 6 is
 *  one of ELIMINATE, SURVIVE or DEFEND again (harder), and stage 7 is the finale: ASSASSINATE a dreadnought. Hard mode: every tier one up. */
export function planSortie(seed: number, hard: boolean): Stage[] {
  const rest: Obj[] = [Obj.Survive, Obj.Assassinate, Obj.Retrieve, Obj.Defend, Obj.Escort];
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(hash4(seed, 900, i, 1) * (i + 1)); const t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
  // the flagship is not met before the third stage: a gunship with a hull and a half is a lesson, not a welcome
  const a = rest.indexOf(Obj.Assassinate);
  if (a === 0) { rest[0] = rest[1]; rest[1] = Obj.Assassinate; }
  const objs: Obj[] = [Obj.Eliminate, ...rest, ([Obj.Eliminate, Obj.Survive, Obj.Defend] as const)[Math.floor(hash4(seed, 901, 0, 2) * 3)], Obj.Assassinate];
  const out: Stage[] = [];
  for (let s = 0; s < STAGES; s++) {
    const obj = objs[s], bump = hard ? 1 : 0;
    const tier = Math.min(3, Math.floor(s / 2) + bump), packTier = Math.min(3, 1 + Math.floor(s / 3) + (hard && s >= 2 ? 1 : 0));
    const size = obj === Obj.Eliminate ? 2 + Math.floor(s / 2) : obj === Obj.Survive ? 50 + 5 * s : obj === Obj.Retrieve ? Math.min(POD_MAX, 3 + Math.floor(s / 2))
      : obj === Obj.Defend ? 34 + 3 * s : obj === Obj.Escort ? 5200 + 250 * s : 0;
    out.push({ index: s, obj, tier, packTier, size, finale: s === STAGES - 1,
      flagship: s === STAGES - 1 ? FoeKind.Dreadnought : FLAG_KINDS[Math.floor(hash4(seed, 902, s, 3) * FLAG_KINDS.length)] });
  }
  return out;
}

const pk = newPack();
/** The pack of `wave` in stage `stage` of `seed`: foeTable.ts's recipes at `tier`, the first epoch (from a stage's own run of them) that sends one, and
 *  no dreadnought unless `dread`. Fills `kinds` (up to PACK_MAX) and returns its length. Pure. */
export function packKinds(seed: number, stage: number, wave: number, tier: number, dread: boolean, kinds: Uint8Array): number {
  const base = stage * 64 + wave * 8;
  for (let e = 0; e < 40; e++) {
    if (!packAt(seed, 1, base + e, Math.max(1, tier), pk)) continue;
    if (pk.dread && !dread) continue;
    let n = 0;
    for (let i = 0; i < pk.n; i++) { const k = pk.kinds[i]; if (k === FoeKind.Dreadnought && !dread) continue; kinds[n++] = k; }
    if (n > 0) return n;
  }
  kinds[0] = FoeKind.Drone; kinds[1] = FoeKind.Drone; return 2;
}

// ------------------------------------------------------------------ the date's seed and a run's key
/** The seed of a calendar day, 'YYYY-MM-DD' (UTC, the same for everyone): 1..999999. The same date always gives the same seed. */
export function dailySeed(date: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < date.length; i++) { h ^= date.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  return 1 + ((h >>> 0) % 999_999);
}
/** Today's date as the daily seed's key (UTC). */
export const dateKey = (d: Date = new Date()): string => d.toISOString().slice(0, 10);
export const runKey = (seed: number, hard: boolean): string => `${seed}:${hard ? 'h' : 'n'}`;
export const dayKey = (date: string, hard: boolean): string => `d:${date}:${hard ? 'h' : 'n'}`;

// ------------------------------------------------------------------ score
export interface Line { label: string; value: number }
export interface Result {
  victory: boolean; stage: number; cleared: number; kills: number; shots: number; hits: number; accuracy: number; time: number; damage: number;
  bestCombo: number; objectives: number; failed: number; flawless: number; mult: number; hard: boolean;
  lines: Line[]; total: number;
}
/** The accuracy bonus per percent, the time bonus per second under par, the hull bonus per percent kept, a flawless stage, an objective, and a point of damage. */
export const PTS = Object.freeze({ acc: 15, time: 3, hull: 4, flawless: 300, objective: 500, objectiveStage: 150, damage: 1 });

export class SortieRun {
  readonly plan: Stage[];
  readonly hard: boolean; readonly seed: number;
  // ---- state
  /** 'brief': the breather before a stage (its banner); 'live'; 'withdraw': the stage is done, the raiders leave; 'won'; 'lost'. */
  phase: 'brief' | 'live' | 'withdraw' | 'won' | 'lost' = 'brief';
  time = 0; stage = 0; stageT = 0; phaseT: number = T.first;
  // ---- the score
  score = 0; kills = 0; bestCombo = 0; combo = 0; comboT = 0; damage = 0; objectives = 0; failed = 0; flawless = 0; stageDamage = 0;
  killPts = 0; objPts = 0; flawPts = 0;
  /** Every stage's outcome: 0 not yet, 1 done, 2 failed. */
  readonly outcome = new Uint8Array(STAGES);
  // ---- the objective in play
  /** Progress 0..1 and the words of the HUD's line (made once a second or on a change, not per frame). */
  progress = 0; line = ''; sub = ''; private skey = -1;
  waves = 0; waveCap = 0; private nextWave = 0; private stageWaves = 0;
  /** A wave on its way: seconds left (0: none), its pack's size, the bearing (a unit vector) and the point it comes to (system coordinates). */
  incoming = 0; incomingN = 0; readonly bearing: Vec3 = { x: 0, y: 0, z: 1 }; readonly at: Vec3 = { x: 0, y: 0, z: 0 };
  /** The flagship (a Foes id; -1 none) and its kind. */
  flag = -1;
  /** Retrieve: pods (system coordinates, 3 each), taken flags, how many taken; the ring or the beacon; the convoy's place, hull and the road. */
  readonly pods = new Float64Array(POD_MAX * 3); readonly podTaken = new Uint8Array(POD_MAX); podN = 0; podGot = 0;
  readonly beacon: Vec3 = { x: 0, y: 0, z: 0 }; beaconOn = false; inRing = false;
  readonly convoy: Vec3 = { x: 0, y: 0, z: 0 }; convoyOn = false; convoyHull = 0; convoyGo = false; private readonly road: Vec3 = { x: 0, y: 0, z: 1 }; private far = 0; private roadT = 0;
  /** Cues for the page's sound and banners: a counter each, rising. */
  nObjective = 0; nFail = 0; nWave = 0; nStage = 0; nKill = 0; nCombo = 0;
  result: Result | null = null;
  /** Stage banner: set when a stage's breather begins, shown for a few seconds. */
  banner = ''; bannerT = 0;
  private readonly kinds = new Uint8Array(PACK_MAX);
  private seen = 0; private shots0 = -1; private hits0 = 0; private shots = 0; private hits = 0;
  private lastHull = -1;
  /** Missile and shield drops the page makes: this run's kill counter for the drop rolls. */
  private dropN = 0;

  constructor(seed: number, hard: boolean) {
    this.seed = seed; this.hard = hard; this.plan = planSortie(seed, hard);
    this.beginBrief(T.first);
  }

  get cur(): Stage { return this.plan[Math.min(this.stage, STAGES - 1)]; }
  get over(): boolean { return this.phase === 'won' || this.phase === 'lost'; }
  /** 1 + 0.1 for each kill in the chain past the first, to COMBO_MAX. */
  get mult(): number { return Math.min(COMBO_MAX, 1 + COMBO_STEP * Math.max(0, this.combo - 1)); }
  get runMult(): number { return this.hard ? HARD_MULT : 1; }

  private beginBrief(s: number): void {
    this.phase = 'brief'; this.phaseT = s; this.progress = 0; this.incoming = 0;
    const st = this.cur;
    this.banner = `STAGE ${st.index + 1} OF ${STAGES}   ${st.finale ? 'FINALE: ' : ''}${OBJ_NAME[st.obj]}\n${st.finale ? 'THE DREADNOUGHT AND ITS ESCORT: BRING IT DOWN' : OBJ_LINE[st.obj]}`;
    this.bannerT = Math.min(s, 6) ;
    this.line = OBJ_NAME[st.obj]; this.sub = '';
  }

  /** One step of `dt` s. `p` the pilot (system coordinates) and `v` the velocity; `hull`, `shield` and their sums are read from `fx`. Returns nothing: the
   *  page reads the fields and the cues. */
  step(dt: number, fs: Foes, p: Readonly<Vec3>, v: Readonly<Vec3>, fx: Fx): void {
    if (this.over || dt <= 0) return;
    this.time += dt;
    this.takeKills(fs, fx);
    if (this.comboT > 0) { this.comboT -= dt; if (this.comboT <= 0) this.combo = 0; }
    if (this.bannerT > 0) this.bannerT -= dt;
    // damage taken (the page tells how much the hull and shield lost since last step)
    if (fx.lost > 0) { this.damage += fx.lost; this.stageDamage += fx.lost; fx.lost = 0; }
    if (this.phase === 'brief') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) this.beginStage(fs, p);
      return;
    }
    if (this.phase === 'withdraw') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) {
        fs.releaseHostiles(); this.flag = -1; this.beaconOn = false; this.convoyOn = false; this.podN = 0;
        if (this.stage >= STAGES - 1) { this.phase = 'won'; this.finish(true); return; }
        this.stage++; this.nStage++; this.beginBrief(T.breather); fx.restock(this.hard);
      }
      return;
    }
    this.stageT += dt;
    const st = this.cur;
    this.stepWaves(dt, fs, p, v, st);
    switch (st.obj) {
      case Obj.Eliminate: this.doEliminate(fs, st); break;
      case Obj.Survive: this.doSurvive(st); break;
      case Obj.Assassinate: this.doAssassinate(fs, st); break;
      case Obj.Retrieve: this.doRetrieve(p, st); break;
      case Obj.Defend: this.doDefend(dt, p, st); break;
      case Obj.Escort: this.doEscort(dt, fs, p, st); break;
    }
    if (this.phase === 'live' && this.stageT > T.cap) this.endStage(false);
  }

  // ---- stage start
  private beginStage(fs: Foes, p: Readonly<Vec3>): void {
    const st = this.cur;
    this.phase = 'live'; this.stageT = 0; this.stageDamage = 0; this.waves = 0; this.nextWave = 0; this.flag = -1; this.beaconOn = false; this.convoyOn = false; this.podN = 0; this.podGot = 0;
    this.progress = 0; this.inRing = false; this.far = 0; this.convoyGo = false; this.roadT = 0;
    fs.tier = st.tier; fs.hpMul = this.hard ? HARD_HP : 1;
    this.stageWaves = st.obj === Obj.Eliminate ? st.size : st.obj === Obj.Retrieve ? 2 : st.obj === Obj.Assassinate ? (st.finale ? 3 : 2) : 99;
    this.waveCap = this.stageWaves;
    const r = (k: number): number => hash4(this.seed, 100 + st.index, k, 7);
    switch (st.obj) {
      case Obj.Retrieve:
        this.podN = st.size;
        for (let i = 0; i < st.size; i++) {
          const a = (i + r(i) * 0.7) / st.size * 6.2832, el = (r(20 + i) - 0.5) * 0.9, d = 2200 + 1400 * r(40 + i);
          this.pods[i * 3] = p.x + Math.cos(a) * Math.cos(el) * d; this.pods[i * 3 + 1] = p.y + Math.sin(el) * d; this.pods[i * 3 + 2] = p.z + Math.sin(a) * Math.cos(el) * d;
          this.podTaken[i] = 0;
        }
        break;
      case Obj.Defend: {
        const a = r(1) * 6.2832, el = (r(2) - 0.5) * 0.5;
        this.beacon.x = p.x + Math.cos(a) * Math.cos(el) * BEACON_AT; this.beacon.y = p.y + Math.sin(el) * BEACON_AT; this.beacon.z = p.z + Math.sin(a) * Math.cos(el) * BEACON_AT;
        this.beaconOn = true;
        break;
      }
      case Obj.Escort: {
        const a = r(1) * 6.2832, el = (r(2) - 0.5) * 0.3, b = a + 1.2 + r(3), eb = (r(4) - 0.5) * 0.3;
        this.convoy.x = p.x + Math.cos(a) * Math.cos(el) * 1400; this.convoy.y = p.y + Math.sin(el) * 1400; this.convoy.z = p.z + Math.sin(a) * Math.cos(el) * 1400;
        this.road.x = Math.cos(b) * Math.cos(eb); this.road.y = Math.sin(eb); this.road.z = Math.sin(b) * Math.cos(eb);
        this.convoyOn = true; this.convoyHull = CONVOY_HULL; this.roadT = 0;
        break;
      }
      default: break;
    }
    this.progress = 0; this.skey = -1;
    this.nextWave = st.obj === Obj.Eliminate || st.obj === Obj.Retrieve || st.obj === Obj.Assassinate ? 0.5 : 1.5;
  }

  // ---- waves: telegraphed (the warning, its bearing and where it comes to), then deployed
  private stepWaves(dt: number, fs: Foes, p: Readonly<Vec3>, v: Readonly<Vec3>, st: Stage): void {
    if (this.incoming > 0) {
      this.incoming -= dt;
      if (this.incoming <= 0) { this.incoming = 0; this.deploy(fs, st); }
      return;
    }
    if (this.nextWave > 0) { this.nextWave -= dt; if (this.nextWave > 0) return; }
    if (this.waves >= this.stageWaves) return;
    let want = false;
    const live = fs.hostiles;
    switch (st.obj) {
      case Obj.Eliminate: want = this.waves === 0 || live <= 1; break;
      case Obj.Retrieve: want = this.waves === 0 || (this.waves === 1 && this.podGot * 2 >= this.podN && live <= 2); break;
      case Obj.Assassinate: want = this.waves === 0 || (this.flag >= 0 && live <= 2 && this.stageT > 15 * this.waves); break;
      default: want = live <= 6; break;   // survive, defend and escort: a pack on a timer while the room holds
    }
    if (!want) { this.nextWave = 0.5; return; }
    // telegraph: the pack's size and the bearing, ahead of the pilot's way as natural packs come
    const e = this.stage * 64 + this.waves;
    const vl = Math.hypot(v.x, v.y, v.z);
    let ax = vl > 1 ? v.x / vl : 0, ay = vl > 1 ? v.y / vl : 0, az = vl > 1 ? v.z / vl : 1;
    const a = (hash4(this.seed, 200, e, 1) - 0.5) * 2.6, b = (hash4(this.seed, 200, e, 2) - 0.5) * 0.9;
    const ca = Math.cos(a), sa = Math.sin(a), nx = ax * ca + az * sa, nz = -ax * sa + az * ca;
    ax = nx; az = nz; ay += b;
    const l = Math.hypot(ax, ay, az) || 1;
    this.bearing.x = ax / l; this.bearing.y = ay / l; this.bearing.z = az / l;
    const dist = 3000 + 1400 * hash4(this.seed, 200, e, 3);
    this.at.x = p.x + this.bearing.x * dist; this.at.y = p.y + this.bearing.y * dist; this.at.z = p.z + this.bearing.z * dist;
    this.incomingN = this.packFor(e, st);
    this.incoming = T.telegraph;
    this.nWave++;
  }

  /** Fills `kinds` for this wave of the stage and returns the size. The flagship stage's first wave leads with the flagship. */
  private packFor(e: number, st: Stage): number {
    const w = this.waves;
    let n = packKinds(this.seed, st.index, w, st.packTier, false, this.kinds);
    if (st.obj === Obj.Survive || st.obj === Obj.Defend || st.obj === Obj.Escort) n = Math.min(n, 3 + (st.index >> 1));
    if (st.obj === Obj.Assassinate && w === 0) {
      if (st.finale) { for (let i = Math.min(n, PACK_MAX - 1); i > 0; i--) this.kinds[i] = this.kinds[i - 1]; this.kinds[0] = FoeKind.Dreadnought; n = Math.min(PACK_MAX, n + 1); }
      else this.kinds[0] = st.flagship;
    }
    void e;
    return n;
  }

  private deploy(fs: Foes, st: Stage): void {
    const e = this.stage * 64 + this.waves;
    const first = fs.deploy(this.kinds, this.incomingN, this.at.x, this.at.y, this.at.z, e);
    if (first >= 0 && st.obj === Obj.Assassinate && this.waves === 0) {
      this.flag = fs.idOf(first);
      const i = first;
      fs.hp[i].hull *= st.finale ? 1 : FLAG_HP; fs.hp[i].shield *= st.finale ? 1 : FLAG_HP;
      if (!st.finale) fs.name[i] = `FLAGSHIP ${fs.name[i].split('-')[0]}`;
    }
    this.waves++;
    const gap = st.obj === Obj.Survive ? Math.max(9, 17 - st.index) : st.obj === Obj.Defend ? Math.max(10, 18 - st.index) : st.obj === Obj.Escort ? Math.max(10, 19 - st.index) : 3;
    this.nextWave = gap;
  }

  // ---- kills: score, combo, drops
  private takeKills(fs: Foes, fx: Fx): void {
    if (fs.kills - this.seen > 16) this.seen = fs.kills - 16;
    for (; this.seen < fs.kills; this.seen++) {
      const r = this.seen % 16;
      if (fs.killSide[r] !== 0) continue;
      const kind = fs.killKind[r], mine = fs.killMine[r] === 1;
      if (!mine && kind !== FoeKind.Dreadnought) continue;
      this.kills++; this.nKill++;
      this.combo++; this.comboT = T.comboWindow; if (this.combo > this.bestCombo) this.bestCombo = this.combo;
      if (this.combo >= 3) this.nCombo++;
      const pts = Math.round(KILL_SCORE[kind] * this.mult);
      this.killPts += pts; this.score += pts;
      // drops: a repair, a shield cell, missiles; fewer in hard mode
      this.dropN++;
      const roll = (k: number): number => hash4(this.seed, 300 + this.stage, this.dropN, k);
      const x = fs.killX[r], y = fs.killY[r], z = fs.killZ[r], k = this.hard ? 0.5 : 1;
      const big = kind === FoeKind.Dreadnought || kind === FoeKind.Tender || kind === FoeKind.Gunship;
      if (roll(1) < (fx.hullFrac < 0.6 ? 0.34 : 0.14) * k * (big ? 1.6 : 1)) fx.drop(PickKind.Repair, x, y, z, 12);
      if (roll(2) < (fx.shieldFrac < 0.5 ? 0.4 : 0.2) * k * (big ? 1.6 : 1)) fx.drop(PickKind.Ore, x, y + 25, z, 14);
      if (roll(3) < (fx.ammoFrac < 0.5 ? 0.3 : 0.12) * k * (big ? 1.6 : 1)) fx.drop(PickKind.Ammo, x, y - 25, z, 2);
    }
  }

  // ---- objectives
  private doEliminate(fs: Foes, st: Stage): void {
    const left = fs.hostiles + (this.incoming > 0 ? this.incomingN : 0) + Math.max(0, st.size - this.waves - (this.incoming > 0 ? 1 : 0)) * 3;
    this.progress = Math.min(1, this.waves / st.size * (this.waves >= st.size ? 1 - Math.min(1, fs.hostiles / 8) : 1) * 0.999);
    const k = (this.waves + (this.incoming > 0 ? 100 : 0)) * 100 + fs.hostiles;
    if (k !== this.skey) { this.skey = k; this.sub = `WAVE ${Math.min(this.waves + (this.incoming > 0 ? 1 : 0), st.size)} OF ${st.size}   ${fs.hostiles} HOSTILE${fs.hostiles === 1 ? '' : 'S'}`; }
    void left;
    if (this.waves >= st.size && this.incoming <= 0 && fs.hostiles === 0) this.endStage(true);
  }
  private doSurvive(st: Stage): void {
    this.progress = Math.min(1, this.stageT / st.size);
    const k = Math.max(0, Math.ceil(st.size - this.stageT));
    if (k !== this.skey) { this.skey = k; this.sub = `${k} S TO HOLD`; }
    if (this.stageT >= st.size) this.endStage(true);
  }
  private doAssassinate(fs: Foes, st: Stage): void {
    if (this.flag >= 0) {
      const i = fs.slotOf(this.flag);
      if (i < 0) { this.flag = -1; this.progress = 1; this.endStage(true); return; }
      const d = FOES[fs.kind[i]], h = fs.hp[i];
      this.progress = 1 - (h.hull + h.shield) / ((d.hull + d.shield) * (st.finale ? this.hpm() : FLAG_HP * this.hpm()));
      const k = Math.ceil(h.hull) * 8192 + Math.ceil(h.shield);
      if (k !== this.skey) { this.skey = k; this.sub = `${st.finale ? 'DREADNOUGHT' : 'FLAGSHIP'}  HULL ${Math.ceil(h.hull)}${h.shield > 0 ? `  SHIELD ${Math.ceil(h.shield)}` : ''}`; }
    } else if (this.skey !== -2) { this.skey = -2; this.sub = 'THE FLAGSHIP IS COMING'; }
  }
  private hpm(): number { return this.hard ? HARD_HP : 1; }
  private doRetrieve(p: Readonly<Vec3>, st: Stage): void {
    for (let i = 0; i < this.podN; i++) {
      if (this.podTaken[i]) continue;
      const dx = this.pods[i * 3] - p.x, dy = this.pods[i * 3 + 1] - p.y, dz = this.pods[i * 3 + 2] - p.z;
      if (dx * dx + dy * dy + dz * dz < POD_R * POD_R) { this.podTaken[i] = 1; this.podGot++; this.score += 75; this.objPts += 75; this.nObjective += 0; }
    }
    this.progress = this.podGot / Math.max(1, this.podN);
    if (this.skey !== this.podGot) { this.skey = this.podGot; this.sub = `PODS ${this.podGot} OF ${this.podN}`; }
    if (this.podGot >= this.podN) this.endStage(true);
    void st;
  }
  private doDefend(dt: number, p: Readonly<Vec3>, st: Stage): void {
    const dx = this.beacon.x - p.x, dy = this.beacon.y - p.y, dz = this.beacon.z - p.z;
    this.inRing = dx * dx + dy * dy + dz * dz < RING_R * RING_R;
    if (this.inRing) this.roadT += dt;
    this.progress = Math.min(1, this.roadT / st.size);
    const k = Math.round(this.progress * 100) * 2 + (this.inRing ? 1 : 0);
    if (k !== this.skey) { this.skey = k; this.sub = this.inRing ? `BEACON ${Math.round(this.progress * 100)}%` : 'GET INTO THE RING'; }
    if (this.roadT >= st.size) this.endStage(true);
  }
  private doEscort(dt: number, fs: Foes, p: Readonly<Vec3>, st: Stage): void {
    const c = this.convoy, dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z, d = Math.hypot(dx, dy, dz);
    this.convoyGo = d < CONVOY_NEAR;
    if (this.convoyGo) { const s = CONVOY_SPEED * dt; c.x += this.road.x * s; c.y += this.road.y * s; c.z += this.road.z * s; this.roadT += s; this.far = 0; }
    else if (d > CONVOY_LOST) this.far += dt; else this.far = 0;
    // raiders near it bite
    let biters = 0;
    for (let i = 0; i < FOE_CAP; i++) if (fs.live[i] && fs.side[i] === 0) { const s = fs.pos[i]; const ex = s.x - c.x, ey = s.y - c.y, ez = s.z - c.z; if (ex * ex + ey * ey + ez * ez < CONVOY_BITE_R * CONVOY_BITE_R) biters++; }
    this.convoyHull -= biters * CONVOY_BITE * dt;
    this.progress = Math.min(1, this.roadT / st.size);
    const k = (Math.round(this.progress * 100) * 1024 + Math.max(0, Math.ceil(this.convoyHull))) * 2 + (this.convoyGo ? 1 : 0);
    if (k !== this.skey) { this.skey = k; this.sub = `CONVOY ${Math.round(this.progress * 100)}%  HULL ${Math.max(0, Math.ceil(this.convoyHull))}${this.convoyGo ? '' : '  WAITING FOR YOU'}`; }
    if (this.convoyHull <= 0 || this.far > CONVOY_LOST_S) { this.convoyOn = false; this.endStage(false); return; }
    if (this.roadT >= st.size) this.endStage(true);
  }

  /** The stage is over: the bonus (or the failure), a flawless bonus, and the raiders withdraw before the next breather. */
  private endStage(done: boolean): void {
    const st = this.cur;
    if (done) {
      this.outcome[st.index] = 1; this.objectives++;
      const b = PTS.objective + PTS.objectiveStage * st.index; this.objPts += b; this.score += b;
      if (this.stageDamage <= 0) { this.flawless++; this.flawPts += PTS.flawless; this.score += PTS.flawless; }
      this.nObjective++;
      this.banner = `OBJECTIVE COMPLETE  +${b}${this.stageDamage <= 0 ? `\nFLAWLESS  +${PTS.flawless}` : ''}`;
    } else {
      this.outcome[st.index] = 2; this.failed++; this.nFail++;
      this.banner = 'OBJECTIVE FAILED';
    }
    this.bannerT = T.withdraw + 0.5; this.phase = 'withdraw'; this.phaseT = T.withdraw; this.incoming = 0;
    this.line = OBJ_NAME[st.obj]; this.sub = done ? 'COMPLETE' : 'FAILED';
  }

  /** The pilot died (or abandoned): the run ends with what it has. */
  fail(): void { if (this.over) return; this.phase = 'lost'; this.finish(false); }

  private finish(victory: boolean): void {
    const mk = (label: string, value: number): Line => ({ label, value });
    const acc = this.shots > 0 ? Math.min(1, this.hits / this.shots) : 0;
    const lines: Line[] = [mk('KILLS', this.killPts), mk('OBJECTIVES', this.objPts), mk('FLAWLESS STAGES', this.flawPts)];
    let base = this.killPts + this.objPts + this.flawPts;
    if (victory) {
      const tb = Math.max(0, Math.round((T.par - this.time) * PTS.time)), ab = Math.round(acc * 100 * PTS.acc);
      const hb = Math.round(this.lastHull * 100 * PTS.hull);
      lines.push(mk('TIME UNDER PAR', tb), mk('ACCURACY', ab), mk('HULL KEPT', hb));
      base += tb + ab + hb;
    }
    const pen = Math.round(this.damage * PTS.damage);
    lines.push(mk('DAMAGE TAKEN', -pen));
    base = Math.max(0, base - pen);
    const total = Math.round(base * this.runMult);
    if (this.hard) lines.push(mk(`HARD MODE x${HARD_MULT}`, total - base));
    this.score = total;
    this.result = { victory, stage: this.stage, cleared: this.objectives, kills: this.kills, shots: this.shots, hits: this.hits, accuracy: acc, time: this.time, damage: this.damage,
      bestCombo: this.bestCombo, objectives: this.objectives, failed: this.failed, flawless: this.flawless, mult: this.runMult, hard: this.hard, lines, total };
  }

  /** The gun's counters (cumulative for the flight) each frame: the run counts from the first it sees. `hullFrac` the hull kept, for the end bonus. */
  gun(shots: number, hits: number, hullFrac: number): void {
    if (this.shots0 < 0) { this.shots0 = shots; this.hits0 = hits; }
    this.shots = Math.max(0, shots - this.shots0); this.hits = Math.max(0, hits - this.hits0);
    this.lastHull = hullFrac;
  }

  /** The score as it would stand now, for the HUD (kills and objectives; the end's bonuses are added at the end). */
  get shown(): number { return this.over && this.result ? this.result.total : this.score; }
}

/** What the page gives the director each step and takes from it. `lost`: hull and shield lost since the last step (the director zeroes it).
 *  The three fractions are the pilot's hull, shield and missile magazine, 0..1 (they decide how kind the drops are). */
export interface Fx {
  lost: number; hullFrac: number; shieldFrac: number; ammoFrac: number;
  say(text: string): void;
  drop(kind: PickKind, x: number, y: number, z: number, value: number): void;
  /** A breather's gift (normal mode): a repair and missiles at the pilot. */
  restock(hard: boolean): void;
}
