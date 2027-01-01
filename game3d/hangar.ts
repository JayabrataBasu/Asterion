/** P7a: the hangar's rules (blueprint A12, progression design section 4), pure over a Voyage; the page saves after each.
 *  - A hull is opened by its goal (hulls.ts: the 2D unlock goals, an achievement here) and bought with scrap at its list price. The Wren is the
 *    pilot's from the start and cannot be sold.
 *  - Switching hulls (docked only) carries over scrap, relics, ore, data, discoveries, standing, contracts and the MODULE LEVELS (they scale the new hull's
 *    own numbers). The hold carries over too, but must fit the new hold, else the switch is refused until the pilot has sold or delivered the rest.
 *    Fuel and missiles are cut to what the new hull holds; docked, hull and shield are whole.
 *  - Trade-in: a hull that is owned and not flown sells back for half its price (the Wren never). */
import { shipById } from '../src/sim/ships';
import { HULL_IDS, type Bar, barsOf, goalMet, goalProgress, goalText, handlingOf, tradeValue } from './hulls';
import { holdUsed } from './trade';
import { loadoutFor } from './weaponTable';
import type { Voyage } from './voyage';
import { hullPrice, stowSurplus } from './homeBase';

export type HullState = 'flying' | 'owned' | 'buy' | 'scrap' | 'locked';
export interface HullRow {
  id: string; name: string; role: string; quirk: string; handling: string; state: HullState; price: number; trade: number;
  goal: string; progress: number; bars: Bar[];
  /** The hold now and the new hull's: a switch needs the first within the second. */
  hold: number;
}

export function hullRow(v: Pick<Voyage, 'ship' | 'owned' | 'scrap' | 'stats' | 'cargo'>, id: string): HullRow {
  const d = shipById(id), owned = v.owned.includes(id), price = hullPrice(v as Voyage, id);
  const state: HullState = id === v.ship ? 'flying' : owned ? 'owned' : !goalMet(id, v.stats) ? 'locked' : v.scrap < price ? 'scrap' : 'buy';
  return { id, name: d.name, role: d.role, quirk: d.quirk, handling: handlingOf(d), state, price, trade: tradeValue(id), goal: goalText(id), progress: goalProgress(id, v.stats), bars: barsOf(d), hold: d.cargo };
}
export const hangarRows = (v: Pick<Voyage, 'ship' | 'owned' | 'scrap' | 'stats' | 'cargo'>): HullRow[] => HULL_IDS.map(id => hullRow(v, id));

export type HangarOp = 'buy' | 'fly' | 'sell';
export interface HangarResult { ok: boolean; note: string }
const no = (note: string): HangarResult => ({ ok: false, note });

export function buyHull(v: Voyage, id: string): HangarResult {
  if (!HULL_IDS.includes(id)) return no('NO SUCH HULL');
  const name = shipById(id).name;
  if (v.owned.includes(id)) return no(`YOU OWN THE ${name}`);
  if (!goalMet(id, v.stats)) return no(`${name} IS LOCKED: ${goalText(id)}`);
  const price = hullPrice(v, id);
  if (v.scrap < price) return no(`NOT ENOUGH SCRAP: THE ${name} COSTS ${price}`);
  v.counting = false; v.scrap -= price; v.counting = true;
  v.owned.push(id);
  return { ok: true, note: `BOUGHT THE ${name} FOR ${price} SCRAP` };
}

/** Flies another owned hull (docked): the hold must fit; fuel and missiles are cut to the new tanks, hull and shield made whole. */
export function flyHull(v: Voyage, id: string): HangarResult {
  if (!v.owned.includes(id)) return no('YOU DO NOT OWN THAT HULL');
  const d = shipById(id), name = d.name;
  if (id === v.ship) return no(`YOU ARE FLYING THE ${name}`);
  // the base's hangar bay stows the surplus cargo in its vault (the rest must still be sold or delivered)
  const stowed = stowSurplus(v, d.cargo);
  const used = holdUsed(v);
  if (used > d.cargo) return no(`THE ${name} HOLDS ${d.cargo}: SELL OR DELIVER ${used - d.cargo} UNITS FIRST`);
  v.ship = id;
  v.fuel = Math.min(v.fuel, v.fuelMax);
  v.missiles = Math.min(v.missiles, loadoutFor(v.levels).missile.cap);
  v.hull.hull = v.hullMax; v.hull.shield = v.shieldMax; v.hull.calm = 1e9;
  return { ok: true, note: `NOW FLYING THE ${name}${stowed > 0 ? `   ${stowed} UNITS OF CARGO STOWED IN THE VAULT` : ''}` };
}

/** Trade-in of an owned hull that is not flown. */
export function sellHull(v: Voyage, id: string): HangarResult {
  const name = shipById(id).name;
  if (id === 'wren') return no('THE WREN CANNOT BE TRADED IN');
  if (!v.owned.includes(id)) return no('YOU DO NOT OWN THAT HULL');
  if (id === v.ship) return no(`FLY ANOTHER HULL FIRST: YOU ARE IN THE ${name}`);
  const pay = tradeValue(id);
  v.counting = false; v.scrap += pay; v.counting = true;
  v.owned.splice(v.owned.indexOf(id), 1);
  return { ok: true, note: `TRADED IN THE ${name} FOR ${pay} SCRAP` };
}

export function hangarOp(v: Voyage, op: HangarOp, id: string): HangarResult {
  return op === 'buy' ? buyHull(v, id) : op === 'fly' ? flyHull(v, id) : sellHull(v, id);
}
