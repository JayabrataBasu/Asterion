/** The first jump is not a cliff (review P3): a new voyage's galaxy always has, within the first system's jump range, a
 *  system with a station whose danger is SAFE or RAIDED. The galaxy itself is the 2D game's and is not changed; the seeds
 *  drawn for a new voyage are tried in turn until one has such a neighbour (a typed or ?seed= galaxy is kept as asked).
 *  Pure and cold: a galaxy is made per try (a few ms), on the title only. */
import { Galaxy } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { dangerTier } from './foeTable';
import { hasStation } from './stations';
import { randomSeed } from './voyage';

/** The most danger tier of a starter system (1: RAISED at worst). */
export const STARTER_TIER = 1;

/** The systems within jump range of HELIX (0) that have a station, nearest first, safe ones (tier 0, 1) marked. */
export function starterTargets(seed: number): { id: number; ly: number; tier: number }[] {
  const g = new Galaxy(seed), out: { id: number; ly: number; tier: number }[] = [];
  for (const s of g.systems) {
    if (s.id === 0 || !hasStation(seed, s.id)) continue;
    const ly = g.dist(0, s.id);
    if (ly <= WREN.jumpRange) out.push({ id: s.id, ly, tier: dangerTier(g.st.sys[s.id]?.piracy ?? 0) });
  }
  return out.sort((a, b) => a.ly - b.ly);
}
/** The first jump's target for a new voyage: the safest, then the nearest station in range; null when none. */
export function starterTarget(seed: number): { id: number; ly: number; tier: number } | null {
  const l = starterTargets(seed).filter(t => t.tier <= STARTER_TIER);
  return l.length ? l.sort((a, b) => a.tier - b.tier || a.ly - b.ly)[0] : null;
}
/** A seed for a new voyage with a safe station in jump range, drawn from `rnd` (a [0, 1) source). */
export function starterSeed(rnd: () => number = Math.random): number {
  let s = randomSeed(rnd());
  for (let n = 0; n < 60; n++) { if (starterTarget(s)) return s; s = randomSeed(rnd()); }
  return s;
}
