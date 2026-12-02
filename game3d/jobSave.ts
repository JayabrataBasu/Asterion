/** Contract and standing data of a Voyage (blueprint A10, M5 E6): the job record and the cleaning of what a save holds.
 *  Light on purpose (voyage.ts imports it): the logic is in jobs.ts. */
import { N_FAC } from '../src/sim/galaxy';

/** 0 deliver goods to a station in another system, 1 destroy hostiles in the issuing system, 2 chart a named world. */
export const JOB_DELIVER = 0, JOB_HUNT = 1, JOB_SURVEY = 2;
export const MAX_JOBS = 3;
/** The offers already done or turned away are remembered (their keys) so a board does not offer them again. */
export const DONE_MAX = 40;

export interface Job {
  /** `<issuing system>:<bucket>:<slot>`: the board's name for the offer. */
  key: string;
  kind: 0 | 1 | 2;
  faction: number;
  /** The issuing station's system (hunt: also where the kills count; paid here). */
  from: number;
  /** Deliver: the destination system; survey: the system of the world; hunt: the issuing system. */
  to: number;
  com: number; units: number;
  kills: number; got: number;
  /** Survey: the scan key of the world and its name. */
  bodyKey: number; bodyName: string;
  reward: number; rep: number; tier: 0 | 1;
}

export const newRep = (): number[] => new Array(N_FAC).fill(0);

const num = (x: unknown, lo: number, hi: number, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : d);

/** The standing of a save: four numbers -1 to 1; anything else is 0. */
export function cleanRep(raw: unknown): number[] {
  const out = newRep();
  if (Array.isArray(raw)) for (let i = 0; i < N_FAC; i++) { const n = raw[i]; out[i] = typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0; }
  return out;
}

/** The active jobs of a save: well formed ones only, at most MAX_JOBS, systems within the galaxy, no key twice. */
export function cleanJobs(raw: unknown, nSys: number, nCom: number): Job[] {
  const out: Job[] = [];
  if (!Array.isArray(raw)) return out;
  for (const a of raw) {
    if (out.length >= MAX_JOBS) break;
    if (!a || typeof a !== 'object') continue;
    const o = a as Record<string, unknown>;
    if (typeof o.key !== 'string' || !/^\d+:\d+:\d$/.test(o.key) || out.some(j => j.key === o.key)) continue;
    if (o.kind !== 0 && o.kind !== 1 && o.kind !== 2) continue;
    const kind = o.kind as 0 | 1 | 2, from = num(o.from, 0, nSys - 1, -1), to = num(o.to, 0, nSys - 1, -1);
    if (from < 0 || to < 0) continue;
    const kills = num(o.kills, 0, 60, 0);
    out.push({
      key: o.key, kind, faction: num(o.faction, 0, N_FAC - 1, 0), from, to: kind === JOB_HUNT ? from : to,
      com: num(o.com, 0, nCom - 1, 0), units: num(o.units, 0, 60, 0), kills, got: Math.min(kills, num(o.got, 0, 60, 0)),
      bodyKey: num(o.bodyKey, 0, 0x3fffffff, 0), bodyName: typeof o.bodyName === 'string' ? o.bodyName.replace(/[^A-Z0-9 \-.']/gi, '').slice(0, 40) : '',
      reward: num(o.reward, 0, 1e5, 0), rep: typeof o.rep === 'number' && Number.isFinite(o.rep) ? Math.min(0.5, Math.max(0, o.rep)) : 0.05, tier: o.tier === 1 ? 1 : 0,
    });
  }
  return out;
}

export function cleanDone(raw: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(raw)) for (const k of raw) if (typeof k === 'string' && /^\d+:\d+:\d$/.test(k) && !out.includes(k)) out.push(k);
  return out.slice(-DONE_MAX);
}
