/** Enemy flight and fire for the dogfight (D 4.2, 4.3; research R-C 3): a kinematic raider whose nose is its
 *  direction of travel, a state machine of attack, pass, extend, turn back, evade and break, an attack token pool,
 *  bank before every turn, a guard against collisions, separation, rock avoidance, a floor over the planet, and
 *  bursts that each follow their own charge, led along the player's current turn. Given the world's ground
 *  (gameGround.ts), the floor comes down with a low fight and the enemies stay over the land, the moon and a gas
 *  giant's crush depth, and out of the ring's rocks.
 *
 *  Deterministic (only w.rng), and nothing allocates in step or spawn. */
import { FLIGHT, WREN } from '../src/sim/ships';
import { DOG } from './dogConfig';
import { DEG, angleS, discDirS, intercept, noseOf, normS, qLookS, rightOf, turnTowardS, upOf } from './dogMath';
import { type AiWorld, EState, type Enemy, type EnemyAi, ROOM } from './dogTypes';
import { type Vec3, qRotate, v3 } from './math';
import { RAIDER } from './meshes';
import type { Ground } from './gameGround';
import type { Planet } from './planet';

/** The AI's own numbers (R-C 3 unless noted). Lengths in units, times in seconds, rates in rad/s. */
export const AI = Object.freeze({
  accel: 70, decel: 90,
  rCruise: 1.0, rAttack: 0.9, rTurnBack: 1.2, rEvade: 0.8, rBreak: 1.5, rSprint: 0.7,
  turnBackSpeed: 140, breakSpeed: 140,
  /** After a run, before the next. */
  attackCool: 2.5,
  /** Seconds nobody attacks (first pair), and each later pair's extra wait: 0 here; the live fight and the harness set DOG's (tier-scaled). */
  graceFirst: 0, graceWave: 0,
  /** Setup: a slot point setupLead seconds ahead of the player plus setupDist out, setupCone off his nose (flankCone
   *  when it is behind him). */
  setupLead: 1, setupDist: 650, setupCone: 25 * DEG, flankCone: 65 * DEG,
  inView: 35 * DEG, behind: 100 * DEG,
  /** An attack may start inside tokenRange when within tokenCone of the player's nose, or behind him inside tokenBehind. */
  tokenRange: 950, tokenCone: 40 * DEG, tokenBehind: 700,
  /** ... and not inside tokenMin, where the run would end at once (added: no Setup -> Pass in one step). */
  tokenMin: 250,
  /** Attack steers at P + vP * d / leadSpeed + the pass offset. */
  leadSpeed: 300,
  /** Through a burst, and while charging inside DOG.fireIn + burstSteerFrom, the nose follows the aim line instead
   *  (else the pass offset alone takes the player out of the gimbal by about 500), down to burstSteerIn: from there
   *  on the pass offset steers again (tuned against D 8.1 and the passive bot's bursts, see the T2 report). */
  burstSteerFrom: 150, burstSteerIn: 460,
  /** Attack -> Pass: closer than passNear, or opening inside passOpen after passMinT, or after attackMax. */
  passNear: 90, passOpen: 250, passMinT: 0.5, attackMax: 7,
  /** Pass -> Extend after passHold when beyond passClear and opening; Extend -> TurnBack after extendFor. */
  passHold: 0.5, passClear: 220, extendFor: 1.2,
  /** TurnBack steers at P + nose * turnBackAhead; done within turnBackDone. */
  turnBackAhead: 250, turnBackDone: 30 * DEG,
  /** "On its six": inside sixRange, within sixCone of the player's nose and the enemy flying within sixTail of
   *  straight away from him; for sixFor -> Evade. The timer drains sixDrain times as fast. */
  sixRange: 500, sixCone: 15 * DEG, sixTail: 40 * DEG, sixFor: 0.4, sixDrain: 2,
  /** Evade: a new heading jinkAngle off the current every jinkMin..jinkMax; Break after evadeFor or evadeHits. */
  jinkMin: 1.2, jinkMax: 1.8, jinkAngle: 25 * DEG, evadeFor: 5, evadeHits: 3,
  /** Break steers at P + nose * breakAhead until breakFor (entered at breakStart). */
  breakAhead: 200, breakFor: 1.5, breakStart: 0.4,
  /** Guard: a closest approach within guardAhead seconds nearer than DOG.guard pushes away (weight guardPush). */
  guardAhead: 1.5, guardPush: 2, guardRate: 1.5,
  /** Other enemies inside sep push apart. */
  sep: 80, sepRate: 0.8,
  /** Rocks met within rockAhead seconds closer than radius + rockClear push away. */
  rockAhead: 1.5, rockClear: 25, rockPush: 2, rockRate: 1.5,
  /** Closer than floor to the planet's surface: climb. */
  floor: 2000, floorPush: 2, floorRate: 1.5,
  /** With the ground known: the floor is floorUnder under the player when that is lower. Over the ground itself the
   *  enemies keep soft clear (as low as softLow with the player lower than soft), looking groundAhead seconds along
   *  their way (in a run no further than attackReach past the player), and are never let closer than hard. They arrive at least spawnClear over it. With the player lower than
   *  soft, the setup slots that would lie under him are mirrored up (else a valley fight loses about a third of its
   *  hits: the enemies grind along the ground to slots in it, see artifacts/m0/T2-report.md). */
  floorUnder: 150, soft: 120, softLow: 60, attackReach: 30, groundPush: 4, groundRate: 1.5, hard: 25, spawnClear: 200,
  /** Bank atan(speed * rate / 60) up to bankMax at rollRate; the turn rate scales by min(1, bank / wanted * bankLead).
   */
  bankMax: 70 * DEG, rollRate: 4, bankLead: 1.6,
  /** Respawns respawnOffMin..respawnOffMax off the player's nose, with respawnCool before attacking. */
  respawnOffMin: 60 * DEG, respawnOffMax: 110 * DEG, respawnCoolMin: 1, respawnCoolMax: 3,
  /** Sideways push (u/s^2) of the player's velocity beyond what flight.ts explains without strafe: he is strafing
   *  (the strafe thrust is 35; braking in a turn also shows). */
  strafeAccel: 15,
  /** Leading along the player's turn only above turnLeadMin rad/s, at most turnLeadMax rad of turn. */
  turnLeadMin: 0.05, turnLeadMax: 1.5,
});

/** The first places (D 4.3), by enemy index modulo 6 (7th and 8th: like the last two, turned): distance, angle off
 *  the player's nose, angle about it (0 right, 90 up), cooldown before attacking. */
const START: readonly (readonly [number, number, number, number])[] = [
  [DOG.startAhead, 6, 0, 0], [DOG.startAhead, 6, 180, 0],
  [DOG.startFlank, 80, 10, 0.5], [DOG.startFlank, 80, 170, 0.5],
  [DOG.startFar, 22, 90, 1], [DOG.startFar, 22, 270, 1],
  [DOG.startFar, 22, 45, 1.5], [DOG.startFar, 22, 225, 1.5],
];

export type AiTune = { -readonly [K in keyof typeof AI]: number };

/** createAi's EnemyAi, with what tests and tuning read. */
export interface DogAi extends EnemyAi {
  /** Per enemy: speed along the nose, time in the current state, the burst aim before error (x, y, z). */
  readonly speed: Float64Array; readonly stateTime: Float64Array; readonly aimLine: Float64Array;
  /** The player counts as manoeuvring this step (aim error DOG.errManoeuvre). */
  readonly manoeuvre: boolean;
  /** Bursts begun since reset. */
  readonly bursts: number;
  /** Puts enemy i into `state` now (tests). */
  enter(i: number, state: EState): void;
}

const N = ROOM.enemies;
// temporaries
const P0 = v3(), vP = v3(), nose = v3(), right = v3(), up = v3(), want = v3(), tA = v3(), tB = v3(), tC = v3();
const pU = v3(), dirW = v3(), shot = v3(), local = v3(), gUp = v3(), gWorst = v3(), gAway = v3(), gAt = v3();
/** The times ahead (seconds) at which the way is looked at for ground. */
const GROUND_AHEAD: readonly number[] = [0, 0.5, 1.2, 2.2];

/** The enemy AI. `planet` (optional) gives the floor; `tune` overrides AI numbers (tuning and tests); `ground`
 *  (optional) the world's solid things, which the enemies then keep clear of. */
export function createAi(planet: Planet | null = null, tune: Partial<AiTune> = {}, ground: Ground | null = null): DogAi {
  const A: AiTune = { ...AI, ...tune };
  const fwd: Vec3[] = Array.from({ length: N }, () => v3(0, 0, -1));
  const eUp: Vec3[] = Array.from({ length: N }, () => v3(0, 1, 0));
  const passOff: Vec3[] = Array.from({ length: N }, () => v3());
  const jinkDir: Vec3[] = Array.from({ length: N }, () => v3(0, 0, -1));
  const speed = new Float64Array(N), bank = new Float64Array(N), st = new Float64Array(N), cool = new Float64Array(N);
  const sixT = new Float64Array(N), offT = new Float64Array(N), tailT = new Float64Array(N), chargeT = new Float64Array(N);
  const burstLeft = new Int32Array(N), fireCd = new Float64Array(N), rest = new Float64Array(N), hits = new Int32Array(N);
  const lastHull = new Float64Array(N), jinkAt = new Float64Array(N), aimLine = new Float64Array(N * 3);
  // per step geometry
  const dist = new Float64Array(N), off = new Float64Array(N), seen = new Uint8Array(N);
  const lastVel = v3(), velTurn = v3();
  let haveVel = false, velRate = 0, manoeuvre = false, lastStart = -1e9, bursts = 0;
  /** The speed decide() chose. */
  let tgt = 0;
  /** The floor over the planet's radius, and the clearance wanted over the ground, for where the player is now. */
  let floorNow = A.floor, softNow = A.soft;
  /** The player's clearance over the ground (Infinity without it), and the way out from the ground there. */
  let pClear = Infinity;
  const pOut = v3();

  function floors(P: Vec3): void {
    if (!ground || !planet) { floorNow = A.floor; pClear = Infinity; return; }
    floorNow = Math.min(A.floor, altOf(P) - A.floorUnder);
    pClear = ground.clearance(P, pOut);
    softNow = Math.max(A.softLow, Math.min(A.soft, pClear));
  }
  /** enter() from outside: state + 1, applied at the next step. */
  const pending = new Int8Array(N);

  function enter(i: number, e: Enemy, s: EState): void { e.state = s; st[i] = 0; }
  function stopFire(i: number, e: Enemy): void { e.charge = 0; chargeT[i] = 0; burstLeft[i] = 0; fireCd[i] = 0; }

  /** The player's axes, velocity and position at the start of the step. */
  function sense(w: AiWorld, dt: number): void {
    const s = w.ship;
    P0.x = s.prevPos.x; P0.y = s.prevPos.y; P0.z = s.prevPos.z;
    vP.x = s.vel.x; vP.y = s.vel.y; vP.z = s.vel.z;
    noseOf(nose, s.q); rightOf(right, s.q); upOf(up, s.q);
    floors(P0);
    noseOf(tA, s.prevQ);
    const noseRate = angleS(tA, nose) / dt;
    let strafing = false;
    if (haveVel) {
      velRate = angleS(lastVel, vP) / dt;
      const sp0 = Math.sqrt(lastVel.x * lastVel.x + lastVel.y * lastVel.y + lastVel.z * lastVel.z);
      const sp1 = Math.sqrt(vP.x * vP.x + vP.y * vP.y + vP.z * vP.z);
      if (sp0 > 1 && sp1 > 1) {
        velTurn.x = vP.x / sp1 - lastVel.x / sp0; velTurn.y = vP.y / sp1 - lastVel.y / sp0; velTurn.z = vP.z / sp1 - lastVel.z / sp0;
        normS(velTurn, velTurn);
      } else { velRate = 0; velTurn.x = 0; velTurn.y = 0; velTurn.z = 0; }
      // strafing: the velocity across the nose differs from what flight.ts makes of the last one without it
      predictVel(tB, lastVel, nose, s.burn, dt);
      const rx = vP.x - tB.x, ry = vP.y - tB.y, rz = vP.z - tB.z, ra = rx * nose.x + ry * nose.y + rz * nose.z;
      const cx = rx - nose.x * ra, cy = ry - nose.y * ra, cz = rz - nose.z * ra;
      strafing = Math.sqrt(cx * cx + cy * cy + cz * cz) / dt > A.strafeAccel;
    } else velRate = 0;
    lastVel.x = vP.x; lastVel.y = vP.y; lastVel.z = vP.z; haveVel = true;
    manoeuvre = noseRate > DOG.manRate || strafing;
  }

  /** Into `shot`: the aim from the enemy's muzzle at the player, led along his current turn; false when none. */
  function aim(e: Enemy): boolean {
    local.x = RAIDER.nose[0]; local.y = RAIDER.nose[1]; local.z = RAIDER.nose[2];
    qRotate(tB, e.q, local);
    const mx = e.pos.x + tB.x, my = e.pos.y + tB.y, mz = e.pos.z + tB.z;
    const rx = P0.x - mx, ry = P0.y - my, rz = P0.z - mz;
    let t = intercept(rx, ry, rz, vP.x - e.vel.x, vP.y - e.vel.y, vP.z - e.vel.z, DOG.eBoltSpeed);
    if (!(t > 0) || t > DOG.eBoltLife) return false;
    if (velRate < A.turnLeadMin) {
      shot.x = rx + (vP.x - e.vel.x) * t; shot.y = ry + (vP.y - e.vel.y) * t; shot.z = rz + (vP.z - e.vel.z) * t;
    } else {
      // where he will be along a circle at his present speed and rate of turn
      const sp = Math.sqrt(vP.x * vP.x + vP.y * vP.y + vP.z * vP.z), om = velRate;
      for (let k = 0; k < 3; k++) {
        const a = Math.min(om * t, A.turnLeadMax), f = sp * Math.sin(a) / om, g = sp * (1 - Math.cos(a)) / om;
        shot.x = rx + vP.x / sp * f + velTurn.x * g - e.vel.x * t;
        shot.y = ry + vP.y / sp * f + velTurn.y * g - e.vel.y * t;
        shot.z = rz + vP.z / sp * f + velTurn.z * g - e.vel.z * t;
        t = Math.sqrt(shot.x * shot.x + shot.y * shot.y + shot.z * shot.z) / DOG.eBoltSpeed;
      }
    }
    normS(shot, shot);
    return true;
  }

  /** One bolt of a burst if the aim (with its error) is inside the gimbal and the player inside range. */
  function tryShoot(w: AiWorld, i: number, e: Enemy): boolean {
    if (dist[i] > DOG.fireIn || !aim(e)) return false;
    aimLine[i * 3] = shot.x; aimLine[i * 3 + 1] = shot.y; aimLine[i * 3 + 2] = shot.z;
    discDirS(dirW, shot, manoeuvre ? DOG.errManoeuvre : DOG.errSteady, w.rng);
    if (angleS(dirW, fwd[i]) > DOG.gimbal) return false;
    w.shoot(i, dirW);
    return true;
  }

  /** Charge, burst and rest; only in Attack while the player lives. */
  function fire(w: AiWorld, i: number, e: Enemy, dt: number): void {
    if (e.state !== EState.Attack || !w.playerAlive) { stopFire(i, e); return; }
    rest[i] -= dt;
    if (burstLeft[i] > 0) {
      fireCd[i] -= dt;
      if (fireCd[i] > 1e-9) return;
      if (!tryShoot(w, i, e)) { fireCd[i] = 0; return; }
      fireCd[i] += DOG.burstGap;
      if (--burstLeft[i] === 0) { stopFire(i, e); rest[i] = DOG.burstRest; }
      return;
    }
    if (rest[i] > 0) return;
    if (dist[i] < DOG.chargeFrom || chargeT[i] > 0) {
      chargeT[i] += dt;
      e.charge = Math.min(1, chargeT[i] / DOG.chargeTime + 1e-9);
    }
    if (e.charge >= 1 && dist[i] < DOG.fireIn && tryShoot(w, i, e)) {
      bursts++;
      burstLeft[i] = DOG.burst - 1; fireCd[i] = DOG.burstGap;
    }
  }

  /** The attack token: at most DOG.maxAttackers, starts DOG.attackGap apart; off-screen enemies first. */
  function tokens(w: AiWorld): void {
    if (!w.playerAlive || w.t - lastStart < DOG.attackGap - 1e-9) return;
    let attackers = 0;
    for (let i = 0; i < w.count; i++) if (w.enemies[i].state === EState.Attack) attackers++;
    if (attackers >= DOG.maxAttackers) return;
    let pick = -1, pickScore = -1;
    for (let i = 0; i < w.count; i++) {
      const e = w.enemies[i];
      if (e.state !== EState.Setup || cool[i] > 0) continue;
      const d = dist[i], o = off[i];
      if (!(d < A.tokenRange && d > A.tokenMin && (o < A.tokenCone || (o > A.behind && d < A.tokenBehind)))) continue;
      const score = offT[i] > 0 ? 10 + offT[i] : o < A.inView ? 1 : 0; // off screen first, longest first
      if (score > pickScore) { pickScore = score; pick = i; }
    }
    if (pick < 0) return;
    const e = w.enemies[pick];
    enter(pick, e, EState.Attack); tailT[pick] = 0; stopFire(pick, e); rest[pick] = 0;
    // the pass offset: across the line of approach, toward the enemy's slot side
    const phi = slotAngle(pick, w.count);
    tA.x = right.x * Math.cos(phi) + up.x * Math.sin(phi); tA.y = right.y * Math.cos(phi) + up.y * Math.sin(phi);
    tA.z = right.z * Math.cos(phi) + up.z * Math.sin(phi);
    tB.x = P0.x - e.pos.x; tB.y = P0.y - e.pos.y; tB.z = P0.z - e.pos.z; normS(tB, tB);
    const k = tA.x * tB.x + tA.y * tB.y + tA.z * tB.z, o = passOff[pick];
    o.x = tA.x - tB.x * k; o.y = tA.y - tB.y * k; o.z = tA.z - tB.z * k;
    normS(o, o); o.x *= DOG.passOffset; o.y *= DOG.passOffset; o.z *= DOG.passOffset;
    lastStart = w.t;
  }

  /** want += unit(v) * k (v any length; nothing if zero). */
  function push(vx: number, vy: number, vz: number, k: number): void {
    const l = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (!(l > 1e-9)) return;
    want.x += vx / l * k; want.y += vy / l * k; want.z += vz / l * k;
  }
  function toward(i: number, e: Enemy, x: number, y: number, z: number): void {
    want.x = x - e.pos.x; want.y = y - e.pos.y; want.z = z - e.pos.z; normS(want, want);
    if (!(want.x * want.x + want.y * want.y + want.z * want.z > 0)) { want.x = fwd[i].x; want.y = fwd[i].y; want.z = fwd[i].z; }
  }

  /** State changes, then where to steer and how fast. Returns the turn rate (0: hold heading). */
  function decide(w: AiWorld, i: number, e: Enemy, dt: number): number {
    const d = dist[i], o = off[i], behind = o > A.behind, f = fwd[i];
    const rx = e.pos.x - P0.x, ry = e.pos.y - P0.y, rz = e.pos.z - P0.z;
    const opening = rx * (f.x * speed[i] - vP.x) + ry * (f.y * speed[i] - vP.y) + rz * (f.z * speed[i] - vP.z) > 0;
    const away = d > 0 ? (rx * f.x + ry * f.y + rz * f.z) / d : 0;
    const onSix = d < A.sixRange && o < A.sixCone && away > Math.cos(A.sixTail);
    sixT[i] = onSix ? sixT[i] + dt : Math.max(0, sixT[i] - dt * A.sixDrain);
    const s0 = e.state;
    if ((s0 === EState.Setup || s0 === EState.Pass || s0 === EState.Extend || s0 === EState.TurnBack) && sixT[i] > A.sixFor) {
      enter(i, e, EState.Evade); hits[i] = 0; jinkAt[i] = 0;
    }
    if (d > DOG.leash && e.state !== EState.Setup && e.state !== EState.Attack) enter(i, e, EState.Setup);

    want.x = f.x; want.y = f.y; want.z = f.z;
    let rate: number = A.rCruise, target: number = DOG.cruise;
    switch (e.state) {
      case EState.Setup: {
        const phi = slotAngle(i, w.count), half = behind ? A.flankCone : A.setupCone;
        const c = Math.cos(half) * A.setupDist, s = Math.sin(half) * A.setupDist, cp = Math.cos(phi) * s, sp = Math.sin(phi) * s;
        let ox = nose.x * c + right.x * cp + up.x * sp, oy = nose.y * c + right.y * cp + up.y * sp, oz = nose.z * c + right.z * cp + up.z * sp;
        // a player low over the ground: the slots under him are in it, so they are mirrored up out of it
        const under = ox * pOut.x + oy * pOut.y + oz * pOut.z;
        if (pClear < A.soft && under < 0) { ox -= 2 * under * pOut.x; oy -= 2 * under * pOut.y; oz -= 2 * under * pOut.z; }
        toward(i, e, P0.x + vP.x * A.setupLead + ox, P0.y + vP.y * A.setupLead + oy, P0.z + vP.z * A.setupLead + oz);
        if (seen[i] && d < DOG.leash) { target = DOG.cruise; rate = A.rCruise; } else { target = DOG.sprint; rate = A.rSprint; }
        break;
      }
      case EState.Attack: {
        const k = d / A.leadSpeed, po = passOff[i];
        // through a burst (and when ready to start one) the nose follows the aim line, else the pass point
        if (d > A.burstSteerIn && (burstLeft[i] > 0 || (e.charge > 0 && d < DOG.fireIn + A.burstSteerFrom)) && aim(e)) {
          want.x = shot.x; want.y = shot.y; want.z = shot.z;
        } else toward(i, e, P0.x + vP.x * k + po.x, P0.y + vP.y * k + po.y, P0.z + vP.z * k + po.z);
        target = behind ? DOG.sprint : DOG.attack; rate = A.rAttack;
        if (behind) tailT[i] += dt;
        if (d < A.passNear || (opening && d < A.passOpen && st[i] > A.passMinT) || st[i] > A.attackMax || tailT[i] > DOG.tailMax) {
          enter(i, e, EState.Pass); cool[i] = A.attackCool; stopFire(i, e);
        }
        break;
      }
      case EState.Pass:
        target = behind ? DOG.sprint : Math.max(DOG.attack, speed[i]); rate = 0;
        if (st[i] > A.passHold && d > A.passClear && opening) enter(i, e, EState.Extend);
        break;
      case EState.Extend:
        target = behind ? DOG.sprint : DOG.cruise; rate = 0;
        if (st[i] > A.extendFor) enter(i, e, EState.TurnBack);
        break;
      case EState.TurnBack:
        toward(i, e, P0.x + nose.x * A.turnBackAhead, P0.y + nose.y * A.turnBackAhead, P0.z + nose.z * A.turnBackAhead);
        target = A.turnBackSpeed; rate = A.rTurnBack;
        if (angleS(f, want) < A.turnBackDone) enter(i, e, EState.Setup);
        break;
      case EState.Evade: {
        if (st[i] >= jinkAt[i]) {
          jinkAt[i] = st[i] + w.rng.range(A.jinkMin, A.jinkMax);
          // a heading jinkAngle off the current one, about a random axis across it
          discDirS(tA, f, 1.2, w.rng);
          tB.x = f.y * tA.z - f.z * tA.y; tB.y = f.z * tA.x - f.x * tA.z; tB.z = f.x * tA.y - f.y * tA.x;
          normS(tB, tB);
          tC.x = tB.y * f.z - tB.z * f.y; tC.y = tB.z * f.x - tB.x * f.z; tC.z = tB.x * f.y - tB.y * f.x; // across f
          const c = Math.cos(A.jinkAngle), s = Math.sin(A.jinkAngle), j = jinkDir[i];
          j.x = f.x * c + tC.x * s; j.y = f.y * c + tC.y * s; j.z = f.z * c + tC.z * s; normS(j, j);
        }
        want.x = jinkDir[i].x; want.y = jinkDir[i].y; want.z = jinkDir[i].z;
        target = evadeSpeed(Math.sqrt(vP.x * vP.x + vP.y * vP.y + vP.z * vP.z), d); rate = A.rEvade;
        if (st[i] > A.evadeFor || hits[i] >= A.evadeHits) { enter(i, e, EState.Break); st[i] = A.breakStart; }
        break;
      }
      case EState.Break:
        toward(i, e, P0.x + nose.x * A.breakAhead, P0.y + nose.y * A.breakAhead, P0.z + nose.z * A.breakAhead);
        target = A.breakSpeed; rate = A.rBreak;
        if (st[i] > A.breakFor) enter(i, e, EState.Extend);
        break;
      default: break;
    }
    tgt = target;
    return rate;
  }


  /** Guard, separation, rocks and floor, then bank, turn and move. */
  function fly(w: AiWorld, i: number, e: Enemy, rate: number, dt: number): void {
    const f = fwd[i], sp = speed[i];
    let changed = false;
    // closest approach to the player
    const rx = e.pos.x - P0.x, ry = e.pos.y - P0.y, rz = e.pos.z - P0.z;
    const wx = f.x * sp - vP.x, wy = f.y * sp - vP.y, wz = f.z * sp - vP.z, w2 = wx * wx + wy * wy + wz * wz;
    if (w2 > 1e-6) {
      const tc = -(rx * wx + ry * wy + rz * wz) / w2;
      if (tc > 0 && tc < A.guardAhead) {
        const mx = rx + wx * tc, my = ry + wy * tc, mz = rz + wz * tc, md = Math.sqrt(mx * mx + my * my + mz * mz);
        if (md < DOG.guard) {
          if (md > 1e-6) push(mx, my, mz, A.guardPush); else push(up.x, up.y, up.z, A.guardPush);
          rate = Math.max(rate, A.guardRate); changed = true;
        }
      }
    }
    // the others
    for (let j = 0; j < w.count; j++) {
      const o = w.enemies[j];
      if (j === i || o.state === EState.Dead) continue;
      const ax = e.pos.x - o.pos.x, ay = e.pos.y - o.pos.y, az = e.pos.z - o.pos.z, s = Math.sqrt(ax * ax + ay * ay + az * az);
      if (s < A.sep && s > 1e-6) { push(ax, ay, az, (A.sep - s) / A.sep); rate = Math.max(rate, A.sepRate); changed = true; }
    }
    // rocks ahead
    const rk = w.rocks;
    for (let k = 0; k < rk.count; k++) {
      const ax = e.pos.x - rk.pos[k * 3], ay = e.pos.y - rk.pos[k * 3 + 1], az = e.pos.z - rk.pos[k * 3 + 2];
      const tca = -(ax * f.x + ay * f.y + az * f.z) / Math.max(1, sp);
      if (!(tca > 0 && tca < A.rockAhead)) continue;
      const mx = ax + f.x * sp * tca, my = ay + f.y * sp * tca, mz = az + f.z * sp * tca;
      if (Math.sqrt(mx * mx + my * my + mz * mz) < rk.r[k] + A.rockClear) {
        push(mx, my, mz, A.rockPush); rate = Math.max(rate, A.rockRate); changed = true;
      }
    }
    // the floor
    if (planet) {
      const cx = e.pos.x - planet.center.x, cy = e.pos.y - planet.center.y, cz = e.pos.z - planet.center.z;
      const r = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (r - planet.radius < floorNow) { push(cx, cy, cz, A.floorPush); rate = Math.max(rate, A.floorRate); changed = true; }
    }
    if (ground) {
      // the ground along the way, as flown now
      // in a run, only as far as just past the player (the ground beyond him is no reason to pull up); in every other
      // state the whole way
      let worst = Infinity;
      const reach = e.state === EState.Attack ? dist[i] + A.attackReach : Infinity;
      for (let k = 0; k < GROUND_AHEAD.length; k++) {
        const d = Math.min(reach, sp * GROUND_AHEAD[k]);
        gAt.x = e.pos.x + f.x * d; gAt.y = e.pos.y + f.y * d; gAt.z = e.pos.z + f.z * d;
        const c = ground.clearance(gAt, gUp);
        if (c < worst) { worst = c; gWorst.x = gUp.x; gWorst.y = gUp.y; gWorst.z = gUp.z; }
      }
      if (worst < softNow) {
        push(gWorst.x, gWorst.y, gWorst.z, A.groundPush * Math.min(2, 1 - worst / softNow + 0.5));
        rate = Math.max(rate, A.groundRate); changed = true;
      }
      if (ground.rockAhead(e.pos, e.vel, A.rockAhead, gAway)) {
        push(gAway.x, gAway.y, gAway.z, A.rockPush); rate = Math.max(rate, A.rockRate); changed = true;
      }
    }
    if (changed) normS(want, want);

    // bank toward the turn, then turn as far as the bank allows
    const th = angleS(f, want);
    const need = rate > 0 ? Math.min(rate, th / dt) : 0;
    const sideX = f.y * eUp[i].z - f.z * eUp[i].y, sideY = f.z * eUp[i].x - f.x * eUp[i].z, sideZ = f.x * eUp[i].y - f.y * eUp[i].x; // right
    const along = want.x * f.x + want.y * f.y + want.z * f.z;
    const px = want.x - f.x * along, py = want.y - f.y * along, pz = want.z - f.z * along, pl = Math.sqrt(px * px + py * py + pz * pz);
    const lateral = pl > 1e-9 ? (px * sideX + py * sideY + pz * sideZ) / pl : 0;
    const bankWant = Math.min(A.bankMax, Math.atan(sp * need / 60)) * lateral;
    const most = A.rollRate * dt, db = bankWant - bank[i];
    bank[i] += db > most ? most : db < -most ? -most : db;
    const k = Math.abs(bankWant) > 1e-3 ? Math.max(0, Math.min(1, bank[i] / bankWant * A.bankLead)) : 1;
    if (rate > 0) turnTowardS(f, f, want, rate * k * dt);
    // keep the reference up square to the nose
    const u = eUp[i], ud = u.x * f.x + u.y * f.y + u.z * f.z;
    u.x -= f.x * ud; u.y -= f.y * ud; u.z -= f.z * ud;
    if (!(u.x * u.x + u.y * u.y + u.z * u.z > 1e-12)) { u.x = up.x; u.y = up.y; u.z = up.z; const k2 = u.x * f.x + u.y * f.y + u.z * f.z; u.x -= f.x * k2; u.y -= f.y * k2; u.z -= f.z * k2; }
    normS(u, u);

    const ds = tgt - sp, acc = A.accel * dt, dec = A.decel * dt;
    speed[i] = sp + (ds > acc ? acc : ds < -dec ? -dec : ds);
    e.vel.x = f.x * speed[i]; e.vel.y = f.y * speed[i]; e.vel.z = f.z * speed[i];
    e.pos.x += e.vel.x * dt; e.pos.y += e.vel.y * dt; e.pos.z += e.vel.z * dt;
    if (ground) keepOver(i, e);
    pose(i, e);
  }

  /** The last word: whatever the steering did, an enemy ends no closer to the ground than A.hard (its way then
   *  bent along it) and not inside a ring rock. */
  function keepOver(i: number, e: Enemy): void {
    const c = ground!.clearance(e.pos, gUp);
    if (c < A.hard) {
      const lift = A.hard - c, f = fwd[i];
      e.pos.x += gUp.x * lift; e.pos.y += gUp.y * lift; e.pos.z += gUp.z * lift;
      const into = f.x * gUp.x + f.y * gUp.y + f.z * gUp.z;
      if (into < 0) {
        f.x -= gUp.x * into; f.y -= gUp.y * into; f.z -= gUp.z * into;
        if (f.x * f.x + f.y * f.y + f.z * f.z < 1e-6) { f.x = gUp.x; f.y = gUp.y; f.z = gUp.z; }
        normS(f, f);
        // the reference up square to the new nose
        const u = eUp[i], ud = u.x * f.x + u.y * f.y + u.z * f.z;
        u.x -= f.x * ud; u.y -= f.y * ud; u.z -= f.z * ud;
        if (!(u.x * u.x + u.y * u.y + u.z * u.z > 1e-6)) { u.x = gUp.x - f.x; u.y = gUp.y - f.y; u.z = gUp.z - f.z; }
        normS(u, u);
        e.vel.x = f.x * speed[i]; e.vel.y = f.y * speed[i]; e.vel.z = f.z * speed[i];
      }
    }
    ground!.eject(e.pos);
  }

  /** Lifts an arriving enemy to A.spawnClear over the ground, and then on up until it is not near the player. */
  function lift(e: Enemy, P: Vec3): void {
    const c = ground!.clearance(e.pos, gUp);
    if (c < A.spawnClear) {
      let up = A.spawnClear - c;
      for (let k = 0; k < 8; k++) {
        e.pos.x += gUp.x * up; e.pos.y += gUp.y * up; e.pos.z += gUp.z * up;
        const x = e.pos.x - P.x, y = e.pos.y - P.y, z = e.pos.z - P.z;
        if (x * x + y * y + z * z >= DOG.respawnNever * DOG.respawnNever) break;
        up = DOG.respawnNever / 2;
      }
    }
    ground!.eject(e.pos);
  }

  /** e.q from the nose and the banked up. */
  function pose(i: number, e: Enemy): void {
    const f = fwd[i], u = eUp[i], c = Math.cos(bank[i]), s = Math.sin(bank[i]);
    const rx = f.y * u.z - f.z * u.y, ry = f.z * u.x - f.x * u.z, rz = f.x * u.y - f.y * u.x;
    pU.x = u.x * c + rx * s; pU.y = u.y * c + ry * s; pU.z = u.z * c + rz * s;
    qLookS(e.q, f, pU);
  }

  const ai: DogAi = {
    speed, stateTime: st, aimLine,
    get manoeuvre() { return manoeuvre; },
    get bursts() { return bursts; },
    enter(i: number, s: EState) { pending[i] = s + 1; },

    reset() {
      haveVel = false; velRate = 0; manoeuvre = false; lastStart = -1e9; bursts = 0;
      pending.fill(0);
    },

    spawn(w: AiWorld, i: number, first: boolean) {
      const e = w.enemies[i], s = w.ship;
      noseOf(nose, s.q); rightOf(right, s.q); upOf(up, s.q);
      let d: number, o: number, phi: number;
      if (first) {
        const p = START[i % START.length];
        d = p[0]; o = p[1] * DEG; phi = p[2] * DEG; cool[i] = p[3] + A.graceFirst + A.graceWave * (i >> 1);
      } else {
        d = w.rng.range(DOG.respawnMin, DOG.respawnMax); o = w.rng.range(A.respawnOffMin, A.respawnOffMax);
        phi = slotAngle(i, w.count) + w.rng.range(-0.4, 0.4); cool[i] = w.rng.range(A.respawnCoolMin, A.respawnCoolMax);
      }
      floors(s.pos);
      for (let tries = 0; tries < 2; tries++) {
        place(e, s.pos, d, o, phi);
        if ((!planet || altOf(e.pos) > floorNow) && (!ground || ground.clearance(e.pos, gUp) > A.spawnClear)) break;
        phi += Math.PI; // the other side, away from the planet
      }
      if (ground) lift(e, s.pos);
      e.prevPos.x = e.pos.x; e.prevPos.y = e.pos.y; e.prevPos.z = e.pos.z;
      const f = fwd[i];
      f.x = s.pos.x - e.pos.x; f.y = s.pos.y - e.pos.y; f.z = s.pos.z - e.pos.z; normS(f, f);
      const u = eUp[i], k = up.x * f.x + up.y * f.y + up.z * f.z;
      u.x = up.x - f.x * k; u.y = up.y - f.y * k; u.z = up.z - f.z * k;
      if (!(u.x * u.x + u.y * u.y + u.z * u.z > 1e-6)) { u.x = right.x; u.y = right.y; u.z = right.z; }
      normS(u, u);
      speed[i] = DOG.cruise; bank[i] = 0;
      e.vel.x = f.x * DOG.cruise; e.vel.y = f.y * DOG.cruise; e.vel.z = f.z * DOG.cruise;
      pose(i, e);
      e.prevQ.x = e.q.x; e.prevQ.y = e.q.y; e.prevQ.z = e.q.z; e.prevQ.w = e.q.w;
      e.state = EState.Setup; e.charge = 0;
      st[i] = 0; sixT[i] = 0; offT[i] = 0; tailT[i] = 0; chargeT[i] = 0; burstLeft[i] = 0; fireCd[i] = 0; rest[i] = 0;
      hits[i] = 0; lastHull[i] = DOG.enemyHull; jinkAt[i] = 0; pending[i] = 0;
    },

    step(w: AiWorld, dt: number) {
      if (!(dt > 0)) return;
      sense(w, dt);
      // geometry and timers
      for (let i = 0; i < w.count; i++) {
        const e = w.enemies[i];
        if (e.state === EState.Dead) continue;
        if (pending[i]) { enter(i, e, pending[i] - 1); pending[i] = 0; if (e.state !== EState.Attack) stopFire(i, e); }
        if (e.hull < lastHull[i]) hits[i]++;
        lastHull[i] = e.hull;
        st[i] += dt; cool[i] -= dt;
        tA.x = e.pos.x - P0.x; tA.y = e.pos.y - P0.y; tA.z = e.pos.z - P0.z;
        dist[i] = Math.sqrt(tA.x * tA.x + tA.y * tA.y + tA.z * tA.z);
        off[i] = angleS(nose, tA);
        seen[i] = w.onScreen(e.pos) ? 1 : 0;
        offT[i] = !seen[i] && e.state !== EState.Attack ? offT[i] + dt : 0;
      }
      tokens(w);
      for (let i = 0; i < w.count; i++) {
        const e = w.enemies[i];
        if (e.state === EState.Dead) continue;
        const rate = decide(w, i, e, dt);
        fire(w, i, e, dt);
        fly(w, i, e, rate, dt);
      }
    },
  };

  function place(e: Enemy, P: Vec3, d: number, o: number, phi: number): void {
    const c = Math.cos(o), s = Math.sin(o), cp = Math.cos(phi) * s, sp = Math.sin(phi) * s;
    e.pos.x = P.x + (nose.x * c + right.x * cp + up.x * sp) * d;
    e.pos.y = P.y + (nose.y * c + right.y * cp + up.y * sp) * d;
    e.pos.z = P.z + (nose.z * c + right.z * cp + up.z * sp) * d;
  }
  function altOf(p: Vec3): number {
    if (!planet) return Infinity;
    const x = p.x - planet.center.x, y = p.y - planet.center.y, z = p.z - planet.center.z;
    return Math.sqrt(x * x + y * y + z * z) - planet.radius;
  }
  return ai;
}

/** Into `o`: the velocity flight.ts (accelerate) makes from `v` in one step with the nose `fwd` (after the turn), the
 *  engine as `burn` says (0 off, 1 on, 2 boost), and no strafe, brake, gravity or bounce. */
export function predictVel(o: Vec3, v: Vec3, fwd: Vec3, burn: number, dt: number): Vec3 {
  let x = v.x, y = v.y, z = v.z;
  if (burn > 0) {
    const a = WREN.thrustFwd / WREN.mass * (burn > 1 ? WREN.boostMult : 1) * dt;
    x += fwd.x * a; y += fwd.y * a; z += fwd.z * a;
  }
  const along = x * fwd.x + y * fwd.y + z * fwd.z, sx = x - fwd.x * along, sy = y - fwd.y * along, sz = z - fwd.z * along;
  const keep = Math.exp(-(burn > 0 ? WREN.grip : WREN.grip * FLIGHT.GRIP_COAST_K) * dt);
  const f = along + Math.sqrt(sx * sx + sy * sy + sz * sz) * (1 - keep) * FLIGHT.GRIP_FWD;
  x = fwd.x * f + sx * keep; y = fwd.y * f + sy * keep; z = fwd.z * f + sz * keep;
  let k = Math.exp(-FLIGHT.DRAG * dt) * (burn > 0 ? 1 : Math.exp(-WREN.assist * dt));
  x *= k; y *= k; z *= k;
  const sp = Math.sqrt(x * x + y * y + z * z), top = burn > 1 ? WREN.maxSpeed * FLIGHT.BOOST_TOP_K : WREN.maxSpeed;
  k = sp > top ? 1 - Math.min(1, FLIGHT.SPEED_CAP_K * dt) * (1 - top / sp) : 1;
  o.x = x * k; o.y = y * k; o.z = z * k;
  return o;
}

/** Evading (D 4.2): player speed minus DOG.evadeBelow, clamped to evadeMin..evadeMax; inside DOG.holdAt faster by
 *  DOG.holdGain a unit under it, at most DOG.sprint. */
export function evadeSpeed(playerSpeed: number, d: number): number {
  let s = Math.max(DOG.evadeMin, Math.min(DOG.evadeMax, playerSpeed - DOG.evadeBelow));
  if (d < DOG.holdAt) s = Math.min(DOG.sprint, s + DOG.holdGain * (DOG.holdAt - d));
  return s;
}

/** Enemy i's slot: its angle about the player's nose (0 right, pi/2 up), spread evenly from 45 deg. */
function slotAngle(i: number, count: number): number { return (45 + 360 * i / Math.max(1, count)) * DEG; }
