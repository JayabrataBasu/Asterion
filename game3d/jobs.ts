/** Contracts and standing in a Voyage (blueprint A10, M5 E6): the offers board of a station, the active list, progress,
 *  payment and standing. The 2D rules are src/game/contracts.ts (offers, canAccept, hunted, huntDone, applyRep,
 *  repPriceMod, repLabel), used as they are. The 3D adaptations:
 *   - a system has usually ONE station, so a Deliver job goes to the station of ANOTHER system within the Wren's jump range
 *     (the chart's stations); pay uses the chart distance in light years in place of sectors; it completes on docking at that
 *     station with the goods in the hold (they are used up, scrap and standing paid, the lifetime `delivered` stat raised);
 *   - a Hunt job counts the hostiles destroyed in fights (ambush; F only where piracy is 0.5 or more, one hunt per kill) in the issuing system from the moment it was accepted; it
 *     is paid on docking at the issuing station (the only one of the system);
 *   - a Survey commission [NEW]: chart a named world nobody has scanned, in a system within range; paid at the issuing station.
 *  Pure over a Voyage: the page saves at once after each change. */
import { applyRep, canAccept, hunted, huntDone, offers, repLabel, CKind, type Contract } from '../src/game/contracts';
import { Galaxy, COMMODITIES, Poi } from '../src/sim/galaxy';
import { hash2 } from '../src/core/util';
import { WREN } from '../src/sim/ships';
import { addDelivered } from './economy';
import { UNKNOWN, addLot, foreignUnits, removeForeign } from './lots';
import { DONE_MAX, JOB_DELIVER, JOB_HUNT, JOB_SURVEY, MAX_JOBS, type Job } from './jobSave';
import { bodyKey } from './scan';
import { AMBUSH_FOES, ambushAt, salvagedKey } from './salvage';
import { SCALE } from './scale';
import { starterTarget } from './starter';
import { HOME_SYSTEM, type LocalSystem, makeSystem } from './system';
import { hasStation, nameOf, stationTypeOf } from './stations';
import { HOLD_CAP, type Voyage } from './voyage';

export { MAX_JOBS, JOB_DELIVER, JOB_HUNT, JOB_SURVEY };
/** The board refreshes every this many seconds of the Voyage clock. */
export const BUCKET_S = 600;
/** Standing needed for the better (tier 1) jobs, from contracts.canAccept. */
export const TIER_REP = 0.1;
/** Standing lost with the issuing faction for walking away from a job. */
export const ABANDON_COST = 0.02;
/** Chart light years to the world units the 2D offers() formula divides by 1200 (kept so offers() still places the jobs; the pay is NOT
 *  its pay, see below). */
const LY = 50;
/** The goods' base prices (the Galaxy's, fixed here so a board does not move with the market). */
const UNIT_VALUE = [12, 18, 15, 34, 26, 48];
/** Pay (M5-T). The 2D pay (units x value x (1.5 + distance/1200)) gave 615 scrap for 9 medicine over 12.25 ly, 2x the goods, against +119 for the best
 *  full-hold trade run. Now: a delivery pays DELIVER_VALUE_K x the goods' base value plus DELIVER_PER_LY a light year (9 medicine over 12.25 ly: 398);
 *  a hunt pays HUNT_BASE + HUNT_PIRACY x piracy (0..1) a kill (25..35); a better (tier 1) job pays 1.5x. */
export const DELIVER_VALUE_K = 1.1, DELIVER_PER_LY = 5, HUNT_BASE = 25, HUNT_PIRACY = 10, TIER_PAY = 1.5;
export const deliverPay = (com: number, units: number, ly: number, tier: number): number => Math.round((DELIVER_VALUE_K * units * (UNIT_VALUE[com] ?? 20) + DELIVER_PER_LY * ly) * (tier ? TIER_PAY : 1));
export const huntPay = (kills: number, piracy: number, tier: number): number => Math.round(kills * (HUNT_BASE + HUNT_PIRACY * Math.min(1, Math.max(0, piracy))) * (tier ? TIER_PAY : 1));
export const SURVEY_BASE = 40, SURVEY_PER_LY = 2.5, SURVEY_REP = 0.04;   // 40 to 75 scrap (M5-T)

export const bucketOf = (clock: number): number => Math.max(0, Math.floor(clock / BUCKET_S));
export const factionOf = (v: Voyage, system = v.galaxy.st.current): number => v.galaxy.systems[system]?.faction ?? 0;
export const factionName = (v: Voyage, f: number): string => v.galaxy.factions[f] ?? '?';
/** Standing with the faction of the system the ship is in. */
export const repHere = (v: Voyage): number => v.rep[factionOf(v)] ?? 0;
export const standingLabel = (v: Voyage, f = factionOf(v)): string => repLabel(v.rep[f] ?? 0);
/** `THE CONCORD OF VEYR: FRIENDLY`. */
export const standingLine = (v: Voyage): string => `STANDING  ${factionName(v, factionOf(v))}: ${standingLabel(v)}`;

/** A job as the 2D contracts module sees it (tier, kills, base, deliver destination). */
function asContract(j: Job): Contract {
  return { kind: j.kind === JOB_HUNT ? CKind.Hunt : CKind.Deliver, faction: j.faction, sys: j.kind === JOB_DELIVER ? j.to : j.from, fromX: j.from, fromY: 0, toX: j.to, toY: 0,
    com: j.com, units: j.units, kills: j.kills, base: 0, reward: j.reward, rep: j.rep, tier: j.tier };
}

export interface Dest { id: number; name: string; system: string; distance: number; fuel: number }
/** The stations of other systems within jump range of the current one. */
export function destinations(v: Voyage): Dest[] {
  const g = v.galaxy, here = g.st.current, out: Dest[] = [];
  for (const s of g.systems) {
    if (s.id === here || !hasStation(g.seed, s.id)) continue;
    const d = g.dist(here, s.id);
    if (d <= WREN.jumpRange) out.push({ id: s.id, name: nameOf(s, stationTypeOf(g.seed, s.id)), system: s.name, distance: d, fuel: Galaxy.jumpFuel(d, WREN.fuelBurn) });
  }
  return out;
}
export function destOf(v: Voyage, id: number): Dest | null {
  const g = v.galaxy, s = g.systems[id];
  if (!s || !hasStation(g.seed, id)) return null;
  const d = g.dist(g.st.current, id);
  return { id, name: nameOf(s, stationTypeOf(g.seed, id)), system: s.name, distance: d, fuel: Galaxy.jumpFuel(d, WREN.fuelBurn) };
}

const made = new Map<string, LocalSystem>();
function systemOf(g: Galaxy, id: number): LocalSystem {
  const k = `${g.seed}:${id}`;
  let s = made.get(k);
  if (!s) { if (made.size >= 12) made.clear(); s = id === HOME_SYSTEM ? makeSystem() : makeSystem(g.systems[id], g.seed); made.set(k, s); }
  return s;
}

/** The unscanned worlds (planets) of a system, by scan key. */
export function unscannedWorlds(g: Galaxy, id: number): { key: number; name: string }[] {
  const sys = systemOf(g, id), done = g.st.scanned[id] ?? [], out: { key: number; name: string }[] = [];
  for (const b of sys.bodies) {
    if (b.rogue !== undefined) continue;
    const key = bodyKey(b.seed, Math.round(b.radius / SCALE.radiusK));
    if (!done.includes(key)) out.push({ key, name: `${b.name} ${b.label}` });
  }
  return out;
}

/** Ambush sources in a system: distress beacons that are bait (ambushAt) and not yet resolved. Each gives AMBUSH_FOES kills, once. */
export function ambushSources(g: Galaxy, system: number): number {
  const done = g.st.scanned[system] ?? [];
  let n = 0;
  (g.systems[system]?.pois ?? []).forEach((p, i) => { if (p.kind === Poi.Beacon && ambushAt(p.seed) && !done.includes(salvagedKey(i))) n++; });
  return n;
}
/** The kills a hunt offered in `system` could ever get: unlimited where F fights count (piracy >= PRACTICE_PIRACY), else AMBUSH_FOES for each
 *  unresolved ambush source. 0: no hunt is offered there (M5-T: a hunt is offered only where kills are obtainable). */
export function huntCapacity(g: Galaxy, system: number): number {
  if ((g.st.sys[system]?.piracy ?? 0) >= PRACTICE_PIRACY) return Infinity;
  return ambushSources(g, system) * AMBUSH_FOES;
}

const piracyOf = (v: Voyage): number => Math.round(Math.min(1, Math.max(0, v.galaxy.st.sys[v.galaxy.st.current]?.piracy ?? 0)) * 4) / 4;

/** The first contract of a voyage (review P1: it teaches the loop): from the start station, six units of FOOD on consignment to
 *  the nearest safe station in range (starter.ts), paid well enough to fit a first module on top of the scrap held. Offered
 *  at the start station until the voyage has taken or done any job; null elsewhere or when no safe station is in range. */
export const STARTER_KEY = 'S';
export const STARTER_UNITS = 6, STARTER_COM = 0;
export function starterJob(v: Voyage): Job | null {
  const g = v.galaxy, here = g.st.current;
  if (here !== HOME_SYSTEM || v.done.length > 0 || v.jobs.length > 0 || !hasStation(g.seed, here)) return null;
  const t = starterTarget(g.seed);
  if (!t) return null;
  const key = `${here}:${STARTER_KEY}`;
  if (v.done.includes(key)) return null;
  return { key, kind: JOB_DELIVER, faction: factionOf(v, here), from: here, to: t.id, com: STARTER_COM, units: STARTER_UNITS, kills: 0, got: 0, bodyKey: 0, bodyName: '',
    reward: deliverPay(STARTER_COM, STARTER_UNITS, t.ly, 0) + 25, rep: 0.05, tier: 0 };
}
const MAX_OFFERS = 3;

/** Up to three offers at the station of the current system. Same Voyage state, same board; it changes with the clock bucket.
 *  Offers already taken or done are left out. No station here: none. */
export function boardFor(v: Voyage): Job[] {
  const g = v.galaxy, here = g.st.current;
  if (!hasStation(g.seed, here)) return [];
  const bucket = bucketOf(v.clock), faction = factionOf(v, here), dests = destinations(v), me = g.systems[here];
  const raw = offers({
    seed: g.seed, sys: here, faction, from: { sx: me.x, sy: me.y }, others: dests.map(d => ({ sx: g.systems[d.id].x, sy: g.systems[d.id].y })),
    piracy: piracyOf(v), unitValue: UNIT_VALUE, bucket, sector: LY, rep: v.rep[faction] ?? 0,
  });
  const out: Job[] = [], cap = huntCapacity(g, here);
  const first = starterJob(v);
  if (first) out.push(first);
  raw.forEach((c, slot) => {
    const key = `${here}:${bucket}:${slot}`;
    let j: Job | null = null;
    const h = hash2(g.seed * 3 + here * 71 + bucket * 19 + slot * 7, 4242 + slot);
    if (h < 0.3) j = surveyOffer(v, key, faction, bucket, slot);
    if (!j && c.kind === CKind.Deliver) {
      const to = g.systems.find(s => s.x === c.toX && s.y === c.toY && s.id !== here && dests.some(d => d.id === s.id));
      if (to) j = { key, kind: JOB_DELIVER, faction, from: here, to: to.id, com: c.com, units: c.units, kills: 0, got: 0, bodyKey: 0, bodyName: '', reward: deliverPay(c.com, c.units, g.dist(here, to.id), c.tier), rep: c.rep, tier: c.tier as 0 | 1 };
    }
    if (!j && cap > 0) {
      // a hunt (the 2D offer, or the stand-in when no delivery fits): only where kills can be had, and never more than the ambushes can give
      const kills = Math.min(c.kind === CKind.Hunt ? c.kills : 4 + (slot % 3), cap), tier = c.kind === CKind.Hunt ? c.tier as 0 | 1 : 0;
      j = { key, kind: JOB_HUNT, faction, from: here, to: here, com: 0, units: 0, kills, got: 0, bodyKey: 0, bodyName: '', reward: huntPay(kills, piracyOf(v), tier), rep: c.kind === CKind.Hunt ? c.rep : 0.05, tier };
    }
    if (!j) j = surveyOffer(v, key, faction, bucket, slot);   // nothing else fits here: a commission
    if (!j) return;
    if (out.length < MAX_OFFERS && !v.jobs.some(a => a.key === key) && !v.done.includes(key)) out.push(j);
  });
  return out;
}

/** A survey commission: a named world nobody has scanned, in a system in range (or this one). Null when none is left. */
function surveyOffer(v: Voyage, key: string, faction: number, bucket: number, slot: number): Job | null {
  const g = v.galaxy, here = g.st.current, pool = [here, ...destinations(v).map(d => d.id)];
  const start = Math.floor(hash2(g.seed + here * 13 + bucket * 5 + slot, 99) * pool.length) % pool.length;
  for (let k = 0; k < Math.min(3, pool.length); k++) {
    const sys = pool[(start + k) % pool.length], list = unscannedWorlds(g, sys);
    if (!list.length) continue;
    const w = list[Math.floor(hash2(g.seed + sys * 31 + bucket, 17 + slot) * list.length) % list.length];
    // the others already holding this very world are not offered twice
    if (v.jobs.some(a => a.kind === JOB_SURVEY && a.to === sys && a.bodyKey === w.key)) continue;
    const ly = g.dist(here, sys);
    return { key, kind: JOB_SURVEY, faction, from: here, to: sys, com: 0, units: 0, kills: 0, got: 0, bodyKey: w.key, bodyName: w.name,
      reward: Math.round(SURVEY_BASE + SURVEY_PER_LY * ly), rep: SURVEY_REP, tier: 0 };
  }
  return null;
}

/** Why a job cannot be taken (empty: it can). */
export function whyNot(v: Voyage, j: Job): string {
  if (v.jobs.length >= MAX_JOBS) return 'THREE JOBS ALREADY ACTIVE';
  if (v.jobs.some(a => a.key === j.key)) return 'ALREADY TAKEN';
  if (!canAccept(asContract(j), v.rep[j.faction] ?? 0)) return 'NEEDS FRIENDLY STANDING';
  return '';
}

/** The jobs finished or turned away before a delivery's goods stop being issued free. */
export const CONSIGN_JOBS = 2;
/** Whether a delivery offer is issued on consignment: one of a voyage's first two jobs, and the hold has room. */
export const consigns = (v: Voyage, j: Job): boolean => j.kind === JOB_DELIVER && v.done.length < CONSIGN_JOBS && v.cargo.reduce((a, b) => a + b, 0) + j.units <= HOLD_CAP;

/** Takes an offer of the current board. Returns the reason it was refused, or '' (kept). */
export function acceptJob(v: Voyage, key: string): string {
  const j = boardFor(v).find(o => o.key === key);
  if (!j) return 'NO LONGER OFFERED';
  const why = whyNot(v, j);
  if (why) return why;
  v.jobs.push({ ...j });
  // the first two jobs of a voyage: a delivery's goods are issued on consignment (free, into the hold) so a new pilot is not stuck for scrap
  if (consigns(v, j)) { v.cargo[j.com] += j.units; addLot(v.lots, j.com, UNKNOWN, j.units); }
  return '';
}

const remember = (v: Voyage, key: string): void => { if (!v.done.includes(key)) v.done.push(key); while (v.done.length > DONE_MAX) v.done.shift(); };

/** Walks away from an active job: a small loss of standing with its faction (not spread). */
export function abandonJob(v: Voyage, key: string): boolean {
  const i = v.jobs.findIndex(j => j.key === key);
  if (i < 0) return false;
  const [j] = v.jobs.splice(i, 1);
  v.rep[j.faction] = Math.max(-1, (v.rep[j.faction] ?? 0) - ABANDON_COST);
  remember(v, j.key);
  return true;
}

/** Piracy (rounded to quarters, 0..1) of a system from which kills in an F (practice) fight count for hunts. */
export const PRACTICE_PIRACY = 0.5;
/** `n` hostiles were destroyed in a fight in system `system`. Each kill counts toward ONE hunt, the oldest unfinished one in that
 *  system (a second hunt gets a kill only when the first is full), so several hunts cannot pay out together. A `practice` kill
 *  (an F fight, not an ambush) counts only where the system's piracy is at least PRACTICE_PIRACY, and neither raises the lifetime
 *  kills nor counts otherwise. Returns the kills that counted toward a hunt. */
export function creditKills(v: Voyage, n: number, system: number, practice = false): number {
  if (!(n > 0)) return 0;
  let left = Math.floor(n), counted = 0;
  const open = !practice || (v.galaxy.st.sys[system]?.piracy ?? 0) >= PRACTICE_PIRACY;
  if (open) for (const j of v.jobs) {
    if (left <= 0) break;
    if (j.kind !== JOB_HUNT || j.from !== system || j.got >= j.kills) continue;
    const k = Math.min(left, j.kills - j.got);
    j.got += k; left -= k; counted += k;
  }
  if (!practice) v.stats.kills += Math.floor(n);
  else v.stats.kills += counted;
  return counted;
}

/** The units of a good that count for a delivery to `dest`: those not bought there (M5 fix I3). */
const unitsHeld = (v: Voyage, com: number, dest: number): number => foreignUnits(v.lots, v.cargo, com, dest);
function takeGoods(v: Voyage, com: number, n: number, dest: number): void {
  const had = v.cargo[com];
  removeForeign(v.lots, com, n, dest);
  v.cargo[com] = had - n;
  v.paid[com] = had - n <= 0 ? 0 : Math.max(0, v.paid[com] - Math.round(v.paid[com] * n / had));
}

/** Whether a job could be paid now at the system the ship is docked in. */
export function readyAt(v: Voyage, j: Job, here: number): boolean {
  const c = asContract(j);
  if (j.kind === JOB_DELIVER) return j.to === here && unitsHeld(v, j.com, here) >= j.units;
  if (j.kind === JOB_HUNT) return j.from === here && huntDone(c, j.got);
  return j.from === here && (v.galaxy.st.scanned[j.to] ?? []).includes(j.bodyKey);
}

/** Pays every job that is ready at the station of the system the ship is docked in: job removed first, then scrap and standing
 *  given, so a reload cannot pay twice (the page saves right after). Returns the lines to show. */
export function settleJobs(v: Voyage): string[] {
  const here = v.galaxy.st.current, lines: string[] = [];
  if (!v.docked) return lines;
  for (const j of [...v.jobs]) {
    if (!readyAt(v, j, here)) continue;
    v.jobs.splice(v.jobs.indexOf(j), 1); remember(v, j.key);
    if (j.kind === JOB_DELIVER) { takeGoods(v, j.com, j.units, j.to); addDelivered(v.stats, j.units); }
    v.scrap += j.reward;   // earned, not found: not counted toward the scrap collected (Magpie)
    applyRep(v.rep, j.faction, j.rep, v.galaxy.st.rel);
    lines.push(`${j.kind === JOB_DELIVER ? 'DELIVERED' : j.kind === JOB_HUNT ? 'HUNT DONE' : 'WORLD CHARTED'}: +${j.reward} SCRAP, STANDING UP WITH ${factionName(v, j.faction).replace('THE ', '')}`);
  }
  return lines;
}

// ------------------------------------------------------------------ text
const unitWord = (n: number): string => `${n}`;
/** One line for a job: what and where, pay. */
export function jobTitle(v: Voyage, j: Job): string {
  const g = v.galaxy;
  if (j.kind === JOB_DELIVER) return `DELIVER ${unitWord(j.units)} ${COMMODITIES[j.com]} TO ${destOf(v, j.to)?.system ?? '?'}   ${j.reward} SCRAP`;
  if (j.kind === JOB_HUNT) return `HUNT ${j.kills} HOSTILES IN ${g.systems[j.from]?.name ?? '?'}   ${j.reward} SCRAP`;
  return `CHART ${j.bodyName} (${g.systems[j.to]?.name ?? '?'})   ${j.reward} SCRAP`;
}
/** Progress in a few words. */
export function jobProgress(v: Voyage, j: Job): string {
  if (j.kind === JOB_DELIVER) return `${Math.min(unitsHeld(v, j.com, j.to), j.units)}/${j.units} ${COMMODITIES[j.com]} HELD`;
  if (j.kind === JOB_HUNT) return `${hunted(asContract(j), j.got)}/${j.kills} DESTROYED`;
  return (v.galaxy.st.scanned[j.to] ?? []).includes(j.bodyKey) ? 'CHARTED - RETURN TO THE STATION' : 'NOT YET SCANNED';
}
/** Where a hunt's kills count (M5-T): in a fight near here (F) where piracy is high, else in ambushes at distress beacons. */
export const huntWhere = (g: Galaxy, system: number): string =>
  (g.st.sys[system]?.piracy ?? 0) >= PRACTICE_PIRACY ? 'Kills in a fight near here count (F), and in ambushes.' : 'Kills in ambushes at distress beacons count; a fight near here does not.';
/** The detail lines of an offer or an active job (the screens show each as a row). */
export function jobDetail(v: Voyage, j: Job): string[] {
  const g = v.galaxy, out: string[] = [`FOR ${factionName(v, j.faction)}${j.tier ? '  (BETTER JOB)' : ''}`];
  if (j.kind === JOB_DELIVER) {
    const d = destOf(v, j.to);
    out.push(`Carry ${j.units} ${COMMODITIES[j.com]} from elsewhere to ${d?.name ?? '?'}, ${d?.system ?? '?'}.`);
    if (v.jobs.every(a => a.key !== j.key) && consigns(v, j)) out.push('The goods are issued to you on consignment: they go into your hold when you accept.');
    if (d) out.push(`Jump ${d.distance.toFixed(1)} LY, fuel ${d.fuel}. Paid on docking there with the goods held (goods bought there do not count).`);
  } else if (j.kind === JOB_HUNT) {
    out.push(`Destroy ${j.kills} hostiles in ${g.systems[j.from]?.name ?? '?'}. ${huntWhere(g, j.from)}`);
    out.push(`Paid on docking at ${destOf(v, j.from)?.name ?? 'the station'} here.`);
  } else {
    out.push(`Scan ${j.bodyName} in ${g.systems[j.to]?.name ?? '?'}${j.to === j.from ? '' : ` (${g.dist(j.from, j.to).toFixed(1)} LY away)`}.`);
    out.push(`Paid on docking at ${destOf(v, j.from)?.name ?? 'the issuing station'}, once.`);
  }
  out.push(`Pay ${j.reward} scrap, standing +${j.rep.toFixed(2)}.`);
  return out;
}
/** The station row's value: `3 offers  ACTIVE 1/3`. */
export const jobsLine = (v: Voyage): string => `${String(boardFor(v).length) + ' offers'}`.padEnd(10) + `ACTIVE ${v.jobs.length}/${MAX_JOBS}`;
/** Active jobs, one line each, for the pause screen. */
export const activeLines = (v: Voyage): string[] => v.jobs.map(j => `${jobTitle(v, j)}  ${jobProgress(v, j)}`);
