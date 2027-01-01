import { describe, expect, it } from 'vitest';
import { ALL_STEPS, ALL_TIPS, Guide, starterSafe, Step, TIP_S, cleanGuide, guideForOld, newGuide, newGuideCtx } from './onboard';
import { STARTER_KEY, acceptJob, boardFor, starterJob } from './jobs';
import { starterSeed } from './starter';
import { newVoyage, parseVoyage, serialiseVoyage, SAVE_VERSION } from './voyage';

const rnd = (): (() => number) => { let k = 7; return () => { k = (k * 16807) % 2147483647; return k / 2147483647; }; };
const fresh = () => newVoyage(starterSeed(rnd()));

describe('first-hour guide state', () => {
  it('cleans a save: whole bits only, anything else is a new player', () => {
    expect(cleanGuide(null)).toEqual(newGuide());
    expect(cleanGuide({ steps: 'x', tips: -3, off: 'yes' })).toEqual(newGuide());
    expect(cleanGuide({ steps: 255, tips: 5, off: true })).toEqual({ steps: ALL_STEPS, tips: 5, off: true });
  });
  it('an older save of a pilot who has played is not taught again; a fresh one is', () => {
    const v = fresh();
    expect(guideForOld(v)).toEqual(newGuide());
    v.stats.jumps = 1;
    expect(guideForOld(v)).toEqual({ steps: ALL_STEPS, tips: ALL_TIPS, off: false });
  });
  it('version 13 round-trips; a version 12 save migrates and is kept', () => {
    const v = fresh(); v.guide.steps = 5; v.guide.tips = 3; v.guide.off = true;
    const r = parseVoyage(serialiseVoyage(v));
    expect(r.kind).toBe('ok'); if (r.kind === 'ok') expect(r.voyage.guide).toEqual({ steps: 5, tips: 3, off: true });
    const old = JSON.parse(serialiseVoyage(fresh())) as Record<string, unknown>;
    old.v = 12; delete old.guide;
    const m = parseVoyage(JSON.stringify(old));
    expect(m.kind).toBe('ok'); if (m.kind === 'ok') expect(m.voyage.guide).toEqual(newGuide());
    expect(SAVE_VERSION).toBe(16);
  });
  it('a corrupt or newer save is never taken for a guide', () => {
    expect(parseVoyage('{"v":17}').kind).toBe('newer');
    expect(parseVoyage('nope').kind).toBe('corrupt');
  });
});

describe('the objective chain', () => {
  it('starts at the contract, then walks the steps in order and ends', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    c.docked = true;
    g.refresh(v, c); expect(g.step).toBe(Step.Job); expect(g.line).toMatch(/CONTRACTS/);
    const j = starterJob(v)!; expect(j).not.toBeNull();
    expect(acceptJob(v, j.key)).toBe('');
    g.refresh(v, c); expect(g.step).toBe(Step.Fit); expect(g.line).toMatch(/MODULE/);
    v.levels[1] = 1;
    g.refresh(v, c); expect(g.step).toBe(Step.Launch);
    c.docked = false; c.flying = true; v.docked = false;
    g.refresh(v, c); expect(g.step).toBe(Step.Scan);
    v.stats.scans = 1; v.stats.survey = 1;   // scanned and sold
    g.refresh(v, c); expect(g.step).toBe(Step.Jump); expect(g.line).toMatch(/PRESS M/);
    v.stats.jumps = 1; v.stats.delivered = 1;
    g.refresh(v, c); expect(g.step).toBe(-1);
    expect(g.line).toMatch(/FIRST HOUR DONE/);
    for (let i = 0; i < 12; i++) { g.update(1); g.refresh(v, c); }
    expect(g.line).toMatch(/^GOAL 2\/12: TRADE 40/);   // P15b: the goal ladder takes over from the guide
    expect(g.save.steps).toBe(ALL_STEPS);
  });
  it('a step done stays done even if its cause goes (a job abandoned)', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    v.jobs.push(starterJob(v)!); g.refresh(v, c);
    v.jobs.length = 0; g.refresh(v, c);
    expect(g.save.steps & (1 << Step.Job)).not.toBe(0);
  });
  it('says what is missing for the first module', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    g.save.steps = 1 << Step.Job; v.scrap = 5;
    g.refresh(v, c); expect(g.line).toMatch(/EARN 25 SCRAP/);
    v.scrap = 60; g.refresh(v, c); expect(g.line).toMatch(/FIT YOUR FIRST ONE/);
  });
  it('off shows nothing and restart shows it again', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    g.refresh(v, c); expect(g.lit).toBe(true);
    g.setOff(true); g.refresh(v, c); expect(g.lit).toBe(false); expect(g.tip).toBe('');
    g.restart(); g.refresh(v, c); expect(g.lit).toBe(true);
  });
  it('out of fuel comes first and names the way out', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    c.flying = true; c.docked = false; c.fuel = 1; c.fuelNeed = 20;
    g.refresh(v, c); expect(g.line).toMatch(/OUT OF FUEL.*RESERVE JUMP/);
    c.scooping = true; g.refresh(v, c); expect(g.line).not.toMatch(/OUT OF FUEL/);
  });
});

describe('starter safety', () => {
  it('holds until the second station is docked at or 20 minutes have passed', () => {
    const v = fresh(); expect(starterSafe(v)).toBe(true);
    v.clock = 1199; expect(starterSafe(v)).toBe(true);
    v.clock = 1200; expect(starterSafe(v)).toBe(false);
    v.clock = 100; v.docks.push(5); expect(starterSafe(v)).toBe(false);
  });
});

describe('tips', () => {
  it('show once, one at a time, fade, and are remembered', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    c.flying = true; c.docked = false; c.flown = 5; c.hostiles = 1;
    g.refresh(v, c); expect(g.tip).toMatch(/SPACE OR LEFT MOUSE/);
    g.update(1); expect(g.tipK).toBe(1);
    g.update(TIP_S - 1.2); expect(g.tipK).toBeGreaterThan(0); expect(g.tipK).toBeLessThan(1);
    g.update(2); expect(g.tip).toBe('');
    for (let i = 0; i < 4; i++) { g.update(1); g.refresh(v, c); }
    expect(g.tip).not.toMatch(/SPACE OR LEFT MOUSE/);   // never again
    expect(g.tip).toMatch(/MOUSE STEERS/);   // the next one
  });
  it('none while docked or paused, none when off', () => {
    const v = fresh(), g = new Guide(), c = newGuideCtx();
    c.hostiles = 2; c.flying = false; g.refresh(v, c); expect(g.tip).toBe('');
    c.flying = true; g.setOff(true); g.refresh(v, c); expect(g.tip).toBe('');
  });
  it('the trade tip is given once', () => {
    const g = new Guide(); expect(g.takeTradeTip()).toMatch(/TRADE/); expect(g.takeTradeTip()).toBe('');
  });
});

describe('the starter contract', () => {
  it('is offered first at the start station of a fresh voyage, goes to a safe station and is issued on consignment', () => {
    const v = fresh(), b = boardFor(v);
    expect(b[0].key.endsWith(`:${STARTER_KEY}`)).toBe(true);
    expect(b.length).toBeLessThanOrEqual(3);
    expect(acceptJob(v, b[0].key)).toBe('');
    expect(v.cargo[b[0].com]).toBe(b[0].units);   // the goods came free
    expect(b[0].reward).toBeGreaterThan(60);
  });
  it('is gone once a job has been taken or done', () => {
    const v = fresh(); v.done.push('x'); expect(starterJob(v)).toBeNull();
  });
});
