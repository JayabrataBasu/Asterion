/** GLSL of the dogfight layer: patched copies of the shared shaders, made like FS_ASCII3 (each replacement throws if
 *  its source text changed). The renderer compiles them only when made with the `dog` option (the glyph pair also
 *  with `overlay`).
 *  - FS_COMPOSITE_DOG: the hit flash comes from the edge toward the shooter (uHitDir), red for hull or blue for
 *    shield (uHitCol, the colour added at full strength).
 *  The resolve is not patched: every world's resolve calms its sky by the uniform uFight (shaders.ts sky(): no `*`
 *  star shape and no flare arms, which read as marks, D 5 "Backdrop"; nebulae dimmed by FIGHT_DIM, without knots or
 *  rims), so a dogfight draws the same terrain and sky as free flight at any destination.
 *  - VS/FS_DOG_GLYPH: the cell canvas's instances; slot 7 carries flags (bit 1 CRISP, bit 2 DARK: backdrop 0.12
 *    instead of 0.65, bit 16 INK, bit 32 SOLID); the occlusion group comes from the instance number (uHide, uOver: see
 *    CellCanvas.finish). Over a bright backdrop DARK shades less and INK marks are drawn dark, without a box.
 *  - VS_DOG_SHIP, VS_DOG_ENEMY, FS_DOG_SHIP: the player's ship and the raiders; a warm local light near the firing
 *    cannon (uGun: camera-relative position, strength) and the enemies' white hit flash (uFlash per instance). */
import { FS_COMPOSITE } from '../src/gfx/shaders';
import { FS_SWARM_GLYPH, VS_SWARM_GLYPH, VS_SWARM_SHIP } from './combatShaders';
import { ROOM } from './dogTypes';
import { BRIGHT_HI, BRIGHT_LO, FS_SHIP, VS_SHIP } from './shaders';

/** Replaces `from` (which must be there) by `to`. */
export function patch(name: string, text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`${name} changed: update dogShaders.ts`);
  return text.replace(from, to);
}

/** Hit flash colours added at the screen's edge (hull, shield). */
export const HIT_HULL = [0.12, 0.0, 0.0] as const, HIT_SHIELD = [0.0, 0.04, 0.13] as const;

/** P6b: the composite with the colour grade (grade.ts) folded in before its filmic shoulder: no new pass. */
export function withGrade(src: string): string {
  let t = patch('FS_COMPOSITE', src, 'in vec2 vUv; out vec4 o;', 'uniform vec3 uGrade, uPal;   // P11: uPal the system palette (grade.ts palOf)\nin vec2 vUv; out vec4 o;');
  t = patch('FS_COMPOSITE', t, '  col *= vig;', '  col *= vig;\n  col *= mix(vec3(1.0), 0.62 + 0.55 * uPal, clamp((1.0 - vig) * 2.0, 0.0, 1.0));   // P11: the vignette falls to the palette, not to grey');
  return patch('FS_COMPOSITE', t, '  col = 1.0 - exp(-col * 1.25);',
    `  col *= uGrade;
  {   // P11: split toning: shadows lean to the system's palette, highlights to its complement; the same for sky, nebula and ship
    float lu = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col *= mix(0.84 + 0.36 * uPal, 1.0 + (1.0 - uPal) * 0.1, smoothstep(0.03, 0.5, lu));
    col += uPal * 0.01 * (1.0 - smoothstep(0.0, 0.12, lu));
  }
  col = 1.0 - exp(-col * 1.25);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);   // P11: a filmic S-curve over the shoulder`);
}
export const FS_COMPOSITE_G = withGrade(FS_COMPOSITE);

export const FS_COMPOSITE_DOG = (() => {
  let t = patch('FS_COMPOSITE', FS_COMPOSITE_G, 'uniform float uBloomK, uChroma, uCurve, uScan, uVig, uFlash, uHit, uGrain;',
    'uniform float uBloomK, uChroma, uCurve, uScan, uVig, uFlash, uHit, uGrain;\nuniform vec2 uHitDir; uniform vec3 uHitCol;');
  t = patch('FS_COMPOSITE', t,
    '  col = mix(col, col * vec3(1.4, 0.55, 0.55) + vec3(0.12, 0.0, 0.0), uHit * smoothstep(0.1, 0.8, length(cc) * 1.4) * 0.7);',
    `  vec2 ca = cc * vec2(uCanvas.x / uCanvas.y, 1.0);
  float side = dot(uHitDir, uHitDir) > 0.0 ? smoothstep(-0.3, 0.8, dot(ca / max(length(ca), 1e-4), normalize(uHitDir))) : 0.6;
  col = mix(col, col * (vec3(0.55) + uHitCol * 7.5) + uHitCol, uHit * smoothstep(0.1, 0.8, length(cc) * 1.4) * (0.2 + 0.8 * side) * 0.8);`);
  return t;
})();

export const VS_DOG_GLYPH = (() => {
  let t = patch('VS_SWARM_GLYPH', VS_SWARM_GLYPH, 'uniform int uMode, uOcclude;',
    'uniform int uMode, uOcclude;\nuniform int uHide, uOver;   // instances 0..uHide-1 hidden by world and ships, then uOver by the world only');
  t = patch('VS_SWARM_GLYPH', t, '  if (uOcclude == 1) {',
    '  int occ = uOcclude == 0 ? 0 : gl_InstanceID < uHide ? 1 : gl_InstanceID < uHide + uOver ? 2 : 0;\n  if (occ >= 1) {');
  return patch('VS_SWARM_GLYPH', t, '    if (seen) {', '    if (seen && occ == 1) {');
})();

/** Ink's strength: the mark's colour, deepened (squared), at this linear level. */
export const INK_K = 0.14;
/** The backdrop luminance past which an INK mark is dark: below it the bright mark on its shadow reads better. */
export const INK_AT = 0.65;
/** The most a solid cell's backdrop may carry of the scene under it (linear): a faint tint, never a speckle. */
export const SOLID_MAX = 0.003;

export const FS_DOG_GLYPH = (() => {
  let t = patch('FS_SWARM_GLYPH', FS_SWARM_GLYPH, 'uniform ivec2 uOrigin, uCellPx;',
    'uniform ivec2 uOrigin, uCellPx;\nuniform ivec2 uSceneOrigin, uSceneCellPx, uSceneCells;   // the scene grid under this one (0 cells: this is the scene)');
  t = patch('FS_SWARM_GLYPH', t, '  vec3 bg = texelFetch(uScene, fCell, 0).rgb * uBgK * 0.65;',
    `  int fl = int(fCol.a + 0.5);
  // the interface's cells are bigger than the scene's: the backdrop is the scene cell under the pixel
  ivec2 sc = uSceneCells.x == 0 ? fCell : clamp((ivec2(gl_FragCoord.xy) - uSceneOrigin) / uSceneCellPx, ivec2(0), uSceneCells - 1);
  vec3 under = texelFetch(uScene, sc, 0).rgb;
  float lu = dot(under, vec3(0.2126, 0.7152, 0.0722)), hi = smoothstep(${BRIGHT_LO.toFixed(2)}, ${BRIGHT_HI.toFixed(2)}, lu);   // a bright sky or ground
  bool ink = (fl & 16) != 0 && lu > ${INK_AT.toFixed(2)};
  // DARK: near black in space, a shadow over the bright; other crisp lights get a faint one there
  vec3 bg = under * uBgK * (ink ? 0.65 : (fl & 2) != 0 ? mix(0.12, 0.22, hi) : (fl & 1) != 0 ? mix(0.65, 0.45, hi) : 0.65);
  bool solid = (fl & 32) != 0;   // a menu panel: nearly black over anything, and no glow into it
  if (solid) bg = min(under * uBgK * 0.04, vec3(${SOLID_MAX.toFixed(3)}));   // a bright cell under it must not show through
  vec3 fg = fCol.rgb;
  if (ink) {   // bold (the strokes are a pixel wide: one more to each side and above), faded tails fainter
    float m = max(max(fg.r, fg.g), max(fg.b, 1e-4));
    cov = max(cov, texelFetch(uAtlas, ap - ivec2(min(loc.x, 1), 0), 0).a);
    cov = max(cov, texelFetch(uAtlas, ap + ivec2(min(uCellPx.x - 1 - loc.x, 1), 0), 0).a);
    cov = max(cov, texelFetch(uAtlas, ap + ivec2(0, min(loc.y, 1)), 0).a) * clamp(m * 1.5, 0.45, 1.0);
    vec3 h = fg / m;
    fg = h * h * h * ${INK_K.toFixed(3)};
  }`);
  // bloom stays off a crisp cell in the dark; on a bright sky only off its strokes (off the whole cell, the missing
  // glow drew a box round it), and likewise off ink
  return patch('FS_SWARM_GLYPH', t, '  o = vec4(mix(bg, fCol.rgb, cov), 1.0 - fCol.a);', '  o = vec4(mix(bg, fg, cov), solid ? 0.0 : (fl & 1) != 0 ? hi * (1.0 - cov) : ink ? 1.0 - cov : 1.0);');
})();

export const VS_DOG_SHIP = (() => {
  const t = patch('VS_SHIP', VS_SHIP, 'out vec3 vN; out vec3 vCol; out vec3 vRel; out float vW;',
    'out vec3 vN; out vec3 vCol; out vec3 vRel; out float vW; out float vFlash;');
  return patch('VS_SHIP', t, '  vN = uRot * aNrm; vCol = aCol; vRel = p;', '  vN = uRot * aNrm; vCol = aCol; vRel = p; vFlash = 0.0;');
})();

export const VS_DOG_ENEMY = (() => {
  let t = patch('VS_SWARM_SHIP', VS_SWARM_SHIP, 'out vec3 vN; out vec3 vCol; out vec3 vRel; out float vW; flat out int vId;',
    `out vec3 vN; out vec3 vCol; out vec3 vRel; out float vW; flat out int vId; out float vFlash;\nuniform float uFlash[${ROOM.enemies}];`);
  t = patch('VS_SWARM_SHIP', t, '  vN = rot * aNrm; vRel = p; vId = gl_InstanceID;',
    `  vN = rot * aNrm; vRel = p; vId = gl_InstanceID; vFlash = uFlash[min(gl_InstanceID, ${ROOM.enemies - 1})];`);
  return t;
})();

/** Gun light: colour at full strength, and the distance (units) at which it falls to 1/e. */
export const GUN_RGB = [2.4, 1.5, 0.55] as const, GUN_REACH = 7;

export const FS_DOG_SHIP = (() => {
  let t = patch('FS_SHIP', FS_SHIP, 'in vec3 vN; in vec3 vCol; in vec3 vRel; in float vW;',
    'in vec3 vN; in vec3 vCol; in vec3 vRel; in float vW; in float vFlash;\nuniform vec4 uGun;     // a light near the firing cannon: camera-relative position, strength');
  t = patch('FS_SHIP', t, '  o = vec4(col, 1.0);\n  gl_FragDepth = z;',
    `  if (uGun.w > 0.0) {
    vec3 d = uGun.xyz - vRel;
    float k = exp(-dot(d, d) / ${(GUN_REACH * GUN_REACH).toFixed(1)}) * (0.45 + 0.55 * max(dot(n, normalize(d)), 0.0));
    col += vec3(${GUN_RGB.join(', ')}) * uGun.w * k;
  }
  col = mix(col, vec3(2.2), clamp(vFlash, 0.0, 1.0) * 0.75);   // hit flash
  o = vec4(col, 1.0);
  gl_FragDepth = z;`);
  return t;
})();
