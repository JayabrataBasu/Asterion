/** GLSL of the dogfight layer: patched copies of the shared shaders, made like FS_ASCII3 (each replacement throws if
 *  its source text changed). The renderer compiles them only when made with the `dog` option (the glyph pair also
 *  with `overlay`).
 *  - FS_COMPOSITE_DOG: the hit flash comes from the edge toward the shooter (uHitDir), red for hull or blue for
 *    shield (uHitCol, the colour added at full strength).
 *  - FS_RESOLVE_DOG: no `*` star shape and no flare arms (they read as marks; D 5 "Backdrop"), nebulae at a third
 *    of their brightness and without knots or rims, so that ships and marks come first.
 *  - VS/FS_DOG_GLYPH: the cell canvas's instances; slot 7 carries flags (bit 1 CRISP, bit 2 DARK: backdrop 0.12
 *    instead of 0.65); the occlusion group comes from the instance number (uHide, uOver: see CellCanvas.finish).
 *  - VS_DOG_SHIP, VS_DOG_ENEMY, FS_DOG_SHIP: the player's ship and the raiders; a warm local light near the firing
 *    cannon (uGun: camera-relative position, strength) and the enemies' white hit flash (uFlash per instance). */
import { FS_COMPOSITE } from '../../src/gfx/shaders';
import { FS_SWARM_GLYPH, VS_SWARM_GLYPH, VS_SWARM_SHIP } from './combatShaders';
import { ROOM } from './dogTypes';
import { FS_RESOLVE, FS_SHIP, VS_SHIP } from './shaders';

/** Replaces `from` (which must be there) by `to`. */
export function patch(name: string, text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`${name} changed: update dogShaders.ts`);
  return text.replace(from, to);
}

/** Hit flash colours added at the screen's edge (hull, shield). */
export const HIT_HULL = [0.12, 0.0, 0.0] as const, HIT_SHIELD = [0.0, 0.04, 0.13] as const;

export const FS_COMPOSITE_DOG = (() => {
  let t = patch('FS_COMPOSITE', FS_COMPOSITE, 'uniform float uBloomK, uChroma, uCurve, uScan, uVig, uFlash, uHit, uGrain;',
    'uniform float uBloomK, uChroma, uCurve, uScan, uVig, uFlash, uHit, uGrain;\nuniform vec2 uHitDir; uniform vec3 uHitCol;');
  t = patch('FS_COMPOSITE', t,
    '  col = mix(col, col * vec3(1.4, 0.55, 0.55) + vec3(0.12, 0.0, 0.0), uHit * smoothstep(0.1, 0.8, length(cc) * 1.4) * 0.7);',
    `  vec2 ca = cc * vec2(uCanvas.x / uCanvas.y, 1.0);
  float side = dot(uHitDir, uHitDir) > 0.0 ? smoothstep(-0.3, 0.8, dot(ca / max(length(ca), 1e-4), normalize(uHitDir))) : 0.6;
  col = mix(col, col * (vec3(0.55) + uHitCol * 7.5) + uHitCol, uHit * smoothstep(0.1, 0.8, length(cc) * 1.4) * (0.2 + 0.8 * side) * 0.8);`);
  return t;
})();

export const FS_RESOLVE_DOG = patch('FS_RESOLVE', patch('FS_RESOLVE', patch('FS_RESOLVE', patch('FS_RESOLVE', FS_RESOLVE,
  '  vec3 col = s.rgb;', '  vec3 col = s.rgb * 0.35;   // nebulae calmer in a fight: ships and marks first'),
  '  skyFeat = s.a * 2.0 - 1.0;', '  skyFeat = 0.0;   // no knots or rims: & @ read as busy beside the enemies'),
  'sl < 0.9 ? G_SEMI : G_STAR; }', 'G_SEMI; }   // no star shapes in the dogfight: they read as marks'),
  'else if (armG > 0.0 && hide > 0.5)', 'else if (false)');

export const VS_DOG_GLYPH = (() => {
  let t = patch('VS_SWARM_GLYPH', VS_SWARM_GLYPH, 'uniform int uMode, uOcclude;',
    'uniform int uMode, uOcclude;\nuniform int uHide, uOver;   // instances 0..uHide-1 hidden by world and ships, then uOver by the world only');
  t = patch('VS_SWARM_GLYPH', t, '  if (uOcclude == 1) {',
    '  int occ = uOcclude == 0 ? 0 : gl_InstanceID < uHide ? 1 : gl_InstanceID < uHide + uOver ? 2 : 0;\n  if (occ >= 1) {');
  return patch('VS_SWARM_GLYPH', t, '    if (seen) {', '    if (seen && occ == 1) {');
})();

export const FS_DOG_GLYPH = (() => {
  let t = patch('FS_SWARM_GLYPH', FS_SWARM_GLYPH, '  vec3 bg = texelFetch(uScene, fCell, 0).rgb * uBgK * 0.65;',
    '  int fl = int(fCol.a + 0.5);\n  vec3 bg = texelFetch(uScene, fCell, 0).rgb * uBgK * ((fl & 2) != 0 ? 0.12 : 0.65);');
  t = patch('FS_SWARM_GLYPH', t, '  o = vec4(mix(bg, fCol.rgb, cov), 1.0 - fCol.a);', '  o = vec4(mix(bg, fCol.rgb, cov), (fl & 1) != 0 ? 0.0 : 1.0);');
  return t;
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
