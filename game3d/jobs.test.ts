import { describe, expect, it } from 'vitest';
import { repLabel, repPriceMod, applyRep } from '../src/game/contracts';
import { WREN } from '../src/sim/ships';
import { N_FAC, Poi } from '../src/sim/galaxy';
import { salvagedKey } from './salvage';
import { buyPrice } from './economy';
import { JOB_DELIVER, JOB_HUNT, JOB_SURVEY, cleanJobs, type Job } from './jobSave';
import {
  ABANDON_COST, ambushSources, deliverPay, huntCapacity, huntPay, BUCKET_S, MAX_JOBS, abandonJob, acceptJob, boardFor, bucketOf, creditKills, PRACTICE_PIRACY, destinations, factionOf, jobDetail, jobProgress, jobTitle,
  readyAt, repHere, settleJobs, standingLabel, unscannedWorlds, whyNot,
  STARTER_KEY,
} from './jobs';
import { hasStation } from './stations';
import { foreignUnits } from './lots';
import { doBuy, goodRow, quoteBuy } from './trade';
import { SAVE_VERSION, Voyage, newVoyage, parseVoyage, serialiseVoyage } from './voyage';

/** A Voyage of galaxy `seed` standing docked at system `at`. */
function at(seed: number, id: number, clock = 0): Voyage {
  const v = new Voyage(seed);
  v.galaxy.arrive(id); v.docked = true; v.clock = clock;
  return v;
}
const stationed = (seed: number): number[] => Array.from({ length: 40 }, (_, i) => i).filter(i => hasStation(seed, i));
const reload = (v: Voyage): Voyage => { const r = parseVoyage(serialiseVoyage(v)); if (r.kind !== 'ok') throw new Error('reload'); return r.voyage; };
const job = (o: Partial<Job>): Job => ({ key: '0:0:0', kind: JOB_HUNT, faction: 0, from: 0, to: 0, com: 0, units: 0, kills: 5, got: 0, bodyKey: 0, bodyName: '', reward: 100, rep: 0.05, tier: 0, ...o });

describe('the offers board', () => {
  it('is the same board for the same state, over every station of 3 galaxies', () => {
    for (const seed of [1, 2, 3]) for (const id of stationed(seed)) {
      const a = boardFor(at(seed, id)), b = boardFor(at(seed, id));
      expect(b).toEqual(a);
      expect(a.length).toBeLessThanOrEqual(3);
    }
  });
  it('is empty in a system with no station', () => {
    const seed = 1, none = Array.from({ length: 40 }, (_, i) => i).find(i => !hasStation(seed, i))!;
    expect(boardFor(at(seed, none))).toEqual([]);
  });
  it('refreshes by the clock bucket', () => {
    const a = boardFor(at(1, 0, 0)), b = boardFor(at(1, 0, BUCKET_S * 3 + 1));
    expect(a.map(j => j.key)).not.toEqual(b.map(j => j.key));
    expect(bucketOf(BUCKET_S - 1)).toBe(0); expect(bucketOf(BUCKET_S)).toBe(1);
  });
  it('sends deliveries to stations of OTHER systems within jump range, which exist; pay and cost are shown', () => {
    let delivers = 0;
    for (const seed of [1, 2, 3, 4]) for (const id of stationed(seed)) for (const bucket of [0, 1, 2]) {
      const v = at(seed, id, bucket * BUCKET_S);
      for (const j of boardFor(v)) {
        expect(j.from).toBe(id);
        if (j.kind !== JOB_DELIVER) continue;
        delivers++;
        expect(j.to).not.toBe(id);
        expect(hasStation(seed, j.to)).toBe(true);
        expect(v.galaxy.dist(id, j.to)).toBeLessThanOrEqual(WREN.jumpRange);
        expect(destinations(v).some(d => d.id === j.to)).toBe(true);
        expect(j.units).toBeGreaterThanOrEqual(3); expect(j.reward).toBeGreaterThan(0);
        expect(jobDetail(v, j).join(' ')).toMatch(/LY, fuel \d+/);
        expect(jobTitle(v, j)).toContain(v.galaxy.systems[j.to].name);
      }
    }
    expect(delivers).toBeGreaterThan(10);
  });
  it('offers survey commissions of unscanned worlds within range, and hunts', () => {
    const kinds = new Set<number>();
    for (const seed of [1, 2, 3]) for (const id of stationed(seed)) for (const bucket of [0, 1, 2, 3]) {
      const v = at(seed, id, bucket * BUCKET_S);
      for (const j of boardFor(v)) {
        kinds.add(j.kind);
        if (j.kind === JOB_SURVEY) {
          expect(unscannedWorlds(v.galaxy, j.to).some(w => w.key === j.bodyKey && w.name === j.bodyName)).toBe(true);
          expect(j.to === id || v.galaxy.dist(id, j.to) <= WREN.jumpRange).toBe(true);
          expect(j.reward).toBeGreaterThanOrEqual(40); expect(j.reward).toBeLessThanOrEqual(76);
        }
      }
    }
    expect([...kinds].sort()).toEqual([JOB_DELIVER, JOB_HUNT, JOB_SURVEY]);
  });
  it('does not offer a job already taken or done', () => {
    const v = at(1, 0);
    const first = boardFor(v)[0];
    expect(acceptJob(v, first.key)).toBe('');
    expect(boardFor(v).some(j => j.key === first.key)).toBe(false);
    abandonJob(v, first.key);
    expect(boardFor(v).some(j => j.key === first.key)).toBe(false);
  });
});

describe('accepting and abandoning', () => {
  it('holds at most three jobs', () => {
    const v = at(1, 0);
    for (let b = 0; b < 4; b++) { v.clock = b * BUCKET_S; for (const j of boardFor(v)) acceptJob(v, j.key); }
    expect(v.jobs.length).toBe(MAX_JOBS);
    v.clock = 9 * BUCKET_S;
    const j = boardFor(v)[0];
    expect(acceptJob(v, j.key)).toBe('THREE JOBS ALREADY ACTIVE');
    expect(v.jobs.length).toBe(MAX_JOBS);
  });
  it('tier 1 jobs need standing 0.1 or more', () => {
    const v = at(1, 0);
    let found: Job | null = null;
    for (let b = 0; b < 40 && !found; b++) { v.clock = b * BUCKET_S; found = boardFor(v).find(j => j.tier === 1) ?? null; }
    expect(found).not.toBeNull();
    expect(whyNot(v, found!)).toBe('NEEDS FRIENDLY STANDING');
    expect(acceptJob(v, found!.key)).toBe('NEEDS FRIENDLY STANDING');
    v.rep[found!.faction] = 0.1;
    expect(acceptJob(v, found!.key)).toBe('');
  });
  it('a job that is not on the board cannot be taken', () => { expect(acceptJob(at(1, 0), '0:77:1')).toBe('NO LONGER OFFERED'); });
  it('abandoning costs a little standing with its faction only, and removes the job', () => {
    const v = at(1, 0);
    v.jobs.push(job({ faction: 2 }));
    expect(abandonJob(v, '0:0:0')).toBe(true);
    expect(v.jobs.length).toBe(0);
    expect(v.rep[2]).toBeCloseTo(-ABANDON_COST); expect(v.rep[0]).toBe(0);
    expect(abandonJob(v, '0:0:0')).toBe(false);
  });
});

describe('deliveries', () => {
  const setup = (): { v: Voyage; j: Job } => {
    const v = at(1, 0), j = boardFor(v).find(x => x.kind === JOB_DELIVER) ?? (() => { throw new Error('no deliver'); })();
    v.done.push("7:0:0", "7:0:1");   // past the consigned first jobs
    expect(acceptJob(v, j.key)).toBe('');
    return { v, j };
  };
  const find = (): { seed: number; at: number; key: string } => {
    for (const seed of [1, 2, 3, 4, 5]) for (const id of stationed(seed)) for (let b = 0; b < 6; b++) {
      const v = at(seed, id, b * BUCKET_S), j = boardFor(v).find(x => x.kind === JOB_DELIVER && x.tier === 0);
      if (j) return { seed, at: id, key: j.key };
    }
    throw new Error('none');
  };
  it('is refused with too few goods and paid with enough, consuming them', () => {
    const f = find(), v = at(f.seed, f.at, Number(f.key.split(':')[1]) * BUCKET_S);
    expect(acceptJob(v, f.key)).toBe('');
    const j = v.jobs[0];
    // go to the destination
    v.galaxy.arrive(j.to); v.docked = true;
    v.cargo[j.com] = j.units - 1; v.paid[j.com] = 10;
    expect(settleJobs(v)).toEqual([]);
    expect(v.jobs.length).toBe(1); expect(v.scrap).toBe(0);
    v.cargo[j.com] = j.units + 2; v.paid[j.com] = 30;
    const scrap = v.scrap, delivered = v.stats.delivered, rep = v.rep[j.faction];
    const lines = settleJobs(v);
    expect(lines.length).toBe(1);
    expect(v.cargo[j.com]).toBe(2);
    expect(v.scrap).toBe(scrap + j.reward);
    expect(v.stats.delivered).toBe(delivered + j.units);
    expect(v.rep[j.faction]).toBeGreaterThan(rep);
    expect(v.jobs.length).toBe(0);
  });
  it('is not paid at the wrong station or while flying', () => {
    const { v, j } = setup();
    v.cargo[j.com] = j.units;
    expect(settleJobs(v)).toEqual([]);           // at the origin
    v.galaxy.arrive(j.to); v.docked = false;
    expect(settleJobs(v)).toEqual([]);           // not docked
    expect(v.jobs.length).toBe(1);
  });
  it('is not paid twice by a reload', () => {
    const f = find(), v = at(f.seed, f.at, Number(f.key.split(':')[1]) * BUCKET_S);
    acceptJob(v, f.key);
    const j = v.jobs[0];
    v.galaxy.arrive(j.to); v.docked = true; v.cargo[j.com] = j.units; v.paid[j.com] = 5;
    const before = serialiseVoyage(v);
    expect(settleJobs(v).length).toBe(1);
    const after = serialiseVoyage(v), w = reload(v);
    expect(settleJobs(w)).toEqual([]);
    expect(w.scrap).toBe(v.scrap);
    // a save from before the payment pays once, and the paid one never again
    const old = reload(parseVoyage(before).kind === 'ok' ? (parseVoyage(before) as { voyage: Voyage }).voyage : v);
    expect(settleJobs(old).length).toBe(1);
    expect(settleJobs(old)).toEqual([]);
    expect(after).toContain('"jobs":[]');
  });
  it('goods bought at the destination never settle it; goods from elsewhere do', () => {
    const { v, j } = setup(), from = v.galaxy.st.current;
    v.scrap = 5000; v.galaxy.arrive(j.to); v.docked = true;
    expect(doBuy(v, j.com, j.units).n).toBe(j.units);        // bought at the destination
    expect(readyAt(v, j, j.to)).toBe(false);
    expect(settleJobs(v)).toEqual([]);
    expect(jobProgress(v, j)).toContain(`0/${j.units}`);
    v.galaxy.arrive(from); v.docked = true;
    expect(doBuy(v, j.com, j.units).n).toBe(j.units);        // bought at the origin: carried
    expect(v.cargo[j.com]).toBe(2 * j.units);
    v.galaxy.arrive(j.to); v.docked = true;
    expect(readyAt(v, j, j.to)).toBe(true);
    expect(settleJobs(v).length).toBe(1);
    expect(v.cargo[j.com]).toBe(j.units);                    // the locally bought units stay
    expect(v.lots[j.com][j.to]).toBe(j.units);
  });
  it('the lots survive a reload and an older save loads with the goods counted as from elsewhere', () => {
    const { v, j } = setup(); v.scrap = 5000;
    doBuy(v, j.com, 3);
    const w = reload(v), at0 = v.galaxy.st.current;
    expect(w.lots[j.com][at0]).toBe(3);
    const o = JSON.parse(serialiseVoyage(v)); o.v = 9; delete o.lots;
    const r = parseVoyage(JSON.stringify(o));
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(foreignUnits(r.voyage.lots, r.voyage.cargo, j.com, at0)).toBe(3);
  });
  it('the cargo for a delivery is lost with the ship, the job stays', async () => {
    const { onDestroyed } = await import('./voyage');
    const { v, j } = setup();
    v.cargo[j.com] = j.units;
    const store = { m: new Map<string, string>(), getItem(k: string) { return this.m.get(k) ?? null; }, setItem(k: string, x: string) { this.m.set(k, x); }, removeItem(k: string) { this.m.delete(k); } };
    onDestroyed(v, store, 1);
    expect(v.cargo[j.com]).toBe(0); expect(v.jobs.length).toBe(1);
  });
});

describe('hunts', () => {
  it('count kills only after acceptance and only in the contract system', () => {
    const v = at(1, 0), j = job({ from: 0, to: 0, kills: 4 });
    expect(creditKills(v, 3, 0)).toBe(0);            // before it was taken: lifetime only
    expect(v.stats.kills).toBe(3);
    v.jobs.push(j);
    expect(creditKills(v, 2, 5)).toBe(0);            // another system
    expect(j.got).toBe(0);
    expect(creditKills(v, 2, 0)).toBe(2);
    expect(jobProgress(v, j)).toBe('2/4 DESTROYED');
    expect(settleJobs(v)).toEqual([]);
    creditKills(v, 9, 0);
    expect(j.got).toBe(4);
    expect(v.stats.kills).toBe(3 + 2 + 2 + 9);
  });
  it('a kill counts toward one hunt only, the oldest unfinished one', () => {
    const v = at(1, 0), a = job({ key: 'a', from: 0, to: 0, kills: 4 }), b = job({ key: 'b', from: 0, to: 0, kills: 4 });
    v.jobs.push(a, b);
    expect(creditKills(v, 3, 0)).toBe(3);
    expect([a.got, b.got]).toEqual([3, 0]);
    expect(creditKills(v, 3, 0)).toBe(3);                 // one finishes the first, two start the second
    expect([a.got, b.got]).toEqual([4, 2]);
  });
  it('practice (F) kills count only where piracy is high, and not for the lifetime kills otherwise', () => {
    const v = at(1, 0), a = job({ key: 'a', from: 0, to: 0, kills: 4 });
    v.jobs.push(a);
    v.galaxy.st.sys[0].piracy = 0.2;
    expect(creditKills(v, 3, 0, true)).toBe(0);
    expect(a.got).toBe(0); expect(v.stats.kills).toBe(0);
    v.galaxy.st.sys[0].piracy = PRACTICE_PIRACY;
    expect(creditKills(v, 3, 0, true)).toBe(3);
    expect(a.got).toBe(3); expect(v.stats.kills).toBe(3);
    expect(creditKills(v, 5, 0, false)).toBe(1);          // an ambush kill: always
    expect(v.stats.kills).toBe(8);
  });
  it('is paid on docking at the issuing station once, with standing', () => {
    const v = at(1, 0);
    v.jobs.push(job({ kills: 2, got: 2, reward: 90, rep: 0.08 }));
    const lines = settleJobs(v);
    expect(lines.length).toBe(1);
    expect(v.scrap).toBe(90); expect(v.rep[0]).toBeCloseTo(0.08);
    expect(settleJobs(reload(v))).toEqual([]);
    expect(reload(v).scrap).toBe(90);
  });
  it('is not paid away from its system or before it is done', () => {
    const v = at(1, 0);
    v.jobs.push(job({ kills: 3, got: 2 }));
    expect(settleJobs(v)).toEqual([]);
    v.jobs[0].got = 3;
    v.galaxy.arrive(7);
    expect(settleJobs(v)).toEqual([]);
  });
});

describe('survey commissions', () => {
  it('pay on docking at the issuing station after the world is scanned there, once', () => {
    let s: { v: Voyage; j: Job } | null = null;
    for (let b = 0; b < 30 && !s; b++) { const v = at(1, 0, b * BUCKET_S), j = boardFor(v).find(x => x.kind === JOB_SURVEY); if (j) s = { v, j }; }
    expect(s).not.toBeNull();
    const { v, j } = s!;
    expect(acceptJob(v, j.key)).toBe('');
    expect(jobProgress(v, j)).toBe('NOT YET SCANNED');
    expect(settleJobs(v)).toEqual([]);
    (v.galaxy.st.scanned[j.to] ??= []).push(j.bodyKey);
    expect(jobProgress(v, j)).toContain('CHARTED');
    v.galaxy.arrive(j.to === 0 ? 3 : j.to);
    if (j.to !== 0) { expect(settleJobs(v)).toEqual([]); }   // not at the issuing station
    v.galaxy.arrive(0);
    expect(settleJobs(v).length).toBe(1);
    expect(v.scrap).toBe(j.reward);
    expect(settleJobs(v)).toEqual([]);
    expect(unscannedWorlds(v.galaxy, j.to).some(w => w.key === j.bodyKey)).toBe(false);
  });
});

describe('standing', () => {
  it('spreads to friends and enemies through the galaxy relations', () => {
    const v = at(1, 0), rel = v.galaxy.st.rel;
    applyRep(v.rep, 1, 0.1, rel);
    expect(v.rep[1]).toBeCloseTo(0.1);
    for (let f = 0; f < N_FAC; f++) if (f !== 1) expect(v.rep[f]).toBeCloseTo(0.04 * rel[N_FAC + f]);
    expect(rel.some((r, i) => i !== 5 && Math.abs(r) > 0.1)).toBe(true);
  });
  it('labels and the system faction', () => {
    const v = at(1, 0);
    expect(standingLabel(v)).toBe('NEUTRAL');
    v.rep[factionOf(v)] = 0.3;
    expect(standingLabel(v)).toBe(repLabel(0.3)); expect(standingLabel(v)).toBe('FRIENDLY');
    expect(repHere(v)).toBe(0.3);
  });
  it('moves buy prices by up to 12% and never lets buy-then-sell gain; selling is untouched', () => {
    const v = at(1, 0), g = v.galaxy;
    const base = buyPrice(g, 3, 0);
    expect(repPriceMod(1)).toBeCloseTo(0.88); expect(repPriceMod(-1)).toBeCloseTo(1.12);
    v.rep[factionOf(v)] = 1;
    expect(goodRow(v, 3).buy).toBeLessThan(base);
    expect(goodRow(v, 3).buy).toBeGreaterThanOrEqual(Math.round(base * 0.88) - 1);
    v.rep[factionOf(v)] = -1;
    expect(goodRow(v, 3).buy).toBeGreaterThan(base);
    expect(goodRow(v, 3).buy).toBeLessThanOrEqual(Math.round(base * 1.12) + 1);
    for (const r of [-1, -0.3, 0, 0.5, 1]) {
      v.rep[factionOf(v)] = r;
      for (let c = 0; c < 6; c++) { const row = goodRow(v, c); expect(row.buy).toBeGreaterThan(row.sell); }
    }
    v.rep[factionOf(v)] = 1; v.scrap = 1000;
    const q = quoteBuy(v, 3, 5);
    expect(q.n).toBe(5);
  });
  it('is clamped to -1..1', () => { const v = at(1, 0); for (let i = 0; i < 100; i++) applyRep(v.rep, 0, 0.5, v.galaxy.st.rel); expect(Math.max(...v.rep)).toBeLessThanOrEqual(1); expect(Math.min(...v.rep)).toBeGreaterThanOrEqual(-1); });
});

describe('save version 9', () => {
  it('is version 9 with rep, jobs and done', () => {
    expect(SAVE_VERSION).toBe(16);
    const v = at(1, 0); v.rep[2] = 0.4; v.jobs.push(job({ key: '0:3:1' })); v.done.push('0:2:0');
    const o = JSON.parse(serialiseVoyage(v));
    expect(o.rep[2]).toBeCloseTo(0.4); expect(o.jobs.length).toBe(1); expect(o.done).toEqual(['0:2:0']);
    const w = reload(v);
    expect(w.rep[2]).toBeCloseTo(0.4); expect(w.jobs).toEqual(v.jobs); expect(w.done).toEqual(v.done);
  });
  it('a version 8 save migrates: neutral standing, no jobs, the rest unchanged', () => {
    const v = newVoyage(1); v.scrap = 55; v.cargo[1] = 4;
    const o = JSON.parse(serialiseVoyage(v));
    delete o.rep; delete o.jobs; delete o.done; o.v = 8;
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.rep).toEqual([0, 0, 0, 0]); expect(r.voyage.jobs).toEqual([]); expect(r.voyage.done).toEqual([]);
    expect(r.voyage.scrap).toBe(55); expect(r.voyage.cargo[1]).toBe(4);
  });
  it('cleans hand-made values', () => {
    const v = newVoyage(1);
    const o = JSON.parse(serialiseVoyage(v));
    o.rep = [9, -9, 'x', null]; o.done = ['bad', '1:2:0', 5];
    o.jobs = [{ key: 'x' }, { key: '0:0:0', kind: 1, from: 0, to: 0, kills: 4, got: 99, reward: 50, faction: 1, tier: 1 }, { key: '0:0:0', kind: 1, from: 0, to: 0 }, 5, { key: '0:1:0', kind: 0, from: 0, to: 999 }];
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.rep).toEqual([1, -1, 0, 0]); expect(r.voyage.done).toEqual(['1:2:0']);
    expect(r.voyage.jobs.length).toBe(2); expect(r.voyage.jobs[0].got).toBe(4); expect(r.voyage.jobs[1].to).toBe(39);
    expect(cleanJobs(new Array(9).fill(o.jobs[1]), 40, 6).length).toBe(1);
  });
  it('a new voyage has neutral standing and no jobs', () => { const v = newVoyage(1); expect(v.rep).toEqual([0, 0, 0, 0]); expect(v.jobs).toEqual([]); });
});

describe('pay (M5-T)', () => {
  it('a delivery pays 1.25 x the goods plus 6 a light year (P15b), a better job 1.5x; 9 medicine over 12.25 ly is about 455, not 615', () => {
    expect(deliverPay(3, 9, 12.25, 0)).toBe(Math.round(1.25 * 9 * 34 + 6 * 12.25));
    expect(deliverPay(3, 9, 12.25, 0)).toBeGreaterThanOrEqual(430); expect(deliverPay(3, 9, 12.25, 0)).toBeLessThanOrEqual(480);
    expect(deliverPay(3, 9, 12.25, 1)).toBe(Math.round(1.5 * (1.25 * 9 * 34 + 6 * 12.25)));
  });
  it('every offered delivery is paid 1.25 to 3.5 x the goods value (small loads over long jumps pay more per unit) over the whole of seeds 1 to 4', () => {
    let n = 0;
    for (const seed of [1, 2, 3, 4]) for (const id of stationed(seed)) for (const bucket of [0, 1, 2]) {
      const v = at(seed, id, bucket * BUCKET_S);
      for (const j of boardFor(v)) if (j.kind === JOB_DELIVER && !j.key.endsWith(`:${STARTER_KEY}`)) {
        n++; const val = [12, 18, 15, 34, 26, 48][j.com] * j.units, x = j.reward / val / (j.tier ? 1.5 : 1);
        expect(x).toBeGreaterThanOrEqual(1.25); expect(x).toBeLessThanOrEqual(3.5); expect(j.reward).toBe(deliverPay(j.com, j.units, v.galaxy.dist(id, j.to), j.tier));
      }
    }
    expect(n).toBeGreaterThan(10);
  });
  it('a hunt pays 25 to 35 a kill by piracy (x1.5 better)', () => {
    expect(huntPay(6, 0, 0)).toBe(150); expect(huntPay(6, 1, 0)).toBe(210); expect(huntPay(6, 0.42, 0)).toBe(Math.round(6 * 29.2)); expect(huntPay(4, 0.5, 1)).toBe(180);
  });
});

describe('hunts are offered only where kills can be had (M5-T)', () => {
  it('a system needs piracy at the F threshold, or an unresolved ambush beacon, and no hunt asks more kills than its source gives', () => {
    let hunts = 0, byPiracy = 0, byBeacon = 0;
    for (const seed of [1, 2, 3, 4, 5]) for (const id of stationed(seed)) for (const bucket of [0, 1, 2, 3, 4, 5]) {
      const v = at(seed, id, bucket * BUCKET_S), g = v.galaxy, cap = huntCapacity(g, id), hot = g.st.sys[id].piracy >= PRACTICE_PIRACY;
      for (const j of boardFor(v)) if (j.kind === JOB_HUNT) {
        hunts++; expect(cap).toBeGreaterThan(0); expect(j.kills).toBeLessThanOrEqual(cap);
        if (hot) byPiracy++; else { byBeacon++; expect(ambushSources(g, id)).toBeGreaterThan(0); expect(j.kills).toBeLessThanOrEqual(3 * ambushSources(g, id)); }
        expect(jobDetail(v, j).join(' ')).toMatch(hot ? /fight near here count \(F\)/ : /Kills in ambushes at distress beacons count; a fight near here does not/);
        expect(j.reward).toBe(huntPay(j.kills, Math.round(Math.min(1, Math.max(0, g.st.sys[id].piracy)) * 4) / 4, j.tier));
      }
    }
    expect(hunts).toBeGreaterThan(0); expect(byPiracy + byBeacon).toBe(hunts);
    console.log('HUNT offers', hunts, 'by piracy', byPiracy, 'by beacon only', byBeacon);
  });
  it('a resolved beacon is no source, a bait-free one never was; with none and low piracy there is no hunt at all', () => {
    const v = at(1, 0), g = v.galaxy; g.st.sys[0].piracy = 0.2;
    g.systems[0].pois = [{ kind: Poi.Beacon, x: 0, y: 0, seed: 0.2, link: -1 }, { kind: Poi.Beacon, x: 1, y: 0, seed: 0.9, link: -1 }];
    expect(ambushSources(g, 0)).toBe(1); expect(huntCapacity(g, 0)).toBe(3);
    g.recordScan(salvagedKey(0));
    expect(ambushSources(g, 0)).toBe(0); expect(huntCapacity(g, 0)).toBe(0);
    for (let b = 0; b < 12; b++) { v.clock = b * BUCKET_S; expect(boardFor(v).some(j => j.kind === JOB_HUNT)).toBe(false); }
    g.st.sys[0].piracy = 0.6; expect(huntCapacity(g, 0)).toBe(Infinity);
  });
});

describe('consignment (P1)', () => {
  it('a new voyage has 60 scrap, and the first delivery issues its goods free', () => {
    let tested = false;
    for (let seed = 1; seed < 40 && !tested; seed++) {
      const v = newVoyage(seed);
      expect(v.scrap).toBe(60);
      const j = boardFor(v).find(o => o.kind === JOB_DELIVER);
      if (!j) continue;
      expect(jobDetail(v, j).join(' ')).toContain('consignment');
      expect(acceptJob(v, j.key)).toBe('');
      expect(v.cargo[j.com]).toBe(j.units); expect(v.scrap).toBe(60); expect(v.paid[j.com]).toBe(0);
      expect(foreignUnits(v.lots, v.cargo, j.com, j.to)).toBe(j.units);
      tested = true;
    }
    expect(tested).toBe(true);
  });
  it('after two jobs done the goods are not issued', () => {
    const v = newVoyage(1); v.done.push('9:0:0', '9:0:1');
    const j = boardFor(v).find(o => o.kind === JOB_DELIVER);
    if (j) { acceptJob(v, j.key); expect(v.cargo[j.com]).toBe(0); }
  });
});
