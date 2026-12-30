/** The MODULES screen's logic (blueprint A10, M5 E4): the six modules that work in M5, what the next level does and costs,
 *  the purchase, the parts a find gives, and the ship numbers the flight reads (shipMods.ts). Pure over a Voyage; prices
 *  come from economy.ts only, so the quote on the screen is the charge. */
import { type Wallet, MODULE_MAX, buyModule, listedModules, moduleDef, moduleMult, moduleQuote } from './economy';
import { shipById } from '../src/sim/ships';
import { type Mods, PLAIN } from './shipMods';
import type { Voyage } from './voyage';
import { weaponNext } from './weaponTable';

/** The ship numbers a set of module levels gives on hull `ship` (null levels: the plain hull with the free full loadout, as Free flight has it;
 *  the Wren by default). */
export function modsFor(levels: readonly number[] | null, ship = 'wren'): Mods {
  const d = shipById(ship);
  if (!levels) return ship === 'wren' ? { ...PLAIN } : { ...PLAIN, hullMax: d.hullMax, boostCap: d.boostCap, fuelMax: d.fuelMax };
  const m = (i: number): number => moduleMult(i, levels[i] ?? 0);
  return {
    hullMax: Math.round(d.hullMax * m(1)), boostCap: Math.round(d.boostCap * m(2)), fuelMax: Math.round(d.fuelMax * m(9)),
    accel: m(3), top: m(3), sensor: m(8), magnet: m(4),
    weap: [levels[0] ?? 0, levels[5] ?? 0, levels[6] ?? 0, levels[7] ?? 0],
  };
}

/** Salvage parts a find gives: 1 to 3, from the site's seed (0..1). Always the same for one site. */
export function partsReward(seed: number): number {
  const f = Number.isFinite(seed) ? Math.abs(seed) % 1 : 0;
  return 1 + Math.min(2, Math.floor(f * 3));
}

export interface ModuleRow {
  /** Index in the economy's module list. */
  i: number; id: string; name: string; level: number;
  /** `[#####]` style pips, the effect of the next level, and the price (null at level 5). */
  pips: string; next: string; scrap: number; parts: number; ore: number; max: boolean;
  /** Why it cannot be bought now ('' it can). */
  why: '' | 'max' | 'scrap' | 'parts' | 'ore';
  /** The module that fits how this pilot flies (`fitsYou`): marked on the screen. */
  fit: boolean;
}

/** The one module to suggest (review P7): the guns after a few kills, the tanks once jumping, else the hull. Index in the economy's list. */
export function fitsYou(v: { levels: readonly number[]; stats?: { kills: number; jumps: number } }): number {
  const order = (v.stats?.kills ?? 0) >= 3 ? [0, 1, 9] : (v.stats?.jumps ?? 0) >= 1 ? [9, 1, 3] : [1, 9, 3];
  for (const i of order) if ((v.levels[i] ?? 0) < MODULE_MAX) return i;
  return -1;
}

/** `**---` for level 2 of 5. */
export const pipsOf = (level: number): string => '*'.repeat(level) + '-'.repeat(Math.max(0, MODULE_MAX - level));

/** What the next level of a module does, in the screen's words. */
export function nextEffect(i: number, level: number): string {
  const d = moduleDef(i);
  if (!d || level >= MODULE_MAX) return '';
  const wn = weaponNext(i, level);
  if (wn) return wn;
  const pct = (n: number): string => `+${Math.round(n * 100)}%`;
  const to = Math.round((moduleMult(i, level + 1) - 1) * 100);
  const now = Math.round((moduleMult(i, level) - 1) * 100);
  return `${d.effect.toUpperCase()} ${pct(d.per)} (NOW +${now}% > +${to}%)`;
}

/** The six listed modules with their level, next effect and price at a station of `type`; what the Voyage can afford. */
export function moduleRows(v: Pick<Voyage, 'levels' | 'scrap' | 'parts'> & { ore?: number; stats?: { kills: number; jumps: number } }, type: number): ModuleRow[] {
  const fit = fitsYou(v);
  return listedModules().map(i => {
    const d = moduleDef(i)!, level = v.levels[i] ?? 0, q = moduleQuote(level, type, i);
    return {
      i, id: d.id, name: d.name, level, pips: pipsOf(level), next: nextEffect(i, level), scrap: q?.scrap ?? 0, parts: q?.parts ?? 0, ore: q?.ore ?? 0, max: !q,
      fit: i === fit,
      why: !q ? 'max' : v.scrap < q.scrap ? 'scrap' : v.parts < q.parts ? 'parts' : Math.floor(v.ore ?? 0) < q.ore ? 'ore' : '',
    };
  });
}

/** The row's one line: `HULL PLATING  [**---]  2/5  NEXT 60 SCRAP`. */
export function rowLabel(r: ModuleRow): string {
  const price = r.max ? 'MAX' : `${r.scrap} SCRAP${r.ore ? ` +${r.ore} ORE` : ''}${r.parts ? ` +${r.parts} PART${r.parts > 1 ? 'S' : ''}` : ''}`;
  return `${r.name.padEnd(13)}[${r.pips}] ${r.level}/${MODULE_MAX}  ${price}${r.fit && !r.max ? '  < FITS YOU' : ''}`;
}

/** Buys the next level of module `i` at a station of `type`: spends the scrap and parts of the Voyage (nothing on a refusal). */
export function doBuyModule(v: Voyage, i: number, type: number): ReturnType<typeof buyModule> {
  const w: Wallet = { scrap: v.scrap, data: v.data, parts: v.parts, ore: Math.floor(v.ore) };
  const r = buyModule(w, v.levels, i, type);
  if (r.ok) { v.scrap = w.scrap; v.parts = w.parts; v.ore = Math.max(0, v.ore - r.paid.ore); }
  return r;
}
