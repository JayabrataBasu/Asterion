/** How the default planet's ground is drawn: pure numbers and character families. shaders.ts builds the terrain
 *  shaders' GLSL constants from these, so the tests here pin what the pictures use. */

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Hillshade exaggeration by camera altitude: honest when skimming, today's 6 from 1,200 up (N 5). */
export function reliefGain(altitude: number): number {
  return 1.5 + (6 - 1.5) * smooth(150, 1200, altitude);
}

/** Morph factor of a vertex at `dist` from the camera, for its depth's morphRange [start, end]: 0 up to start (drawn
 *  equals hit), 1 from end on (it lies on the parent's surface). VS_TERRAIN computes the same. */
export function morphK(range: readonly [number, number], dist: number): number {
  return smooth(range[0], range[1], dist);
}

/** Five bands of light (sun + sky light, times the material's own texture), held by HOLD as before. The world pass
 *  writes light / LIGHT_SCALE; the edges are in light units. */
export const BAND_EDGES = [0.48, 0.66, 0.88, 1.12] as const;
export const LIGHT_SCALE = 2;
/** Scales the terrain's optical depth only; the sky keeps its own (N 2). */
export const TERRAIN_FOG = 0.45;
/** The sky's air (FS_RESOLVE_T scatterSky), in atmosphere heights: the air below one height as before, plus a thin
 *  layer SKY_TAIL as dense as sea-level air, thinning over SKY_TAIL_H and gone at SKY_TOP. Seen straight up its sky
 *  is 0.89 dense at sea level (0.72 before), 0.53 at 300 up (0.07), 0.37 at 650 (0), 0.25 at 1,000, 0.12 at 1,500
 *  and nothing above about 2,500. The ground's fog, flight and cruise keep the planet's own atmosphere. */
export const SKY_TOP = 6, SKY_TAIL = 0.08, SKY_TAIL_H = 4;
/** Density of the sky's air at height h (in atmosphere heights), relative to sea level: as scatterSky. */
export function skyAir(h: number): number {
  const lo = h < 1 ? Math.exp(-3 * h) * (1 - h) : 0;
  return lo + SKY_TAIL * Math.exp(-h / SKY_TAIL_H) * (1 - smooth(0, SKY_TOP, h));
}
/** Crevice and valley-floor darkening in FS_RESOLVE_T (screen-space concavity of the depth): the most it takes off a
 *  cell's colour, and the most one pair of depth samples across a depth step adds. Colour only, never the bands. */
export const AO_K = 0.55, AO_STEP = 0.15;
/** Fog at which a cell moves from the near family to the far one, and from the far one to haze. */
export const TIER_FOG = [0.3, 0.6] as const;
/** The margin of fog by which a cell's tier is held. */
export const TIER_HOLD = 0.04;

/** Material ids the world pass writes (planet.ts Mat 1..4, and two that exist only in the shader), then those of ice,
 *  desert and lava worlds (T9), past the gas giant's 8 and 9 (bodyLook.ts GAS_MAT). Below 16 (FS_RESOLVE_T counts
 *  16). */
export const TMAT = {
  water: 1, grass: 2, snow: 3, rock: 4, beach: 6, dry: 7,
  floe: 10, sand: 11, mesa: 12, lava: 13, ash: 14,
} as const;
/** The terrain program's uBiome for each kind of land world (FS_TERRAIN). */
export const BIOME_ID = { terran: 0, ice: 1, desert: 2, lava: 3 } as const;
/** The materials only a kind's ground writes (besides snow, rock and dry, which ice, lava and desert share). */
export const BIOME_MATS: Readonly<Record<'ice' | 'desert' | 'lava', readonly number[]>> = {
  ice: [TMAT.floe], desert: [TMAT.sand, TMAT.mesa], lava: [TMAT.lava, TMAT.ash],
};
export type Family = keyof typeof TMAT | 'haze';

/** Characters by band, sparse to dense, from printable ASCII only (every font has them: no missing-glyph boxes), none
 *  of the edge characters - / | \ (N 6) and none of the dogfight's reserved marks. `far`: one step sparser. */
export const FAMILIES: Record<Family, { near: string; far: string }> = {
  water: { near: ".,~~=", far: "..,~~" },
  beach: { near: ".,:;%", far: "..,:;" },
  grass: { near: ".,\";%", far: "..,\";" },
  dry: { near: ".:+x%", far: "..:+x" },
  rock: { near: ":;+x%", far: "::;+x" },   // no & : lit faces read lighter, less of a solid block
  snow: { near: ".':*#", far: "..':*" },
  floe: { near: "`'^+#", far: "``'^+" },   // sea ice and glacier ice: ticks and carets, glare dense
  sand: { near: ".`~^=", far: "..`~^" },   // dunes: soft waves
  mesa: { near: ":;=x#", far: "::;=x" },   // layered red rock
  lava: { near: ",~=%#", far: ",,~=%" },   // molten: crust to white heat (no * or @: they read as marks in a fight)
  ash: { near: ".`:;+", far: "..`:;" },
  haze: { near: ",,::;", far: ",,::;" },
};

/** Ink order used to check that each family runs sparse to dense (by eye from the atlas; ties allowed). */
export const INK = " .`',:\"~;^+=x*%#&@";

/** Every character the families use, in a fixed order. */
export function familyChars(): string[] {
  const out: string[] = [];
  for (const f of Object.values(FAMILIES)) for (const c of f.near + f.far) if (!out.includes(c)) out.push(c);
  return out;
}
