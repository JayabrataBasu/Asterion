/** P15b balance model (pure, used by economySim.test.ts and the report script): scrap a minute from contracts and from trade over a seed's stations,
 *  with a leg (undock, jump, approach, dock) taking LEG_BASE_S + LEG_PER_LY x the jump. The real board (jobs.ts boardFor), the real buy and sell code. */
import { Galaxy } from '../src/sim/galaxy';
import { newVoyage, type Voyage } from './voyage';
import { boardFor } from './jobs';
import { JOB_DELIVER, JOB_HUNT } from './jobSave';
import { buyPrice } from './economy';
import { hasStation } from './stations';
import { bestPerPair, stats, type Trip } from './tuneSim';

export const LEG_BASE_S = 120, LEG_PER_LY = 8, SCAN_S = 60, KILL_S = 25;
export const legSeconds = (ly: number): number => LEG_BASE_S + LEG_PER_LY * ly;
export interface Rate { kind: 'deliver' | 'hunt' | 'survey' | 'trade'; reward: number; seconds: number; perMin: number; ly: number }
const rate = (kind: Rate['kind'], reward: number, seconds: number, ly: number): Rate => ({ kind, reward, seconds, ly, perMin: reward / (seconds / 60) });

/** Every offer on the boards of a seed's stations (at the start of play, first bucket, standing 0), as scrap a minute net of the goods bought. */
export function contractRates(seed: number): Rate[] {
  const out: Rate[] = [], g0 = new Galaxy(seed);
  for (const s of g0.systems) {
    if (!hasStation(seed, s.id) || s.id === 0) continue;   // the starter job is the first board's; HELIX is measured by `starterRate`
    const v: Voyage = newVoyage(seed);
    v.galaxy.arrive(s.id); v.dock();
    for (const j of boardFor(v)) {
      const ly = j.kind === JOB_DELIVER ? g0.dist(s.id, j.to) : 0;
      if (j.kind === JOB_DELIVER) out.push(rate('deliver', j.reward - j.units * buyPrice(v.galaxy, j.com, 0), legSeconds(ly), ly));
      else if (j.kind === JOB_HUNT) out.push(rate('hunt', j.reward, 60 + j.kills * KILL_S, 0));
      else out.push(rate('survey', j.reward, legSeconds(g0.dist(s.id, j.to)) + SCAN_S, g0.dist(s.id, j.to)));
    }
  }
  return out;
}
/** The starter contract: its pay for the leg it takes. */
export function starterRate(seed: number): Rate | null {
  const v = newVoyage(seed), j = boardFor(v)[0];
  if (!j || j.kind !== JOB_DELIVER) return null;
  const ly = v.galaxy.dist(0, j.to);
  return rate('deliver', j.reward, legSeconds(ly), ly);
}
/** Trade: the best good of each station pair with a full hold, one leg, net of fuel. */
export function tradeRates(seed: number, hold = 20): Rate[] {
  return bestPerPair(seed, hold).map((t: Trip) => rate('trade', t.net, legSeconds(t.ly), t.ly));
}
export const quant = (a: number[], p: number): number => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
export { stats };
