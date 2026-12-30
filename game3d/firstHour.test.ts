/** A scripted first hour (review P5): a new voyage, played by the guide's own words, reaches its first module inside 10
 *  minutes of game time, makes its first jump, delivers, sells, and the guide ends. Pure, over the real Voyage rules. */
import { describe, expect, it } from 'vitest';
import { Guide, newGuideCtx, Step } from './onboard';
import { acceptJob, boardFor, destinations, settleJobs } from './jobs';
import { doBuyModule } from './modules';
import { addScan } from './economy';
import { doSell } from './stationScreen';
import { starterSeed, starterTarget } from './starter';
import { SAVE_KEY, newVoyage, onJump, parseVoyage, saveVoyage, type VoyageStorage } from './voyage';
import { jumpCost, chargeRefusal, driveOf } from './hyperdrive';
import { dangerTier } from './foeTable';
import { WREN } from '../src/sim/ships';

const rnd = (n: number): (() => number) => { let k = n; return () => { k = (k * 16807) % 2147483647; return k / 2147483647; }; };
const mem = (): VoyageStorage & { d: Record<string, string> } => { const d: Record<string, string> = {}; return { d, getItem: k => d[k] ?? null, setItem: (k, x) => { d[k] = x; }, removeItem: k => { delete d[k]; } }; };

describe('the scripted first hour', () => {
  for (const n of [1, 2, 3, 4, 5]) it(`seed draw ${n}: first module before 10 min, a safe first jump, delivery, sale, guide done`, () => {
    const seed = starterSeed(rnd(n)), v = newVoyage(seed), g = new Guide(), c = newGuideCtx(), st = mem(), words: string[] = [];
    g.save = v.guide;   // as the page does
    const look = (): void => { g.refresh(v, c); words.push(g.line); };
    c.docked = true; look();
    expect(g.step).toBe(Step.Job);
    // t = 20 s: the first contract (consigned)
    v.clock = 20; const offer = boardFor(v)[0];
    expect(acceptJob(v, offer.key)).toBe(''); look();
    expect(g.step).toBe(Step.Fit);
    // t = 45 s: the first module, with the start scrap (the cheapest, as the guide says)
    v.clock = 45; const cost = v.scrap;
    expect(doBuyModule(v, 2, 0).ok).toBe(true); expect(v.scrap).toBeLessThan(cost); look();
    const firstModuleAt = v.clock;
    expect(firstModuleAt).toBeLessThan(600);
    expect(g.step).toBe(Step.Launch);
    // launch, scan a world in HELIX (data), the guide moves on
    v.docked = false; c.docked = false; c.flying = true; look();
    expect(g.step).toBe(Step.Scan);
    v.clock = 150; addScan(v.stats); v.data = 60; look();
    expect(g.step).toBe(Step.Jump); expect(g.line).toContain('PRESS M');
    // the first jump: its target is safe, has a station, is in range, and the fuel is enough
    const t = starterTarget(seed)!; expect(t.tier).toBeLessThanOrEqual(1);
    expect(destinations(v).some(d => d.id === t.id)).toBe(true);
    const drive = driveOf(WREN), d = v.galaxy.dist(0, t.id);
    expect(chargeRefusal(drive, v.fuel, d, false)).toBeNull();
    expect(dangerTier(v.galaxy.st.sys[t.id].piracy)).toBeLessThanOrEqual(1);
    v.clock = 200; const fuel0 = v.fuel; v.fuel -= jumpCost(drive, d);
    expect(onJump(v, st, t.id, 200_000)).toBe(true);
    expect(v.fuel).toBeLessThan(fuel0); expect(v.fuel).toBeGreaterThan(0);
    c.here = t.id; look();
    expect(g.step).toBe(Step.Deliver);
    // dock there: the contract pays, the data sells
    v.dock(); c.docked = true; const before = v.scrap;
    expect(settleJobs(v).length).toBeGreaterThan(0); expect(v.scrap).toBeGreaterThan(before + 100); look();
    expect(g.step).toBe(Step.Sell);
    expect(doSell(v).units).toBe(60); look();
    expect(g.step).toBe(-1); expect(g.line).toMatch(/FIRST HOUR DONE/);
    expect(v.clock).toBeLessThan(3600);
    // the whole state survives a save and a load
    expect(saveVoyage(st, v)).toBe(true);
    const back = parseVoyage(st.d[SAVE_KEY]); expect(back.kind).toBe('ok');
    if (back.kind === 'ok') { expect(back.voyage.guide.steps).toBe(g.save.steps); expect(back.voyage.levels[2]).toBe(1); }
    expect(new Set(words).size).toBeGreaterThan(5);   // each step said something different
  });
});
