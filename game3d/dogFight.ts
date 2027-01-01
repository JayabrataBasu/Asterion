/** A headless fight for checks and tuning (D 8): the real stepShip, DogSim and enemy AI, flown by a bot from the
 *  start of D 4.3, with the numbers D 8 asks for counted along the way. Not used by the live game. */
import { DT } from '../src/sim/sim';
import { type Bot, blankInput } from './dogBots';
import { type AiTune, createAi } from './dogAi';
import { DOG, DOG_TIER, tierOf } from './dogConfig';
import { DogSim } from './dogSim';
import { placeDogStart } from './dogStart';
import { DogEv, EState, newView } from './dogTypes';
import { newShip, stepShip } from './flight';
import { v3 } from './math';
import { makePlanet } from './planet';

export interface FightStats {
  seconds: number;
  /** Time of the first death (-1: none), deaths, the lowest hull, shield breaks (shield from above 0 to 0). */
  firstDeath: number; deaths: number; minHull: number; shieldBreaks: number;
  kills: number; enemyShots: number; enemyHits: number; bursts: number;
  /** Close passes: a local minimum of an enemy's range under 150; their times. */
  passes: number[];
  /** Nearest any enemy came, and contacts (centres under 23, counted on entry). */
  minApproach: number; contacts: number;
  maxAttackers: number; nan: boolean;
  /** Shield and hull once a second (index = whole seconds), and the first time the player was hit (-1: never). */
  timeline: { shield: number; hull: number }[]; firstHit: number;
}

/** `tier` null: the fight without P14b's opening (the old checks); a danger tier 0..3: the live fight's grace and damage.
 *  Flies `bot` for `seconds` on `seed`; after a death waits 1.5 s and restarts (as a player pressing B). */
export function fight(bot: Bot, seed: number, seconds: number, foes = DOG.foes, tune: Partial<AiTune> = {}, tier: number | null = null): FightStats {
  const planet = makePlanet(1), k = tierOf(tier ?? 3), ai = createAi(planet, tier === null ? tune : { graceFirst: DOG.graceFirst * DOG_TIER.grace[k], graceWave: DOG.graceWave, ...tune });
  const sim = new DogSim(planet, ai, seed, { foes, assist: true, tier: k });
  const ship = newShip(), input = blankInput(), view = newView();
  placeDogStart(ship, planet, v3(0.3, 0.2, 1));
  sim.reset(ship);
  const st: FightStats = {
    seconds, firstDeath: -1, deaths: 0, minHull: DOG.hull, shieldBreaks: 0, kills: 0, enemyShots: 0, enemyHits: 0,
    bursts: 0, passes: [], minApproach: Infinity, contacts: 0, maxAttackers: 0, nan: false, timeline: [], firstHit: -1,
  };
  const prevRange = new Float64Array(8).fill(Infinity), falling = new Uint8Array(8);
  let deadAt = -1, shieldWas = sim.player.shield, cursor = sim.events.total, killsBefore = 0, burstsBefore = 0;
  for (let k = 0, n = Math.round(seconds / DT); k < n; k++) {
    sim.view(view, ship, 1, sim.t);
    let trigger = bot.act(view, input);
    if (!sim.player.alive) { input.thrust = false; input.boost = false; input.mx = 0; input.my = 0; trigger = false; }
    stepShip(ship, input, planet, DT);
    sim.step(ship, trigger, DT);
    const p = sim.player;
    if (k % 60 === 0) st.timeline.push({ shield: p.shield, hull: p.hull });
    // events
    const ev = sim.events;
    for (; cursor < ev.total; cursor++) {
      const kind = ev.kind[cursor % ev.kind.length];
      if (kind === DogEv.EnemyShot) st.enemyShots++;
      else if (kind === DogEv.PlayerHit && ev.who[cursor % ev.kind.length] >= 0) { st.enemyHits++; if (st.firstHit < 0) st.firstHit = sim.t; }
    }
    if (p.alive) {
      st.minHull = Math.min(st.minHull, p.hull);
      if (shieldWas > 0 && p.shield <= 0) st.shieldBreaks++;
      shieldWas = p.shield;
      if (deadAt >= 0) deadAt = -1;
    } else if (deadAt < 0) {
      deadAt = sim.t; st.deaths++; st.minHull = 0;
      if (st.firstDeath < 0) st.firstDeath = sim.t;
    } else if (sim.t - deadAt >= 1.5) {
      killsBefore += p.kills; burstsBefore += ai.bursts; sim.restart(ship); deadAt = -1; shieldWas = DOG.shield;
      prevRange.fill(Infinity); falling.fill(0);
      continue;
    }
    let attackers = 0;
    for (let i = 0; i < sim.count; i++) {
      const e = sim.enemies[i];
      if (!(Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y) && Number.isFinite(e.pos.z) && Number.isFinite(e.q.w))) st.nan = true;
      if (e.state === EState.Dead) { prevRange[i] = Infinity; falling[i] = 0; continue; }
      if (e.state === EState.Attack) attackers++;
      const dx = e.pos.x - ship.pos.x, dy = e.pos.y - ship.pos.y, dz = e.pos.z - ship.pos.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (p.alive) {
        st.minApproach = Math.min(st.minApproach, d);
        if (d < 23 && prevRange[i] >= 23) st.contacts++;
        if (falling[i] && d > prevRange[i] && prevRange[i] < 150) st.passes.push(sim.t);
      }
      falling[i] = d < prevRange[i] ? 1 : 0; prevRange[i] = d;
    }
    st.maxAttackers = Math.max(st.maxAttackers, attackers);
    if (!Number.isFinite(ship.pos.x)) st.nan = true;
  }
  st.kills = killsBefore + sim.player.kills; st.bursts = burstsBefore + ai.bursts;
  return st;
}
