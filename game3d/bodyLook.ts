/** How each kind of body looks: the one table that both the active world and the far bodies read, so that a body looks
 *  the same just before and just after it becomes the active one. The resolve (FS_RESOLVE_T) draws the air of every
 *  body of the system the same way, the active one being only the first of the list (airOf, BODY_AIR); a far land body
 *  is drawn with its own root tiles and the terrain program, a far gas giant with its own layer (FS_GAS), a ring with its
 *  own haze. A new kind (T9: ice, desert, lava) changes its row here: its air's colours, and its far look as a sphere or
 *  a marker. Pure: no GL. */
import type { Planet } from './planet';
import type { BodyKind } from './system';
import { SUN } from './terrain/sun';

export type FarKind = BodyKind | 'moon';
type RGB = readonly [number, number, number];

/** How each kind of body looks from far, as a sphere or a marker: albedo and the terrain material its characters come
 *  from (terrain/look.ts TMAT; 8 and 9: the gas giant's zones and belts, GAS_MAT). */
export const FAR_LOOK: Record<FarKind, { col: RGB; mat: number }> = {
  terran: { col: [0.30, 0.45, 0.42], mat: 2 },
  ice: { col: [0.80, 0.88, 0.96], mat: 3 },
  desert: { col: [0.84, 0.58, 0.34], mat: 11 },
  lava: { col: [0.26, 0.12, 0.07], mat: 13 },
  gas: { col: [0.86, 0.68, 0.46], mat: 8 },
  moon: { col: [0.42, 0.41, 0.39], mat: 4 },
};

/** The gas giant's materials in pass 1 (FS_GAS, the far marker): a light zone and a dark belt. Apart from the terrain's
 *  1 to 7, so that the resolve gives them the gas giant's characters wherever the giant is drawn. */
export const GAS_MAT = { zone: 8, belt: 9 } as const;

/** Air styles in the resolve: none, a land world's (day sky, ground haze), a gas giant's (tan sky, thin haze). */
export const AIR_STYLE = { none: 0, land: 1, gas: 2 } as const;
export interface AirLook {
  style: number;
  /** Land: the day sky's zenith and horizon colours and the ground haze's; gas: the sky's colour in `zen`. */
  zen: RGB; hor: RGB; haze: RGB;
}
export const BODY_AIR: Record<BodyKind, AirLook> = {
  terran: { style: AIR_STYLE.land, zen: [0.12, 0.30, 0.80], hor: [0.62, 0.76, 1.0], haze: [0.60, 0.70, 0.88] },
  ice: { style: AIR_STYLE.land, zen: [0.16, 0.40, 0.86], hor: [0.80, 0.92, 1.0], haze: [0.78, 0.87, 0.96] },
  desert: { style: AIR_STYLE.land, zen: [0.36, 0.42, 0.62], hor: [0.94, 0.78, 0.58], haze: [0.88, 0.70, 0.50] },
  lava: { style: AIR_STYLE.land, zen: [0.16, 0.08, 0.08], hor: [0.64, 0.30, 0.16], haze: [0.46, 0.26, 0.18] },
  gas: { style: AIR_STYLE.gas, zen: [0.92, 0.66, 0.42], hor: [0.92, 0.66, 0.42], haze: [0.92, 0.66, 0.42] },
};

/** A rogue planet's air (Planet.dark, D7): no star lights it, so its sky and haze are near black. */
export const DARK_AIR: AirLook = { style: AIR_STYLE.land, zen: [0.010, 0.012, 0.022], hor: [0.020, 0.024, 0.040], haze: [0.030, 0.036, 0.060] };
/** A rogue planet seen from far before its land is built: dark ice. */
export const DARK_LOOK: { col: RGB; mat: number } = { col: [0.16, 0.19, 0.26], mat: 3 };
/** The faint starlight a rogue planet is lit by: a weak light from behind it as the viewer sees it, so the land it
 *  shows is all night side, kept from black only by the sky light's night share, brightest toward the rim (a glow at
 *  the limb), with no day side and no terminator. */
export const ROGUE_LIGHT = 0.06;
/** The terrain program's uSunD (terrain/sun.ts sunGlsl: L = L0 + uSunD) for a dark planet whose centre is at `c` from
 *  the camera: L becomes ROGUE_LIGHT away from the camera. Set per draw, no recompiling. Allocates nothing. */
export function darkSunD(cx: number, cy: number, cz: number, out: Float32Array): Float32Array {
  const k = ROGUE_LIGHT / (Math.sqrt(cx * cx + cy * cy + cz * cz) || 1);
  out[0] = cx * k - SUN[0]; out[1] = cy * k - SUN[1]; out[2] = cz * k - SUN[2];
  return out;
}

/** The most bodies whose air one frame draws (the active one and the system's others). */
export const AIR_BODIES = 6;

/** The air of a planet of kind `kind` (a body's, or, outside a system, the planet's own: gas or land), or null if it
 *  has none (the moon, an airless world). */
export function airOf(p: Planet, kind?: BodyKind): AirLook | null {
  if (p.kind === 'moon' || !(p.atmo > 0)) return null;
  if (p.dark) return DARK_AIR;
  return BODY_AIR[kind ?? (p.kind === 'gas' ? 'gas' : 'terran')];
}

/** Fills the resolve's air arrays from slot `i`: the camera relative to the body's centre `eye`, its radius and air.
 *  e: vec4 per slot (eye, radius); a: vec4 (air height, style, depth below the gas giant's cloud tops 0..1, 0);
 *  z, h, f: vec3 colours. Allocates nothing. */
export function putAir(i: number, eyeX: number, eyeY: number, eyeZ: number, p: Planet, air: AirLook, deep: number,
  e: Float32Array, a: Float32Array, z: Float32Array, h: Float32Array, f: Float32Array): void {
  e[i * 4] = eyeX; e[i * 4 + 1] = eyeY; e[i * 4 + 2] = eyeZ; e[i * 4 + 3] = p.radius;
  a[i * 4] = p.atmo; a[i * 4 + 1] = air.style; a[i * 4 + 2] = deep; a[i * 4 + 3] = 0;
  for (let k = 0; k < 3; k++) { z[i * 3 + k] = air.zen[k]; h[i * 3 + k] = air.hor[k]; f[i * 3 + k] = air.haze[k]; }
}
