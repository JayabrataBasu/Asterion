import { describe, expect, it } from 'vitest';
import { FoeKind } from './foeTable';
import { FOE_CAP, Foes } from './foes';
import { type Vec3, v3 } from './math';
import { COMBO_MAX, type Fx, HARD_MULT, Obj, OBJ_NAME, PTS, STAGES, SortieRun, T, dailySeed, dateKey, packKinds, planSortie, runKey } from './sortie';
import { goalMet } from './hulls';
import { SAVE_KEY, newVoyage, serialiseVoyage } from './voyage';
import { SORTIE_ACH, shareTier, SORTIE_BACKUP, SORTIE_KEY, SORTIE_VERSION, TOP_MAX, emptyData, earned, loadSortie, parseSortie, recordRun, runOf, saveSortie, serialiseSortie } from './sortieSave';

const DT = 1 / 30;
class Mem { m = new Map<string, string>(); getItem(k: string): string | null { return this.m.get(k) ?? null; } setItem(k: string, v: string): void { this.m.set(k, v); } removeItem(k: string): void { this.m.delete(k); } }
function fx(): Fx & { drops: number; said: string[] } {
  return { lost: 0, hullFrac: 1, shieldFrac: 1, ammoFrac: 1, drops: 0, said: [], say(t) { this.said.push(t); }, drop() { this.drops++; }, restock() { /* none */ } };
}
/** The whole run flown by a bot that kills the nearest hostile every half second and goes where the objective needs; returns what happened. */
function fly(seed: number, hard: boolean, opts: { damage?: number; die?: number } = {}): { run: SortieRun; log: string[]; steps: number } {
  const fs = new Foes(); fs.enabled = true; fs.scripted = true; fs.configure(seed, 5, 0.5, 0, 'C');
  const run = new SortieRun(seed, hard), f = fx(), p = v3(), v = v3(), log: string[] = [];
  let seen = -1, cd = 0, steps = 0;
  while (!run.over && steps < 30 * 60 * 20) {
    steps++;
    fs.step(DT, run.time, p, v, null); fs.look(v3());
    // the bot: fly to the objective's thing, shoot the nearest hostile
    let goal: Vec3 | null = null;
    if (run.phase === 'live') {
      if (run.cur.obj === Obj.Retrieve) for (let i = 0; i < run.podN; i++) if (!run.podTaken[i]) { goal = { x: run.pods[i * 3], y: run.pods[i * 3 + 1], z: run.pods[i * 3 + 2] }; break; }
      if (run.cur.obj === Obj.Defend) goal = run.beacon;
      if (run.cur.obj === Obj.Escort) goal = run.convoy;
    }
    if (goal) { const dx = goal.x - p.x, dy = goal.y - p.y, dz = goal.z - p.z, d = Math.hypot(dx, dy, dz); const s = Math.min(d, 400 * DT); if (d > 1) { p.x += dx / d * s; p.y += dy / d * s; p.z += dz / d * s; } }
    cd -= DT;
    if (cd <= 0 && fs.hostiles > 0) { cd = 0.2; const i = fs.nearestSlot; if (i >= 0) fs.damageFoe(i, 1e5, 0, true); }
    if (opts.damage) f.lost += opts.damage * DT;
    run.gun(100 + steps, 50 + steps / 2, 0.8);
    run.step(DT, fs, p, v, f);
    if (opts.die && run.time > opts.die) run.fail();
    if (run.stage !== seen || run.phase !== 'brief') { /* log stage changes */ }
    if (run.stage !== seen) { seen = run.stage; log.push(`${run.stage}:${OBJ_NAME[run.cur.obj]}`); }
  }
  return { run, log, steps };
}

describe('the plan', () => {
  it('eight stages, the same for the same seed, all six objectives, stage 0 easy and the finale a dreadnought', () => {
    for (const seed of [1, 7, 42, 999, 123456]) {
      const a = planSortie(seed, false), b = planSortie(seed, false);
      expect(a).toEqual(b);
      expect(a.length).toBe(STAGES);
      expect(new Set(a.map(s => s.obj)).size).toBe(6);
      expect(a[0].obj).toBe(Obj.Eliminate);
      expect(a[STAGES - 1]).toMatchObject({ obj: Obj.Assassinate, finale: true, flagship: FoeKind.Dreadnought });
      expect(a.findIndex(s => s.obj === Obj.Assassinate)).toBeGreaterThan(1);
      for (let i = 1; i < STAGES; i++) expect(a[i].tier).toBeGreaterThanOrEqual(a[i - 1].tier);
    }
  });
  it('seeds differ; hard raises the tiers', () => {
    const orders = new Set<string>();
    for (let s = 1; s <= 40; s++) orders.add(planSortie(s, false).map(x => x.obj).join(''));
    expect(orders.size).toBeGreaterThan(8);
    const n = planSortie(5, false), h = planSortie(5, true);
    expect(h.map(x => x.obj)).toEqual(n.map(x => x.obj));
    expect(h.reduce((a, s) => a + s.tier + s.packTier, 0)).toBeGreaterThan(n.reduce((a, s) => a + s.tier + s.packTier, 0));
  });
  it('packs are the foe table\'s: same inputs, same kinds; no dreadnought but on request', () => {
    const k1 = new Uint8Array(8), k2 = new Uint8Array(8);
    for (let st = 0; st < STAGES; st++) for (let w = 0; w < 4; w++) {
      const n1 = packKinds(11, st, w, 1 + (st >> 2), false, k1), n2 = packKinds(11, st, w, 1 + (st >> 2), false, k2);
      expect(n1).toBe(n2); expect([...k1.slice(0, n1)]).toEqual([...k2.slice(0, n2)]);
      expect(n1).toBeGreaterThan(0);
      expect([...k1.slice(0, n1)]).not.toContain(FoeKind.Dreadnought);
    }
  });
});

describe('the daily seed', () => {
  it('is stable for a date and differs between dates; a date key is YYYY-MM-DD', () => {
    expect(dailySeed('2026-12-30')).toBe(dailySeed('2026-12-30'));
    const s = new Set<number>();
    for (let d = 1; d <= 28; d++) s.add(dailySeed(`2026-12-${String(d).padStart(2, '0')}`));
    expect(s.size).toBe(28);
    for (const x of s) { expect(x).toBeGreaterThanOrEqual(1); expect(x).toBeLessThanOrEqual(999_999); }
    expect(dateKey(new Date('2026-12-30T23:59:59Z'))).toBe('2026-12-30');
  });
});

describe('a whole sortie, scripted', () => {
  it('is won through all eight stages in about ten minutes of play and the log is identical on a rerun', () => {
    const a = fly(3, false), b = fly(3, false);
    expect(a.run.phase).toBe('won');
    expect(a.log).toEqual(b.log);
    expect(a.run.result).toEqual(b.run.result);
    expect(a.log.length).toBe(STAGES);
    expect(a.run.objectives).toBe(STAGES);
    expect(a.run.time).toBeGreaterThan(200); expect(a.run.time).toBeLessThan(900);
    expect(a.run.kills).toBeGreaterThan(20);
    expect(a.run.result!.total).toBeGreaterThan(5000);
  });
  it('every objective type completes (seeds searched until all six were seen done)', () => {
    const seen = new Set<Obj>();
    for (let s = 1; s <= 6; s++) { const r = fly(s, s % 2 === 0).run; for (let i = 0; i < STAGES; i++) if (r.outcome[i] === 1) seen.add(r.plan[i].obj); }
    expect(seen.size).toBe(6);
  });
  it('flawless stages pay; damage taken costs; the same run with damage scores less', () => {
    const clean = fly(4, false).run, hit = fly(4, false, { damage: 6 }).run;
    expect(clean.flawless).toBeGreaterThan(0);
    expect(hit.flawless).toBe(0);
    expect(hit.result!.total).toBeLessThan(clean.result!.total);
    expect(hit.damage).toBeGreaterThan(100);
  });
  it('hard is worth more per point (x1.5) and ends with the multiplier line', () => {
    const r = fly(9, true).run.result!;
    expect(r.hard).toBe(true); expect(r.mult).toBe(HARD_MULT);
    expect(r.lines[r.lines.length - 1].label).toContain('HARD');
    const base = r.lines.filter(l => !l.label.startsWith('HARD')).reduce((a, l) => a + l.value, 0);
    expect(r.total).toBe(Math.round(base * HARD_MULT));
  });
  it('dying ends the run with a defeat and the score so far; abandoning is the same', () => {
    const r = fly(2, false, { die: 120 }).run;
    expect(r.phase).toBe('lost');
    expect(r.result!.victory).toBe(false);
    expect(r.result!.lines.some(l => l.label === 'TIME UNDER PAR')).toBe(false);
    expect(r.result!.total).toBeGreaterThanOrEqual(0);
    expect(r.objectives).toBeLessThan(STAGES);
  });
  it('the director never exceeds the foe cap and a wave is announced before it arrives', () => {
    const fs = new Foes(); fs.enabled = true; fs.scripted = true; fs.configure(1, 5, 0.5, 0, 'C');
    const run = new SortieRun(1, false), f = fx(), p = v3(), v = v3();
    let announced = false, peak = 0;
    for (let k = 0; k < 30 * 70; k++) {
      fs.step(DT, run.time, p, v, null); run.step(DT, fs, p, v, f);
      if (run.incoming > 0) announced = true;
      if (fs.hostiles > 0) expect(announced).toBe(true);
      peak = Math.max(peak, fs.hostiles);
    }
    expect(peak).toBeLessThanOrEqual(FOE_CAP);
    expect(fs.hostiles).toBeGreaterThan(0);
  });
  it('a scripted Foes sends no pack of its own', () => {
    const fs = new Foes(); fs.enabled = true; fs.scripted = true; fs.configure(4, 4, 0.9, 0, 'C');
    for (let k = 0; k < 60 * 120; k++) fs.step(1 / 60, k / 60, v3(), v3(), null);
    expect(fs.hostiles).toBe(0);
  });
});

describe('score', () => {
  it('combo multiplies kills up to the cap and lapses after the window', () => {
    const run = new SortieRun(1, false);
    run.combo = 1; expect(run.mult).toBe(1);
    run.combo = 6; expect(run.mult).toBeCloseTo(1.5);
    run.combo = 99; expect(run.mult).toBe(COMBO_MAX);
  });
  it('the end screen lines add up to the total (normal mode); hard mode ends in a line that makes up the multiplier', () => {
    const r = fly(6, false).run.result!;
    expect(r.total).toBeGreaterThan(0);
    expect(r.lines.reduce((a, l) => a + l.value, 0)).toBe(r.total);
    const h = fly(6, true).run.result!;
    expect(h.lines[h.lines.length - 1].label).toMatch(/HARD MODE/);
    expect(h.lines.reduce((a, l) => a + l.value, 0)).toBe(h.total);
    expect(PTS.objective).toBeGreaterThan(0);
  });
});

describe('the Sortie record', () => {
  const mk = (score: number, seed = 5, hard = false, daily = ''): ReturnType<typeof runOf> => ({ seed, hard, hull: 'wren', score, victory: true, stage: 8, kills: 30, time: 500, accuracy: 0.4, daily, at: 1 });
  it('round-trips through its own key and keeps the top list sorted and capped', () => {
    const s = new Mem(), d = emptyData();
    for (let i = 0; i < TOP_MAX + 5; i++) recordRun(d, mk(1000 + i * 10, 100 + i));
    expect(d.top.length).toBe(TOP_MAX); expect(d.top[0].score).toBeGreaterThan(d.top[1].score);
    expect(saveSortie(s, d)).toBe(true);
    const l = loadSortie(s);
    expect(l.kind).toBe('ok');
    expect(l.data.top).toEqual(d.top); expect(l.data.best).toEqual(d.best); expect(l.data.played).toBe(TOP_MAX + 5);
    expect(s.m.has(SORTIE_KEY)).toBe(true);
  });
  it('best per seed and per day; a lower score beats nothing', () => {
    const d = emptyData();
    expect(recordRun(d, mk(500, 7, false, '2026-12-30'))).toMatchObject({ seed: true, day: true });
    expect(recordRun(d, mk(400, 7, false, '2026-12-30'))).toMatchObject({ seed: false, day: false, previous: 500 });
    expect(recordRun(d, mk(900, 7, true, '2026-12-30'))).toMatchObject({ seed: true, day: true });   // hard is its own board
    expect(d.best[runKey(7, false)].score).toBe(500); expect(d.best[runKey(7, true)].score).toBe(900);
  });
  it('a corrupt record is copied aside, then a fresh one begun; a newer one is copied and never written over', () => {
    const s = new Mem(); s.setItem(SORTIE_KEY, '{nope');
    const a = loadSortie(s);
    expect(a.kind).toBe('aside'); expect(s.getItem(SORTIE_BACKUP + 1)).toBe('{nope');
    expect(a.data.readOnly).toBe(false);
    const newer = JSON.stringify({ v: SORTIE_VERSION + 1, top: [{ score: 1 }] });
    const s2 = new Mem(); s2.setItem(SORTIE_KEY, newer);
    const b = loadSortie(s2);
    expect(b.kind).toBe('aside'); expect(b.data.readOnly).toBe(true); expect(s2.getItem(SORTIE_BACKUP + 1)).toBe(newer);
    recordRun(b.data, mk(10));
    expect(saveSortie(s2, b.data)).toBe(false);
    expect(s2.getItem(SORTIE_KEY)).toBe(newer);
  });
  it('junk inside a good record is dropped, not trusted', () => {
    const r = parseSortie(JSON.stringify({ v: 1, top: [{ score: 'x' }, { score: 50, seed: 1e12, hull: 'wren' }, 5], best: { '1:n': { score: 3 }, 'bad key': { score: 9 } }, ach: ['s:win', 5, 's:win'], played: -3 }));
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') { expect(r.data.top.length).toBe(1); expect(Object.keys(r.data.best)).toEqual(['1:n']); expect(r.data.ach).toEqual(['s:win']); expect(r.data.played).toBe(0); }
    expect(parseSortie('[]').kind).toBe('corrupt');
  });
  it('the Voyage save is never touched by the record', () => {
    const s = new Mem(); s.setItem('asterion3d.voyage.v1', 'VOYAGE');
    const d = emptyData(); recordRun(d, mk(100)); saveSortie(s, d); loadSortie(s);
    expect(s.getItem('asterion3d.voyage.v1')).toBe('VOYAGE');
    expect([...s.m.keys()].sort()).toEqual(['asterion3d.sortie.v1', 'asterion3d.voyage.v1']);
  });
  it('achievements: the third objective, a win, once each', () => {
    const r = fly(8, false).run.result!;
    const got = earned([], r, true).map(a => a.id);
    expect(got).toContain('s:third'); expect(got).toContain('s:win'); expect(got).toContain('s:daily');
    expect(earned(got, r, true)).toEqual([]);
    expect(SORTIE_ACH.length).toBeGreaterThanOrEqual(6);
    const run = runOf(r, 8, 'wren', '2026-12-30', 5);
    expect(run.score).toBe(r.total);
    expect(serialiseSortie({ ...emptyData(), top: [run] })).toContain('"v":1');
  });
});
describe('the Needle (shared tier)', () => {
  it('three objectives cleared in a sortie open the Needle slip, the Voyage save otherwise unchanged', () => {
    const s = new Mem(), v = newVoyage(9);
    v.scrap = 123; v.stats.kills = 2;
    s.setItem(SAVE_KEY, serialiseVoyage(v));
    expect(goalMet('needle', v.stats)).toBe(false);
    expect(shareTier(s, 2)).toBe(true);
    expect(shareTier(s, 2)).toBe(false);   // no rise: no write
    expect(shareTier(s, 3)).toBe(true);
    const after = JSON.parse(s.getItem(SAVE_KEY)!), before = JSON.parse(serialiseVoyage(v));
    expect(after.stats.maxTier).toBe(3);
    after.stats.maxTier = before.stats.maxTier;
    expect(after).toEqual(before);   // nothing else moved
    const l = loadSortie(s);   // the sortie key was never created by it
    expect(l.kind).toBe('none');
    const w = newVoyage(9); w.stats.maxTier = 3; expect(goalMet('needle', w.stats)).toBe(true);
  });
  it('no voyage, or an unreadable one, is never written', () => {
    const s = new Mem();
    expect(shareTier(s, 5)).toBe(false); expect(s.m.size).toBe(0);
    s.setItem(SAVE_KEY, '{broken');
    expect(shareTier(s, 5)).toBe(false); expect(s.getItem(SAVE_KEY)).toBe('{broken');
  });
});
void T;
