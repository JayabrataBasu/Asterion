/** The engine flare: how far out it is, eased toward how hard the engines burn. */

/** 0 coasting, 1 thrust, 2 boost or cruise. */
export type Burn = 0 | 1 | 2;
/** Flare level for each burn, as the 2D game has them: the engine is never fully dark. */
export const FLARE_LEVEL: readonly [number, number, number] = [0.25, 0.9, 1.35];
/** Length behind the engines at level 1, in ship units. */
export const FLARE_LENGTH = 9;
const RATE = 14; // per second

export interface Flare { level: number; boost: boolean }

export const newFlare = (): Flare => ({ level: FLARE_LEVEL[0], boost: false });

export function easeFlare(f: Flare, burn: Burn, dt: number): void {
  f.level += (FLARE_LEVEL[burn] - f.level) * (1 - Math.exp(-RATE * Math.max(0, dt)));
  f.boost = burn === 2;
}
