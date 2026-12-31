/** P8 lighting that hulls, stations and the ground share (all inside existing passes: no new GPU pass).
 *  1. Blinn-Phong from the star (hullSpec): a tight lobe and a faint sheen, so a highlight slides over plating as a
 *     ship turns; the matcher turns the lit cells into the bright glyph.
 *  2. A few point lights from effects (FxLights): explosions, muzzle flashes, missile heads and the pilot's own
 *     engines, as a uniform array (FX_LIGHTS) read by fxLight in the hull shaders and (the two strongest) the terrain.
 *  Pure scalars and fixed typed arrays: a frame allocates nothing. */
import type { Weapon } from './weapon';
import { BOOM_T, MAX_BOOMS } from './weapon';

/** The tight lobe's exponent and strength, and the broad sheen's. */
export const SPEC_POW = 28, SPEC_K = 1.2, SHEEN_K = 0.1;
/** Panel seams fade in between PANEL_FAR and PANEL_NEAR panel sizes of distance (a panel then spans about 2 cells). */
export const PANEL_NEAR = 25, PANEL_FAR = 50;
/** Panel size (units) on the pilot's and other ships' hulls, and on a station's. */
export const PLATE_P_SHIP = 3, PLATE_P_STATION = 14;
/** How much of the star's light a hull keeps inside the planet's shadow. */
export const ECLIPSE_DARK = 0.2;
/** Lights at once in a hull shader, and in the terrain's. */
export const FX_LIGHTS = 5, FX_GROUND = 2;

/** GLSL for a hull shader: uniforms, `hullSpec(n, rel)` (needs L) and `fxLight(rel, n)`. rel: the point relative to the camera. */
export const HULL_LIGHT_GLSL = `
uniform vec4 uFxP[${FX_LIGHTS}];   // P8 effect lights: camera-relative position, reach (units)
uniform vec3 uFxC[${FX_LIGHTS}];   // colour times strength (0: unused)
uniform vec4 uPl;   // P8 eclipse: the active planet's centre relative to the camera, its radius (0: none)
float eclipse(vec3 rel){   // 1 in the star's light, ${ECLIPSE_DARK.toFixed(2)} (not black) in the planet's shadow, soft over its rim
  vec3 oc = rel - uPl.xyz; float b = dot(oc, normalize(L));
  if (b >= 0.0 || uPl.w <= 0.0) return 1.0;
  float d = sqrt(max(dot(oc, oc) - b * b, 0.0));
  return mix(${ECLIPSE_DARK.toFixed(2)}, 1.0, smoothstep(0.96 * uPl.w, 1.04 * uPl.w, d));
}
vec3 hullSpec(vec3 n, vec3 rel){
  vec3 Ln = normalize(L), Hh = normalize(Ln - normalize(rel));
  float nh = max(dot(n, Hh), 0.0), lit = step(0.0, dot(n, Ln));
  return vec3(1.0, 0.93, 0.78) * (pow(nh, ${SPEC_POW.toFixed(1)}) * ${SPEC_K.toFixed(2)} + pow(nh, 5.0) * ${SHEEN_K.toFixed(2)}) * lit;
}
/** P8 plating: seams (a dark groove with a lit lip that catches the star), and rivets at the panels' corners, a function of the
 *  hull's own position (po, with its normal no) on a grid of P units; it fades out by the distance w where a panel is under about two cells. */
vec3 plating(vec3 col, vec3 po, vec3 no, float w, float P, float diff){
  float fade = 1.0 - smoothstep(${PANEL_NEAR.toFixed(1)} * P, ${PANEL_FAR.toFixed(1)} * P, w);
  if (fade <= 0.0) return col;
  vec3 a = abs(no);
  vec2 uv = a.y > a.x && a.y > a.z ? po.xz : a.x > a.z ? po.zy : po.xy;
  vec2 f = fract(uv / P), d = min(f, 1.0 - f);
  float m = min(d.x, d.y);
  vec2 pid = floor(uv / P);
  float tone = fract(sin(dot(pid, vec2(12.9898, 78.233))) * 43758.5453);   // P11: each panel a little lighter or darker than its neighbour
  col *= 1.0 - fade * (0.14 * (tone - 0.5) * 2.0 * 0.6 + 0.1 * (1.0 - smoothstep(0.035, 0.22, m)) * (0.4 + 0.6 * tone));   // and a soft darkening into the seams
  float seam = 1.0 - smoothstep(0.0, 0.035, m);
  float lip = (1.0 - smoothstep(0.035, 0.09, m)) * (1.0 - seam);
  float rivet = 1.0 - smoothstep(0.02, 0.04, length(d - 0.12));
  return col * (1.0 - 0.45 * seam * fade) * (1.0 + 0.4 * lip * diff * fade) + vec3(1.0, 0.95, 0.85) * rivet * (0.1 + 0.3 * diff) * fade;
}
vec3 fxLight(vec3 rel, vec3 n){
  vec3 s = vec3(0.0);
  for (int i = 0; i < ${FX_LIGHTS}; i++) {
    vec3 d = uFxP[i].xyz - rel; float q = dot(d, d), R = max(uFxP[i].w, 1.0);
    s += uFxC[i] * (0.35 + 0.65 * max(dot(n, d * inversesqrt(q + 1e-3)), 0.0)) / (1.0 + q / (R * R));
  }
  return s;
}
`;

/** Effect colours (linear, before strength). */
const BOOM_C = [1.0, 0.6, 0.26], MUZ_C = [1.0, 0.86, 0.5], MSL_C = [1.0, 0.5, 0.2], ENG_C = [0.35, 0.55, 1.0];

export class FxLights {
  /** xyz relative to the camera, reach; as the uniform arrays. */
  readonly pos = new Float32Array(FX_LIGHTS * 4);
  readonly col = new Float32Array(FX_LIGHTS * 3);
  private readonly score = new Float32Array(FX_LIGHTS);
  /** Lights in use. */
  n = 0;

  clear(): void { this.n = 0; this.pos.fill(0); this.col.fill(0); this.score.fill(0); for (let i = 0; i < FX_LIGHTS; i++) this.pos[i * 4 + 3] = 1; }

  /** Offer a light at a point relative to the camera; it keeps the strongest FX_LIGHTS by their pull on the camera. */
  add(x: number, y: number, z: number, reach: number, c: readonly number[], k: number): void {
    if (k <= 0.01) return;
    const d2 = x * x + y * y + z * z, s = k * reach * reach / (d2 + reach * reach);
    let slot = -1;
    if (this.n < FX_LIGHTS) slot = this.n++;
    else { let w = 0; for (let i = 1; i < FX_LIGHTS; i++) if (this.score[i] < this.score[w]) w = i; if (this.score[w] < s) slot = w; }
    if (slot < 0) return;
    this.score[slot] = s;
    this.pos[slot * 4] = x; this.pos[slot * 4 + 1] = y; this.pos[slot * 4 + 2] = z; this.pos[slot * 4 + 3] = reach;
    this.col[slot * 3] = c[0] * k; this.col[slot * 3 + 1] = c[1] * k; this.col[slot * 3 + 2] = c[2] * k;
  }

  /** One frame: the gun's explosions, muzzle flash and missiles, then the pilot's engines (`engine` 0..1 at `ex, ey, ez`, camera-relative). */
  gather(w: Weapon | null, cx: number, cy: number, cz: number, engine = 0, ex = 0, ey = 0, ez = 0): void {
    this.clear();
    if (w) {
      for (let i = 0; i < MAX_BOOMS; i++) {
        const bt = w.bt[i];
        if (bt <= 0) continue;
        const a = BOOM_T - bt, r = w.br[i];
        this.add(w.bx[i] - cx, w.by[i] - cy, w.bz[i] - cz, Math.max(10, r * 3.2), BOOM_C, 3.2 * Math.exp(-a * 3.2) * (a < 0.06 ? 0.6 + 6 * a : 1));
      }
      if (w.flashT > 0) this.add(w.muzzle.x - cx, w.muzzle.y - cy, w.muzzle.z - cz, 14, MUZ_C, 1.6 * Math.min(1, w.flashT / 0.04));
      for (let i = 0; i < w.mc; i++) this.add(w.mx[i] - cx, w.my[i] - cy, w.mz[i] - cz, 16, MSL_C, 1.2);
    }
    if (engine > 0.05) this.add(ex, ey, ez, 16, ENG_C, 0.7 * engine);
    this.sort();
  }

  /** Strongest first, so that the terrain (FX_GROUND lights) takes the best. */
  private sort(): void {
    const P = this.pos, C = this.col, S = this.score;
    for (let i = 1; i < this.n; i++) for (let j = i; j > 0 && S[j] > S[j - 1]; j--) {
      const a = j * 4, b = a - 4, c = j * 3, d = c - 3;
      for (let k = 0; k < 4; k++) { const t = P[a + k]; P[a + k] = P[b + k]; P[b + k] = t; }
      for (let k = 0; k < 3; k++) { const t = C[c + k]; C[c + k] = C[d + k]; C[d + k] = t; }
      const t = S[j]; S[j] = S[j - 1]; S[j - 1] = t;
    }
  }
}
