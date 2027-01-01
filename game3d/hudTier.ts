/** P15a: the desktop flight HUD's density (the review measured the HUD at about 45% of a 720p screen, mostly the radar).
 *  FULL is the whole HUD (the boxed block, the big radar); COMPACT (the default) is the phone's slim bars, a small radar with a
 *  hairline frame and the interface cell one size down; MINIMAL keeps only what is not fine (hull and shield, a warning bar) and
 *  the smallest radar. H cycles them (then hides the HUD, then back); Options has the same choice. Remembered with the options
 *  (gameOptions.ts), never in the Voyage save. The phone has its own light HUD and ignores this. Pure: no DOM. */
import type { UiLevel } from './uiSize';

export type HudTier = 'full' | 'compact' | 'minimal';
export const HUD_TIERS: readonly HudTier[] = ['full', 'compact', 'minimal'];
export const DEFAULT_TIER: HudTier = 'compact';
export const TIER_LABEL: Readonly<Record<HudTier, string>> = { full: 'FULL', compact: 'COMPACT', minimal: 'MINIMAL' };

/** What a tier draws. `radar`: the cluster's size (navHud.ts FULL, SMALL, MINI); `thin`: a hairline frame; `light`: the slim-bar status
 *  block (flightHud.ts); `sparse`: the block keeps only the rows that are not fine; `cap`: the largest interface cell in flight
 *  (null: as chosen in the options); `hints`: the key hints line. */
export interface TierLook { radar: 'full' | 'small' | 'mini'; thin: boolean; light: boolean; sparse: boolean; cap: UiLevel | null; hints: boolean }
export const TIER_LOOK: Readonly<Record<HudTier, TierLook>> = Object.freeze({
  full: { radar: 'full', thin: false, light: false, sparse: false, cap: null, hints: true },
  compact: { radar: 'small', thin: true, light: true, sparse: false, cap: 'normal', hints: true },
  minimal: { radar: 'mini', thin: true, light: true, sparse: true, cap: 'normal', hints: false },
});

/** An address or stored value as a tier; anything else (also nothing: options saved before it existed) is the default. */
export function parseTier(v: string | null | undefined): HudTier {
  const s = (v ?? '').trim().toLowerCase();
  return s === 'full' || s === 'compact' || s === 'minimal' ? s : DEFAULT_TIER;
}

/** The state the desktop HUD reads each frame (the page sets it from the options; the phone never does: `active` stays false). */
export const tier = { v: DEFAULT_TIER as HudTier, active: false };
export const lookNow = (): TierLook => (tier.active ? TIER_LOOK[tier.v] : TIER_LOOK.full);

/** What H does: the tiers in turn, then the HUD hidden, then the first again. `hidden`: the HUD is hidden now. */
export interface HudStep { tier: HudTier; hidden: boolean }
export function stepTier(t: HudTier, hidden: boolean): HudStep {
  if (hidden) return { tier: 'full', hidden: false };
  const i = HUD_TIERS.indexOf(t);
  // the order read: COMPACT, MINIMAL, hidden, FULL, COMPACT
  if (t === 'minimal') return { tier: t, hidden: true };
  return { tier: HUD_TIERS[(i + 1) % HUD_TIERS.length], hidden: false };
}
