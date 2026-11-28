import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/util';
import { DT } from '../../src/sim/sim';
import { type DogAi, createAi, evadeSpeed } from './dogAi';
import { type Bot, BOTS, blankInput, pursuer } from './dogBots';
import { DOG } from './dogConfig';
import { fight } from './dogFight';
import { DEG, angleS, noseOf, rightOf, upOf } from './dogMath';
import { DogSim } from './dogSim';
import { placeDogStart } from './dogStart';
import { type AiWorld, EState, type Enemy, ROOM, newEnemy, newRocks, newView } from './dogTypes';
import { type Input, type ShipState, newShip, stepShip } from './flight';
import { type Vec3, v3 } from './math';
import { makePlanet } from './planet';

const planet = makePlanet(1);

interface Shot { i: number; t: number; dir: Vec3; ideal: Vec3; ticks: number; range: number; gimbal: number; manoeuvre: boolean }

/** A stand-in for DogSim: the real stepShip flies the player; enemies never take damage; every shot is recorded with
 *  the checks the contract asks for. */
class StandIn implements AiWorld {
  readonly enemies: Enemy[] = Array.from({ length: ROOM.enemies }, (_, i) => newEnemy(i));
  readonly rng = new Rng(99);
  readonly rocks = newRocks();
  readonly ship: ShipState = newShip();
  readonly shots: Shot[] = [];
  readonly ticks = new Int32Array(ROOM.enemies);
  /** Attack starts: [enemy, time]. */
  readonly starts: [number, number][] = [];
  playerAlive = true; t = 0;
  private readonly was = new Int8Array(ROOM.enemies);
  constructor(readonly ai: DogAi, readonly count: number) {
    placeDogStart(this.ship, planet, v3(0.3, 0.2, 1));
    for (let i = 0; i < ROOM.enemies; i++) {
      const e = this.enemies[i];
      if (i >= count) { e.state = EState.Dead; e.respawnAt = Infinity; continue; }
      ai.spawn(this, i, true); e.hull = DOG.enemyHull;
    }
  }
  onScreen(p: Vec3): boolean {
    const s = this.ship, n = noseOf(v3(), s.q), r = rightOf(v3(), s.q), u = upOf(v3(), s.q);
    const c = v3(s.pos.x + u.x * DOG.camUp - n.x * DOG.camBack, s.pos.y + u.y * DOG.camUp - n.y * DOG.camBack, s.pos.z + u.z * DOG.camUp - n.z * DOG.camBack);
    const rx = p.x - c.x, ry = p.y - c.y, rz = p.z - c.z, depth = rx * n.x + ry * n.y + rz * n.z;
    if (!(depth > 0.5)) return false;
    return Math.abs(rx * r.x + ry * r.y + rz * r.z) < depth * DOG.screenTanY * DOG.screenAspect && Math.abs(rx * u.x + ry * u.y + rz * u.z) < depth * DOG.screenTanY;
  }
  shoot(i: number, dir: Vec3): void {
    const e = this.enemies[i];
    expect(e.charge, 'shot before a full charge').toBeGreaterThanOrEqual(1);
    const nose = noseOf(v3(), e.prevQ), s = this.ship.prevPos; // both at the start of the step
    this.shots.push({
      i, t: this.t, dir: { ...dir }, ideal: v3(this.ai.aimLine[i * 3], this.ai.aimLine[i * 3 + 1], this.ai.aimLine[i * 3 + 2]),
      ticks: this.ticks[i] + 1, range: Math.hypot(s.x - e.prevPos.x, s.y - e.prevPos.y, s.z - e.prevPos.z),
      gimbal: angleS(dir, nose), manoeuvre: this.ai.manoeuvre,
    });
    e.lastShotAt = this.t - DT;
  }
  step(input: Input): void {
    stepShip(this.ship, input, planet, DT);
    for (let i = 0; i < this.count; i++) {
      const e = this.enemies[i];
      Object.assign(e.prevPos, e.pos); Object.assign(e.prevQ, e.q);
    }
    this.t += DT;
    this.ai.step(this, DT);
    for (let i = 0; i < this.count; i++) {
      const e = this.enemies[i];
      this.ticks[i] = e.charge > 0 ? this.ticks[i] + 1 : 0;
      if (e.state === EState.Attack && this.was[i] !== EState.Attack) this.starts.push([i, this.t]);
      this.was[i] = e.state;
    }
  }
}

function fly(w: StandIn, seconds: number, act: (i: Input, t: number) => void): void {
  const input = blankInput();
  for (let k = 0, n = Math.round(seconds / DT); k < n; k++) { act(input, w.t); w.step(input); }
}
const straight = (i: Input): void => { i.mx = 0; i.my = 0; i.strafeX = 0; i.thrust = true; };

/** DogSim, the AI and a bot, recording every state change: [enemy, from, to, time, range]. */
function changes(bot: Bot, seed: number, seconds: number, foes: number): { from: EState; to: EState; ai: DogAi; sim: DogSim }[] {
  const ai = createAi(planet), sim = new DogSim(planet, ai, seed, { foes, assist: true });
  const ship = newShip(), input = blankInput(), view = newView(), out: { from: EState; to: EState; ai: DogAi; sim: DogSim }[] = [];
  placeDogStart(ship, planet, v3(0.3, 0.2, 1));
  sim.reset(ship);
  const was = sim.enemies.map(e => e.state);
  for (let k = 0, n = Math.round(seconds / DT); k < n; k++) {
    sim.view(view, ship, 1, sim.t);
    const tr = bot.act(view, input);
    stepShip(ship, input, planet, DT); sim.step(ship, tr, DT);
    for (let i = 0; i < foes; i++) {
      const s = sim.enemies[i].state;
      if (s !== was[i]) { out.push({ from: was[i], to: s, ai, sim }); was[i] = s; }
    }
  }
  return out;
}

const env = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env;
describe('enemy states', () => {
  const legal = new Set([
    `${EState.Setup}>${EState.Attack}`, `${EState.Attack}>${EState.Pass}`, `${EState.Pass}>${EState.Extend}`, `${EState.Extend}>${EState.TurnBack}`,
    `${EState.TurnBack}>${EState.Setup}`, `${EState.Break}>${EState.Extend}`, `${EState.Evade}>${EState.Break}`,
    ...[EState.Setup, EState.Pass, EState.Extend, EState.TurnBack].map(s => `${s}>${EState.Evade}`),
    ...[EState.Pass, EState.Extend, EState.TurnBack, EState.Evade, EState.Break].map(s => `${s}>${EState.Setup}`), // the leash
    ...[EState.Setup, EState.Attack, EState.Pass, EState.Extend, EState.TurnBack, EState.Evade, EState.Break].map(s => `${s}>${EState.Dead}`),
    `${EState.Dead}>${EState.Setup}`,
  ]);
  it('makes every transition of the loop, and only legal ones, against a hunter', () => {
    const seen = new Set<string>();
    for (const seed of [1, 2]) for (const c of changes(pursuer(), seed, 120, 3)) {
      const k = `${c.from}>${c.to}`;
      expect(legal.has(k), `transition ${k}`).toBe(true);
      seen.add(k);
    }
    for (const k of [`${EState.Setup}>${EState.Attack}`, `${EState.Attack}>${EState.Pass}`, `${EState.Pass}>${EState.Extend}`, `${EState.Extend}>${EState.TurnBack}`,
      `${EState.TurnBack}>${EState.Setup}`, `${EState.Evade}>${EState.Break}`, `${EState.Break}>${EState.Extend}`, `${EState.Dead}>${EState.Setup}`]) expect(seen, k).toContain(k);
    expect([...seen].some(k => k.endsWith(`>${EState.Evade}`)), 'into Evade').toBe(true);
  });

  it('goes back to Setup beyond the leash', () => {
    const ai = createAi(planet), w = new StandIn(ai, 1), e = w.enemies[0];
    ai.enter(0, EState.Extend);
    fly(w, DT, straight);
    expect(e.state).toBe(EState.Extend);
    const n = noseOf(v3(), w.ship.q);
    e.pos.x = w.ship.pos.x - n.x * (DOG.leash + 100); e.pos.y = w.ship.pos.y - n.y * (DOG.leash + 100); e.pos.z = w.ship.pos.z - n.z * (DOG.leash + 100);
    fly(w, DT, straight);
    expect(e.state).toBe(EState.Setup);
  });

  it('evades at the player speed minus 35 (95..120), closing the gap inside 180 by 0.6 a unit', () => {
    expect(evadeSpeed(143, 400)).toBe(108);
    expect(evadeSpeed(238, 400)).toBe(120);
    expect(evadeSpeed(100, 400)).toBe(95);
    expect(evadeSpeed(143, 180)).toBe(108);
    expect(evadeSpeed(143, 100)).toBeCloseTo(108 + 0.6 * 80, 9);
    expect(evadeSpeed(238, 0)).toBe(DOG.sprint);
    // a chaser holding 300 behind an evading enemy: it settles at the rule's speed
    const ai = createAi(planet), w = new StandIn(ai, 1), e = w.enemies[0];
    fly(w, 4, straight); // up to speed
    ai.enter(0, EState.Evade);
    const n = noseOf(v3(), w.ship.q), t0 = w.t;
    let worst = 0;
    fly(w, 3, (i, t) => {
      straight(i);
      // keep it 300 ahead whatever it does
      e.pos.x = w.ship.pos.x + n.x * 300; e.pos.y = w.ship.pos.y + n.y * 300; e.pos.z = w.ship.pos.z + n.z * 300;
      if (t - t0 > 1.5 && e.state === EState.Evade) worst = Math.max(worst, Math.abs(ai.speed[0] - evadeSpeed(Math.hypot(w.ship.vel.x, w.ship.vel.y, w.ship.vel.z), 300)));
    });
    expect(worst).toBeLessThan(1);
  });
});

describe('attack tokens', () => {
  it('never has more than 3 attacking; attacks start at least 0.8 s apart', () => {
    for (const bot of ['passive', 'circle']) {
      const ai = createAi(planet), w = new StandIn(ai, 8), b = BOTS[bot](), view = newView();
      let most = 0;
      fly(w, 120, i => {
        // the stand-in has no DogView: these two bots read only its time
        view.time = w.t; b.act(view, i);
        most = Math.max(most, w.enemies.filter(e => e.state === EState.Attack).length);
      });
      expect(most).toBeLessThanOrEqual(DOG.maxAttackers);
      expect(w.starts.length).toBeGreaterThan(20);
      for (let k = 1; k < w.starts.length; k++) expect(w.starts[k][1] - w.starts[k - 1][1]).toBeGreaterThanOrEqual(DOG.attackGap - 1e-9);
    }
  });

  it('gives the next attack to an enemy off screen before one in view', () => {
    const ai = createAi(planet), w = new StandIn(ai, 2), n = noseOf(v3(), w.ship.q), p = w.ship.pos;
    const put = (e: Enemy, k: number): void => { e.pos.x = p.x + n.x * k; e.pos.y = p.y + n.y * k; e.pos.z = p.z + n.z * k; };
    put(w.enemies[0], 600); put(w.enemies[1], -600); // in view ahead; behind, inside 700
    expect(w.onScreen(w.enemies[0].pos)).toBe(true);
    expect(w.onScreen(w.enemies[1].pos)).toBe(false);
    fly(w, DT, straight);
    expect(w.enemies[1].state).toBe(EState.Attack);
    expect(w.enemies[0].state).toBe(EState.Setup);
  });
});

describe('enemy fire', () => {
  /** Shots and bursts (shots of one enemy with no charge between) over a flight. */
  function fire(act: (i: Input, t: number) => void, seconds = 120): { w: StandIn; bursts: number[] } {
    const ai = createAi(planet), w = new StandIn(ai, 6);
    fly(w, seconds, act);
    const bursts: number[] = [], last = new Map<number, Shot>(), size = new Map<number, number>();
    for (const s of w.shots) {
      const prev = last.get(s.i);
      if (prev && s.ticks > Math.round((s.t - prev.t) / DT)) size.set(s.i, (size.get(s.i) ?? 0) + 1);
      else { if (size.has(s.i)) bursts.push(size.get(s.i)!); size.set(s.i, 1); }
      last.set(s.i, s);
    }
    for (const v of size.values()) bursts.push(v);
    return { w, bursts };
  }

  it('shoots only after 36 ticks of charge, inside 500 and 8 deg of the nose, in bursts of at most 7, 0.12 s apart', () => {
    for (const act of [straight, (i: Input) => { straight(i); i.mx = 0.45; }]) {
      const { w, bursts } = fire(act);
      expect(w.shots.length).toBeGreaterThan(50);
      for (const s of w.shots) {
        expect(s.ticks).toBeGreaterThanOrEqual(DOG.chargeTicks);
        expect(s.range).toBeLessThan(DOG.fireIn + 1);
        expect(s.gimbal).toBeLessThanOrEqual(DOG.gimbal + 1e-9);
      }
      expect(Math.max(...bursts)).toBe(DOG.burst);
      const byEnemy = new Map<number, number>();
      for (const s of w.shots) {
        const prev = byEnemy.get(s.i);
        if (prev !== undefined) expect(s.t - prev).toBeGreaterThanOrEqual(DOG.burstGap - DT - 1e-9);
        byEnemy.set(s.i, s.t);
      }
    }
  });

  it('misses by at most 1.0 deg at a steady player and 3.0 deg at one turning faster than 0.8 rad/s or strafing', () => {
    const err = (s: Shot): number => angleS(s.dir, s.ideal);
    const steady = fire(straight).w.shots;
    expect(steady.every(s => !s.manoeuvre)).toBe(true);
    const e1 = Math.max(...steady.map(err));
    expect(e1).toBeLessThanOrEqual(DOG.errSteady + 1e-9);
    expect(e1).toBeGreaterThan(0.8 * DOG.errSteady);
    const turning = fire(i => { straight(i); i.mx = 0.45; }).w.shots; // 1.17 rad/s
    expect(turning.filter(s => s.manoeuvre).length).toBeGreaterThan(0.9 * turning.length);
    const e3 = Math.max(...turning.filter(s => s.manoeuvre).map(err));
    expect(e3).toBeLessThanOrEqual(DOG.errManoeuvre + 1e-9);
    expect(e3).toBeGreaterThan(0.8 * DOG.errManoeuvre);
    // strafing without turning also counts; a slow turn does not
    const ai = createAi(planet), w = new StandIn(ai, 1);
    fly(w, 2, straight);
    fly(w, 0.5, i => { straight(i); i.strafeX = 1; });
    expect(ai.manoeuvre).toBe(true);
    fly(w, 1, straight);
    expect(ai.manoeuvre).toBe(false);
    fly(w, 1, i => { straight(i); i.mx = 0.2; }); // 0.52 rad/s
    expect(ai.manoeuvre).toBe(false);
    fly(w, 1, i => { straight(i); i.mx = 0.5; i.my = 0.2; });
    expect(ai.manoeuvre).toBe(true);
  });

  it('does not charge or fire while the player is dead', () => {
    const ai = createAi(planet), w = new StandIn(ai, 6);
    w.playerAlive = false;
    fly(w, 30, straight);
    expect(w.shots.length).toBe(0);
    expect(w.enemies.every(e => e.charge === 0)).toBe(true);
  });
});

describe('the fight (DogSim, the AI and bots)', () => {
  it('first pass within 5 s of the start; bursts come at a passive player; nothing becomes NaN', () => {
    const s = fight(BOTS.passive(), 1, 120);
    expect(s.passes[0]).toBeLessThan(5);
    expect(s.bursts / 2).toBeGreaterThanOrEqual(12);
    expect(s.nan).toBe(false);
    expect(s.maxAttackers).toBeLessThanOrEqual(DOG.maxAttackers);
  });

  it('causes no contact (centres under 23) with straight, circling and jinking players: 1 seed of 60 s', () => {
    for (const b of ['passive', 'circle', 'jink']) {
      const s = fight(BOTS[b](), 3, 60);
      expect(s.contacts, b).toBe(0);
      expect(s.nan).toBe(false);
    }
  });

  it('is deterministic', () => {
    const a = changes(pursuer(), 4, 30, 6), b = changes(pursuer(), 4, 30, 6);
    expect(a.length).toBeGreaterThan(10);
    expect(b.map(c => `${c.from}>${c.to}`)).toEqual(a.map(c => `${c.from}>${c.to}`));
    const pa = a[0].sim.enemies.map(e => [e.pos.x, e.pos.y, e.pos.z, e.q.w]), pb = b[0].sim.enemies.map(e => [e.pos.x, e.pos.y, e.pos.z, e.q.w]);
    expect(pb).toEqual(pa);
  });

  it('banks before it turns', () => {
    // a fresh spawn heading straight at the player must turn toward its slot: its roll moves first
    const ai = createAi(planet), w = new StandIn(ai, 1), e = w.enemies[0];
    const n0 = noseOf(v3(), e.q), u0 = upOf(v3(), e.q);
    let rolledAt = -1, turnedAt = -1;
    fly(w, 2, (i, t) => {
      straight(i);
      const n = noseOf(v3(), e.q), u = upOf(v3(), e.q);
      if (rolledAt < 0 && angleS(u, u0) > 5 * DEG) rolledAt = t;
      if (turnedAt < 0 && angleS(n, n0) > 5 * DEG) turnedAt = t;
    });
    expect(rolledAt).toBeGreaterThan(0);
    expect(turnedAt).toBeGreaterThan(rolledAt);
  });
});

describe.skipIf(!env?.DOG_LONG)('the fight, long (DOG_LONG)', () => {
  it('no contact with passive, circle and jink over 5 seeds x 300 s; at least 12 bursts a minute at passive', () => {
    for (const b of ['passive', 'circle', 'jink']) {
      let bursts = 0;
      for (let seed = 1; seed <= 5; seed++) {
        const s = fight(BOTS[b](), seed, 300);
        expect(s.contacts, `${b} seed ${seed}`).toBe(0);
        expect(s.nan).toBe(false);
        expect(s.maxAttackers).toBeLessThanOrEqual(DOG.maxAttackers);
        bursts += s.bursts;
      }
      if (b === 'passive') expect(bursts / 25).toBeGreaterThanOrEqual(12);
    }
  }, 600000);
});

describe.skipIf(!env?.DOG_PERF)('enemy AI cost (DOG_PERF)', () => {
  it('median step under 0.1 ms with 6 enemies', () => {
    const ai = createAi(planet), w = new StandIn(ai, 6), input = blankInput();
    const times: number[] = [];
    for (let k = 0; k < 6000; k++) {
      stepShip(w.ship, input, planet, DT);
      for (let i = 0; i < 6; i++) { Object.assign(w.enemies[i].prevPos, w.enemies[i].pos); Object.assign(w.enemies[i].prevQ, w.enemies[i].q); }
      w.t += DT;
      const t0 = performance.now(); ai.step(w, DT); times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[times.length >> 1]).toBeLessThan(0.1);
  });
});

