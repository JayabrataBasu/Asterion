/** How each station type looks and how its screen reads (M5b F4), pure tables: the type's glyph, word, colour code and
 *  small emblem in characters (radar, marker, name tag, approach panel, station screen); the station screen's row
 *  categories, their glyph, colour and one-line description. Nothing here touches cells; stationDraw.ts, approachHud.ts
 *  and gameScreens.ts read it.
 *
 *  Colour codes: Depot steel blue and white with a warm lit slot and cyan lane; Armory dark red steel with orange spikes
 *  and red lights; Black market violet hull with mismatched panels and green lights. The glyphs (Depot `╬`, Armory `╳`,
 *  Black market `§`) are from the atlas and none of the sites' or the radar's other marks. */
import type { Rgb } from './dogCells';
import { StationType } from './stations';

export interface StationLook {
  readonly glyph: string;
  /** "DEPOT", "ARMORY", "BLACK MARKET". */
  readonly word: string;
  /** Hull faces (shaded), hull edges, the accent (spikes, trim, emblem), the second accent (mismatched panels). */
  readonly hull: Rgb; readonly edge: Rgb; readonly accent: Rgb; readonly accent2: Rgb;
  /** The docking slot's light, the lane's guide lights, the name tag. */
  readonly slot: Rgb; readonly lane: Rgb; readonly tag: Rgb;
  /** Running lights, blinking in turn. */
  readonly lightA: Rgb; readonly lightB: Rgb;
  /** The emblem at the top of the station screen: lines of equal width. */
  readonly emblem: readonly string[];
  /** What the station is, for its screen's header. */
  readonly blurb: string;
}

export const LOOKS: readonly StationLook[] = [
  { glyph: '╬', word: 'DEPOT', hull: [0.62, 0.72, 0.95], edge: [1.15, 1.25, 1.5], accent: [0.6, 1.7, 2.3], accent2: [0.85, 0.95, 1.2],
    slot: [2.7, 2.2, 1.05], lane: [0.6, 1.7, 2.5], tag: [0.85, 1.9, 2.4], lightA: [2.6, 0.4, 0.3], lightB: [0.4, 2.4, 0.6],
    emblem: [' ╱───────╲ ', '│ ▐█████▌ │', ' ╲───────╱ '], blurb: 'trade hub: fair prices' },
  { glyph: '╳', word: 'ARMORY', hull: [0.72, 0.48, 0.42], edge: [1.4, 0.85, 0.6], accent: [2.5, 1.15, 0.3], accent2: [1.0, 0.55, 0.45],
    slot: [2.7, 1.3, 0.45], lane: [2.4, 1.05, 0.3], tag: [2.4, 1.0, 0.4], lightA: [2.8, 0.35, 0.25], lightB: [2.6, 1.3, 0.3],
    emblem: ['  ╲  ▲  ╱  ', ' ◀══███══▶ ', '  ╱  ▼  ╲  '], blurb: 'military yard: cheap modules' },
  { glyph: '§', word: 'BLACK MARKET', hull: [0.62, 0.5, 0.78], edge: [1.15, 0.9, 1.4], accent: [1.8, 0.55, 2.4], accent2: [0.55, 1.9, 0.75],
    slot: [0.8, 2.6, 1.0], lane: [1.5, 0.6, 2.3], tag: [1.7, 0.75, 2.4], lightA: [0.5, 2.5, 0.8], lightB: [1.9, 0.5, 2.4],
    emblem: [' ┌─┐┌───┐  ', ' │▒├┤ § ├┐ ', ' └┬┘└───┴┘ '], blurb: 'no questions asked: dear prices' },
];

/** The look of a station type (an unknown type reads as a depot). */
export const lookOf = (type: number): StationLook => LOOKS[type] ?? LOOKS[StationType.Depot];

// ------------------------------------------------------------------ the station screen's rows

export type RowCat = 'money' | 'market' | 'jobs' | 'ship' | 'leave' | 'menu';
/** Colour per category: money the scrap pickups' gold, market green, jobs amber, ship cyan, leave grey; the menu rows keep
 *  the panel's own row colour. */
export const CAT_RGB: Readonly<Record<RowCat, Rgb>> = {
  money: [2.0, 1.6, 0.35], market: [0.55, 1.9, 0.7], jobs: [2.0, 1.15, 0.3], ship: [0.5, 1.6, 2.2], leave: [0.75, 0.75, 0.8], menu: [0.5, 0.75, 0.85],
};
interface RowInfo { readonly cat: RowCat; readonly glyph: string; readonly desc: string }
/** The station screen's rows by id: category, glyph and the line said under the list while the row is selected. */
export const ROW_INFO: Readonly<Record<string, RowInfo>> = {
  modules: { cat: 'ship', glyph: '▲', desc: 'Install and upgrade ship modules with scrap and relics.' },
  trade: { cat: 'market', glyph: '±', desc: 'Buy goods cheap here, sell them dear at another station.' },
  jobs: { cat: 'jobs', glyph: '≡', desc: 'Deliveries, hunts and surveys for the local faction.' },
  sell: { cat: 'money', glyph: '$', desc: 'Sell your survey data for scrap at this system\'s price.' },
  refuel: { cat: 'ship', glyph: '■', desc: 'Fill the jump tank with fuel bought for scrap.' },
  undock: { cat: 'leave', glyph: '»', desc: 'Launch from the bay and fly on.' },
  options: { cat: 'menu', glyph: '·', desc: 'Sound, view, UI size and other settings.' },
  help: { cat: 'menu', glyph: '·', desc: 'The keys and how to fly.' },
  savequit: { cat: 'leave', glyph: '·', desc: 'Save the voyage here and go back to the title.' },
};
/** A row's info; an unknown id is a plain menu row with no description. */
export const rowInfo = (id: string): RowInfo => ROW_INFO[id] ?? { cat: 'menu', glyph: '·', desc: '' };

/** The colour of a standing word (repLabel: ALLIED .. HOSTILE). */
export function standingRgb(label: string): Rgb {
  return label === 'ALLIED' || label === 'FRIENDLY' ? CAT_RGB.market : label === 'NEUTRAL' ? CAT_RGB.leave : label === 'WARY' ? CAT_RGB.jobs : [2.3, 0.45, 0.4];
}
