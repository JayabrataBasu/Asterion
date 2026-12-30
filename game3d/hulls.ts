/** P7a: the eight hulls as the hangar and the Voyage see them (src/sim/ships.ts ROSTER and unlocks.ts, imported, never edited): the
 *  price, the goal that opens a slip, the stat bars, what each hull flies like and its trade-in. Pure. */
import { type ShipDef, ROSTER, shipById } from '../src/sim/ships';
import { UNLOCKS } from '../src/sim/unlocks';
import type { LifeStats } from './economy';
import { turnLag } from './shipMods';

export const HULLS: readonly ShipDef[] = ROSTER;
export const HULL_IDS: readonly string[] = ROSTER.map(s => s.id);

/** Scrap for a hull (the 2D price table); the Wren costs nothing. */
export const priceOf = (id: string): number => UNLOCKS.find(u => u.id === id)?.cost ?? 0;
/** What a trade-in pays: half the price. The Wren cannot be traded in (a pilot always has a hull). */
export const TRADE_IN = 0.5;
export const tradeValue = (id: string): number => (id === 'wren' ? 0 : Math.floor(priceOf(id) * TRADE_IN));

/** The goal that opens a hull's slip, in words, and whether the lifetime figures meet it. The 2D goals as they are, except the Needle's:
 *  its tier-3 run is the Sortie's (a later piece), so until then 25 hostiles destroyed (or the tier, once the Sortie records it) opens it. */
export function goalText(id: string): string {
  return id === 'needle' ? 'DESTROY 25 HOSTILES (OR CLEAR 3 SORTIE OBJECTIVES)' : UNLOCKS.find(u => u.id === id)?.need ?? '';
}
export function goalMet(id: string, s: LifeStats): boolean {
  const full = { ...s, jumps: 0, fragments: 0 };
  if (id === 'needle') return s.kills >= 25 || s.maxTier >= 3;
  return (UNLOCKS.find(u => u.id === id) ?? UNLOCKS[0]).ok(full);
}
/** How near a goal is, 0..1, for the screen. */
export function goalProgress(id: string, s: LifeStats): number {
  const r = (a: number, b: number): number => Math.min(1, a / b);
  switch (id) {
    case 'needle': return Math.max(r(s.kills, 25), r(s.maxTier, 3));
    case 'magpie': return r(s.scrap, 1500);
    case 'sextant': return r(s.scans, 12);
    case 'anvil': return r(s.bosses, 2);
    case 'shade': return r(s.survey, 400);
    case 'mule': return r(s.delivered, 30);
    case 'hive': return Math.min(r(s.bosses, 5), r(s.systems, 3));
    default: return 1;
  }
}

/** The stat bars: 0..1 against the best of the roster, and the figure shown. */
export interface Bar { key: string; label: string; frac: number; text: string }
const best = (f: (d: ShipDef) => number): number => Math.max(...ROSTER.map(f));
/** What a hull flies like, from its numbers: acceleration (thrust over mass), top speed, the turn rate, how soon the stick is followed. */
export const accelOf = (d: ShipDef): number => d.thrustFwd / d.mass;
export function barsOf(d: ShipDef): Bar[] {
  const bar = (key: string, label: string, v: number, top: number, text: string): Bar => ({ key, label, frac: Math.max(0.04, Math.min(1, v / top)), text });
  const guns = d.hardpoints.length;
  return [
    bar('hull', 'HULL', d.hullMax, best(x => x.hullMax), `${d.hullMax}`),
    bar('shield', 'SHIELD', d.shieldMax, best(x => x.shieldMax), `${d.shieldMax}`),
    bar('speed', 'SPEED', d.maxSpeed, best(x => x.maxSpeed), `${d.maxSpeed}`),
    bar('accel', 'THRUST', accelOf(d), best(accelOf), `${Math.round(accelOf(d))}`),
    bar('boost', 'BOOST', d.boostCap, best(x => x.boostCap), `${d.boostCap}`),
    bar('turn', 'TURN', d.turnRate, best(x => x.turnRate), `${d.turnRate.toFixed(1)}`),
    bar('cargo', 'CARGO', d.cargo, best(x => x.cargo), `${d.cargo}`),
    bar('fuel', 'FUEL', d.fuelMax, best(x => x.fuelMax), `${d.fuelMax}`),
    bar('range', 'JUMP', d.jumpRange, best(x => x.jumpRange), `${d.jumpRange} LY`),
    bar('guns', 'GUNS', guns * d.damageMult * d.fireRateMult, best(x => x.hardpoints.length * x.damageMult * x.fireRateMult), `${guns}`),
  ];
}
/** The handling word for the HUD and the hangar: how the hull answers the stick. */
export function handlingOf(d: ShipDef): string {
  const lag = turnLag(d.mass);
  return d.turnRate >= 3.2 ? 'AGILE' : lag >= 0.2 ? 'HEAVY' : d.turnRate <= 1.8 ? 'SLOW' : lag > 0 ? 'STEADY' : 'BALANCED';
}
/** `* * * - -`: a bar as text, `n` cells wide. */
export const barText = (frac: number, n = 10): string => { const k = Math.max(1, Math.round(frac * n)); return '#'.repeat(k) + '.'.repeat(n - k); };

export { shipById };
