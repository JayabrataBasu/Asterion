/** How each station type looks and how its screen reads (M5b F4), pure tables: the type's glyph, word, colour code and
 *  small emblem in characters (radar, marker, name tag, approach panel, station screen); the station screen's row
 *  categories, their glyph, colour and one-line description. Nothing here touches cells; stationDraw.ts, approachHud.ts
 *  and gameScreens.ts read it.
 *
 *  Colour codes: Depot steel blue and white with a warm lit slot and cyan lane; Armory dark red steel with orange spikes
 *  and red lights. The glyphs (Depot `╬`, Armory `╳`) are from the atlas and none of the sites' or the radar's other marks. */
import type { Rgb } from './dogCells';
import { StationType } from './stations';

export interface StationLook {
  readonly glyph: string;
  /** "DEPOT", "ARMORY". */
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
];

/** P7c: the home base's three looks by core level: bronze and amber, teal, violet; the tag is its name colour. */
export const BASE_LOOKS: readonly StationLook[] = [
  { glyph: '◆', word: 'HOME BASE', hull: [0.74, 0.52, 0.3], edge: [1.4, 0.95, 0.55], accent: [2.4, 1.6, 0.5], accent2: [1.0, 0.7, 0.4],
    slot: [2.6, 1.7, 0.6], lane: [2.4, 1.6, 0.5], tag: [2.4, 1.7, 0.6], lightA: [2.6, 1.5, 0.3], lightB: [0.5, 2.4, 0.7],
    emblem: ['   ╱═══╲   ', '  ╱ ▐█▌ ╲  ', ' ═════════ '], blurb: 'your base: outpost' },
  { glyph: '◆', word: 'HOME BASE', hull: [0.52, 0.66, 0.7], edge: [0.9, 1.3, 1.4], accent: [0.5, 2.2, 2.0], accent2: [0.6, 0.85, 0.95],
    slot: [1.5, 2.4, 2.2], lane: [0.5, 2.2, 2.0], tag: [0.6, 2.3, 2.1], lightA: [0.4, 2.4, 2.2], lightB: [2.6, 1.5, 0.3],
    emblem: ['  ┌─────┐  ', ' ═┤ ▐█▌ ├═ ', '  └─────┘  '], blurb: 'your base: ringed station' },
  { glyph: '◆', word: 'HOME BASE', hull: [0.62, 0.52, 0.76], edge: [1.2, 1.0, 1.6], accent: [1.9, 0.9, 2.6], accent2: [0.9, 0.75, 1.3],
    slot: [2.2, 1.2, 2.8], lane: [1.9, 0.9, 2.6], tag: [2.1, 1.1, 2.7], lightA: [2.4, 0.8, 2.8], lightB: [2.6, 1.8, 0.4],
    emblem: [' ╲┌─────┐╱ ', ' ═┤ ▐█▌ ├═ ', ' ╱└─────┘╲ '], blurb: 'your base: citadel' },
];
/** The look of a station definition: its type's, or the base's at the base's core level. */
export const lookOfDef = (d: { type: number; base: number }): StationLook => (d.base > 0 ? BASE_LOOKS[Math.min(3, d.base) - 1] : lookOf(d.type));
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
  modules: { cat: 'ship', glyph: '▲', desc: 'Install and upgrade ship modules with scrap, ore and relics.' },
  trade: { cat: 'market', glyph: '±', desc: 'Buy goods cheap here, sell them dear at another station.' },
  jobs: { cat: 'jobs', glyph: '≡', desc: 'Deliveries, hunts and surveys for the local faction.' },
  sell: { cat: 'money', glyph: '$', desc: 'Sell your survey data for scrap at this system\'s price.' },
  refuel: { cat: 'ship', glyph: '■', desc: 'Fill the jump tank with fuel bought for scrap.' },
  rearm: { cat: 'ship', glyph: '▲', desc: 'Refill the missile magazine, a missile for scrap.' },
  home: { cat: 'jobs', glyph: '◆', desc: 'Your base: hangar, vault, workshop, trophies, command table.' },
  vault: { cat: 'market', glyph: '□', desc: 'Free, safe storage for ore, volatiles and crystals here.' },
  hangar: { cat: 'ship', glyph: '◆', desc: 'See, buy and fly hulls; cargo and modules come along.' },
  progress: { cat: 'menu', glyph: '·', desc: 'Achievements and lifetime stats.' },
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
