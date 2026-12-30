/** The weapon types and what the module levels do to them (M6 I3). Pure tables and checks, no state.
 *
 *  Module indices (economy.ts): CANNONS 0, SPREAD SHOT 5, MISSILES 6, REACTOR 7. Level 0 everywhere is the plain ship: PULSE only.
 *  CANNONS  level L: bolt damage x(1 + 0.10 L), fire rate x(1 + 0.05 L)           (pulse and spread)
 *  REACTOR  level L: heat per shot and per second / (1 + 0.12 L), cooling x(1 + 0.12 L); BEAM unlocks at level 2
 *  SPREAD   level L: unlocks at 1; pellets 3 + floor(L / 2) (3, 4, 4, 5, 5)
 *  MISSILES level L: unlocks at 1; magazine 3 + L (4 to 8), lock time 1.1 - 0.1 L seconds
 *  Damage types: PULSE and SPREAD kinetic, BEAM thermal, MISSILE 60% kinetic and 40% EM, which ignores shields. */
/** The plain gun's numbers (weapon.ts GUN repeats them; a test pins both). */
const BASE = { damage: 10, every: 0.14, perShot: 0.032, cool: 0.34 };   // the pulse: weapon.ts GUN (K2: never locks)

export const CANNONS = 0, SPREAD = 5, MISSILES = 6, REACTOR = 7;
export const Primary = { Pulse: 0, Spread: 1, Beam: 2 } as const;
export const PRIMARY_NAMES = ['PULSE', 'SPREAD', 'BEAM'] as const;
export const Dmg = { Kinetic: 0, Thermal: 1, Em: 2 } as const;
/** Reactor level that opens the beam. */
export const BEAM_FROM = 2;
export const BEAM = Object.freeze({ dps: 30, heatPerSec: 0.55, range: 700 });
export const SPREAD_GUN = Object.freeze({ dmg: 6, every: 0.5, heat: 0.17, speed: 950, life: 0.42, half: 0.1 });
export const MISSILE = Object.freeze({
  /** Launch interval, speed at launch and at best, climb time, turn rate (rad/s), life (s), fuse (units beyond a rock's skin). */
  every: 0.7, v0: 300, vMax: 1300, climb: 1, turn: 2.6, life: 5, fuse: 30,
  /** Blast: radius, kinetic and EM damage at the centre, share left at the edge. */
  radius: 170, kinetic: 36, em: 24, edge: 0.4,
  /** The lock cone (half angle, radians), its reach, the time a lock survives out of the cone. */
  cone: 0.17, reach: 3500, grace: 0.3,
  /** Price of one missile at a depot (x station factor). */
  price: 12,
});

export interface Loadout {
  /** Which primaries can be selected. */
  has: readonly [boolean, boolean, boolean]; missiles: boolean;
  /** Per-level damage and rate multipliers actually applied, for the tests and the screens. */
  pulse: { dmg: number; every: number; heat: number };
  spread: { n: number; dmg: number; every: number; heat: number };
  beam: { dps: number; heat: number; range: number };
  /** Heat lost a second. */
  cool: number;
  missile: { cap: number; lock: number; kinetic: number; em: number };
}

const lv = (levels: readonly number[] | null, i: number): number => Math.min(5, Math.max(0, Math.floor(levels?.[i] ?? 0) || 0));
/** What a set of module levels gives. `null`: the free loadout of Free flight (every weapon, level 3). */
export function loadoutFor(levels: readonly number[] | null): Loadout {
  const c = levels ? lv(levels, CANNONS) : 3, s = levels ? lv(levels, SPREAD) : 3, m = levels ? lv(levels, MISSILES) : 3, r = levels ? lv(levels, REACTOR) : 3;
  const dm = 1 + 0.10 * c, rate = 1 + 0.05 * c, en = 1 + 0.12 * r;
  return {
    has: [true, s >= 1, r >= BEAM_FROM], missiles: m >= 1,
    pulse: { dmg: BASE.damage * dm, every: BASE.every / rate, heat: BASE.perShot / en },
    spread: { n: 3 + Math.floor(s / 2), dmg: SPREAD_GUN.dmg * dm, every: SPREAD_GUN.every / rate, heat: SPREAD_GUN.heat / en },
    beam: { dps: BEAM.dps, heat: BEAM.heatPerSec / en, range: BEAM.range },
    cool: BASE.cool * en,
    missile: { cap: m >= 1 ? 3 + m : 0, lock: 1.1 - 0.1 * m, kinetic: MISSILE.kinetic, em: MISSILE.em },
  };
}

/** A loadout as a hull fires it (P7a, 2D ships.ts: the cooldown is 0.105 s x 2 / hardpoints / fireRateMult, so the rate goes with the guns and the
 *  hull's own rate, and the damage with `damageMult`). The Wren's two guns and 1 and 1: unchanged. */
export function withHull(l: Loadout, d: { hardpoints: readonly unknown[]; fireRateMult: number; damageMult: number }): Loadout {
  const rate = d.hardpoints.length / 2 * d.fireRateMult, dm = d.damageMult;
  if (rate === 1 && dm === 1) return l;
  return { ...l, pulse: { ...l.pulse, dmg: l.pulse.dmg * dm, every: l.pulse.every / rate }, spread: { ...l.spread, dmg: l.spread.dmg * dm, every: l.spread.every / rate } };
}

/** The same from the flight's weapon levels (shipMods.ts `weap`: cannons, spread, missiles, reactor). */
export const loadoutOfWeap = (w: readonly number[]): Loadout => loadoutFor([w[0], 0, 0, 0, 0, w[1], w[2], w[3]]);

/** The next selectable primary after `cur` (wraps; stays put if nothing else is open). */
export function nextPrimary(l: Loadout, cur: number): number {
  for (let k = 1; k <= 3; k++) { const n = (cur + k) % 3; if (l.has[n]) return n; }
  return cur;
}

/** The unit offsets (right, up) of pellet `i` of `n` in the cone of half angle `half`: 3 and 4 on a ring, 5 as a centre and four. */
export function pelletOffset(i: number, n: number, half: number, out: { x: number; y: number }): void {
  if (n >= 5) {
    if (i === 0) { out.x = 0; out.y = 0; return; }
    const a = Math.PI / 4 + (i - 1) * Math.PI / 2; out.x = Math.cos(a) * half; out.y = Math.sin(a) * half; return;
  }
  const a = Math.PI / 2 + i * 2 * Math.PI / n; out.x = Math.cos(a) * half * 0.8; out.y = Math.sin(a) * half * 0.8;
}

/** Ore a weapon module's next level costs besides scrap (frames): none under level 3, then 10, 20, 40. */
export function oreFor(moduleIndex: number, target: number): number {
  if (moduleIndex !== CANNONS && moduleIndex !== SPREAD && moduleIndex !== MISSILES && moduleIndex !== REACTOR) return 0;
  return target >= 5 ? 40 : target >= 4 ? 20 : target >= 3 ? 10 : 0;
}

/** Price of one missile at a station with price factor `factor`. */
export const missilePrice = (factor: number): number => Math.max(1, Math.round(MISSILE.price * factor));
/** What topping up the magazine costs: units bought (what is missing, or what the scrap pays) and the charge. */
export function rearmQuote(have: number, cap: number, scrap: number, factor: number): { units: number; cost: number; full: boolean } {
  const p = missilePrice(factor), miss = Math.max(0, cap - Math.floor(have));
  const units = Math.min(miss, Math.floor(Math.max(0, scrap) / p));
  return { units, cost: units * p, full: miss === 0 };
}

/** What the next level of a weapon module does, in the screens' words ('' for other modules). */
export function weaponNext(moduleIndex: number, level: number): string {
  const t = level + 1, l = loadoutFor(levelsWith(moduleIndex, t));
  switch (moduleIndex) {
    case CANNONS: return `BOLT DAMAGE +10%, FIRE RATE +5% (DAMAGE ${Math.round(l.pulse.dmg * 10) / 10})`;
    case SPREAD: return t === 1 ? `OPENS THE SPREAD GUN: ${l.spread.n} PELLETS` : `${l.spread.n} PELLETS`;
    case MISSILES: return t === 1 ? `OPENS HOMING MISSILES: MAGAZINE ${l.missile.cap}` : `MAGAZINE ${l.missile.cap}, LOCK ${l.missile.lock.toFixed(1)}S`;
    case REACTOR: return `ENERGY AND COOLING +12%${t === BEAM_FROM ? ', OPENS THE BEAM' : ''}`;
    default: return '';
  }
}
function levelsWith(i: number, level: number): number[] { const a = [0, 0, 0, 0, 0, 0, 0, 0]; a[i] = level; return a; }
