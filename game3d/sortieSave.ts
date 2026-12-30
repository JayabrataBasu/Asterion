/** P7b: the Sortie's own records, apart from the Voyage save: `asterion3d.sortie.v1`, versioned JSON with the local top runs, the best score of each
 *  seed (and of each day's daily seed) and the Sortie achievements. A record that cannot be read (corrupt) is copied to `.bak.N` before a new one is
 *  begun; one from a newer game is copied too and then NEVER written over (this session's records are kept in memory only). The Voyage save and
 *  the 2D game's are never touched here. Pure given a `VoyageStorage`. */
import type { Result } from './sortie';
import { dayKey, runKey } from './sortie';
import { type VoyageStorage, loadVoyage, saveVoyage } from './voyage';

export const SORTIE_KEY = 'asterion3d.sortie.v1';
export const SORTIE_BACKUP = 'asterion3d.sortie.v1.bak.';
export const SORTIE_VERSION = 1;
export const TOP_MAX = 20, BEST_MAX = 300;

export interface Run { seed: number; hard: boolean; hull: string; score: number; victory: boolean; stage: number; kills: number; time: number; accuracy: number; daily: string; at: number }
export interface Best { score: number; victory: boolean; stage: number; time: number; hull: string }
export interface SortieData {
  top: Run[]; best: Record<string, Best>; ach: string[]; played: number;
  /** Set when the stored record was from a newer game: nothing is written. */
  readOnly: boolean;
}
export const emptyData = (): SortieData => ({ top: [], best: {}, ach: [], played: 0, readOnly: false });

const num = (x: unknown, d = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const str = (x: unknown, d = ''): string => (typeof x === 'string' ? x.slice(0, 24) : d);

function cleanRun(o: unknown): Run | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (!(num(r.score, -1) >= 0)) return null;
  return { seed: Math.floor(num(r.seed)), hard: r.hard === true, hull: str(r.hull, 'wren'), score: Math.floor(num(r.score)), victory: r.victory === true, stage: Math.max(0, Math.floor(num(r.stage))),
    kills: Math.max(0, Math.floor(num(r.kills))), time: Math.max(0, num(r.time)), accuracy: Math.max(0, Math.min(1, num(r.accuracy))), daily: str(r.daily), at: Math.floor(num(r.at)) };
}

export type SortieLoad = { kind: 'ok' | 'none'; data: SortieData } | { kind: 'aside'; reason: 'corrupt' | 'newer'; data: SortieData; backupKey: string | null };

function keepAside(s: VoyageStorage, text: string): string | null {
  try {
    for (let n = 1; n < 100; n++) {
      const key = SORTIE_BACKUP + n, had = s.getItem(key);
      if (had === text) return key;
      if (had === null) { s.setItem(key, text); return key; }
    }
  } catch { /* full or refused */ }
  return null;
}

export function parseSortie(text: string): { kind: 'ok'; data: SortieData } | { kind: 'corrupt' } | { kind: 'newer' } {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return { kind: 'corrupt' }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { kind: 'corrupt' };
  const m = o as Record<string, unknown>;
  const v = m.v;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { kind: 'corrupt' };
  if (v > SORTIE_VERSION) return { kind: 'newer' };
  const d = emptyData();
  if (Array.isArray(m.top)) for (const r of m.top) { const c = cleanRun(r); if (c && d.top.length < TOP_MAX) d.top.push(c); }
  d.top.sort((a, b) => b.score - a.score);
  if (m.best && typeof m.best === 'object' && !Array.isArray(m.best)) {
    let n = 0;
    for (const [k, b] of Object.entries(m.best as Record<string, unknown>)) {
      if (n >= BEST_MAX || !/^(d:\d{4}-\d{2}-\d{2}|\d{1,7}):[hn]$/.test(k) || !b || typeof b !== 'object') continue;
      const q = b as Record<string, unknown>;
      d.best[k] = { score: Math.max(0, Math.floor(num(q.score))), victory: q.victory === true, stage: Math.max(0, Math.floor(num(q.stage))), time: Math.max(0, num(q.time)), hull: str(q.hull, 'wren') };
      n++;
    }
  }
  if (Array.isArray(m.ach)) for (const a of m.ach) if (typeof a === 'string' && a.length < 24 && !d.ach.includes(a) && d.ach.length < 64) d.ach.push(a);
  d.played = Math.max(0, Math.floor(num(m.played)));
  return { kind: 'ok', data: d };
}

export function loadSortie(s: VoyageStorage): SortieLoad {
  let text: string | null;
  try { text = s.getItem(SORTIE_KEY); } catch { return { kind: 'none', data: emptyData() }; }
  if (text === null) return { kind: 'none', data: emptyData() };
  const r = parseSortie(text);
  if (r.kind === 'ok') return r;
  const backupKey = keepAside(s, text), data = emptyData();
  if (r.kind === 'newer') data.readOnly = true;
  return { kind: 'aside', reason: r.kind, data, backupKey };
}

export function serialiseSortie(d: SortieData): string {
  return JSON.stringify({ v: SORTIE_VERSION, top: d.top, best: d.best, ach: d.ach, played: d.played });
}

/** Writes the record; false when it is read only (a newer game's) or the store refuses. */
export function saveSortie(s: VoyageStorage, d: SortieData): boolean {
  if (d.readOnly) return false;
  try { s.setItem(SORTIE_KEY, serialiseSortie(d)); return true; } catch { return false; }
}

/** What a finished run gives the record: the top list, the seed's best (and the day's, for a daily seed), the run count. Returns what was beaten. */
export interface Beat { seed: boolean; day: boolean; top: number; previous: number; previousDay: number }
export function recordRun(d: SortieData, run: Run): Beat {
  const k = runKey(run.seed, run.hard), prev = d.best[k]?.score ?? 0;
  const beat: Beat = { seed: run.score > prev, day: false, top: -1, previous: prev, previousDay: 0 };
  const put = (key: string): void => {
    if (!d.best[key] && Object.keys(d.best).length >= BEST_MAX) {   // full: the poorest goes
      let worst = '', ws = Infinity;
      for (const [kk, b] of Object.entries(d.best)) if (b.score < ws) { ws = b.score; worst = kk; }
      if (worst && ws < run.score) delete d.best[worst]; else return;
    }
    d.best[key] = { score: run.score, victory: run.victory, stage: run.stage, time: run.time, hull: run.hull };
  };
  if (beat.seed) put(k);
  if (run.daily) {
    const dk = dayKey(run.daily, run.hard), p = d.best[dk]?.score ?? 0;
    beat.previousDay = p; beat.day = run.score > p;
    if (beat.day) put(dk);
  }
  if (run.score > 0) { d.top.push(run); d.top.sort((a, b) => b.score - a.score || a.time - b.time); }
  beat.top = d.top.indexOf(run);
  if (d.top.length > TOP_MAX) d.top.length = TOP_MAX;
  if (beat.top >= TOP_MAX) beat.top = -1;
  d.played++;
  return beat;
}

/** The record made from a result. */
export function runOf(r: Result, seed: number, hull: string, daily: string, at: number): Run {
  return { seed, hard: r.hard, hull, score: r.total, victory: r.victory, stage: r.cleared, kills: r.kills, time: Math.round(r.time), accuracy: r.accuracy, daily, at };
}

// ------------------------------------------------------------------ achievements (the Sortie's own)
export interface SortieAch { id: string; name: string; desc: string; ok(r: Result, daily: boolean): boolean }
export const SORTIE_ACH: readonly SortieAch[] = [
  { id: 's:third', name: 'THIRD OBJECTIVE', desc: 'Clear three objectives in one sortie (opens the Needle slip).', ok: r => r.objectives >= 3 },
  { id: 's:win', name: 'SORTIE COMPLETE', desc: 'Clear the finale.', ok: r => r.victory },
  { id: 's:hardwin', name: 'HARD SORTIE COMPLETE', desc: 'Clear the finale on hard.', ok: r => r.victory && r.hard },
  { id: 's:flawless', name: 'UNTOUCHED', desc: 'Clear three stages without a point of damage.', ok: r => r.flawless >= 3 },
  { id: 's:chain', name: 'CHAIN', desc: 'A chain of eight kills.', ok: r => r.bestCombo >= 8 },
  { id: 's:sharp', name: 'SHARPSHOOTER', desc: 'Finish a sortie with 50% of your shots hitting.', ok: r => r.victory && r.accuracy >= 0.5 },
  { id: 's:fast', name: 'UNDER PAR', desc: 'Win in under ten minutes.', ok: r => r.victory && r.time < 600 },
  { id: 's:daily', name: 'DAILY PILOT', desc: 'Finish a run on the daily seed.', ok: (r, daily) => daily && r.victory },
];
/** The ids a result earns that `have` lacks. */
export function earned(have: readonly string[], r: Result, daily: boolean): SortieAch[] {
  return SORTIE_ACH.filter(a => !have.includes(a.id) && a.ok(r, daily));
}

/** The Needle's goal (CLEAR 3 SORTIE OBJECTIVES; hulls.ts goalMet reads `stats.maxTier`): the most objectives cleared in one run, written to the Voyage
 *  save's lifetime stats and nothing else. The save is read as the Voyage reads it (one that cannot be read is copied aside by loadVoyage and left alone);
 *  no save, or no rise: nothing is written. Returns whether the save was written. */
export function shareTier(s: VoyageStorage, n: number): boolean {
  const got = loadVoyage(s);
  if (got.kind !== 'ok' || got.voyage.stats.maxTier >= n) return false;
  got.voyage.stats.maxTier = n;
  return saveVoyage(s, got.voyage);
}
