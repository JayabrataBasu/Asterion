/** P14b: the fair opening (grace, easy-in waves, tier scaling), the countdown line and the Voyage hull advice. */
import { describe, expect, it } from 'vitest';
import { BOTS } from './dogBots';
import { DOG, DOG_TIER, tierOf } from './dogConfig';
import { fight } from './dogFight';
import { graceLine } from './dogHud';
import { fightSummary, fightWarning } from './fightAdvice';

const median = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

describe('the opening is fair', () => {
  it('nobody fires for the first graceFirst seconds, whatever the pilot does', () => {
    for (const b of ['passive', 'human', 'weave']) for (const seed of [1, 2, 3]) {
      const s = fight(BOTS[b](), seed, DOG.graceFirst - 0.2, DOG.foes, {}, 3);
      expect(s.enemyShots, `${b} ${seed}`).toBe(0);
      expect(s.firstHit).toBe(-1);
    }
  });
  it('the first hit on a passive ship is later than 12 s', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = fight(BOTS.passive(), seed, 40, DOG.foes, {}, 3);
      expect(s.firstHit).toBeGreaterThan(12);
    }
  });
  it('a median pilot (human model) gets through the first 30 s with hull to spare, and a passive one still dies', () => {
    const runs = SEEDS.map(seed => fight(BOTS.human(), seed, 30, DOG.foes, {}, 3));
    expect(median(runs.map(s => s.minHull))).toBeGreaterThanOrEqual(60);
    expect(runs.filter(s => s.deaths > 0).length).toBeLessThanOrEqual(2);
    expect(median(runs.map(s => s.shieldBreaks))).toBeLessThanOrEqual(2);
    const passive = [1, 2, 3, 4, 5].map(seed => fight(BOTS.passive(), seed, 180, DOG.foes, {}, 3).firstDeath);
    for (const d of passive) { expect(d).toBeGreaterThan(10); expect(d).toBeLessThan(180); }
    expect(median(passive)).toBeLessThan(60);
  });
  it('the fight keeps its teeth: the human model still loses shield inside 60 s', () => {
    const runs = SEEDS.map(seed => fight(BOTS.human(), seed, 60, DOG.foes, {}, 3));
    expect(runs.filter(s => s.shieldBreaks >= 1).length).toBeGreaterThanOrEqual(5);
  });
  it('the later pairs come later', () => {
    expect(DOG.graceFirst + DOG.graceWave).toBeGreaterThan(DOG.graceFirst);
    const all = fight(BOTS.passive(), 1, 60, DOG.foes, {}, 3);
    expect(all.maxAttackers).toBeLessThanOrEqual(DOG.maxAttackers);
  });
});

describe('danger tiers', () => {
  it('tier 3 is the designed fight; lower tiers wait longer and hit softer', () => {
    expect(DOG_TIER.grace[3]).toBe(1); expect(DOG_TIER.damage[3]).toBe(1);
    for (let t = 0; t < 3; t++) { expect(DOG_TIER.grace[t]).toBeGreaterThan(DOG_TIER.grace[t + 1]); expect(DOG_TIER.damage[t]).toBeLessThan(DOG_TIER.damage[t + 1]); }
    expect([tierOf(-2), tierOf(1.7), tierOf(9), tierOf(NaN)]).toEqual([0, 1, 3, 0]);
  });
  it('a passive ship lasts longer in a SAFE system than in a LAWLESS one', () => {
    const last = (tier: number): number => median([1, 2, 3, 4, 5].map(seed => { const d = fight(BOTS.passive(), seed, 150, DOG.foes, {}, tier).firstDeath; return d < 0 ? 1e9 : d; }));
    expect(last(0)).toBeGreaterThan(last(3));
  });
});

describe('the countdown line', () => {
  it('counts whole seconds, empty when there is no grace', () => {
    expect(graceLine(0)).toBe(''); expect(graceLine(-1)).toBe('');
    expect(graceLine(3.2)).toBe('RAIDERS INBOUND  CONTACT IN 4');
    expect(graceLine(0.4)).toBe('RAIDERS INBOUND  CONTACT IN 1');
    expect(graceLine(99)).toBe('RAIDERS INBOUND  CONTACT IN 12');
  });
});

describe('hull advice', () => {
  it('asks only when the hull or shield is low, in the words of the device', () => {
    expect(fightWarning(112, 112, 20, 20, false)).toBe('');
    expect(fightWarning(112, 112, 2, 20, false)).toContain('SHIELD 10%');
    expect(fightWarning(22, 112, 20, 20, false)).toContain('HULL 20%: FIGHT ANYWAY?');
    expect(fightWarning(22, 112, 20, 20, false)).toContain('F AGAIN');
    expect(fightWarning(22, 112, 20, 20, true)).toContain('FIGHT AGAIN');
    expect(fightWarning(22, 112, 20, 20, true)).not.toContain('F AGAIN TO');
    expect(fightWarning(68, 112, 20, 20, false)).toBe('');   // 60% is the line
    expect(fightWarning(66, 112, 20, 20, false)).not.toBe('');
  });
  it('sums a fight up and points to a free repair only when it is needed', () => {
    expect(fightSummary(3, 112, 100, 112, 'LANTERN')).toBe('FIGHT OVER: 3 KILLS, HULL -12 (100% > 89%)');
    expect(fightSummary(1, 112, 112, 112, '')).toBe('FIGHT OVER: 1 KILL, HULL KEPT (100% > 100%)');
    expect(fightSummary(0, 112, 5, 112, 'LANTERN')).toBe('FIGHT OVER: 0 KILLS, HULL -107 (100% > 4%). REPAIR IS FREE AT LANTERN');
    expect(fightSummary(0, 50, 5, 112, '')).toContain('REPAIR IS FREE AT ANY STATION');
  });
});
