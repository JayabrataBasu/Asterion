import { describe, expect, it } from 'vitest';
import { GOALS, GOAL_N, goalState, goalText, goalsDone } from './goals';
import { ALL_STEPS, Guide, newGuideCtx } from './onboard';
import { newVoyage, type Voyage } from './voyage';
import { claim } from './homeBase';
import { hasStation } from './stations';
const stations = (): number[] => Array.from({ length: 40 }, (_, i) => i).filter(i => i > 0 && hasStation(1, i));

const made = (): Voyage => { const v = newVoyage(1); v.guide.steps = ALL_STEPS; return v; };
const text = (v: Voyage): string => goalText(v, goalState(v));

describe('goal ladder (P15b)', () => {
  it('has twelve goals, in order, and starts at the first module', () => {
    expect(GOAL_N).toBe(12);
    const v = made();
    expect(text(v)).toMatch(/^GOAL 1\/12: FIT A MODULE/);
  });
  it('advances as the pilot does things, and a goal met stays met (it reads lifetime figures only)', () => {
    const v = made();
    v.levels[1] = 1; expect(text(v)).toBe('GOAL 2/12: TRADE 40 UNITS OF GOODS, BUY LOW SELL HIGH (0/40)');
    v.stats.trades = 17; expect(text(v)).toContain('(17/40)');
    v.stats.trades = 40; expect(text(v)).toMatch(/^GOAL 3\/12: VISIT 5 STAR SYSTEMS \(1\/5\)/);
    v.stats.systems = 5; expect(text(v)).toMatch(/^GOAL 4\/12: EARN 1000 SCRAP IN ALL \(0\/1000\)/);
    v.stats.earned = 1200; v.scrap = 0;   // spending it does not undo the goal
    expect(text(v)).toMatch(/^GOAL 5\/12: CLAIM A HOME BASE \(400 SCRAP, 3 STATIONS DOCKED 1\/3\)/);
    v.docks.push(stations()[0]); expect(text(v)).toContain('DOCKED 2/3)');
  });
  it('the base goal matches the claim rule and is met by the base itself', () => {
    const v = made(); v.levels[1] = 1; v.stats.trades = 40; v.stats.systems = 5; v.stats.earned = 1000;
    v.docks.push(stations()[0], stations()[1]); v.galaxy.arrive(stations()[0]); v.scrap = 500; v.docked = true;
    expect(text(v)).toContain('DOCKED 3/3)');
    expect(claim(v).ok).toBe(true);
    expect(text(v)).toMatch(/^GOAL 6\/12: OWN A SECOND HULL/);
  });
  it('walks all twelve and ends with no line', () => {
    const v = made(), seen = new Set<number>();
    v.levels[1] = 1; v.stats.trades = 40; v.stats.systems = 15; v.stats.earned = 1000; v.docks.push(stations()[0], stations()[1]); v.galaxy.arrive(stations()[0]); v.scrap = 500; v.docked = true; claim(v);
    v.owned.push('needle'); seen.add(goalState(v).index);
    for (let i = 0; i < 10; i++) v.ach.push(`a${i}`);
    v.stats.bosses = 1;
    seen.add(goalState(v).index);
    expect(text(v)).toMatch(/^GOAL 9\/12: JUMP TO A FAR SECTOR/);
    let far = 0, best = 0;
    for (const s of v.galaxy.systems) { const d = v.galaxy.dist(0, s.id); if (d >= 45 && (far === 0 || d < best)) { far = s.id; best = d; } }
    v.galaxy.arrive(far);
    expect(text(v)).toMatch(/^GOAL 11\/12: UPGRADE THE BASE CORE TO LEVEL 3 \(1\/3\)/);
    v.base!.level = 3; expect(text(v)).toMatch(/^GOAL 12\/12: OWN 4 HULLS \(2\/4\)/);
    v.owned.push('magpie', 'mule'); expect(goalState(v).index).toBe(GOAL_N); expect(text(v)).toBe('');
    expect(goalsDone(v)).toBe(12);
  });
  it('every goal has a need, a words function and a unique id; progress never passes its need', () => {
    expect(new Set(GOALS.map(g => g.id)).size).toBe(GOAL_N);
    const v = made(); v.stats.trades = 9999; v.stats.earned = 1e9; v.stats.systems = 99;
    for (const g of GOALS) { expect(g.need).toBeGreaterThan(0); expect(g.have(v)).toBeLessThanOrEqual(g.need); expect(g.words(0, v).length).toBeGreaterThan(5); }
  });
});

describe('the ladder in the guide line (P15b)', () => {
  const ready = (): { v: Voyage; g: Guide; c: ReturnType<typeof newGuideCtx> } => {
    const v = made(), g = new Guide(v.guide), c = newGuideCtx();
    v.levels[1] = 1; v.stats.jumps = 1; v.stats.scans = 1; v.stats.survey = 1; v.stats.delivered = 1; v.done.push('x');
    c.docked = true;
    return { v, g, c };
  };
  it('shows once the first-hour message has gone, on the station screens', () => {
    const { v, g, c } = ready();
    g.refresh(v, c);   // guide done now (step -1): first the one-off message
    for (let i = 0; i < 12; i++) { g.update(1); g.refresh(v, c); }
    expect(g.line).toMatch(/^GOAL 2\/12: TRADE 40/); expect(g.lit).toBe(true);
  });
  it('an active job has priority in flight; docked, the ladder shows', () => {
    const { v, g, c } = ready();
    for (let i = 0; i < 12; i++) { g.update(1); g.refresh(v, c); }
    c.docked = false; c.flying = true; c.jobKind = 0; c.jobSystem = 5; c.jobSystemName = 'XANA'; c.jobText = 'DELIVER 6 FOOD';
    g.refresh(v, c); expect(g.line).toMatch(/DELIVER 6 FOOD/); expect(g.line).not.toMatch(/GOAL/);
    c.docked = true; g.refresh(v, c); expect(g.line).toMatch(/^GOAL 2\/12/);
    c.docked = false; c.jobKind = -1; g.refresh(v, c); expect(g.line).toMatch(/^GOAL 2\/12/);
  });
  it('follows progress and says nothing when the switch is off', () => {
    const { v, g, c } = ready();
    for (let i = 0; i < 12; i++) { g.update(1); g.refresh(v, c); }
    v.stats.trades = 12; g.refresh(v, c); expect(g.line).toContain('(12/40)');
    g.setOff(true); g.refresh(v, c); expect(g.lit).toBe(false);
  });
  it('out of fuel still comes first', () => {
    const { v, g, c } = ready();
    for (let i = 0; i < 12; i++) { g.update(1); g.refresh(v, c); }
    c.docked = false; c.flying = true; c.fuel = 1; c.fuelNeed = 20; g.refresh(v, c);
    expect(g.line).toMatch(/OUT OF FUEL/);
  });
});
