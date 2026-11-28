/** Bots that fly the player's ship for headless checks (D 8): each reads only a DogView, writes an Input and says
 *  whether the trigger is held. Also a scripted EnemyAi for tests: enemies on straight lines. Nothing allocates per
 *  step once a bot is made. */
import { Rng } from '../../src/core/util';
import { WREN } from '../../src/sim/ships';
import { DOG } from './dogConfig';
import { DEG, lenS, noseOf, normS, qLookS, rightOf, upOf } from './dogMath';
import { type AiWorld, type DogView, EState, type EnemyAi, ROOM } from './dogTypes';
import type { Input } from './flight';
import { type Vec3, v3 } from './math';

export interface Bot {
  readonly name: string;
  /** Writes every field of `input` for the next step; returns the trigger. */
  act(v: DogView, input: Input): boolean;
}

/** A fresh input: full thrust, centred stick. */
export function blankInput(): Input {
  return { mx: 0, my: 0, thrust: true, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false };
}
function straight(i: Input, mx: number, my: number): void {
  i.mx = mx; i.my = my; i.thrust = true; i.brake = false; i.roll = 0; i.strafeX = 0; i.strafeY = 0; i.boost = false; i.cruise = false;
}

/** Flies straight on, never fires. */
export const passive = (): Bot => ({ name: 'passive', act(_v, i) { straight(i, 0, 0); return false; } });
/** Turns right at a steady 0.45 of full rate. */
export const circle = (): Bot => ({ name: 'circle', act(_v, i) { straight(i, 0.45, 0); return false; } });
/** Turns right and left alternately, a second each. */
export const jink = (): Bot => ({ name: 'jink', act(v, i) { straight(i, Math.floor(v.time) % 2 === 0 ? 0.6 : -0.6, 0); return false; } });
/** Weaves in both axes. */
export const weave = (): Bot => ({
  name: 'weave', act(v, i) { straight(i, 0.6 * Math.sin(v.time * 3.9), 0.45 * Math.sin(v.time * 2.7 + 1)); return false; },
});

export interface HunterOpts {
  /** Reaction delay (s), wandering aim error (radians, correlated over DOG.humanCorr), steering gain. */
  delay: number; noise: number; gain: number;
  /** Fires when the aim error is inside this (radians); 0: inside max(1.2 deg, 9 / range). */
  fireCone: number;
  /** Fires only inside this range. */
  fireRange: number;
  /** What it steers the nose at: the lead point (the target's middle when there is none), or the target's middle. */
  aimAt: 'lead' | 'middle';
  seed: number;
}

const HIST = 64; // steps of delay kept: more than a second

/** Steers the nose at the target (lead point or middle) seen `delay` ago, plus a wandering error; boosts when far. */
export function hunter(name: string, o: HunterOpts): Bot {
  const hx = new Float64Array(HIST), hy = new Float64Array(HIST), hz = new Float64Array(HIST), hr = new Float64Array(HIST);
  const lag = Math.min(HIST - 1, Math.round(o.delay * 60));
  const rng = new Rng(o.seed * 7 + 3);
  const nose = v3(), right = v3(), up = v3(), d = v3();
  let n = 0, ex = 0, ey = 0;
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  return {
    name,
    act(v, i) {
      noseOf(nose, v.shipQ); rightOf(right, v.shipQ); upOf(up, v.shipQ);
      // what it sees now
      const t = v.aim.target, k = n % HIST;
      if (t >= 0) {
        const e = v.enemies[t], p = o.aimAt === 'lead' && v.aim.hasLead ? v.aim.lead : e.pos;
        d.x = p.x - v.shipPos.x; d.y = p.y - v.shipPos.y; d.z = p.z - v.shipPos.z;
        hr[k] = lenS(d); normS(d, d);
      } else { d.x = nose.x; d.y = nose.y; d.z = nose.z; hr[k] = Infinity; }
      hx[k] = d.x; hy[k] = d.y; hz[k] = d.z;
      // what it acts on
      const j = (n - Math.min(lag, n)) % HIST;
      n++;
      d.x = hx[j]; d.y = hy[j]; d.z = hz[j];
      const range = hr[j];
      if (o.noise > 0) {
        const a = Math.exp(-1 / 60 / DOG.humanCorr), b = o.noise * Math.sqrt(1 - a * a);
        ex = ex * a + b * gauss(); ey = ey * a + b * gauss();
        const tx = Math.tan(ex), ty = Math.tan(ey);
        d.x += right.x * tx + up.x * ty; d.y += right.y * tx + up.y * ty; d.z += right.z * tx + up.z * ty;
        normS(d, d);
      }
      const fwd = d.x * nose.x + d.y * nose.y + d.z * nose.z;
      const errX = Math.atan2(d.x * right.x + d.y * right.y + d.z * right.z, fwd);
      const errY = Math.atan2(d.x * up.x + d.y * up.y + d.z * up.z, fwd);
      const err = Math.sqrt(errX * errX + errY * errY);
      let mx = o.gain * errX / WREN.turnRate, my = o.gain * errY / WREN.turnRate;
      const l = Math.sqrt(mx * mx + my * my);
      if (l > 1) { mx /= l; my /= l; }
      straight(i, mx, my);
      if (!(range < Infinity)) return false;
      i.boost = range > 450 && err < 20 * DEG;
      const cone = o.fireCone > 0 ? o.fireCone : Math.max(1.2 * DEG, 9 / range);
      return err < cone && range < o.fireRange;
    },
  };
}

const PERFECT: HunterOpts = { delay: 0, noise: 0, gain: 4, fireCone: 0, fireRange: 650, aimAt: 'lead', seed: 5 };
/** Perfect aim at the lead point, no delay. */
export const pursuer = (seed = 5): Bot => hunter('pursuer', { ...PERFECT, seed });
/** D 8: 0.2 s reaction, 1.5 deg wandering error (0.4 s), gain 2.5, fires inside 3 deg. */
export const human = (seed = 5): Bot => hunter('human', {
  delay: DOG.humanDelay, noise: DOG.humanNoise, gain: DOG.humanGain, fireCone: DOG.humanFireCone, fireRange: 650, aimAt: 'lead', seed,
});
/** A weaker pilot: 0.3 s, 3 deg, gain 2, fires inside 4 deg. */
export const poorHuman = (seed = 5): Bot => hunter('poorHuman', {
  delay: 0.3, noise: 3 * DEG, gain: 2, fireCone: 4 * DEG, fireRange: 650, aimAt: 'lead', seed,
});
/** For gunnery checks (D 8.4): steers exactly at the lead point (or the target's middle) and fires inside 0.3 deg
 *  of it, at any range the bolts reach. */
export const gunnery = (aimAt: 'lead' | 'middle' = 'lead'): Bot =>
  hunter(`gunnery-${aimAt}`, { delay: 0, noise: 0, gain: 4, fireCone: 0.3 * DEG, fireRange: DOG.boltSpeed * DOG.boltLife, aimAt, seed: 5 });

/** Every bot by name, each call a fresh one. */
export const BOTS: Record<string, () => Bot> = { passive, circle, jink, weave, pursuer: () => pursuer(), human: () => human(), poorHuman: () => poorHuman(), gunnery: () => gunnery() };

// ------------------------------------------------------------------ scripted enemies

/** An EnemyAi for tests: enemy i appears at `at` and flies at `vel` (both in the ship's frame at spawn when
 *  `relative`: x right, y up, z back; else world), its nose along its velocity. With `fire[i]` set it charges
 *  (DOG.chargeTime) and then shoots straight at the player every `every` seconds. */
export interface ScriptedAi extends EnemyAi {
  readonly at: Float64Array; readonly vel: Float64Array; readonly fire: Uint8Array;
  every: number; relative: boolean;
  /** Spawns made so far, and of them with first = true. */
  spawns: number; firstSpawns: number;
}

export function scriptedTarget(): ScriptedAi {
  const n = ROOM.enemies, wv = new Float64Array(n * 3);
  const nose = v3(), right = v3(), up = v3(), dir = v3(), wUp = v3(0, 1, 0);
  const ai: ScriptedAi = {
    at: new Float64Array(n * 3), vel: new Float64Array(n * 3), fire: new Uint8Array(n), every: 0.12, relative: true,
    spawns: 0, firstSpawns: 0,
    reset() { /* nothing carried */ },
    spawn(w: AiWorld, i: number, first: boolean) {
      ai.spawns++; if (first) ai.firstSpawns++;
      const e = w.enemies[i], s = w.ship;
      const toWorld = (o: Vec3, a: Float64Array, base: Vec3 | null): void => {
        if (ai.relative) {
          noseOf(nose, s.q); rightOf(right, s.q); upOf(up, s.q);
          const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
          o.x = right.x * x + up.x * y - nose.x * z; o.y = right.y * x + up.y * y - nose.y * z; o.z = right.z * x + up.z * y - nose.z * z;
        } else { o.x = a[i * 3]; o.y = a[i * 3 + 1]; o.z = a[i * 3 + 2]; }
        if (base) { o.x += base.x; o.y += base.y; o.z += base.z; }
      };
      toWorld(e.pos, ai.at, s.pos); e.prevPos.x = e.pos.x; e.prevPos.y = e.pos.y; e.prevPos.z = e.pos.z;
      toWorld(e.vel, ai.vel, null);
      wv[i * 3] = e.vel.x; wv[i * 3 + 1] = e.vel.y; wv[i * 3 + 2] = e.vel.z;
      if (lenS(e.vel) > 0) qLookS(e.q, normS(dir, e.vel), wUp);
      e.prevQ.x = e.q.x; e.prevQ.y = e.q.y; e.prevQ.z = e.q.z; e.prevQ.w = e.q.w;
      e.state = EState.Setup; e.charge = 0;
    },
    step(w: AiWorld, dt: number) {
      for (let i = 0; i < w.count; i++) {
        const e = w.enemies[i];
        if (e.state === EState.Dead) continue;
        e.vel.x = wv[i * 3]; e.vel.y = wv[i * 3 + 1]; e.vel.z = wv[i * 3 + 2];
        e.pos.x += e.vel.x * dt; e.pos.y += e.vel.y * dt; e.pos.z += e.vel.z * dt;
        if (!ai.fire[i] || !w.playerAlive) { e.charge = 0; continue; }
        e.state = EState.Attack;
        e.charge = Math.min(1, e.charge + dt / DOG.chargeTime + 1e-9);
        if (e.charge >= 1 && w.t - e.lastShotAt >= ai.every - 1e-9) {
          dir.x = w.ship.pos.x - e.prevPos.x; dir.y = w.ship.pos.y - e.prevPos.y; dir.z = w.ship.pos.z - e.prevPos.z;
          w.shoot(i, normS(dir, dir));
        }
      }
    },
  };
  return ai;
}
