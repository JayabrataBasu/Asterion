/** GLSL for the 3D passes: world geometry, the per-cell resolve (character choice and sky), the ship, and the glyph
 *  read-back. Everything is drawn relative to the camera; every geometry shader writes logarithmic depth,
 *  log2(1 + w) * uFC with w the view depth, so that near ships and far planets sort in one buffer. */
import { SKY_GLSL } from './skyShaders';
import { FS_ASCII, NOISE } from '../src/gfx/shaders';
import { NEBULA_GLSL } from './nebulaShaders';
import { AO_K, AO_STEP, BAND_EDGES, BIOME_ID, FAMILIES, LIGHT_SCALE, SKY_TAIL, SKY_TAIL_H, SKY_TOP, TIER_FOG, TIER_HOLD, TMAT, familyChars } from './terrain/look';
import { SUN, sunGlsl } from './terrain/sun';
import { HULL_LIGHT_GLSL, PLATE_P_SHIP } from './hullLight';
import { AIR_BODIES } from './bodyLook';

/** Sun direction, as FS_SCENE's L (terrain/sun.ts holds the numbers). */
export { SUN };

const LOGDEPTH = `
uniform float uFC;
float logDepth(float w){ return log2(1.0 + max(w, 0.0)) * uFC; }`;

/** Planet tiles. Positions are relative to the tile's centre; uOff moves them to the camera. */
export const VS_TILE = `#version 300 es
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; layout(location = 2) in float aMat;
uniform mat4 uVP; uniform vec3 uOff; uniform vec3 uPlanet; uniform float uR;
out vec3 vN; out vec3 vRad; out vec3 vRel; out vec3 vCol; out float vW; out float vH; flat out int vMat;
void main(){
  vec3 p = aPos + uOff;
  vec3 q = p - uPlanet;
  float r = length(q);
  vRad = q / r; vH = r - uR; vN = aNrm; vRel = p; vMat = int(aMat + 0.5) & 7; vCol = vec3(0.0); // low 3 bits: material (the rest: sun, terrain/sun.ts)
  gl_Position = uVP * vec4(p, 1.0);
  vW = gl_Position.w;
}`;

/** Rocks, instanced: aI0 = centre relative to the camera + scale, aI1 = rotation quaternion. */
export const VS_ROCK = `#version 300 es
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; layout(location = 2) in vec3 aCol;
layout(location = 3) in vec4 aI0; layout(location = 4) in vec4 aI1;
uniform mat4 uVP;
out vec3 vN; out vec3 vRad; out vec3 vRel; out vec3 vCol; out float vW; out float vH; flat out int vMat;
vec3 rot(vec4 q, vec3 v){ vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
void main(){
  vec3 local = rot(aI1, aPos);
  vec3 p = aI0.xyz + local * aI0.w;
  vN = rot(aI1, aNrm); vRad = normalize(local); vRel = p; vCol = aCol; vH = 0.0; vMat = 4;
  gl_Position = uVP * vec4(p, 1.0);
  vW = gl_Position.w;
}`;

/** World surfaces at 2x4 samples per cell. Out 0: lit colour + material/255. Out 1: normal * 0.5 + 0.5.
 *  uSpacing is the size of the smallest shape the normals carry (tile grid step, or a rock's facet); once a cell
 *  is larger, the normal fades to the radial one, so sub-cell detail cannot sparkle. */
export const FS_WORLD = `#version 300 es
precision highp float; precision highp int;
in vec3 vN; in vec3 vRad; in vec3 vRel; in vec3 vCol; in float vW; in float vH; flat in int vMat;
uniform float uSpacing, uCellK, uRelief, uR;
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oN;
${NOISE}
${LOGDEPTH}
${sunGlsl(SUN.join(', '))}
const float RELIEF_GAIN = 6.0;   // hillshade exaggeration: the terrain's median slope is under 3 degrees
void main(){
  float cell = max(vW * uCellK, 1e-3);
  float k = smoothstep(0.35, 0.7, uSpacing / cell);   // tile LOD keeps the grid step above ~0.7 cell
  vec3 nd = normalize(vN);
  vec3 n = normalize(vRad + (nd - vRad * dot(nd, vRad)) * RELIEF_GAIN * k);
  vec3 alb;
  float spec = 0.0;
  vec3 view = normalize(-vRel);
  if (vMat == 4) alb = vCol;
  else {
    vec3 wp = vRad * uR;                                       // planet-relative point, for colour variation
    float t = vH / uRelief;
    float nz = vn3(wp * 0.004) * 0.6 + vn3(wp * 0.017) * 0.4;  // large and medium patches
    if (vMat == 1) {
      alb = vec3(0.07, 0.26, 0.62);
      vec3 h = normalize(L + view);
      spec = pow(max(dot(n, h), 0.0), 40.0) * 0.9;
    } else if (vMat == 3) {
      alb = vec3(0.80, 0.86, 0.96);
    } else {
      float slope = 1.0 - dot(nd, vRad);
      vec3 sand = vec3(0.86, 0.78, 0.52), grass = vec3(0.42, 0.74, 0.26), dry = vec3(0.74, 0.64, 0.38);
      vec3 rock = vec3(0.62, 0.58, 0.55), snow = vec3(0.90, 0.92, 0.96);
      alb = mix(grass, dry, smoothstep(0.25, 0.55, t + (nz - 0.5) * 0.35));
      alb = mix(sand, alb, smoothstep(2.5, 7.0, vH));            // beaches: the same few units as before the 500 relief
      alb = mix(alb, rock, smoothstep(0.03, 0.09, slope * k) * 0.8);
      alb = mix(alb, rock, smoothstep(0.55, 0.7, t));
      alb = mix(alb, snow, smoothstep(0.72, 0.8, t + (nz - 0.5) * 0.1));
      alb *= 0.7 + 0.55 * smoothstep(0.25, 0.75, vn3(wp * 0.011 + 7.0));   // fields and woods
    }
  }
  float diff = max(dot(n, L), 0.0);
  float day = vMat == 4 ? 1.0 : smoothstep(-0.12, 0.12, dot(vRad, L));   // relief cannot light the night side
  vec3 c = alb * (0.02 + 1.05 * diff * day) + vec3(spec * day);
  oC = vec4(c, float(vMat) / 255.0);
  oN = vec4(n * 0.5 + 0.5, 1.0);
  gl_FragDepth = logDepth(vW);
}`;

/** Resolve glyph table: the first 14 match the G_* defines; then the terrain families' characters (terrain/look.ts)
 *  and the sky's (SKY_CHARS), each with a slot of its own. */
/** P8 mote shells: distances (units), the cell size as a share of the distance, the share of cells holding a mote. */
export const MOTE_D = [60, 190, 600] as const, MOTE_S = 0.3, MOTE_DENS = 0.4;
export const SKY_CHARS = ['≈', '≡', '@'] as const;   // nebula: mid veil, lit rim, bright knot
export const GLYPHS3: readonly string[] = (() => {
  const t = ['-', '/', '|', '\\', '~', '=', ':', '%', '#', '.', "'", '*', ',', ';'];
  for (const c of [...familyChars(), '&', ...SKY_CHARS]) if (!t.includes(c)) t.push(c);   // & the knots' edge
  if (t.length > 32) throw new Error('GLYPHS3: more than uG holds');
  return t;
})();

/** Glyph table order for the resolve; see GLYPHS3 in render.ts. */
const G = `
#define G_DASH uG[0]
#define G_SL uG[1]
#define G_BAR uG[2]
#define G_BS uG[3]
#define G_TILDE uG[4]
#define G_EQ uG[5]
#define G_COLON uG[6]
#define G_PCT uG[7]
#define G_HASH uG[8]
#define G_DOT uG[9]
#define G_TICK uG[10]
#define G_STAR uG[11]
#define G_COMMA uG[12]
#define G_SEMI uG[13]
#define G_AMP uG[${GLYPHS3.indexOf('&')}]
#define G_VEIL uG[${GLYPHS3.indexOf(SKY_CHARS[0])}]
#define G_RIM uG[${GLYPHS3.indexOf(SKY_CHARS[1])}]
#define G_KNOT uG[${GLYPHS3.indexOf(SKY_CHARS[2])}]`;

/** One fragment per cell: reads the cell's 2x4 world samples (and a ring of one around them) and writes rgb +
 *  glyph/255 as FS_ASCII expects. Glyph 0 leaves the choice to FS_ASCII's luminance ramp (sky, night side).
 *  Banded cells (terrain and dense haze) take one of three characters of a family by luminance. uDither moves the
 *  luminance by a screen-anchored pattern first (mode 0). uHold keeps the previous frame's band until the luminance
 *  passes its edge by that much, within the same family (mode 2); that frame's families and bands come in through
 *  uPrev, and this frame's go out through oState: family / 255 in red (see FAM_*, 0 = not banded), band / 255 in
 *  green. A cell showing an edge character keeps the state of the band underneath. */
/** How much a dogfight frame dims the nebulae (uFight). */
export const FIGHT_DIM = 0.5;
export const FS_RESOLVE = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uCol; uniform sampler2D uDep;
uniform ivec2 uCells;
uniform mat3 uCamRot;    // view to world: columns right, up, back
uniform vec2 uTan;       // tangent of the half field of view: x, y
uniform vec3 uEye;       // camera relative to the planet's centre
uniform float uR, uAtmo, uTime, uSunK;
uniform int uDebug;      // 1: terrain red, no fog (prototype check)
uniform float uG[32];
uniform sampler2D uPrev;     // last frame's oState
uniform float uDither, uHold;
uniform samplerCube uStarK;   // star clumps, drawn with uSky
uniform samplerCube uSky;   // the slow sky, drawn once (FS_SKY_BAKE): nebulae and the Milky Way; a = knot - rim, as a * 0.5 + 0.5
uniform float uFight;   // 1 in a dogfight frame: a calmer sky, so that ships and marks come first
uniform vec3 uTint;     // the star's tint of its light (STAR_TINT): white for HELIX
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oState;
${NOISE}
${LOGDEPTH}
${G}
${sunGlsl(SUN.join(', '))}
const vec3 SKY = vec3(0.30, 0.55, 1.0);
const float STAR_N = 60.0;     // star direction cells per unit of cube face
const float STAR_KEEP = 0.7;   // P4: the share of stars kept
const float NEB_K = 0.7;       // P4: the nebulae's and Milky Way's light, so ships and rocks come first
const float EDGE_JUMP = 0.04;    // depth step, as a share of distance, that makes an edge
const float FIGHT_DIM = ${FIGHT_DIM.toFixed(4)};   // how much a fight dims the nebulae

float viewDepth(float d){ return exp2(d / uFC) - 1.0; }

/** Optical depth along o + d t, 0 < t < tmax (opt), and the part of it in sunlight (returned). One unit of
 *  optical depth is OPT_LEN of sea-level air. */
const float OPT_LEN = 2.5;   // in atmosphere heights
float scatter(vec3 o, vec3 d, float tmax, out float opt){
  opt = 0.0;
  float Ra = uR + uAtmo;
  float b = dot(o, d), c = dot(o, o) - Ra * Ra, disc = b * b - c;
  if (disc <= 0.0) return 0.0;
  float s = sqrt(disc);
  float t0 = max(0.0, -b - s), t1 = min(tmax, -b + s);
  if (t1 <= t0) return 0.0;
  float dt = (t1 - t0) / 10.0, lit = 0.0;
  for (int i = 0; i < 10; i++) {
    vec3 p = o + d * (t0 + (float(i) + 0.5) * dt);
    float r = length(p);
    float h = clamp((r - uR) / uAtmo, 0.0, 1.0);
    float dd = exp(-h * 3.0) * (1.0 - h) * dt / (uAtmo * OPT_LEN);
    lit += dd * smoothstep(-0.18, 0.3, dot(p / r, L));
    opt += dd;
  }
  return lit;
}

/** Character for an edge whose screen tangent is t (y up): - / | \\ */
float edgeGlyph(vec2 t){
  float a = mod(atan(t.y, t.x) + 3.14159265, 3.14159265);
  return (a < 0.3927 || a > 2.7489) ? G_DASH : a < 1.1781 ? G_SL : a < 1.9635 ? G_BAR : G_BS;
}

// glyph families: the world materials 1 water, 2 land, 3 ice, 4 rock, and dense haze
#define FAM_WATER 1
#define FAM_ICE 3
#define FAM_HAZE 5

/** Darkest to brightest by luminance, band edges 0.18 and 0.45. */
int bandOf(float lum){ return lum < 0.18 ? 0 : lum < 0.45 ? 1 : 2; }

float bayer4(ivec2 c){   // as FS_ASCII's
  int x = c.x & 3, y = c.y & 3;
  int m[16] = int[16](0,8,2,10, 12,4,14,6, 3,11,1,9, 15,7,13,5);
  return (float(m[y*4 + x]) + 0.5) / 16.0;
}

/** The character of a banded cell, and its state for the next frame. */
float banded(int fam, float lum, ivec2 cell){
  lum += (bayer4(cell) - 0.5) * uDither;
  int b = bandOf(lum);
  if (uHold > 0.0) {
    vec2 prev = texelFetch(uPrev, cell, 0).rg * 255.0;
    if (int(prev.r + 0.5) == fam) b = clamp(int(prev.g + 0.5), bandOf(lum - uHold), bandOf(lum + uHold));
  }
  oState = vec4(float(fam) / 255.0, float(b) / 255.0, 0.0, 1.0);
  vec3 g = fam == FAM_HAZE ? vec3(G_COMMA, G_COLON, G_SEMI) : fam == FAM_WATER ? vec3(G_DASH, G_TILDE, G_EQ)
    : fam == FAM_ICE ? vec3(G_DOT, G_TICK, G_STAR) : vec3(G_COLON, G_PCT, G_HASH);
  return g[b];
}


/** The star of direction cell gc on the cube face, if it shows in this character cell or beside it. Stars gather in
 *  clumps with gaps between, and more in the Milky Way; whether a star exists depends on its own direction only, so
 *  stars neither crawl nor blink as the view turns. A star in this cell goes to stars (the brightest wins); a bright
 *  one beside it lends this cell a flare arm (armG, armC): - beside it, | above or below. */
float armG; vec3 armC;
void star(vec2 gc, vec3 face, int axis, ivec2 cell, bool near, inout vec3 stars, inout float best){
  vec3 seed = vec3(gc, dot(face, vec3(1.0, 2.0, 3.0)) * 101.0);
  float h = hash13(seed);
  if (h > 0.38) return;                                      // more than any spot holds (0.25 * 1.35)
  if (hash13(seed + 11.3) > STAR_KEEP) return;               // P4: a quieter sky, about 30% fewer stars (a direction's own hash: none crawls)
  float b = hash13(seed + 5.3);
  if (!near && b <= 0.965) return;                           // away from this cell only a bright one's arm can reach
  vec2 sp = (gc + vec2(hash13(seed + 1.7), hash13(seed + 3.1))) / STAR_N;
  float sg = dot(face, vec3(1.0));
  vec3 sd = normalize(axis == 0 ? vec3(sg, sp) : axis == 1 ? vec3(sp.x, sg, sp.y) : vec3(sp, sg));
  vec3 v = transpose(uCamRot) * sd;                          // where it falls first: most candidates miss the cell
  if (v.z >= 0.0) return;
  ivec2 ic = ivec2(floor((v.xy / -v.z / uTan * 0.5 + 0.5) * vec2(uCells))) - cell;
  if (abs(ic.x) > 2 || abs(ic.y) > 1) return;
  if (ic != ivec2(0) && (b <= 0.965 || (ic.y != 0 && ic.x != 0))) return;   // beside it: only a bright one's arm
  vec4 kk = textureLod(uStarK, sd, 0.0);
  float clump = kk.r;                                        // rich lumps and empty gaps (FS_SKY_BAKE); kk.b: what a dark cloud lets through (P6)
  if (h > (0.03 + 0.22 * clump) * kk.a * 1.5) return;   // P9: kk.a the star density, from the system's Milky Way, mood and clusters
  float k = hash13(seed + 7.9);
  // P11: colour by temperature (O B A F G K M, a smooth blackbody-like gradient: more cool stars than hot, as in the sky), and the
  // brighter ones more saturated; magnitudes spread over a longer ladder (a few conspicuous, many mid, a haze of faint)
  vec3 cO = vec3(0.55, 0.70, 1.0), cB = vec3(0.74, 0.84, 1.0), cA = vec3(0.95, 0.96, 1.0), cG = vec3(1.0, 0.92, 0.72), cK = vec3(1.0, 0.72, 0.42), cM = vec3(1.0, 0.44, 0.26);
  vec3 tint = k < 0.10 ? mix(cO, cB, k * 10.0) : k < 0.26 ? mix(cB, cA, (k - 0.10) * 6.25) : k < 0.48 ? mix(cA, cG, (k - 0.26) * 4.55)
    : k < 0.76 ? mix(cG, cK, (k - 0.48) * 3.57) : mix(cK, cM, (k - 0.76) * 4.17);
  float br = b > 0.965 ? 1.5 + 0.8 * hash13(seed + 9.9) : b < 0.66 ? 0.04 + 0.08 * pow(b / 0.66, 2.0) : 0.12 + 0.36 * pow((b - 0.66) / 0.305, 2.2);
  tint = mix(tint, normalize(tint) * 1.2, clamp(br * 1.2, 0.0, 0.5));
  br *= kk.b * kk.b;
  if (ic == ivec2(0)) { if (br > best) { best = br; stars = tint * br; } return; }
  float s = ic.y != 0 ? 0.30 : abs(ic.x) == 1 ? 0.30 : 0.14;
  if (s > dot(armC, vec3(0.3333))) { armG = ic.y != 0 ? G_BAR : G_DASH; armC = tint * s; }
}

/** A star's character by brightness: . , : ; and * for the brightest. */
float starGlyph(float sl){ return sl < 0.07 ? G_DOT : sl < 0.14 ? G_COMMA : sl < 0.26 ? G_COLON : sl < 0.9 || uFight > 0.5 ? G_SEMI : G_STAR; }   // no * in a fight: it reads as a mark
/** starGlyph's class (0 . to 4 *), held like a band while the star dims or brightens through the air: state family
 *  FAM_STAR, class in g. */
#define FAM_STAR 251
int starClass(float sl){ return sl < 0.07 ? 0 : sl < 0.14 ? 1 : sl < 0.26 ? 2 : sl < 0.9 ? 3 : 4; }
/** Whether a star shows: past 0.02, or past 0.02 less the hold if it showed last frame (it fades through the air). */
bool starShown(float sl, ivec2 cell){
  bool was = uHold > 0.0 && int(texelFetch(uPrev, cell, 0).r * 255.0 + 0.5) == FAM_STAR;
  return sl > (was ? 0.02 * (1.0 - uHold * 6.0) : 0.02);
}
float starHeld(float sl, ivec2 cell){
  int c = starClass(sl);
  if (uHold > 0.0) {
    vec2 prev = texelFetch(uPrev, cell, 0).rg * 255.0;
    float k = uHold * 4.0;
    if (int(prev.r + 0.5) == FAM_STAR) c = clamp(int(prev.g + 0.5), starClass(sl * (1.0 - k)), starClass(sl * (1.0 + k)));
  }
  oState = vec4(float(FAM_STAR) / 255.0, float(c) / 255.0, 0.0, 1.0);
  return c == 0 ? G_DOT : c == 1 ? G_COMMA : c == 2 ? G_COLON : c == 3 || uFight > 0.5 ? G_SEMI : G_STAR;
}

/** A nebula's (or the Milky Way's) character: g its luminance as seen, f the knot (> 0) or lit rim (< 0) there.
 *  1.0 (character 255) leaves the faint parts as backdrop colour only; 0 hands the sun's glow to the ramp. The tier
 *  of g is held like a band (state family FAM_SKY): it moves only once g passes a tier's edge by uHold * 4 of itself. */
float skyFeat;
float skyGrain;   // a fine direction-anchored field (FS_SKY_BAKE, uStarK.g), about two cells across: varies the characters
#define FAM_SKY 250   // apart from the terrain's state families (1 + material * 3 + tier)
int skyTier(float g){ return g < 0.004 ? 0 : g < 0.05 ? 1 : g < 0.085 ? 2 : g < 0.15 ? 3 : 4; }
/** Knot and rim classes in order of skyFeat: 0 rim, 1 none, 2 & (knot edge), 3 @ (knot). */
int featClass(float f){ return f < -0.6 ? 0 : f < 0.3 ? 1 : f < 0.6 ? 2 : 3; }
int grainClass(float g){ return g < 0.33 ? 0 : g < 0.66 ? 1 : 2; }
const float BAYER4[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
float nebGlyph(float g, float other, ivec2 cell){
  if (other > 0.2) return 0.0;
  g *= 1.0 + 0.3 * ((BAYER4[(cell.y & 3) * 4 + (cell.x & 3)] + 0.5) / 16.0 - 0.5);   // P11: an ordered dither, so that a tier's edge breaks into a pattern of characters, not a hard line
  int t = skyTier(g), fc = g > 0.05 ? featClass(skyFeat) : 1, gc = grainClass(skyGrain);
  if (uHold > 0.0) {
    vec3 prev = texelFetch(uPrev, cell, 0).rgb * 255.0;
    float k = uHold * 6.0;
    if (int(prev.r + 0.5) == FAM_SKY) {
      t = clamp(int(prev.g + 0.5), skyTier(g * (1.0 - k)), skyTier(g * (1.0 + k)));
      if (g > 0.05) fc = clamp(int(prev.b + 0.5), featClass(skyFeat - uHold * 2.0), featClass(skyFeat + uHold * 2.0));   // held as the tier
      gc = clamp(int(texelFetch(uPrev, cell, 0).a * 255.0 + 0.5) - 200, grainClass(skyGrain - uHold * 2.0), grainClass(skyGrain + uHold * 2.0));
    }
  }
  oState = vec4(float(FAM_SKY) / 255.0, float(t) / 255.0, float(fc) / 255.0, float(gc + 200) / 255.0);   // a: 200 + grain class, apart from the terrain's slope slots
  if (fc != 1) return fc == 3 ? G_SEMI : fc == 2 ? G_COLON : G_VEIL;   // light marks only (P1): no @ & % # in the nebula, so a ship in front stands out
  // the grain breaks wide even tiers into patches of neighbouring characters, so no area is one character
  return t == 0 ? 0.0 : t == 1 ? 1.0 : t == 2 ? (gc == 0 ? 1.0 : G_DOT)
    : t == 3 ? (gc == 2 ? G_TILDE : gc == 0 ? G_DOT : G_VEIL) : (gc == 2 ? G_COLON : gc == 0 ? G_TILDE : G_VEIL);   // the grain's class held as the tier
}

float skyGlow;   // the galaxy's and nebulae's luminance from the last sky()
bool sunWash;    // the last sky(): in the vacuum corona round the sun's disc, a smooth glow without nebula characters
vec3 sky(vec3 d, ivec2 cell, float hide, out vec3 stars){
  // stars: one candidate per direction cell of the cube, each shown in exactly the character cell it falls in
  vec3 ad = abs(d);
  int axis = ad.x >= ad.y && ad.x >= ad.z ? 0 : ad.y >= ad.z ? 1 : 2;
  vec3 face = axis == 0 ? vec3(sign(d.x), 0.0, 0.0) : axis == 1 ? vec3(0.0, sign(d.y), 0.0) : vec3(0.0, 0.0, sign(d.z));
  vec2 uv = axis == 0 ? d.yz / ad.x : axis == 1 ? d.xz / ad.y : d.xy / ad.z;
  vec2 gc = floor(uv * STAR_N);
  stars = vec3(0.0); armG = 0.0; armC = vec3(0.0);
  float best = 0.0;
  if (hide > 0.02) {
    // only the direction cells a star could come from, measured on the face from one column's and one row's step:
    // near (its own cell, which any star may light) and wide (2 columns, 1 row: a bright star's arms); at most 5 x 5
    vec3 ex = d + uCamRot[0] * (2.0 * uTan.x / float(uCells.x)), ey = d + uCamRot[1] * (2.0 * uTan.y / float(uCells.y));
    vec2 cx = abs((axis == 0 ? ex.yz : axis == 1 ? ex.xz : ex.xy) / abs(ex[axis]) - uv);
    vec2 cy = abs((axis == 0 ? ey.yz : axis == 1 ? ey.xz : ey.xy) / abs(ey[axis]) - uv);
    vec2 rn = (cx + cy) * 0.6, rw = max(cx * 2.5 + cy * 0.5, cx * 0.5 + cy * 1.5) * 1.1;   // the arms' cross
    ivec2 nlo = ivec2(floor((uv - rn) * STAR_N) - gc), nhi = ivec2(floor((uv + rn) * STAR_N) - gc);
    ivec2 lo = max(ivec2(floor((uv - rw) * STAR_N) - gc), ivec2(-2)), hi = min(ivec2(floor((uv + rw) * STAR_N) - gc), ivec2(2));
    for (int j = lo.y; j <= hi.y; j++) for (int i = lo.x; i <= hi.x; i++) {
      bool near = i >= nlo.x && i <= nhi.x && j >= nlo.y && j <= nhi.y;
      star(gc + vec2(i, j), face, axis, cell, near, stars, best);
    }
  }
  // nebulae and the Milky Way, from the cube map
  if (uFight > 0.5) armG = 0.0;                               // no flare arms in a fight: they read as marks
  vec4 s = textureLod(uSky, d, 0.0);
  skyGrain = textureLod(uStarK, d, 0.0).g;
  vec3 col = s.rgb * NEB_K * (1.0 - FIGHT_DIM * uFight);      // nebulae calmer in a fight (P4: and always)
  skyFeat = uFight > 0.5 ? 0.0 : s.a * 2.0 - 1.0;            // and without knots or rims (& @ read as busy beside enemies)
  skyGlow = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // sun, with a wide soft halo
  float sa = acos(clamp(dot(d, L), -1.0, 1.0));
  // without air to spread it (hide near 1) a corona, which the overexposure and the bloom take
  float corona = (exp(-sa / 0.02) * 5.0 + exp(-sa / 0.08) * 0.6) * smoothstep(0.5, 0.9, hide);
  col += uTint * vec3(1.0, 0.9, 0.7) * (exp(-sa * sa / 0.0004) * 8.0 + exp(-sa / 0.05) * 0.4 + exp(-sa / 0.18) * 0.1 + corona) * uSunK;
  sunWash = corona * uSunK > 0.2 && sa > 0.028;
  return col;
}

void main(){
  ivec2 cell = ivec2(gl_FragCoord.xy);
  oState = vec4(0.0);
  ivec2 base = cell * ivec2(2, 4);
  ivec2 lim = uCells * ivec2(2, 4) - 1;
  vec2 ndc = (vec2(cell) + 0.5) / vec2(uCells) * 2.0 - 1.0;
  vec3 vd = vec3(ndc * uTan, -1.0);
  float vlen = length(vd);
  vec3 dir = uCamRot * (vd / vlen);

  // window of samples: x -1..2, y -1..4 around the cell's own 2x4; view depth, or -1 for sky
  float W[24];
  for (int y = 0; y < 6; y++) for (int x = 0; x < 4; x++) {
    float d = texelFetch(uDep, clamp(base + ivec2(x - 1, y - 1), ivec2(0), lim), 0).r;
    W[y * 4 + x] = d >= 1.0 ? -1.0 : viewDepth(d);
  }
  vec3 csum = vec3(0.0); int n = 0;
  int mcount[5] = int[5](0, 0, 0, 0, 0);
  vec2 cov = vec2(0.0), sk = vec2(0.0); float wsum = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 2; x++) {
    float w = W[(y + 1) * 4 + x + 1];
    vec2 sp = vec2(float(x) - 0.5, float(y) - 1.5);
    if (w < 0.0) { sk += sp; continue; }
    vec4 c = texelFetch(uCol, base + ivec2(x, y), 0);
    csum += c.rgb; n++; cov += sp; wsum += w;
    int m = clamp(int(c.a * 255.0 + 0.5), 0, 4);
    mcount[m]++;
  }

  if (n == 0) {                                                // sky
    float opt, lit = scatter(uEye, dir, 1e9, opt);
    float a = smoothstep(0.12, 0.65, lit);
    vec3 air = SKY * a * 0.42;                                 // dark toward the zenith, haze at the horizon
    float hide = exp(-lit * 25.0 - opt * 2.0);                 // a sunlit sky hides the stars
    vec3 stars, rgb = sky(dir, cell, hide, stars);
    stars *= hide;
    rgb = rgb * hide + air * uTint;
    float sl = dot(stars, vec3(0.2126, 0.7152, 0.0722));
    float glyph = nebGlyph(skyGlow * hide, dot(rgb, vec3(0.2126, 0.7152, 0.0722)) - skyGlow * hide, cell);   // Milky Way, nebulae
    if (glyph > 1.0) rgb *= 0.45;   // a nebula's characters at under half the light (P1)
    if (sunWash) { glyph = 1.0; rgb *= 1.7; }   // explicit blank; 1.7: as bright as on a terrain (BG_TERRAIN / BG_EXPLICIT)
    // stars and flare arms: 1 + character marks a point of light, whose backdrop FS_ASCII3 takes from beside it
    if (starShown(sl, cell)) { glyph = 1.0 + starHeld(sl, cell); rgb += stars * 1.5; }
    else if (armG > 0.0 && hide > 0.5) { glyph = 1.0 + armG; rgb += armC * hide; }
    if (a > 0.8) glyph = banded(FAM_HAZE, dot(rgb, vec3(0.2126, 0.7152, 0.0722)), cell);   // dense haze
    o = vec4(rgb, glyph);
    return;
  }

  vec3 rgb = csum / float(n) * uTint;
  float w = wsum / float(n);
  float opt, lit = scatter(uEye, dir, w * vlen, opt);
  float fog = 1.0 - exp(-opt * 2.0);
  if (uDebug == 1) { o = vec4(1.0, 0.1, 0.1, G_HASH); return; }
  rgb = mix(rgb, SKY * 0.42 * (lit / max(opt, 1e-6)), fog);
  float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));

  int mat = 1;
  for (int i = 2; i <= 4; i++) if (mcount[i] > mcount[mat]) mat = i;
  float glyph = 0.0;                                            // night: the plain ramp, which is blank this dark
  if (lum >= 0.02) glyph = banded(fog > 0.6 ? FAM_HAZE : mat, lum, cell);

  // edges: part sky, or a step in depth whose near side is in this cell
  vec2 edge = vec2(0.0);
  if (n < 8) edge = sk / float(8 - n) - cov / float(n);         // from the covered part toward the sky
  else {
    float jump = 0.0;
    for (int y = 1; y <= 4; y++) for (int x = 1; x <= 2; x++) {
      float c = W[y * 4 + x];
      float l = W[y * 4 + x - 1], r = W[y * 4 + x + 1], d = W[(y - 1) * 4 + x], u = W[(y + 1) * 4 + x];
      if (l > 0.0 && r > 0.0) jump = max(jump, (l + r - 2.0 * c) / c);
      if (d > 0.0 && u > 0.0) jump = max(jump, (d + u - 2.0 * c) / c);
      if (l < 0.0 || r < 0.0 || d < 0.0 || u < 0.0) jump = max(jump, 1.0);   // sky right beside a full cell
    }
    if (jump > EDGE_JUMP) {
      // from the near samples toward the far ones, over the whole window
      float lo = 1e30, hi = 0.0;
      for (int i = 0; i < 24; i++) { float v = W[i] < 0.0 ? 1e30 : W[i]; lo = min(lo, v); hi = max(hi, v); }
      float mid = hi >= 1e29 ? lo * 2.0 : (lo + hi) * 0.5;
      vec2 fa = vec2(0.0), ne = vec2(0.0); float nf = 0.0, nn = 0.0;
      for (int y = 0; y < 6; y++) for (int x = 0; x < 4; x++) {
        float v = W[y * 4 + x] < 0.0 ? 1e30 : W[y * 4 + x];
        vec2 sp = vec2(float(x) - 1.5, float(y) - 2.5);
        if (v > mid) { fa += sp; nf += 1.0; } else { ne += sp; nn += 1.0; }
      }
      if (nf > 0.0 && nn > 0.0) edge = fa / nf - ne / nn;
    }
  }
  if (dot(edge, edge) > 1e-4 && lum >= 0.02) {
    glyph = edgeGlyph(vec2(-edge.y, edge.x));
    rgb *= 1.15;
  }
  o = vec4(rgb, glyph);
}`;

/** The ship at 4x8 samples per cell. Fragments behind the world (pass 1 depth, 2x4 per cell) are dropped. */
export const VS_SHIP = `#version 300 es
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; layout(location = 2) in vec3 aCol;
uniform mat4 uVP; uniform mat3 uRot; uniform vec3 uOff;
out vec3 vN; out vec3 vCol; out vec3 vRel; out float vW;
out vec3 vObj; out vec3 vNo;   // P8: the hull's own position and normal (plating)
void main(){
  vObj = aPos; vNo = aNrm;
  vec3 p = uRot * aPos + uOff;
  vN = uRot * aNrm; vCol = aCol; vRel = p;
  gl_Position = uVP * vec4(p, 1.0);
  vW = gl_Position.w;
}`;

export const FS_SHIP = `#version 300 es
precision highp float; precision highp int;
in vec3 vN; in vec3 vCol; in vec3 vRel; in float vW;
in vec3 vObj; in vec3 vNo;
uniform sampler2D uDep;
uniform vec3 uSky;      // light from the sky / planet below, for the shadow side
out vec4 o;
${LOGDEPTH}
${sunGlsl(SUN.join(', '))}
${HULL_LIGHT_GLSL}
void main(){
  float z = logDepth(vW);
  float world = texelFetch(uDep, ivec2(gl_FragCoord.xy) / 2, 0).r;
  if (world < z) discard;
  vec3 n = normalize(vN);
  vec3 V = normalize(-vRel);
  float ndv = max(dot(n, V), 0.0);
  vec3 col;
  if (max(vCol.r, max(vCol.g, vCol.b)) > 1.0) col = vCol * (0.85 + 0.3 * ndv * ndv);   // P11: a glowing part (engine, light, cockpit strip) is brightest face on, softer at the edge
  else {
    float ecl = eclipse(vRel);
    float ndl = dot(n, L);
    float diff = max(ndl, 0.0) * ecl;
    float wrap = max((ndl + 0.4) / 1.4, 0.0) * ecl;   // P11: a soft terminator, so that the turn into shadow reads as a curve
    float fres = pow(1.0 - ndv, 3.0);
    // P11: material by colour: canopy glass (blue), red paint, dark housings
    float glass = vCol.b > vCol.r * 2.2 && vCol.b > 0.3 ? 1.0 : 0.0;
    float paint = vCol.r > vCol.g * 2.8 && vCol.r > 0.5 ? 1.0 : 0.0;
    vec3 keyc = vec3(1.0, 0.94, 0.82), fillc = mix(vec3(0.8, 0.9, 1.0), normalize(uSky + vec3(0.03, 0.035, 0.05)) * 1.4, 0.4);   // the key: the star; the fill: the system's palette (and the sky below)
    float hemi = 0.5 + 0.5 * n.y;
    vec3 base = plating(vCol, vObj, vNo, vW, ${PLATE_P_SHIP.toFixed(1)}, diff);
    col = base * keyc * (0.1 + 0.9 * mix(diff, wrap * 0.85, 0.3));
    // fill: a cool-or-palette light from across the key (shadow side that still reads), and the sky from above
    vec3 fd = normalize(vec3(0.0, 0.55, 0.0) - L);
    col += base * fillc * (0.07 + 0.16 * max(dot(n, fd), 0.0) + 0.1 * hemi * hemi);
    col += uSky * (0.5 + 0.5 * n.y) * 0.1;
    // rim: the edges turned from the camera catch the palette light, strongest on the side the star leaves dark; a warm kick on the lit edge
    float rim = pow(1.0 - ndv, 2.5);
    col += (fillc * (0.55 * (1.0 - diff) + 0.12) + keyc * 0.28 * diff) * rim * (0.55 + 0.45 * hemi) * (1.0 - 0.4 * glass);
    // Fresnel: glass and paint mirror the sky at a grazing angle; glass also glows faintly (a lit cockpit)
    col += (fillc * 0.5 + keyc * 0.12) * fres * (0.18 + 0.5 * paint + 1.3 * glass);
    col += vec3(0.04, 0.17, 0.34) * glass * (0.35 + 0.65 * hemi);
    col += hullSpec(n, vRel) * ecl * (1.0 + 2.2 * glass + 0.8 * paint) + fxLight(vRel, n);   // P8: the star's highlight, and light from nearby effects (hullLight.ts)
  }
  o = vec4(col, 1.0);
  gl_FragDepth = z;
}`;

/** Read-back: the character index FS_ASCII shows in each cell, in the red channel (index / 255). */
export const FS_GLYPHS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uScene; uniform sampler2D uMA; uniform sampler2D uRamp;
uniform float uExposure;
out vec4 o;
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uScene, c, 0), ma = texelFetch(uMA, c, 0);
  int g;
  if (ma.a > 0.0) g = int(ma.a * 255.0 + 0.5);
  else if (s.a > 0.0) { g = int(fract(min(s.a, 1.999)) * 255.0 + 0.5); if (s.a > 0.999 && s.a < 1.001) g = 0; }   // 255: an explicit blank; 1 + character: a point of light
  else {
    float l = 1.0 - exp(-dot(s.rgb, vec3(0.2126, 0.7152, 0.0722)) * uExposure);
    g = int(texelFetch(uRamp, ivec2(int(clamp(l, 0.0, 1.0) * 255.0), 0), 0).r * 255.0 + 0.5);
  }
  o = vec4(float(g) / 255.0, 0.0, 0.0, 1.0);
}`;

/** The ship's dark halo per cell, as FS_ASCII computes it per pixel: in red, 0..1. */
export const FS_HALO = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uMA; uniform ivec2 uCells;
out vec4 o;
void main(){
  ivec2 cell = ivec2(gl_FragCoord.xy);
    float h = 0.0;                                     // round falloff to the nearest sprite cell (cells are ~2x taller than wide, so dy counts double)
    for (int dy = -2; dy <= 2; dy++) for (int dx = -3; dx <= 3; dx++) {
      if (texelFetch(uMA, clamp(cell + ivec2(dx, dy), ivec2(0), uCells - 1), 0).a > 0.0) h = max(h, 1.0 - length(vec2(float(dx), float(dy) * 2.0)) / 4.5);
    }
  o = vec4(h, 0.0, 0.0, 1.0);
}`;

/** FS_ASCII with two changes.
 *  1. A cell with an explicit character keeps a dim backdrop of its own colour (uBgX: BG_EXPLICIT, or BG_TERRAIN
 *     on the default planet) instead of borrowing one from plain cells two away: in 3D whole regions are explicit
 *     (terrain, haze), and the borrowed backdrop turned every band edge into a bright or dark block. Character 255
 *     is an explicit blank: backdrop only (the default planet's day sky).
 *  2. The ship's halo comes from FS_HALO (one value per cell) instead of 35 fetches per pixel: about 3.5 ms of
 *     graphics time at 1920x1080 on Iris Xe. */
/** A cell's backdrop counts as bright (a day sky, lit ground) from BRIGHT_LO to BRIGHT_HI of its linear luminance:
 *  there the ships' dark halo and backing lighten (FS_ASCII3) and the dogfight's marks turn to ink (FS_DOG_GLYPH).
 *  Space and its nebulae stay below. Over a bright backdrop a ship cell's backing is SHIP_BACK of uBgK's (0.04 in
 *  the dark) and the halo takes HALO_BRIGHT of the light away (0.95 in
 *  the dark); between a ship cell's strokes the bloom comes back, so the cell is no box in the sky's glow. */
export const BRIGHT_LO = 0.2, BRIGHT_HI = 0.5, SHIP_BACK = 0.45, HALO_BRIGHT = 0.45;
/** Backdrop of explicit cells as a share of uBgK: other scenes, and the default planet's terrain and day sky. */
/** P4: the rim light on a hull's strokes (a share more ink than the plate beside it). */
export const RIM_K = 1.3;
export const BG_EXPLICIT = 0.65, BG_TERRAIN = 1.1;
export const FS_ASCII3 = (() => {
  const swap = (text: string, from: string, to: string): string => {
    if (!text.includes(from)) throw new Error('FS_ASCII changed: update FS_ASCII3');
    return text.replace(from, to);
  };
  let t = swap(FS_ASCII, `    if (s.a > 0.0) {                                  // glyph cell: borrow the backdrop from a plain neighbour (no black box, no filled slab)
      vec3 acc = vec3(0.0); float na = 0.0;
      for (int i = 0; i < 4; i++) {
        ivec2 o4 = i == 0 ? ivec2(-2, 0) : i == 1 ? ivec2(2, 0) : i == 2 ? ivec2(0, 2) : ivec2(0, -2);
        vec4 nb = texelFetch(uScene, clamp(cell + o4, ivec2(0), uCells - 1), 0);
        if (nb.a <= 0.0) { acc += nb.rgb; na += 1.0; }
      }
      bg = (na > 0.0 ? acc / na : min(s.rgb * 0.25, vec3(0.05))) * uBgK;
    }`,
    `    if (pt) {                                           // a star or flare arm: the backdrop from beside it (no lit box)
      vec3 acc = vec3(0.0); float na = 0.0;
      for (int i = 0; i < 4; i++) {
        ivec2 o4 = i == 0 ? ivec2(-1, 0) : i == 1 ? ivec2(1, 0) : i == 2 ? ivec2(0, 1) : ivec2(0, -1);
        vec4 nb = texelFetch(uScene, clamp(cell + o4, ivec2(0), uCells - 1), 0);
        if (nb.a <= 1.001) { acc += nb.rgb; na += 1.0; }
      }
      bg = na > 0.0 ? acc / na * uBgK * uBgX : vec3(0.0);
    } else if (s.a > 0.0) bg = s.rgb * uBgK * uBgX;   // explicit character: a dim backdrop of its own colour`);
  t = swap(t, '  vec4 s = texelFetch(uScene, cell, 0);',
    '  vec4 s = texelFetch(uScene, cell, 0);\n  bool pt = s.a > 1.001; if (pt) s.a -= 1.0;   // 1 + character: a point of light in the sky (FS_RESOLVE)');
  t = swap(t, '    fg = hue * (uFgBase + uFgGain * l);',
    '    fg = hue * (uFgBase + uFgGain * l) * (1.0 + 3.0 * uOver * smoothstep(0.9, 6.0, lum));   // the sun and the brightest stars overexpose, so the bloom takes them (not in the dogfight: uOver 0)');
  t = swap(t, '    if (s.a > 0.0) { g = int(s.a * 255.0 + 0.5); l = max(l, 0.14); }',
    '    if (s.a > 0.0) { g = int(s.a * 255.0 + 0.5); l = max(l, 0.14); if (g == 255) g = 0; }   // 255: explicit blank');
  t = swap(t, `    float h = 0.0;                                     // round falloff to the nearest sprite cell (cells are ~2x taller than wide, so dy counts double)
    for (int dy = -2; dy <= 2; dy++) for (int dx = -3; dx <= 3; dx++) {
      if (texelFetch(uMA, clamp(cell + ivec2(dx, dy), ivec2(0), uCells - 1), 0).a > 0.0) h = max(h, 1.0 - length(vec2(float(dx), float(dy) * 2.0)) / 4.5);
    }`, '    float h = texelFetch(uHalo, cell, 0).r;           // see FS_HALO');
  const hi = `smoothstep(${BRIGHT_LO.toFixed(2)}, ${BRIGHT_HI.toFixed(2)}, dot(s.rgb, vec3(0.2126, 0.7152, 0.0722)))`;
  t = swap(t, '(s.a > 0.0 ? 0.04 : 1.0)', `(s.a > 0.0 ? mix(0.04, ${SHIP_BACK.toFixed(2)}, ${hi}) : 1.0)`);
  t = swap(t, '(1.0 - 0.95 * min(1.0, h))', `(1.0 - mix(0.95, ${HALO_BRIGHT.toFixed(2)}, ${hi}) * min(1.0, h))`);
  t = swap(t, 'ma.a > 0.0 ? 0.0 : 1.0);', `ma.a > 0.0 ? 0.7 * (1.0 - cov) * ${hi} : 1.0);`);
  // P4 material families: the matcher's one solid (#) becomes a family by what the cell is (glass o, dense lit plate #, plate %, dark structure = and :), by the
  // cell's own colour and light, in steps wide enough that a slow turn rarely moves a cell across one; the strokes (/ \\ | -) take a rim light.
  t = swap(t, '    fg = ma.rgb;\n', `    fg = ma.rgb;
    { float hl = dot(fg, vec3(0.2126, 0.7152, 0.0722)), hm = max(fg.r, max(fg.g, fg.b));
      if (g == uHG[0]) {
        if (hm <= 1.0 && fg.b > fg.r * 1.7 && fg.b > fg.g * 1.1 && hl > 0.12) g = uHG[4];                          // glass: a cool, lit pane
        else if (hm <= 1.0 && hl > 0.4 && fg.b >= fg.r && fg.b > fg.g * 0.95 && hm - min(fg.r, min(fg.g, fg.b)) < 0.3) g = uHG[2];   // P6b ice: pale, cool, unsaturated: '=' (not the plate's solid)
        else if (hm <= 1.0 && hl < 0.34 && fg.r >= fg.g && fg.g >= fg.b && hm - fg.b < 0.14) g = hl > 0.16 ? uHG[3] : uHG[1];     // P6b rock: dark, brown-grey: ': %', broken, not plate
        else if (hm <= 1.0) g = hl > 0.5 ? g : hl > 0.32 ? uHG[1] : hl > 0.18 ? uHG[2] : uHG[3];                  // plate, lit to dark: # % = :
      } else if (hm <= 1.0) fg *= ${RIM_K.toFixed(2)};                                                              // rim light on the strokes
    }
`);
  return swap(t, 'out vec4 o;', 'out vec4 o;\nuniform int uHG[5];   // P4: the atlas indices of # % = : o\nuniform sampler2D uHalo;\nuniform float uBgX;   // backdrop of explicit cells: BG_EXPLICIT, or BG_TERRAIN on the default planet\nuniform float uOver;   // 1: bright cells overexpose (0 in the dogfight, whose explosions and flashes stay as they were)');
})();

// ------------------------------------------------------------------ the default planet's terrain (stage 2)

const f1 = (x: number): string => x.toFixed(4);
export { BIOME_ID };
/** Family character slots, [(material * 2 + tier) * 5 + band] for materials 0..15 and tiers near, far; materials with
 *  no family of their own (0 sky, 5 hull, 8 and 9 the gas giant's) use grass. Then haze at [160 + band]. */
const FAM_SLOTS = (() => {
  const byId: Record<number, keyof typeof TMAT> = {};
  for (const [k, v] of Object.entries(TMAT)) byId[v] = k as keyof typeof TMAT;
  const out: number[] = [];
  for (let m = 0; m < 16; m++) {
    const f = FAMILIES[byId[m] ?? 'grass'];
    for (const s of [f.near, f.far]) for (const c of s) out.push(GLYPHS3.indexOf(c));
  }
  for (const c of FAMILIES.haze.near) out.push(GLYPHS3.indexOf(c));
  return out;
})();

/** Size of FS_TERRAIN's noise lattice texture (R8, 2 MB at 128). */
export const NOISE_N = 128;
/** Fills layer uZ of the noise lattice: hash13 of the lattice point that texel stands for (-N/2..N/2-1 on each axis). */
export const FS_NOISE3 = `#version 300 es
precision highp float; precision highp int;
uniform float uZ;
out vec4 o;
${NOISE}
void main(){
  vec3 k = vec3(floor(gl_FragCoord.xy), uZ);
  o = vec4(hash13(k - step(${f1(NOISE_N / 2)}, k) * ${f1(NOISE_N)}), 0.0, 0.0, 1.0);
}`;

/** The engines' glow on the ground: half gone ENGINE_R * 0.64 along the ground from its centre, and with the height
 *  it halves at ENGINE_H. */
export const ENGINE_R = 90, ENGINE_H = 150, ENGINE_HAZE = 0.15;
/** Tiles of the default planet: VS_TILE plus the morph toward the parent's surface (aMorph) by a factor from the
 *  vertex's own distance to the camera over its depth's range (uMorphR, tiles.ts morphRange), so neighbours draw a
 *  shared vertex alike, and the sun visibility in the material byte's high bits (terrain/sun.ts). uSunFade (1 on the
 *  coarsest shadowed depth) fades the shadows out with the same factor. */
export const VS_TERRAIN = `#version 300 es
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; layout(location = 2) in float aMat;
layout(location = 3) in float aMorph;
uniform mat4 uVP; uniform vec3 uOff; uniform vec3 uPlanet; uniform float uR; uniform vec2 uMorphR; uniform float uSunFade;
out vec3 vN; out vec3 vRad; out vec3 vRel; out float vW; out float vH; out float vSun; flat out int vMat;
flat out float vSlope;   // the provoking vertex's slope: FS_TERRAIN's fake relief runs only on steep triangles
void main(){
  vec3 p = aPos + uOff;
  vec3 q = p - uPlanet;
  float r = length(q);
  vRad = q / r;
  float k = smoothstep(uMorphR.x, uMorphR.y, length(p));
  float drop = aMorph * k;
  p -= vRad * drop;
  vH = r - drop - uR; vN = aNrm; vRel = p;
  int m = int(aMat + 0.5);
  vMat = m & 7; vSun = mix(1.0, float(m >> 3) / 31.0, uSunFade > 0.5 ? 1.0 - k : 1.0);
  vSlope = 1.0 - dot(normalize(aNrm), vRad);
  gl_Position = uVP * vec4(p, 1.0);
  vW = gl_Position.w;
}`;

/** The default planet's ground at 2x4 samples per cell. The material is chosen per sample from height, honest
 *  slope and world noise (water and ice come from the vertex). Light = sun (with its visibility) + sky light, so
 *  shaded slopes stay readable. Out 0: lit colour + material / 255. Out 1: r = light (times the material's own
 *  texture) / LIGHT_SCALE, which picks the character band in FS_RESOLVE_T. */
export const FS_TERRAIN = `#version 300 es
precision highp float; precision highp int;
in vec3 vN; in vec3 vRad; in vec3 vRel; in float vW; in float vH; in float vSun; flat in int vMat; flat in float vSlope;
uniform float uSpacing, uCellK, uRelief, uR, uGain, uTime;
uniform highp sampler3D uNoise;   // NOISE_N^3 lattice of hash13 (FS_NOISE3), wrapping
uniform vec4 uShipS;              // the ship relative to the camera; w 0: no ship
uniform vec3 uShipR, uShipF;      // its right and back axes
uniform float uAurora;             // P8: aurora strength (0: none)
uniform vec4 uGxP[2]; uniform vec3 uGxC[2];   // P8: the two strongest effect lights (hullLight.ts FxLights): position relative to the camera and reach; colour times strength
uniform vec4 uEngine;             // the engines' glow: its centre relative to the camera; w its strength (0: none),
                                  // below 0 while boosting (the blue flame)
uniform int uBiome;   // the kind of world (BIOME_ID): 0 Terran, 1 ice, 2 desert, 3 lava
const vec3 ENGINE_C = vec3(1.0, 0.50, 0.14), BOOST_C = vec3(0.22, 0.55, 1.0);   // as the flame: warm, blue in a boost
layout(location = 0) out vec4 oC;
layout(location = 1) out vec4 oN;
${LOGDEPTH}
/** vn3 from one filtered fetch: the lattice in a texture, the smooth weights folded into the coordinate. Equal to vn3
 *  for lattice points within +-NOISE_N/2 of the origin; beyond that the lattice wraps. */
float tn3(vec3 p){
  vec3 i = floor(p), f = fract(p);
  return texture(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) * ${(1 / NOISE_N).toFixed(7)}).r;
}
${sunGlsl(SUN.join(', '))}
const vec3 SUN_C = vec3(1.18, 0.98, 0.72), SKY_C = vec3(0.40, 0.54, 0.90), NIGHT_C = vec3(0.02, 0.025, 0.04);   // warm sun, cool shade
const vec3 BOUNCE_C = vec3(0.55, 0.45, 0.30);
const float ENGINE_HAZE = ${f1(ENGINE_HAZE)};
/** 0..1, how much of the ship's shadow falls here: the ship's offset from the sun ray through this point, in its
 *  own frame, against a body (8 across, 18 long) and wings (26 across, 6 deep); soft edges, fading out 300..600 away. */
float shipShadow(){
  if (uShipS.w < 0.5) return 0.0;
  vec3 o = uShipS.xyz - vRel;
  float t = dot(o, L);
  if (t <= 0.0) return 0.0;
  vec3 q = o - L * t;
  // the farther the ground, the wider and softer the shadow (a broad penumbra, wider than the sun's own), so that
  // from the chase view it shows round the ship instead of only under it
  float spread = 1.0 + t * 0.006;
  vec2 e = vec2(dot(q, uShipR), dot(q, uShipF)) / spread;
  float body = 1.0 - smoothstep(0.55, 1.0 + 0.3 * spread, length(e / vec2(4.0, 9.0)));
  float wing = (1.0 - smoothstep(10.0, 13.0 + 2.0 * spread, abs(e.x))) * (1.0 - smoothstep(1.5, 3.0 + spread, abs(e.y - 2.0)));
  return max(body, wing) * (1.0 - smoothstep(400.0, 900.0, t)) / sqrt(spread);
}
void main(){
  float cell = max(vW * uCellK, 1e-3);
  float k = smoothstep(0.35, 0.7, uSpacing / cell);    // tile LOD keeps the grid step above ~0.7 cell
  vec3 nd = normalize(vN);
  vec3 n = normalize(vRad + (nd - vRad * dot(nd, vRad)) * uGain * k);
  vec3 wp = vRad * uR;
  vec3 view = normalize(-vRel);
  float hs = uRelief / 500.0;                           // heights below are for the 500 relief
  float n2 = tn3(wp * 0.017);
  float nz = tn3(wp * 0.004) * 0.6 + n2 * 0.4;
  float e = nz - 0.5;
  // texture inside a material: medium patches always, fine grain only while it is larger than a cell
  float fine = 1.0 - smoothstep(0.25, 0.5, cell / 9.0);
  float tex = 1.0;
  if (fine > 0.0) tex += fine * 0.30 * (tn3(wp * 0.11 + 9.0) - 0.5);   // only near the camera
  vec3 alb; float spec = 0.0; int mat;
  vec3 emit = vec3(0.0);                                // light of its own (lava), whatever the sun
  if (uBiome == ${BIOME_ID.ice}) {                          // ice: frozen seas, blue glacier ice, snow, dark rock
    float slope = 1.0 - dot(nd, vRad);
    if (vMat == 1) {                                    // sea ice: floes split by dark leads, glare
      mat = ${TMAT.floe};
      float floe = tn3(wp * 0.006 + 3.0);
      float lead = 1.0 - smoothstep(0.02, 0.06, abs(tn3(wp * 0.02 + 5.0) - 0.5));
      alb = mix(vec3(0.40, 0.58, 0.80), vec3(0.62, 0.78, 0.93), floe) * (1.0 - 0.5 * lead);   // bluer than the snow on land
      spec = pow(max(dot(n, normalize(L + view)), 0.0), 40.0) * 0.6;
      tex = 0.9 + 0.2 * floe - 0.35 * lead;
    } else {
      float rockW = smoothstep(0.18, 0.26, slope + e * 0.05);   // snow holds on all but the steepest walls
      float glacier = (1.0 - smoothstep(0.03, 0.07, slope)) * (1.0 - smoothstep(60.0, 160.0, vH / hs + e * 80.0));
      vec3 ice = mix(vec3(0.50, 0.72, 0.92), vec3(0.68, 0.84, 0.98), n2);
      vec3 rock = mix(vec3(0.28, 0.30, 0.37), vec3(0.40, 0.42, 0.50), nz);
      alb = mix(mix(vec3(0.90, 0.93, 0.98), ice, glacier), rock, rockW);
      mat = rockW > 0.5 ? 4 : glacier > 0.5 ? ${TMAT.floe} : 3;
    }
  } else if (uBiome == ${BIOME_ID.desert}) {                // desert: sand and dunes, banded red mesas and canyon walls, salt pans
    float slope = 1.0 - dot(nd, vRad);
    float cliff = smoothstep(0.07, 0.12, slope + e * 0.03);
    float strata = 0.5 + 0.5 * sin(vH * 0.35 + e * 6.0);
    vec3 sand = mix(vec3(0.84, 0.58, 0.32), vec3(0.95, 0.76, 0.48), n2);
    vec3 red = mix(vec3(0.58, 0.26, 0.15), vec3(0.76, 0.42, 0.24), strata) * (0.9 + 0.2 * nz);
    float pan = 1.0 - smoothstep(-60.0, -25.0, vH / hs + e * 30.0);   // the dry sea floors
    alb = mix(sand, vec3(0.92, 0.88, 0.78), pan);
    alb = mix(alb, red, cliff);
    mat = cliff > 0.5 ? ${TMAT.mesa} : pan > 0.5 ? ${TMAT.dry} : ${TMAT.sand};
  } else if (uBiome == ${BIOME_ID.lava}) {                  // lava: molten seas and rivers under a cracked crust, ash, black rock
    float slope = 1.0 - dot(nd, vRad);
    if (vMat == 1) {
      mat = ${TMAT.lava};
      float flow = tn3(wp * 0.012 + vec3(0.0, 0.0, uTime * 0.05));
      float crack = 1.0 - smoothstep(0.03, 0.13, abs(tn3(wp * 0.035 + vec3(uTime * 0.03, 0.0, 0.0)) - 0.5));
      float heat = clamp(0.3 + 0.9 * crack + 0.5 * (flow - 0.5), 0.0, 1.3);
      alb = vec3(0.10, 0.06, 0.05);
      emit = mix(vec3(0.50, 0.07, 0.02), vec3(1.30, 0.58, 0.14), clamp(heat, 0.0, 1.0)) * heat;
    } else {
      float rockW = smoothstep(0.07, 0.12, slope + e * 0.04);
      vec3 ash = mix(vec3(0.30, 0.28, 0.27), vec3(0.46, 0.43, 0.41), n2);
      vec3 basalt = mix(vec3(0.11, 0.10, 0.10), vec3(0.21, 0.18, 0.17), nz);
      alb = mix(ash, basalt, rockW);
      emit = vec3(0.40, 0.08, 0.02) * (1.0 - smoothstep(2.0, 14.0, vH / hs + e * 6.0));   // the banks' heat, by the sea
      // flows across the lower land: winding bands a few cells wide on gentle ground, painted on it (hit as it is drawn)
      float vein = (1.0 - smoothstep(0.035, 0.06, abs(tn3(wp * 0.002 + 11.0) - 0.5))) * (1.0 - smoothstep(0.05, 0.10, slope))
        * (1.0 - smoothstep(150.0, 220.0, vH / hs));
      float heat = vein * (0.7 + 0.6 * tn3(wp * 0.03 + vec3(0.0, uTime * 0.05, 0.0)));
      alb = mix(alb, vec3(0.10, 0.06, 0.05), vein);
      emit += mix(vec3(0.50, 0.07, 0.02), vec3(1.30, 0.58, 0.14), clamp(heat, 0.0, 1.0)) * heat;
      mat = vein > 0.5 ? ${TMAT.lava} : rockW > 0.5 ? 4 : ${TMAT.ash};
    }
  } else if (vMat == 1) {                               // water: deep blue, sky in it at grazing angles, sun glint
    mat = 1;
    // ripples drifting slowly with the wind (a few units a second), and long swells: they give the water a size
    float swell = sin(dot(wp, vec3(0.37, 0.21, 0.29)) + uTime * 0.6) * 0.5;
    float ripple = 0.5 + fine * (tn3(wp * 0.09 + vec3(0.25, 0.0, 0.18) * uTime) - 0.5 + swell * 0.6);
    float fres = pow(1.0 - max(dot(vRad, view), 0.0), 4.0);
    alb = mix(vec3(0.05, 0.20, 0.48), vec3(0.45, 0.62, 0.90), fres * 0.8) * (0.85 + 0.3 * ripple);
    vec3 h = normalize(L + view);
    spec = pow(max(dot(n, h), 0.0), 60.0) * 1.2;
    tex = 0.8 + 0.4 * ripple;
  } else if (vMat == 3) {                               // polar ice
    mat = 3; alb = vec3(0.86, 0.90, 0.97);
  } else {
    float slope = 1.0 - dot(nd, vRad);
    float beachW = (1.0 - smoothstep(5.0, 10.0, vH / hs + e * 6.0)) * (1.0 - smoothstep(0.03, 0.08, slope));
    float snowW = smoothstep(400.0, 440.0, vH / hs + e * 80.0) * (1.0 - smoothstep(0.25, 0.35, slope));
    float rockW = max(smoothstep(0.05, 0.08, slope + e * 0.04), smoothstep(340.0, 380.0, vH / hs + e * 60.0));
    float dryW = smoothstep(170.0, 240.0, vH / hs + e * 90.0);
    float woods = smoothstep(0.38, 0.62, n2);
    vec3 grass = mix(vec3(0.34, 0.66, 0.22), vec3(0.15, 0.42, 0.16), woods);
    vec3 dry = mix(vec3(0.74, 0.62, 0.36), vec3(0.58, 0.52, 0.30), woods);
    float strata = 0.5 + 0.5 * sin(vH * 0.21 + e * 9.0);
    vec3 rock = mix(vec3(0.50, 0.46, 0.43), vec3(0.62, 0.55, 0.47), nz) * (0.9 + 0.2 * mix(0.5, strata, fine));
    alb = mix(grass, dry, dryW);
    alb = mix(alb, rock, rockW);
    alb = mix(alb, vec3(0.92, 0.94, 0.98), snowW);
    alb = mix(alb, vec3(0.90, 0.80, 0.56), beachW);
    mat = beachW > 0.5 ? 6 : snowW > 0.5 ? 3 : rockW > 0.5 ? 4 : dryW > 0.5 ? 7 : 2;
  }
  // fake relief on steep ground, anchored to it (collision unchanged): gullies down the fall line (value noise
  // stretched 4x along the height, its 0.5 contour the gully floor) and rock strata along the contours (a sawtooth
  // in height, warped). Their sizes go by cell size in octaves, blended, so they stay a few cells wide at any range.
  // The bump goes into the normal (surface gradient from screen derivatives); where a gully floor or a strata step
  // is about a cell wide or more, the sample asks for a slope character: oN.g its kind, oN.ba its screen direction.
  // Only on triangles whose provoking vertex is steep (flat across the triangle, so the derivatives stay defined).
  vec3 n0 = n;
  float gully = 0.0, kind = 0.0;
  vec2 dir2 = vec2(0.5);                                  // the screen direction as a doubled angle, so it averages
  if (vSlope > 0.03 && vMat != 1 && vMat != 3) {
    vec3 dpx = dFdx(vRel), dpy = dFdy(vRel);
    vec3 r1 = cross(dpy, nd), r2 = cross(nd, dpx);
    float det = dot(dpx, r1);
    vec3 F = nd * dot(nd, vRad) - vRad;                     // down the fall line, |F| = sine of the slope
    float steep = smoothstep(0.06, 0.16, 1.0 - dot(nd, vRad));
    float glod = log2(cell * 10.0), goct = floor(glod), gt = glod - goct;
    float gs0 = exp2(-goct), gs1 = gs0 * 0.5;
    vec3 gq = vRad * (uR + vH * 0.25);
    float g0 = abs(tn3(gq * gs0 + goct * 3.7) - 0.5) * 2.0, g1 = abs(tn3(gq * gs1 + goct * 3.7 + 3.7) - 0.5) * 2.0;
    float gl = mix(g0, g1, gt);                             // 0 on a gully floor
    // strata: period about 2.5 cells in height, two nested octaves blended (the coarser one's steps are every other
    // step of the finer one, so steps fade out rather than move)
    float slod = log2(cell * 2.5), sp = exp2(floor(slod)), st = slod - floor(slod);
    float sv = vH / sp + (n2 - 0.5) * 3.0, s0 = fract(sv), s1 = fract(sv * 0.5);
    float sfr = s1;                                         // characters: the coarser steps only, 5..10 cells apart
    float ledge = mix(sp * (smoothstep(0.0, 0.7, s0) - smoothstep(0.7, 1.0, s0)), 2.0 * sp * (smoothstep(0.0, 0.7, s1) - smoothstep(0.7, 1.0, s1)), st);
    float bump = (-0.5 * exp2(goct) * (1.0 - smoothstep(0.0, 0.45, gl)) + 0.3 * ledge) * steep;
    vec3 sg = sign(det) * (dFdx(bump) * r1 + dFdy(bump) * r2);
    n = normalize(abs(det) * n - sg);
    gully = (1.0 - smoothstep(0.0, 0.35, gl)) * steep; // crevice: less sky light (item 3 adds the valleys)
    vec2 scr = vec2(0.0);                                   // kind 1: gully floor, 2: strata step
    if (steep > 0.5 && gl < 0.16) { scr = vec2(dot(F, r1), dot(F, r2)); kind = gl < 0.1 ? 1.0 : 3.0; }   // down the gully on screen (3: its edge)
    else if (steep > 0.5 && sfr < 0.25) { vec3 C = cross(nd, F); scr = vec2(dot(C, r1), dot(C, r2)); kind = 2.0; }   // along the strata
    if (kind > 0.0) { float a = atan(scr.y, scr.x); dir2 = vec2(cos(2.0 * a), sin(2.0 * a)) * 0.5 + 0.5; }
  }
  // a mottle about 2.5 cells across at every distance, anchored to the world: two octaves of world noise picked
  // by cell size and blended (as mipmaps are), so wide even ground does not come out as one band and one character;
  // each octave has its own field in either slot, so the blend has no seam where the octave changes
  float lod = log2(cell * 2.5), oct = floor(lod);
  float mottle = mix(tn3(wp * exp2(-oct) + oct * 7.31), tn3(wp * exp2(-oct - 1.0) + (oct + 1.0) * 7.31), lod - oct) - 0.5;
  alb *= tex * (1.0 + 0.2 * mottle);
  float day = smoothstep(-0.12, 0.12, dot(vRad, L));     // relief cannot light the night side
  float sun = vSun * (1.0 - 0.8 * shipShadow());
  float diff = max(dot(n, L), 0.0);
  float skyl = (0.62 + 0.38 * dot(n, vRad)) * (1.0 - 0.45 * gully);   // sky light: less on steep faces, in gullies
  vec3 lt = L - vRad * dot(L, vRad);                      // fill from the bright sky opposite the sun, so that
  float fill = max(dot(n, normalize(vRad * 0.7 - lt)), 0.0);   // shaded slopes keep their relief
  float bounce = 0.3 * (1.0 - dot(n, vRad));              // warm light thrown up from the sunlit ground onto walls
  vec3 light = SUN_C * (diff * sun * day) + (SKY_C * (0.55 * skyl + 0.12 * fill) + BOUNCE_C * bounce) * day + NIGHT_C;
  vec3 glow = vec3(0.0);
  if (uEngine.w != 0.0) {   // the engines light the ground round the ship (colour only: no band change)
    vec3 de = uEngine.xyz - vRel;
    float h = dot(de, vRad), g2 = max(dot(de, de) - h * h, 0.0);   // the ship's height over this ground, and the way along it
    float fall = 1.0 / ((1.0 + g2 / ${f1(ENGINE_R * ENGINE_R)}) * (1.0 + g2 / ${f1(ENGINE_R * ENGINE_R)}) * (1.0 + h * h / ${f1(ENGINE_H * ENGINE_H)}));
    vec3 e = (uEngine.w < 0.0 ? BOOST_C : ENGINE_C) * abs(uEngine.w) * fall;
    light += e * (0.35 + 0.65 * max(dot(n, normalize(de)), 0.0));
    glow = e * ENGINE_HAZE;   // and a share whatever the ground's own colour: on grass the light alone does not show
  }
  for (int i = 0; i < 2; i++) {   // P8: explosions, muzzle flashes and missiles light the ground
    vec3 d = uGxP[i].xyz - vRel; float q = dot(d, d), R = max(uGxP[i].w, 1.0);
    vec3 e = uGxC[i] / (1.0 + q / (R * R));
    light += e * (0.35 + 0.65 * max(dot(n, normalize(d)), 0.0)); glow += e * 0.12;
  }
  if (uBiome == ${BIOME_ID.terran} && vMat != 1 && day < 0.99) {   // P8: city lights on the night side of a Terran world's land: clusters of warm points, finer lights only where a cell can show them
    float cl = smoothstep(0.58, 0.74, tn3(wp * 0.0011 + 17.0) * 0.6 + tn3(wp * 0.0035 + 3.0) * 0.4);
    float pts = smoothstep(0.5, 0.78, tn3(wp * 0.055 + 5.0)), grid = smoothstep(0.5, 0.58, tn3(wp * 0.013 + 11.0));
    float fineC = 1.0 - smoothstep(0.25, 0.6, cell / 17.0);
    emit += vec3(2.0, 1.3, 0.6) * cl * mix(0.55 * grid, pts, fineC) * (1.0 - day) * (1.0 - 0.7 * smoothstep(0.0, 1.0, vH / hs / 300.0));
  }
  if ((uBiome == ${BIOME_ID.terran} || uBiome == ${BIOME_ID.ice}) && uAurora > 0.0 && abs(vRad.y) > 0.86 && day < 0.99) {   // P8: aurora: a ragged green and violet curtain in a ring round each pole, on the night side, swaying slowly
    float lat = abs(vRad.y), lon = atan(vRad.z, vRad.x);
    float ring = smoothstep(0.86, 0.915, lat) * (1.0 - smoothstep(0.945, 0.985, lat));
    float cur = smoothstep(0.35, 0.8, tn3(vec3(lon * 14.0, lat * 40.0, uTime * 0.12)) * 0.65 + tn3(vec3(lon * 31.0 + uTime * 0.05, lat * 90.0, 3.0)) * 0.35);
    emit += mix(vec3(0.1, 1.0, 0.45), vec3(0.55, 0.25, 1.0), smoothstep(0.915, 0.97, lat)) * ring * cur * (1.0 - day) * 0.9 * uAurora;
  }
  vec3 c = alb * light + vec3(spec * sun * day) + glow + emit;
  oC = vec4(c, float(mat) / 255.0);
  float lb = dot(SUN_C, vec3(0.2126, 0.7152, 0.0722)) * max(dot(n0, L), 0.0) * sun * day + dot(SKY_C, vec3(0.2126, 0.7152, 0.0722)) * 0.5 * (0.62 + 0.38 * dot(n0, vRad)) * day;
  float v = lb * tex * (1.0 + 0.8 * mottle) + 1.5 * dot(emit, vec3(0.2126, 0.7152, 0.0722));   // bands from the light without the fake relief (it flickers in characters); lava's own light too
  oN = vec4(clamp(v / ${f1(LIGHT_SCALE)}, 0.0, 1.0), kind / 255.0, dir2);
  gl_FragDepth = logDepth(vW);
}`;

/** FS_RESOLVE for the default planet's terrain and sky.
 *  - Ground: terrain fog scaled by uFogK; the character from the material's family (near, far, haze by fog, the
 *    tier held across TIER_HOLD) and one of five bands of light (held as before). Depth-step ridge edges are held
 *    at half the threshold once shown. oState: r = 1 + material * 3 + tier (0: not banded), g = band, b = edge.
 *  - Sky: by day a blue that pales toward the horizon and warms toward the sun, as a backdrop (explicit blank), thin
 *    haze characters along the horizon; stars only where the sky is dark. */
/** The ring's haze, added to the resolve: a thin slab between two cylinders, its density across the width from a
 *  mipmapped texture, so that far bands average instead of sparkling. It is kept at least as thick as a cell is wide
 *  at the ring's distance, so that it shows edge-on, and fades out near the camera, where the rocks stand. The same
 *  haze draws the ring from far: the ringed body need not be the active one. */
const RING_HAZE = `
uniform sampler2D uDens;
uniform vec3 uRingN;
uniform float uRingIn, uRingOut;
uniform vec4 uRingE;   // the camera relative to the ringed body's centre (active or far), its radius
uniform int uRingOn;   // 1: the system has a ring, its haze is drawn
const float DEPTH_LEN = 45.0;              // units of full density that hide all but 1/e of what is behind
const vec2 RING_NEAR = vec2(600.0, 1800.0);  // the haze fades in over these distances

float sunlit(vec3 p){                       // 0 in the planet's shadow
  float along = dot(p, L);
  return along > 0.0 ? 1.0 : smoothstep(uRingE.w * 0.99, uRingE.w * 1.01, length(p - L * along));
}

/** How much of the ray along d, up to tmax, the haze covers; its colour in col. */
float ringHaze(vec3 d, float tmax, out vec3 col){
  col = vec3(0.0);
  float h0 = dot(uRingE.xyz, uRingN), dh = dot(d, uRingN);
  vec3 foot0 = uRingE.xyz - uRingN * h0, dp = d - uRingN * dh;
  float thick = max(50.0, 0.45 * max(length(foot0) - uRingOut, abs(h0)) * uCellK2);
  float a = 0.0, b = tmax;
  if (abs(dh) < 1e-7) { if (abs(h0) > thick) return 0.0; }
  else {
    float t0 = (-thick - h0) / dh, t1 = (thick - h0) / dh;
    a = max(a, min(t0, t1)); b = min(b, max(t0, t1));
  }
  float A = dot(dp, dp), B = dot(foot0, dp);
  if (A < 1e-9) return 0.0;
  float disc = B * B - A * (dot(foot0, foot0) - uRingOut * uRingOut);
  if (disc <= 0.0) return 0.0;
  a = max(a, (-B - sqrt(disc)) / A); b = min(b, (-B + sqrt(disc)) / A);
  if (b <= a) return 0.0;
  vec2 near_ = vec2(a, b), far_ = vec2(1.0, 0.0);   // the hole inside the inner radius leaves two pieces
  disc = B * B - A * (dot(foot0, foot0) - uRingIn * uRingIn);
  if (disc > 0.0) { near_ = vec2(a, min(b, (-B - sqrt(disc)) / A)); far_ = vec2(max(a, (-B + sqrt(disc)) / A), b); }
  float through = 1.0, texel = (uRingOut - uRingIn) / 1024.0;
  float side = h0 * dot(uRingN, L) > 0.0 ? 1.0 : 0.55;   // the side away from the sun is dimmer
  for (int piece = 0; piece < 2 + DYN; piece++) {
    vec2 s = piece == 0 ? near_ : far_;
    if (s.y <= s.x) continue;
    float ds = (s.y - s.x) / 4.0;
    for (int i = 0; i < 4 + DYN; i++) {
      float t = s.x + (float(i) + 0.5) * ds;
      vec3 p = uRingE.xyz + d * t;
      float rho = length(p - uRingN * dot(p, uRingN)), share = (rho - uRingIn) / (uRingOut - uRingIn);
      // the width one sample stands for: a cell's footprint, stretched at a grazing angle, or the step along the ray
      float wide = max(t * uCellK2 / max(abs(dh), 0.25), min(ds * sqrt(A), 600.0));
      float dens = textureLod(uDens, vec2(share, 0.5), log2(max(wide / texel, 1.0))).r;
      float tau = dens * ds * (50.0 / thick) / DEPTH_LEN * smoothstep(RING_NEAR.x, RING_NEAR.y, t);
      float cover = 1.0 - exp(-tau);
      vec3 tint = mix(vec3(0.55, 0.40, 0.30), vec3(0.95, 0.84, 0.62), smoothstep(0.05, 0.6, share));
      tint = mix(tint, vec3(0.62, 0.66, 0.74), smoothstep(0.72, 0.95, share));
      col += through * cover * tint * (0.10 + 0.80 * dens) * side * mix(0.10, 1.0, sunlit(p));
      through *= 1.0 - cover;
    }
  }
  float cover = 1.0 - through;
  col *= mix(0.45, 1.0, smoothstep(60.0, 700.0, abs(h0))) / max(cover, 1e-4);   // dimmer seen from within
  return cover;
}

/** Lays the haze over a resolved cell; air: the day sky's air in front of it (the ring seen through it). */
void overRing(inout vec3 rgb, inout float glyph, vec3 d, float tmax, ivec2 cell, vec3 air){
  vec3 col;
  float cover = ringHaze(d, tmax, col);
  if (cover <= 0.0) return;
  rgb = mix(rgb, col + air, cover);
  if (cover > 0.3) {
    float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    glyph = lum >= 0.02 ? banded(FAM_RING, lum, cell) : 0.0;
  }
}
`;

export const FS_RESOLVE_T = FS_RESOLVE.slice(0, FS_RESOLVE.indexOf('void main(){')).replace(
  'vec3 g = fam == FAM_HAZE ? vec3(G_COMMA, G_COLON, G_SEMI) :',
  'vec3 g = fam == FAM_RING ? vec3(G_DOT, G_DASH, G_EQ) : fam == FAM_HAZE ? vec3(G_COMMA, G_COLON, G_SEMI) :').replace(
  '#define FAM_HAZE 5', '#define FAM_HAZE 5\n#define FAM_RING 249   // the ring\'s haze, apart from the terrain\'s state families') + `
// a loop bound the compiler cannot know (uCells is never negative): it then keeps the loops below as loops instead of
// unrolling each, which made this program's link at the start about half a second longer; the bounds are unchanged
#define DYN min(uCells.x, 0)
uniform sampler2D uNrm;
uniform float uFogK;
const float AO_K = ${f1(AO_K)}, AO_STEP = ${f1(AO_STEP)};   // crevice darkening (terrain/look.ts)
const float CREST = 0.12;   // an inner ridge outline: the depth this convex across a line at both reaches (item 5)
const float BLANK = 1.0;                       // character 255: backdrop only (FS_ASCII3)
const vec3 ZEN = vec3(0.12, 0.30, 0.80), HOR = vec3(0.62, 0.76, 1.0), HAZE_C = vec3(0.60, 0.70, 0.88);
const int FAMG[165] = int[165](${FAM_SLOTS.join(', ')});

// ---- effects (section C): sun shafts, lens flare, the cloud layer, speed streaks
uniform highp sampler3D uNoise;   // FS_TERRAIN's noise lattice
uniform vec4 uSunS;     // the sun: xy where it is on screen (NDC), z shafts' strength, w lens flare's (0: off)
uniform vec4 uCloud;    // the cloud layer: x base, y top (above uR), z coverage, w 1 if drawn
uniform float uMote;    // P8 drifting dust motes round the pilot: strength (0: off; vacuum only)
uniform vec4 uStreak;   // speed streaks: xy where the flight points on screen (NDC), z strength (0: off), w time
uniform float uCellK2;  // a cell's width per unit of distance
uniform ivec3 uFxN;     // loop counts: shaft steps 10, cloud samples 4, ghosts 3 (uniforms: the loops stay rolled, compiling fast)
float cn3(vec3 p){
  vec3 i = floor(p), f = fract(p);
  return texture(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) * ${(1 / NOISE_N).toFixed(7)}).r;
}
/** Shafts: how much of the screen between this cell and the sun is open sky (10 depth samples on the way), fading
 *  with the distance to the sun: light through gaps between peaks, dark lanes behind them. */
float sunShaft(vec2 ndc){
  vec2 to = uSunS.xy - ndc;
  float d = length(to * vec2(uTan.x / uTan.y, 1.0));
  vec2 lim = vec2(uCells * ivec2(2, 4));
  float open = 0.0;
  for (int i = 1; i <= uFxN.x; i++) {
    vec2 p = ndc + to * (float(i) / 10.0) * min(1.0, 0.6 / max(d, 1e-3));
    ivec2 sp = ivec2((p * 0.5 + 0.5) * lim);
    bool off = sp.x < 0 || sp.y < 0 || float(sp.x) >= lim.x || float(sp.y) >= lim.y;
    open += off || texelFetch(uDep, sp, 0).r >= 1.0 ? 1.0 : 0.0;
  }
  return open / 10.0 * exp(-d * 2.2) * uSunS.z;
}
/** Lens flare: three ghosts on the line from the sun through the middle of the screen, while the sun is unhidden. */
vec3 lensFlare(vec2 ndc, out float rim){
  rim = 0.0;
  vec3 c = vec3(0.0);
  ivec2 sp = ivec2((uSunS.xy * 0.5 + 0.5) * vec2(uCells * ivec2(2, 4)));
  if (texelFetch(uDep, sp, 0).r < 1.0) return c;   // the sun behind the ground or a ship: no flare
  for (int i = 0; i < uFxN.z; i++) {
    float k = i == 0 ? -0.35 : i == 1 ? -0.7 : -1.15, r = i == 0 ? 0.05 : i == 1 ? 0.09 : 0.15;
    float d = length((ndc - uSunS.xy * k) * vec2(uTan.x / uTan.y, 1.0));
    float ring = smoothstep(r - 0.025, r, d) * (1.0 - smoothstep(r, r + 0.012, d));
    vec3 tint = i == 0 ? vec3(0.45, 0.6, 1.0) : i == 1 ? vec3(0.4, 1.0, 0.6) : vec3(1.0, 0.55, 0.35);
    c += tint * ((1.0 - smoothstep(0.0, r, d)) * 0.10 + ring * 0.22);
    rim = max(rim, ring);
  }
  return c * uSunS.w;
}
/** The cloud layer along o + d t, t < tmax: the first piece of the ray inside the shell, four samples of a two-octave
 *  coverage field (the fine octave only while larger than a cell); returns the cover, its lit colour in col. */
float clouds(vec3 o, vec3 d, float tmax, out vec3 col){
  col = vec3(0.0);
  if (uCloud.w < 0.5) return 0.0;
  float r0 = uR + uCloud.x, r1 = uR + uCloud.y, b = dot(o, d), oo = dot(o, o);
  float d1 = b * b - (oo - r1 * r1);
  if (d1 <= 0.0) return 0.0;
  float a = max(0.0, -b - sqrt(d1)), e = -b + sqrt(d1);
  float d0 = b * b - (oo - r0 * r0);
  if (d0 > 0.0) {
    float i0 = -b - sqrt(d0), i1 = -b + sqrt(d0);
    if (oo < r0 * r0) a = max(a, i1);          // from below: out through the base
    else if (i0 > a) e = min(e, i0);            // from above or within: down to the base
  }
  e = min(e, tmax);
  if (e <= a) return 0.0;
  float ds = (e - a) / 4.0, tau = 0.0, lit = 0.0;
  for (int i = 0; i < uFxN.y; i++) {
    float t = a + (float(i) + 0.5) * ds;
    vec3 p = o + d * t;
    float r = length(p), h = (r - r0) / (r1 - r0);
    float fine = 1.0 - smoothstep(0.5, 1.0, t * uCellK2 / 40.0);
    float n = cn3(p * 0.0021) * 0.7 + mix(0.5, cn3(p * 0.0083 + 5.0), fine) * 0.3;
    float dens = smoothstep(1.0 - uCloud.z, 1.0 - uCloud.z + 0.18, n) * smoothstep(0.0, 0.3, h) * (1.0 - smoothstep(0.6, 1.0, h));
    float dt = dens * ds / 60.0;
    lit += exp(-tau) * (1.0 - exp(-dt)) * (0.55 + 0.45 * h) * smoothstep(-0.15, 0.2, dot(p / r, L));
    tau += dt;
  }
  float cover = 1.0 - exp(-tau);
  col = vec3(1.0, 0.97, 0.92) * 1.3 * lit / max(cover, 1e-4) + vec3(0.18, 0.22, 0.30);
  return cover * (1.0 - smoothstep(120.0, 300.0, a * uCellK2));   // gone before a cell is wider than the coarse octave's features (they would shimmer)
}
/** P8 parallax dust: three shells of motes fixed in the world (and drifting slowly), so that they stream past at different rates
 *  as the pilot moves: near ones fast, far ones slow. Each cell of a shell holds one jittered mote; a cell shows it when the mote
 *  lies within a cell's width of the ray, and it fades in and out by its distance from the shell (no pops). */
const float MOTE_D0 = ${MOTE_D[0].toFixed(1)}, MOTE_D1 = ${MOTE_D[1].toFixed(1)}, MOTE_D2 = ${MOTE_D[2].toFixed(1)};
void motes(inout vec3 rgb, inout float glyph, vec3 dir){
  vec3 eye = uEye - vec3(0.9, -0.3, 0.6) * uTime;
  for (int l = 0; l < 3; l++) {
    float D = l == 0 ? MOTE_D0 : l == 1 ? MOTE_D1 : MOTE_D2, S = D * ${MOTE_S.toFixed(2)};
    vec3 c = floor((eye + dir * D) / S);
    float fl = float(l) * 13.7;
    vec3 h = vec3(hash13(c + fl), hash13(c.yzx + 7.1 + fl), hash13(c.zxy + 3.7 + fl));
    if (h.x > ${MOTE_DENS.toFixed(2)}) continue;
    vec3 q = (c + h) * S - eye; float dist = length(q);
    vec3 qd = q / dist;
    if (dot(dir, qd) < 0.0) continue;
    float ang = length(cross(dir, qd));
    float fade = 1.0 - smoothstep(0.45, 1.0, abs(dist - D) / S);
    if (ang < uCellK2 * 0.5 && fade > 0.35) {
      rgb += vec3(0.5, 0.62, 0.8) * (0.1 + 0.3 * fade) * (1.2 - 0.4 * float(l)) * uMote;
      glyph = 1.0 + (l == 0 ? G_COLON : l == 1 ? G_COMMA : G_DOT);
      return;
    }
  }
}
/** All of them over a finished cell (skyCell: a sky cell); depth: the view distance of the ground, or 1e9. */
void effects(inout vec3 rgb, inout float glyph, vec3 dir, float depth, ivec2 cell, vec2 ndc, bool skyCell){
  vec3 cc; float cover = clouds(uEye, dir, depth, cc);
  if (cover > 0.0) {
    rgb = mix(rgb, cc, cover);
    // its characters past 0.35 of cover, kept down to 0.2 once shown (state family FAM_HAZE)
    bool was = uHold > 0.0 && int(texelFetch(uPrev, cell, 0).r * 255.0 + 0.5) == FAM_HAZE;
    if (cover > (was ? 0.2 : 0.35)) glyph = banded(FAM_HAZE, dot(rgb, vec3(0.2126, 0.7152, 0.0722)) * 0.6, cell);
  }
  if (uSunS.z > 0.0) rgb += vec3(1.0, 0.86, 0.62) * 0.30 * sunShaft(ndc);
  if (uSunS.w > 0.0) { float rim; rgb += lensFlare(ndc, rim); if (skyCell && rim > 0.6 && glyph == BLANK) glyph = G_DOT; }
  if (skyCell && uMote > 0.0 && glyph <= 1.0001) motes(rgb, glyph, dir);
  if (uStreak.z > 0.0) {
    vec2 q = (ndc - uStreak.xy) * vec2(uTan.x / uTan.y, 1.0);
    float r = length(q), lane = floor((atan(q.y, q.x) + 3.14159265) / 6.2831853 * 140.0), h = hash13(vec3(lane, 3.1, 7.7));
    if (h < 0.06 + 0.2 * min(uStreak.z, 1.3) && r > 0.25) {   // the faster, the more lanes carry a streak
      float ph = fract(h * 53.0 + uStreak.w * (0.35 + h * 1.2) - r * 0.9);
      float sl = 0.11 + 0.09 * min(uStreak.z, 1.6);   // P4: longer lines the faster
      float k = smoothstep(0.0, 0.03, ph) * (1.0 - smoothstep(sl, sl + 0.08, ph)) * smoothstep(0.25, 0.55, r);
      if (k > 0.5) { glyph = edgeGlyph(q / r); rgb += vec3(0.55, 0.65, 0.8) * (0.15 + 0.3 * uStreak.z) * k; }
    }
  }
}
int band5(float v){ return v < ${f1(BAND_EDGES[0] / LIGHT_SCALE)} ? 0 : v < ${f1(BAND_EDGES[1] / LIGHT_SCALE)} ? 1 : v < ${f1(BAND_EDGES[2] / LIGHT_SCALE)} ? 2 : v < ${f1(BAND_EDGES[3] / LIGHT_SCALE)} ? 3 : 4; }
int tierOf(float fog){ return fog < ${f1(TIER_FOG[0])} ? 0 : fog < ${f1(TIER_FOG[1])} ? 1 : 2; }

/** The visible air of the sky (not the ground's fog, flight or cruise, which keep uAtmo): the same air below one
 *  atmosphere height, plus a thin layer that thins with height and is gone at SKY_TOP heights, so the sky stays blue
 *  well above the peaks and fades smoothly toward space. Optical depth along o + d t (opt); returns its sunlit part. */
const float SKY_TOP = ${f1(SKY_TOP)}, SKY_TAIL = ${f1(SKY_TAIL)}, SKY_TAIL_H = ${f1(SKY_TAIL_H)};
float scatterSkyB(vec3 o, vec3 d, float R, float A, out float opt){
  opt = 0.0;
  float Ra = R + A * SKY_TOP;
  float b = dot(o, d), c = dot(o, o) - Ra * Ra, disc = b * b - c;
  if (disc <= 0.0) return 0.0;
  float s = sqrt(disc);
  float t0 = max(0.0, -b - s), t1 = -b + s;
  if (t1 <= t0) return 0.0;
  float dt = (t1 - t0) / 16.0, lit = 0.0;
  for (int i = 0; i < 16 + DYN; i++) {
    vec3 p = o + d * (t0 + (float(i) + 0.5) * dt);
    float r = length(p);
    float h = max((r - R) / A, 0.0);
    float air = exp(-h * 3.0) * max(1.0 - h, 0.0) + SKY_TAIL * exp(-h / SKY_TAIL_H) * (1.0 - smoothstep(0.0, SKY_TOP, h));
    float dd = air * dt / (A * OPT_LEN);
    lit += dd * smoothstep(-0.18, 0.3, dot(p / r, L));
    opt += dd;
  }
  return lit;
}

/** The day sky's colour along d, from scatter()'s sunlit and total optical depth; a: how much sunlit air. */
vec3 daySkyC(vec3 d, float lit, float opt, vec3 zen, vec3 hor, out float a){
  a = 1.0 - exp(-lit * 14.0);
  float hz = 1.0 - exp(-opt * 1.2);                          // toward the horizon: paler
  float sd = max(dot(d, L), 0.0);
  return (mix(zen, hor, hz) + vec3(1.0, 0.80, 0.50) * (pow(sd, 32.0) * 0.6 + pow(sd, 5.0) * 0.15)) * a * 1.9;
}

// ---- the air of every body of the system the ray meets (bodyLook.ts): the active body is only the first of the
// list, so that a body's air is the same computation near and far. Land air: scatterSky's day sky, scatter's ground
// haze; a gas giant's: scatter's tan sky and thin haze (as its world's own resolve had them).
#define NB ${AIR_BODIES}
uniform int uBN;           // bodies in the list
uniform vec4 uBE[NB];      // the camera relative to the body's centre, its radius
uniform vec4 uBA[NB];      // air height, style (1 land, 2 gas), depth below a gas giant's cloud tops, 0
uniform vec3 uBZ[NB], uBH[NB], uBF[NB];   // land: zenith, horizon, haze colours; gas: its sky's colour in uBZ
const vec3 DEEP_C = vec3(0.62, 0.34, 0.26);
const float GAS_HAZE_K = 0.45;
/** scatter() for a body of radius R and air height A, the camera at o from its centre. */
float scatterB(vec3 o, vec3 d, float tmax, float R, float A, out float opt){
  opt = 0.0;
  float Ra = R + A;
  float b = dot(o, d), c = dot(o, o) - Ra * Ra, disc = b * b - c;
  if (disc <= 0.0) return 0.0;
  float s = sqrt(disc);
  float t0 = max(0.0, -b - s), t1 = min(tmax, -b + s);
  if (t1 <= t0) return 0.0;
  float dt = (t1 - t0) / 10.0, lit = 0.0;
  for (int i = 0; i < 10 + DYN; i++) {
    vec3 p = o + d * (t0 + (float(i) + 0.5) * dt);
    float r = length(p);
    float h = clamp((r - R) / A, 0.0, 1.0);
    float dd = exp(-h * 3.0) * (1.0 - h) * dt / (A * OPT_LEN);
    lit += dd * smoothstep(-0.18, 0.3, dot(p / r, L));
    opt += dd;
  }
  return lit;
}
/** The sky's air along d (a sky cell, or the sky part of an edge cell): its colour; hideL, hideG: how much of what is
 *  behind the land air and the gas air shows; aL, hzL, aG: the most sunlit land air, its paleness, the gas air's. */
vec3 skyAir(vec3 d, out float hideL, out float hideG, out float aL, out float hzA, out float aG){
  vec3 air = vec3(0.0);
  hideL = 1.0; hideG = 1.0; aL = 0.0; hzA = 0.0; aG = 0.0;
  for (int i = 0; i < uBN; i++) {
    vec4 e = uBE[i], at = uBA[i];
    float opt, lit, a;
    if (at.y < 1.5) {
      lit = scatterSkyB(e.xyz, d, e.w, at.x, opt);
      if (opt <= 0.0) continue;
      air += daySkyC(d, lit, opt, uBZ[i], uBH[i], a) * hideL * hideG;
      hideL *= exp(-lit * 60.0 - opt * 2.0);
      if (a > aL) { aL = a; hzA = (1.0 - exp(-opt * 1.2)) * a; }
    } else {
      lit = scatterB(e.xyz, d, 1e9, e.w, at.x, opt);
      if (opt <= 0.0) continue;
      a = smoothstep(0.12, 0.65, lit);
      air += uBZ[i] * a * 0.36 * mix(vec3(1.0), DEEP_C, at.z) * hideL * hideG;
      hideG *= exp(-lit * 25.0 - opt * 2.0);
      aG = max(aG, a);
    }
  }
  return air;
}
/** The air in front of a surface tmax away: fogL, fogG how much of it the land and the gas air hide, colL, colG their
 *  colours. */
void groundAir(vec3 d, float tmax, out float fogL, out vec3 colL, out float fogG, out vec3 colG){
  float optL = 0.0, optG = 0.0; colL = vec3(0.0); colG = vec3(0.0);
  for (int i = 0; i < uBN; i++) {
    vec4 e = uBE[i], at = uBA[i];
    float opt, lit = scatterB(e.xyz, d, tmax, e.w, at.x, opt);
    if (opt <= 0.0) continue;
    if (at.y < 1.5) { optL += opt; colL += uBF[i] * lit * 0.85; }
    else { optG += opt; colG += uBZ[i] * 0.36 * lit * mix(vec3(1.0), DEEP_C, at.z); }
  }
  fogL = 1.0 - exp(-optL * 2.0 * uFogK); colL = colL * uTint / max(optL, 1e-6);
  fogG = 1.0 - exp(-optG * GAS_HAZE_K); colG /= max(optG, 1e-6);
}
${RING_HAZE}

/** The character of a ground cell from its material, fog and light; writes the state for the next frame. */
float terrainGlyph(int mat, float fog, float v, ivec2 cell, float edge){
  int tier = tierOf(fog), b = band5(v);
  if (uHold > 0.0) {
    vec3 prev = texelFetch(uPrev, cell, 0).rgb * 255.0;
    int pf = int(prev.r + 0.5) - 1;
    if (pf >= 0 && pf / 3 == mat) {
      int pt = pf - (pf / 3) * 3;
      tier = clamp(pt, tierOf(fog - ${f1(TIER_HOLD)}), tierOf(fog + ${f1(TIER_HOLD)}));
      if (tier == pt) b = clamp(int(prev.g + 0.5), band5(v - uHold / ${f1(LIGHT_SCALE)}), band5(v + uHold / ${f1(LIGHT_SCALE)}));
    }
  }
  oState = vec4(float(1 + mat * 3 + tier) / 255.0, float(b) / 255.0, edge, 0.0);
  return uG[tier == 2 ? FAMG[160 + b] : FAMG[(mat * 2 + tier) * 5 + b]];
}

void main(){
  ivec2 cell = ivec2(gl_FragCoord.xy);
  oState = vec4(0.0);
  ivec2 base = cell * ivec2(2, 4);
  ivec2 lim = uCells * ivec2(2, 4) - 1;
  vec2 ndc = (vec2(cell) + 0.5) / vec2(uCells) * 2.0 - 1.0;
  vec3 vd = vec3(ndc * uTan, -1.0);
  float vlen = length(vd);
  vec3 dir = uCamRot * (vd / vlen);

  float W[24];
  for (int y = 0; y < 6 + DYN; y++) for (int x = 0; x < 4 + DYN; x++) {
    float d = texelFetch(uDep, clamp(base + ivec2(x - 1, y - 1), ivec2(0), lim), 0).r;
    W[y * 4 + x] = d >= 1.0 ? -1.0 : viewDepth(d);
  }
  vec3 csum = vec3(0.0); int n = 0; float lsum = 0.0;
  int mcount[16] = int[16](0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  int nk[3] = int[3](0, 0, 0), nEdge = 0; vec2 kdir[3] = vec2[3](vec2(0.0), vec2(0.0), vec2(0.0));
  vec2 cov = vec2(0.0), sk = vec2(0.0); float wsum = 0.0;
  for (int y = 0; y < 4 + DYN; y++) for (int x = 0; x < 2 + DYN; x++) {
    float w = W[(y + 1) * 4 + x + 1];
    vec2 sp = vec2(float(x) - 0.5, float(y) - 1.5);
    if (w < 0.0) { sk += sp; continue; }
    vec4 c = texelFetch(uCol, base + ivec2(x, y), 0);
    vec4 nl = texelFetch(uNrm, base + ivec2(x, y), 0);
    lsum += nl.r;
    int kd = clamp(int(nl.g * 255.0 + 0.5), 0, 3);
    if (kd == 3) { nEdge++; kd = 1; }   // a gully's edge: counts toward keeping a gully character, not starting one
    nk[kd]++; kdir[kd] += nl.ba * 2.0 - 1.0;
    csum += c.rgb; n++; cov += sp; wsum += w;
    mcount[clamp(int(c.a * 255.0 + 0.5), 0, 15)]++;
  }

  float fxDepth = 1e9;                                          // section C: the ground's distance, or none
  if (n == 0) {                                                // sky
    float hideL, hideG, a, haze, aG;
    vec3 air = skyAir(dir, hideL, hideG, a, haze, aG);
    float sd = max(dot(dir, L), 0.0), hide = hideL * hideG;
    vec3 stars, rgb = sky(dir, cell, hide, stars);
    float sa = acos(clamp(sd, -1.0, 1.0));
    float disc = exp(-sa * sa / 0.0004) * 8.0 * uSunK;         // the sun itself shows by day as well
    stars *= hide;
    rgb = rgb * hide + (air + vec3(1.0, 0.9, 0.7) * disc * (1.0 - hideL)) * uTint;
    float sl = dot(stars, vec3(0.2126, 0.7152, 0.0722));
    float glyph = nebGlyph(skyGlow * hide, dot(rgb, vec3(0.2126, 0.7152, 0.0722)) - skyGlow * hide, cell);   // Milky Way, nebulae
    if (glyph > 1.0) rgb *= 0.45;   // a nebula's characters at under half the light (P1)
    if (sunWash) glyph = 1.0;                                  // explicit blank: backdrop only
    // stars and flare arms: 1 + character marks a point of light, whose backdrop FS_ASCII3 takes from beside it
    if (starShown(sl, cell)) { glyph = 1.0 + starHeld(sl, cell); rgb += stars * 1.5; }
    else if (armG > 0.0 && hide > 0.5) { glyph = 1.0 + armG; rgb += armC * hide; }
    if (a > 0.03 && disc < 0.3 && sl <= 0.03) {              // day sky: backdrop, thin haze characters low down
      glyph = BLANK;
      if (haze > 0.7) glyph = haze > 0.85 ? G_COMMA : G_DOT;
    }
    if (aG > 0.8) glyph = banded(FAM_HAZE, dot(rgb, vec3(0.2126, 0.7152, 0.0722)), cell);   // a gas giant's dense haze
    if (uRingOn == 1) overRing(rgb, glyph, dir, 1e9, cell, air);
    o = vec4(rgb, glyph);
  } else {   // ground

  vec3 rgb = csum / float(n) * uTint;
  float v = lsum / float(n);
  float w = wsum / float(n);
  float fog, fogG; vec3 hazeL, hazeG;
  groundAir(dir, w * vlen, fog, hazeL, fogG, hazeG);
  // the gas giant's cloud decks (FS_GAS, GAS_MAT): its own characters, as its world always had them
  int ng = mcount[8] + mcount[9];
  bool gas = ng > 0 && ng * 2 >= n;
  if (uDebug == 1) { o = vec4(1.0, 0.1, 0.1, G_HASH); return; }
  // crevices and valley floors: screen-space concavity of the depth at two reaches (about 2 and 5 cells), along four
  // lines through the cell. For a plane 1/depth is affine on screen, so the mean of 1/depth at a symmetric pair less
  // the cell's own is ~0 on even ground, > 0 in a hollow; a pair across a depth step counts at most AO_STEP. Colour
  // only (the characters keep their bands); faded out with the fog.
  float cv[4] = float[4](0.0, 0.0, 0.0, 0.0);                  // convexity across each line (item 5)
  if (n == 8 && !gas) {
    float ic = 1.0 / max(w, 1e-3), ao = 0.0;
    for (int r = 0; r < 3 + DYN; r++) for (int i = 0; i < 4 + DYN; i++) {   // reaches of about 2, 5 and 12 cells (the last: valley floors)
      ivec2 o = (i == 0 ? ivec2(1, 0) : i == 1 ? ivec2(0, 1) : i == 2 ? ivec2(1, 1) : ivec2(1, -1)) * (r == 0 ? ivec2(4, 8) : r == 1 ? ivec2(10, 20) : ivec2(24, 48));
      ivec2 c0 = base + ivec2(1, 2);
      float da = texelFetch(uDep, clamp(c0 + o, ivec2(0), lim), 0).r, db = texelFetch(uDep, clamp(c0 - o, ivec2(0), lim), 0).r;
      if (da >= 1.0 || db >= 1.0) continue;
      float m = 0.5 / max(viewDepth(da), 1e-3) + 0.5 / max(viewDepth(db), 1e-3);
      ao += min((m - ic) / ic, AO_STEP) * (r == 2 ? 0.7 : 1.0);
      if (r < 2) cv[i] = r == 0 ? (ic - m) / ic : min(cv[i], (ic - m) / ic * 0.5);   // convex at both reaches: no lone mesh crease
    }
    rgb *= 1.0 - AO_K * smoothstep(0.0, 0.35, ao) * (1.0 - fog);
  }
  rgb = mix(mix(rgb, hazeG, fogG), hazeL, fog);
  if (n < 8 && !gas) {                                          // part sky: its colour in the backdrop too
    float h1, h2, a1, a2, a3;
    rgb = mix(skyAir(dir, h1, h2, a1, a2, a3), rgb, float(n) / 8.0);
  }
  float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));

  int mat = 2;
  for (int i = 1; i <= 15 + DYN; i++) if (i != 8 && i != 9 && mcount[i] > mcount[mat]) mat = i;

  // edges: part sky, or a step in depth whose near side is in this cell (held at half the step once shown)
  float was = uHold > 0.0 ? texelFetch(uPrev, cell, 0).b : 0.0;
  float need = was > 0.5 && !gas ? EDGE_JUMP * 0.5 : EDGE_JUMP;
  vec2 edge = vec2(0.0);
  if (n < 8) edge = sk / float(8 - n) - cov / float(n);
  else {
    float jump = 0.0;
    for (int y = 1; y <= 4 + DYN; y++) for (int x = 1; x <= 2 + DYN; x++) {
      float c = W[y * 4 + x];
      float l = W[y * 4 + x - 1], r = W[y * 4 + x + 1], d = W[(y - 1) * 4 + x], u = W[(y + 1) * 4 + x];
      if (l > 0.0 && r > 0.0) jump = max(jump, (l + r - 2.0 * c) / c);
      if (d > 0.0 && u > 0.0) jump = max(jump, (d + u - 2.0 * c) / c);
      if (l < 0.0 || r < 0.0 || d < 0.0 || u < 0.0) jump = max(jump, 1.0);
    }
    if (jump > need) {
      float lo = 1e30, hi = 0.0;
      for (int i = 0; i < 24 + DYN; i++) { float q = W[i] < 0.0 ? 1e30 : W[i]; lo = min(lo, q); hi = max(hi, q); }
      float mid = hi >= 1e29 ? lo * 2.0 : (lo + hi) * 0.5;
      vec2 fa = vec2(0.0), ne = vec2(0.0); float nf = 0.0, nn = 0.0;
      for (int y = 0; y < 6 + DYN; y++) for (int x = 0; x < 4 + DYN; x++) {
        float q = W[y * 4 + x] < 0.0 ? 1e30 : W[y * 4 + x];
        vec2 sp = vec2(float(x) - 1.5, float(y) - 2.5);
        if (q > mid) { fa += sp; nf += 1.0; } else { ne += sp; nn += 1.0; }
      }
      if (nf > 0.0 && nn > 0.0) edge = fa / nf - ne / nn;
    }
  }
  // inner ridges: a crest (the depth convex across one of the four lines by more than CREST, held at half once shown)
  // is outlined along the other way, so spurs stand out in front of the slopes behind them
  // (the last frame's outline kept while its line stays over a third of CREST); oState.a keeps the character
  int crestI = -1;
  if (dot(edge, edge) <= 1e-4 && fog < ${f1(TIER_FOG[0])} && (mat == 4 || mat == 3 || mat == 12) && !gas) {   // rock, snow and mesa rock
    int ps = uHold > 0.0 ? int(texelFetch(uPrev, cell, 0).a * 255.0 + 0.5) - 1 : -1;   // | - \ / are slots 2 0 3 1
    int pi = was > 0.5 ? (ps == 2 ? 0 : ps == 0 ? 1 : ps == 3 ? 2 : ps == 1 ? 3 : -1) : -1;
    if (pi >= 0 && cv[pi] > CREST * 0.25) crestI = pi;
    else for (int i = 0; i < 4 + DYN; i++) if (cv[i] > CREST && (crestI < 0 || cv[i] > cv[crestI])) crestI = i;
    if (crestI >= 0) edge = crestI == 0 ? vec2(1.0, 0.0) : crestI == 1 ? vec2(0.0, 1.0) : crestI == 2 ? vec2(1.0, 1.0) : vec2(1.0, -1.0);
  }
  bool isEdge = dot(edge, edge) > 1e-4 && lum >= 0.02;

  float glyph = 0.0;                                            // night: the plain ramp, which is blank this dark
  if (lum >= 0.02) glyph = terrainGlyph(mat, fog, v, cell, isEdge ? 1.0 : 0.0);
  // slope characters (FS_TERRAIN oN.gba): if at least 5 of the 8 samples are on a gully floor's core or a strata
  // step (2, the gully's edges counting, if the cell showed one last frame: thin gullies that do not flicker), their mean screen direction picks | / \ - (gullies) or | / \ = (strata), the
  // last frame's character kept within 0.14 radians past its edge; oState.a keeps it for the next frame
  int kind = nk[1] >= 2 || nk[1] >= nk[2] ? 1 : 2;
  int core = nk[1] - nEdge;   // gully floor samples without the edges
  int sprev = uHold > 0.0 ? int(texelFetch(uPrev, cell, 0).a * 255.0 + 0.5) - 1 : -1;
  bool held = sprev >= 0 && sprev < 6;
  if (lum >= 0.02 && fog < ${f1(TIER_FOG[0])} && !gas && (held ? nk[kind] >= 1 : (kind == 1 ? core : nk[kind]) >= 6)) {
    float a = atan(kdir[kind].y, kdir[kind].x) * 0.5;          // -pi/2..pi/2, 0 along the screen's x
    if (a < 0.0) a += 3.14159265;
    float pa = sprev == 1 ? 0.7854 : sprev == 2 ? 1.5708 : sprev == 3 ? 2.3562 : 0.0;   // the last frame's centre
    float da = abs(a - pa); da = min(da, 3.14159265 - da);
    int s = (a < 0.3927 || a > 2.7489) ? (kind == 1 ? 0 : 5) : a < 1.1781 ? 1 : a < 1.9635 ? 2 : 3;
    if (held && da < 0.3927 + 0.14) s = sprev;   // the kind held too: - and = do not swap
    glyph = uG[s]; oState.a = float(s + 1) / 255.0;
  }
  if (gas) {                                                    // banded by colour, zone or belt, edges as outlines
    glyph = lum >= 0.02 ? banded(fogG > 0.6 ? FAM_HAZE : mcount[9] > mcount[8] ? 2 : 1, lum, cell) : 0.0;
    if (isEdge) { glyph = edgeGlyph(vec2(-edge.y, edge.x)); rgb *= 1.15; }
  } else if (isEdge) {
    glyph = edgeGlyph(vec2(-edge.y, edge.x));
    rgb = rgb * 1.3 + 0.02;
    if (crestI >= 0) oState.a = float(crestI == 0 ? 3 : crestI == 1 ? 1 : crestI == 2 ? 4 : 2) / 255.0;
  }
  if (uRingOn == 1) overRing(rgb, glyph, dir, w * vlen, cell, vec3(0.0));
  o = vec4(rgb, glyph);
  fxDepth = w * vlen;
  }   // ground
  // section C over either: written once, so that the compiler inlines it once
  vec3 fxRgb = o.rgb; float fxGlyph = o.a;
  effects(fxRgb, fxGlyph, dir, fxDepth, cell, ndc, n == 0);
  o = vec4(fxRgb, fxGlyph);
}`;

/** The default planet's floating rocks: FS_WORLD with sky light on their shaded side (a dark rock on a day sky read
 *  as a hole) and the light out for FS_RESOLVE_T's bands. */
export const FS_ROCK_T = (() => {
  const swap = (t: string, a: string, b: string): string => {
    if (!t.includes(a)) throw new Error('FS_WORLD changed: update FS_ROCK_T');
    return t.replace(a, b);
  };
  const t = swap(FS_WORLD, 'vec3 c = alb * (0.02 + 1.05 * diff * day)', 'vec3 c = alb * (0.45 + 1.05 * diff * day)');
  return swap(t, 'oN = vec4(n * 0.5 + 0.5, 1.0);',
    `oN = vec4(clamp((0.45 + 1.05 * diff) * 0.6 / ${f1(LIGHT_SCALE)}, 0.0, 1.0), 0.0, 0.0, 1.0);`);
})();

/** FS_SKY_BAKE for one nebula type only (a #define makes the other six branches dead code): the full shader took 35 s to compile in a
 *  headless Chromium, one type about a seventh of that. */
export const skyBakeFor = (type: number, feature: number): string => FS_SKY_BAKE.replace('uniform int uFace;', `#define NEB_TY ${type}\n#define SKY_FT ${feature}\nuniform int uFace;`);
/** Edge of each face of the sky's cube map (FS_SKY_BAKE), in texels: about a third of a character cell's width. */
export const SKY_N = 256;
/** The bake's noise fields (FS_SKY_BAKE uFields). */
export const SKY_FIELDS = 11;
/** The slow part of the sky, drawn once into a cube map (face uFace, SKY_N square): the 2D game's nebulae (FS_SCENE
 *  nebLayer: warped clouds, dust lanes lit along their edges, ridges and glowing knots, a palette turned per star
 *  system by uStyle.x) laid on the sphere of directions, and the Milky Way's star clouds and lanes. rgb: colour;
 *  a: knot (> 0) or lit rim (< 0), as a * 0.5 + 0.5. Out 1: the stars' clumps (R8), so the resolve fetches them. */
export const FS_SKY_BAKE = `#version 300 es
precision highp float; precision highp int;
uniform int uFace;
uniform vec4 uStyle;   // x palette hue, y seed, z amount, w filament / dust strength
uniform int uFields;   // SKY_FIELDS (a uniform, so that the loop over them stays a loop)
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oK;   // star clumps (FS_RESOLVE star): r
${NOISE}
${sunGlsl(SUN.join(', '))}
${NEBULA_GLSL}
${SKY_GLSL}
// the noise fields: w (the warp), n, region, h2, h3, lane, rid, knot, clouds, glane, wisps
const float FA[11] = float[11](1.0, 1.55, 0.0, 0.35, 0.30, 2.6, 2.3, 3.4, 0.0, 0.0, 4.5);
const float FB[11] = float[11](0.0, 0.0, 1.1, 0.0, 0.0, 0.0, 0.0, 0.0, 4.0, 8.0, 0.0);
const float FC[11] = float[11](0.0, 2.5, 0.0, 0.0, 0.0, 1.5, 1.2, 2.0, 0.0, 0.0, 2.5);
const float FE[11] = float[11](0.0, 11.3, 40.0, -30.0, 50.0, 90.0, 40.0, 70.0, 2.0, 13.0, 20.0);
const float FS[11] = float[11](0.0, 0.0, 5.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
const float FK[11] = float[11](0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.5);
vec3 hueRgb(float h){ return clamp(abs(fract(h + vec3(0.0, 0.6667, 0.3333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
float galBand(vec3 d){
  float b = dot(d, GAL_N), core = max(dot(d, GAL_C), 0.0);
  float w = 0.12 + 0.14 * core * core;
  return exp(-b * b / (w * w)) * (0.5 + 0.5 * core);
}
void main(){
  vec2 c = gl_FragCoord.xy / ${SKY_N}.0 * 2.0 - 1.0;   // the cube map's s, t on this face
  vec3 d = normalize(uFace == 0 ? vec3(1.0, -c.y, -c.x) : uFace == 1 ? vec3(-1.0, -c.y, c.x) : uFace == 2 ? vec3(c.x, 1.0, c.y)
    : uFace == 3 ? vec3(c.x, -1.0, -c.y) : uFace == 4 ? vec3(c.x, -c.y, 1.0) : vec3(-c.x, -c.y, -1.0));
  vec3 dF = d;
  if (SKY_FT == 5) d = lensBG(d);   // a black hole's lens bends the sky behind it
  vec3 q = d * 5.0 + uStyle.y * 13.7;
  // every noise field is fbm3(q * FA + d * FB + w * FC + FE + seed * FS), w being field 0: one fbm3 in a loop that
  // the compilers keep rolled (uFields), as fourteen inlined copies took about half a second to compile
  float F[11]; F[0] = 0.0;
  // FK stretches a field across the galaxy's plane (its features then run along it: the wisps are streaks)
  for (int i = 0; i < uFields; i++) F[i] = fbm3((q + GAL_N * dot(q, GAL_N) * FK[i]) * FA[i] + d * FB[i] + F[0] * FC[i] + FE[i] + uStyle.y * FS[i]);
  float w = F[0], n = F[1];
  float band = galBand(d);
  float region = smoothstep(0.36, 0.6, F[2]);                                       // where the nebulae are
  float reach = clamp(region + band * 0.5, 0.0, 1.0) * uStyle.z;
  float dens = smoothstep(0.37, 0.80, n) * reach;
  float core = smoothstep(0.55, 0.85, n) * reach;
  float h2 = smoothstep(0.38, 0.62, F[3]), h3 = smoothstep(0.42, 0.62, F[4]);
  vec3 A = hueRgb(uStyle.x) * 0.95, B = hueRgb(uStyle.x - 0.23) * 0.95, C = hueRgb(uStyle.x + 0.19) * 1.15;
  vec3 hot = mix(vec3(1.0, 0.72, 0.45), hueRgb(uStyle.x + 0.45), 0.35);           // star-forming cores glow warm
  vec3 col = mix(mix(A, B, h2), C, h3 * 0.8);
  float lane = smoothstep(0.50, 0.66, F[5]);
  float rim = lane * (1.0 - lane) * 4.0; rim *= rim;                               // dust lanes lit along their edges
  float rid = 1.0 - abs(F[6] * 2.0 - 1.0); rid *= rid; rid *= rid;
  float knot = smoothstep(0.53, 0.76, F[7]); knot *= knot;   // more knots than the 2D game's few
  vec3 res = col * (pow(dens, 1.6) * 0.72 + core * 0.42) * (1.0 - 0.9 * lane * (0.5 + uStyle.w));
  res += hot * core * core * 0.45 + hot * rim * dens * 0.35;
  res += hueRgb(uStyle.x + 0.12) * knot * dens * 1.05;
  res += rid * dens * mix(hueRgb(uStyle.x - 0.2) * 0.8 + 0.25, hueRgb(uStyle.x + 0.2) * 0.8 + 0.25, h3) * (0.25 + 0.8 * uStyle.w);
  float feat = clamp(knot * smoothstep(0.0, 0.25, dens) * 1.6, 0.0, 1.0) - clamp(rim * dens * (1.0 - knot) * 2.5, 0.0, 1.0);
  res *= 0.65 + 0.7 * smoothstep(0.38, 0.62, F[10]);   // wisps: brighter and dimmer streaks
  // P9: the Milky Way with its rifts, the far galaxies, the resolved ones, the clusters, the haze
  float rift, prof;
  vec3 mw = milkyWay(d, rift, prof);
  res = res * (1.0 - 0.6 * rift) + mw;
  feat = feat * (1.0 - rift);
  float gk;
  vec3 gl = galaxies(d, gk);
  res += gl * (1.0 - 0.9 * rift) * (1.0 - 0.5 * prof * uSkyM.y);
  float cdens = 0.0, cd;
  for (int i = 0; i < uCluN; i++) {
    if (uCluA[i].w <= 0.0) continue;
    float cg = cluGlow(d, uCluA[i].xyz, uCluA[i].w, uCluB[i].w, cd);
    res += uCluB[i].rgb * cg * (uCluB[i].w < 0.5 ? 1.1 : 0.7); cdens = max(cdens, cd);
  }
  float acg = acos(clamp(dot(d, GAL_C), -1.0, 1.0));
  res += vec3(1.0, 0.72, 0.42) * exp(-acg * acg / 0.32) * 0.30 * uSkyM.z * (0.8 + 0.4 * vn3(d * 3.0)) * (1.0 - 0.5 * rift);   // the core's glow
  float veil = uSkyS.w > 0.0 ? uSkyS.w * smoothstep(-0.35, 0.9, dot(d, uHazeAx)) * (0.3 + 0.7 * smoothstep(0.25, 0.8, vn3(d * 2.3 + 6.0))) : 0.0;
  res = res * (1.0 - 0.45 * veil) + uHaze * veil * 0.7;
  feat = clamp(feat + gk * 0.9, -1.0, 1.0);
  float occ, nf;
  vec3 nb = nebula(d, occ, nf);   // P6: the system's large nebula, over the soft background clouds
  res = res * occ + nb * 0.6;
  feat = clamp(feat * occ + nf, -1.0, 1.0);
  float focc, ff; vec3 fr = feature(dF, focc, ff);   // P9: the huge feature, in front of all
  res = res * focc + fr;
  feat = clamp(feat * focc + ff, -1.0, 1.0);
  // P11: the nebula's light tints the whole sky a little (the palette turns with the system), then the mood's grade: split toning (shadows
  // one hue, highlights its complement, a tinted black instead of pure black) and a gentle S-curve for contrast
  vec3 palA = hueRgb(uStyle.x) * 0.95, palB = hueRgb(uStyle.x - 0.23);
  res += mix(palA, palB, vn3(d * 1.3 + 3.0)) * (0.02 + 0.05 * smoothstep(0.3, 0.7, vn3(d * 1.7 + 8.0))) * (0.4 + 0.6 * uStyle.z) * (1.0 - 0.6 * rift);
  int mi = int(uSkyM.x + 0.5);
  vec3 gSh = mi == 0 ? vec3(0.82, 0.96, 1.22) : mi == 1 ? vec3(1.12, 0.84, 1.14) : mi == 2 ? vec3(1.2, 0.9, 0.82) : mi == 3 ? vec3(0.84, 0.9, 1.3) : vec3(0.9, 1.0, 1.15);
  vec3 gHi = mi == 0 ? vec3(1.08, 1.02, 0.92) : mi == 1 ? vec3(1.1, 1.0, 0.86) : mi == 2 ? vec3(1.08, 1.0, 0.94) : mi == 3 ? vec3(0.95, 1.0, 1.14) : vec3(1.0, 1.0, 1.05);
  float lu0 = dot(res, vec3(0.2126, 0.7152, 0.0722));
  res *= mix(gSh, gHi, smoothstep(0.02, 0.35, lu0));
  res *= 1.0 + 0.35 * smoothstep(0.05, 0.3, lu0) * (1.0 - smoothstep(0.3, 1.2, lu0));
  res += gSh * gSh * (mi == 4 ? 0.006 : 0.014) * (0.6 + 0.4 * vn3(d * 2.1 + 14.0));
  res *= uSkyS.z;
  float sdn = (0.75 + 0.6 * prof * uSkyM.y) * uSkyS.x * (1.0 - 0.35 * veil) + cdens;
  o = vec4(res * 0.5, feat * 0.5 + 0.5);
  oK = vec4(smoothstep(0.3, 0.72, vn3(d * 9.0 + 5.0)), vn3(d * 70.0 + 11.0), occ * focc * (1.0 - 0.85 * rift) * (1.0 - 0.5 * veil), clamp(sdn / 1.5, 0.0, 1.0));
}`;
