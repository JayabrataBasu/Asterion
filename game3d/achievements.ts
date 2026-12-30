/** P7a: the achievements (blueprint A12: in a Voyage the 2D goals are achievements; a hull's goal opens its slip in the hangar) and the
 *  lifetime figures they read. Pure: `ok` reads a Voyage's saved figures, so a goal met stays met. The page asks `fresh` about once
 *  a second and toasts what is new. */
import type { Voyage } from './voyage';
import { HULL_IDS, goalMet, goalProgress, goalText } from './hulls';
import { MODULE_MAX } from './economy';

type V = Pick<Voyage, 'stats' | 'levels' | 'owned' | 'clock'>;
export interface Achievement { id: string; name: string; group: string; desc: string; ok(v: V): boolean; /** Progress 0..1 (1 when done). */ frac(v: V): number }
const r = (a: number, b: number): number => Math.max(0, Math.min(1, a / b));
const A = (id: string, group: string, name: string, desc: string, ok: (v: V) => boolean, frac: (v: V) => number): Achievement => ({ id, group, name, desc, ok, frac });
const count = (id: string, group: string, name: string, desc: string, get: (v: V) => number, n: number): Achievement => A(id, group, name, desc, v => get(v) >= n, v => r(get(v), n));
const KM = 1000;

const HULL_SLIPS: Achievement[] = HULL_IDS.filter(id => id !== 'wren').map(id => A(`slip:${id}`, 'HULLS', `${id.toUpperCase()} SLIP`, goalText(id), v => goalMet(id, v.stats), v => goalProgress(id, v.stats)));

export const ACHIEVEMENTS: readonly Achievement[] = [
  count('kill1', 'COMBAT', 'FIRST BLOOD', 'Destroy a hostile.', v => v.stats.kills, 1),
  count('kill25', 'COMBAT', 'HUNTER', 'Destroy 25 hostiles.', v => v.stats.kills, 25),
  count('kill100', 'COMBAT', 'ACE', 'Destroy 100 hostiles.', v => v.stats.kills, 100),
  count('boss1', 'COMBAT', 'DREADNOUGHT DOWN', 'Destroy a pirate dreadnought.', v => v.stats.bosses, 1),
  count('jump1', 'TRAVEL', 'FIRST JUMP', 'Make a hyperspace jump.', v => v.stats.jumps, 1),
  count('jump25', 'TRAVEL', 'FREQUENT FLYER', 'Make 25 jumps.', v => v.stats.jumps, 25),
  count('sys5', 'TRAVEL', 'WANDERER', 'Visit 5 star systems.', v => v.stats.systems, 5),
  count('sys15', 'TRAVEL', 'CARTOGRAPHER', 'Visit 15 star systems.', v => v.stats.systems, 15),
  count('far100', 'TRAVEL', 'LONG HAUL', 'Fly 100 km.', v => v.stats.distance, 100 * KM),
  count('far1000', 'TRAVEL', 'ROAD WARRIOR', 'Fly 1000 km.', v => v.stats.distance, 1000 * KM),
  count('scan12', 'SURVEY', 'SURVEYOR', 'Scan 12 bodies or anomalies.', v => v.stats.scans, 12),
  count('scan40', 'SURVEY', 'FIELD SCIENTIST', 'Scan 40 bodies or anomalies.', v => v.stats.scans, 40),
  count('data400', 'SURVEY', 'DATA BROKER', 'Sell 400 survey data.', v => v.stats.survey, 400),
  count('trade50', 'TRADE', 'TRADER', 'Buy and sell 50 units of goods.', v => v.stats.trades, 50),
  count('deliver30', 'TRADE', 'COURIER', 'Deliver 30 units of cargo for contracts.', v => v.stats.delivered, 30),
  count('scrap1500', 'TRADE', 'SCAVENGER', 'Collect 1500 scrap from finds and kills.', v => v.stats.scrap, 1500),
  count('earn5000', 'TRADE', 'TYCOON', 'Earn 5000 scrap in all.', v => v.stats.earned, 5000),
  A('mod1', 'SHIP', 'FIRST UPGRADE', 'Install a module level.', v => v.levels.some(l => l >= 1), v => (v.levels.some(l => l >= 1) ? 1 : 0)),
  A('mod5', 'SHIP', 'FULLY LOADED', 'Take a module to level 5.', v => v.levels.some(l => l >= MODULE_MAX), v => r(Math.max(0, ...v.levels), MODULE_MAX)),
  count('hull2', 'HULLS', 'SECOND HULL', 'Own two hulls.', v => v.owned.length, 2),
  count('hull4', 'HULLS', 'SMALL FLEET', 'Own four hulls.', v => v.owned.length, 4),
  count('hull8', 'HULLS', 'HANGAR FULL', 'Own all eight hulls.', v => v.owned.length, HULL_IDS.length),
  ...HULL_SLIPS,
  count('death1', 'SURVIVAL', 'BACK FROM THE DEAD', 'Be destroyed once and fly on.', v => v.stats.deaths, 1),
  count('hour1', 'SURVIVAL', 'AN HOUR OUT', 'Play for an hour.', v => v.clock, 3600),
  count('hour10', 'SURVIVAL', 'VETERAN', 'Play for ten hours.', v => v.clock, 36000),
];
export const achievementOf = (id: string): Achievement | undefined => ACHIEVEMENTS.find(a => a.id === id);

/** The ids earned now that `v.ach` does not yet hold. */
export function fresh(v: V & { ach: readonly string[] }): Achievement[] {
  return ACHIEVEMENTS.filter(a => !v.ach.includes(a.id) && a.ok(v));
}
/** Adds what is new to `v.ach` (in the order of the list) and returns it. */
export function unlock(v: V & { ach: string[] }): Achievement[] {
  const out = fresh(v);
  for (const a of out) v.ach.push(a.id);
  return out;
}
/** The achievements of a save: known ids once each; none given (an older save): all it has earned already, marked seen without a toast. */
export function cleanAch(raw: unknown, v: V): string[] {
  if (!Array.isArray(raw)) return ACHIEVEMENTS.filter(a => a.ok(v)).map(a => a.id);
  const out: string[] = [];
  for (const id of raw) if (typeof id === 'string' && ACHIEVEMENTS.some(a => a.id === id) && !out.includes(id)) out.push(id);
  return out;
}

/** The lifetime stats screen's lines: label and value. */
export function statLines(v: V & { owned: readonly string[]; ach: readonly string[] }): [string, string][] {
  const s = v.stats, t = Math.floor(v.clock), hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60;
  const n = (x: number): string => String(Math.floor(x));
  return [
    ['TIME PLAYED', `${hh}:${String(mm).padStart(2, '0')}`], ['DISTANCE FLOWN', `${(s.distance / KM).toFixed(1)} KM`], ['JUMPS', n(s.jumps)], ['SYSTEMS VISITED', n(s.systems)],
    ['HOSTILES DESTROYED', n(s.kills)], ['DREADNOUGHTS DESTROYED', n(s.bosses)], ['TIMES DESTROYED', n(s.deaths)],
    ['SCANS', n(s.scans)], ['SURVEY DATA SOLD', n(s.survey)], ['GOODS TRADED', n(s.trades)], ['CARGO DELIVERED', n(s.delivered)],
    ['SCRAP EARNED', n(s.earned)], ['SCRAP COLLECTED', n(s.scrap)], ['HULLS OWNED', `${v.owned.length} OF ${HULL_IDS.length}`], ['ACHIEVEMENTS', `${v.ach.length} OF ${ACHIEVEMENTS.length}`],
  ];
}
