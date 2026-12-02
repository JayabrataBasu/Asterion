/** D 8.1 (danger), measured headless on the real DogSim and enemy AI from the start of D 4.3: the straight flyer
 *  (passive bot) and the human model (rate steering). The full 5 seeds x 300 s run under DOG_LONG; a short subset
 *  always runs. */
import { describe, expect, it } from 'vitest';
import { BOTS } from './dogBots';
import { DOG_CHECK } from './dogConfig';
import { type FightStats, fight } from './dogFight';

const env = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env;
const median = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

describe('danger (D 8.1), short', () => {
  it('a straight flyer is destroyed inside a minute on seed 1', () => {
    const s = fight(BOTS.passive(), 1, 60);
    expect(s.firstDeath).toBeGreaterThanOrEqual(DOG_CHECK.firstDeathMin);
    expect(s.firstDeath).toBeLessThanOrEqual(DOG_CHECK.firstDeathMax);
    expect(s.nan).toBe(false);
  });
  it('the human model loses its shield inside 60 s on seed 1', () => {
    const s = fight(BOTS.human(), 1, 60);
    expect(s.shieldBreaks).toBeGreaterThanOrEqual(1);
  });
});

describe.skipIf(!env?.DOG_LONG)('danger (D 8.1), 5 seeds x 300 s (DOG_LONG)', () => {
  const runs = (bot: string): FightStats[] => {
    const out: FightStats[] = [];
    for (let seed = 1; seed <= DOG_CHECK.seeds; seed++) out.push(fight(BOTS[bot](), seed, DOG_CHECK.seconds));
    return out;
  };
  it('straight flyer: first destroyed after 10..60 s (median)', () => {
    const fd = runs('passive').map(s => s.firstDeath < 0 ? Infinity : s.firstDeath);
    expect(median(fd)).toBeGreaterThanOrEqual(DOG_CHECK.firstDeathMin);
    expect(median(fd)).toBeLessThanOrEqual(DOG_CHECK.firstDeathMax);
  }, 300000);
  it('human hunter: lowest hull 60 or less on 3 of 5 seeds, shield broken 1.5 a minute, a death over all 5', () => {
    const r = runs('human'), minutes = DOG_CHECK.seeds * DOG_CHECK.seconds / 60;
    expect(r.filter(s => s.minHull <= DOG_CHECK.humanLowHull).length).toBeGreaterThanOrEqual(DOG_CHECK.humanLowHullSeeds);
    expect(r.reduce((a, s) => a + s.shieldBreaks, 0) / minutes).toBeGreaterThanOrEqual(DOG_CHECK.shieldBreaksPerMin);
    expect(r.reduce((a, s) => a + s.deaths, 0)).toBeGreaterThanOrEqual(DOG_CHECK.humanDeaths);
  }, 300000);
});
