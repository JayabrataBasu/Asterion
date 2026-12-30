/** The graphics side of the props (M5c G2, props.ts): the station and the ambient ships drawn as meshes into the ships'
 *  target at 4x8 samples per cell, before the player's ship and the glyph matching, exactly as the raiders are; so they
 *  are shaded by the sun with a lit and a dark side, hidden by the world in front, and matched to characters with the
 *  same outlines and fills. One static buffer holds every mesh (PROP_MESHES); a frame sets a few uniforms and draws
 *  each prop (at most PROP_CAP draws). Colour codes as hullKit.ts: livery parts take the prop's livery colour, pulse
 *  parts glow at its level, channels above 1 glow. Made only for the game's renderer; a frame allocates nothing. */
import type { Vec3 } from './math';
import { PROP_MESHES, type Props } from './props';
import { SUN, sunGlsl } from './terrain/sun';
import { HULL_LIGHT_GLSL, PLATE_P_SHIP, PLATE_P_STATION, type FxLights } from './hullLight';

export const VS_PROP = `#version 300 es
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; layout(location = 2) in vec3 aCol;
uniform mat4 uVP; uniform mat3 uRot; uniform vec3 uOff; uniform vec3 uLivery; uniform float uGlow;
out vec3 vN; out vec3 vCol; out vec3 vRel; out float vW; flat out int vLit;
out vec3 vObj; out vec3 vNo;   // P8: the hull's own position and normal, for lit windows
void main(){
  vObj = aPos; vNo = aNrm;
  vec3 p = uRot * aPos + uOff;
  vN = uRot * aNrm; vRel = p;
  if (aCol.g < 0.0) { vCol = abs(aCol) * uGlow; vLit = 0; }                       // pulse: glows at the prop's level
  else if (aCol.r < 0.0) { vCol = uLivery * -aCol.r; vLit = 1; }                 // livery
  else if (max(aCol.r, max(aCol.g, aCol.b)) > 1.0) { vCol = aCol; vLit = 0; }    // glows
  else { vCol = aCol; vLit = 1; }
  gl_Position = uVP * vec4(p, 1.0);
  vW = gl_Position.w;
}`;

/** P8 lit windows on a station's plating: a grid in the face's own plane, each cell lit or dark by a hash, slowly
 *  switching, stronger on the shadow side, gone beyond WINDOW_FAR (units) where they would only shimmer. Cells are WINDOW_CELL wide. */
export const WINDOW_CELL = 30, WINDOW_FAR = 3000;
export const WINDOWS_GLSL = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 windows(vec3 po, vec3 no, float diff, float w, float t){
  float fade = 1.0 - smoothstep(${(WINDOW_FAR * 0.25).toFixed(0)}.0, ${WINDOW_FAR.toFixed(0)}.0, w);
  if (fade <= 0.0) return vec3(0.0);
  vec3 a = abs(no);
  float ax = a.y > a.x && a.y > a.z ? 1.0 : a.x > a.z ? 2.0 : 3.0;
  vec2 uv = ax == 1.0 ? po.xz : ax == 2.0 ? po.zy : po.xy;
  vec2 g = uv / ${WINDOW_CELL.toFixed(1)}, id = floor(g), f = fract(g);
  float h = h21(id + ax * 17.3 + (no.x + no.y + no.z > 0.0 ? 0.0 : 31.7));
  float on = step(0.5 + 0.1 * sin(t * 0.15 + h * 40.0), h);
  float box = step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.7);
  vec3 c = h > 0.8 ? vec3(0.9, 1.15, 1.5) : vec3(1.5, 1.1, 0.55);
  return c * on * box * fade * (0.35 + 0.65 * (1.0 - diff)) * 0.9;
}
`;

export const FS_PROP = `#version 300 es
precision highp float; precision highp int;
in vec3 vN; in vec3 vCol; in vec3 vRel; in float vW; flat in int vLit;
in vec3 vObj; in vec3 vNo;
uniform float uT;
uniform sampler2D uDep;
uniform vec3 uSky;
uniform float uFC;
uniform float uLift;
out vec4 o;
${sunGlsl(SUN.join(', '))}
${HULL_LIGHT_GLSL}
${WINDOWS_GLSL}
void main(){
  float z = log2(1.0 + max(vW, 0.0)) * uFC;
  if (texelFetch(uDep, ivec2(gl_FragCoord.xy) / 2, 0).r < z) discard;
  vec3 n = normalize(vN), col = vCol;
  if (vLit == 1) {
    float ecl = eclipse(vRel);
    float diff = max(dot(n, normalize(L)), 0.0) * ecl;
    float rim = pow(1.0 - abs(dot(n, normalize(-vRel))), 2.0);
    col = plating(vCol, vObj, vNo, vW, uLift < 0.5 ? ${PLATE_P_STATION.toFixed(1)} : ${PLATE_P_SHIP.toFixed(1)}, diff) * (0.13 + 0.32 * uLift + (0.95 - 0.1 * uLift) * diff) + uSky * (0.5 + 0.5 * n.y) * 0.1 + vec3(0.07 + 0.22 * uLift) * rim + hullSpec(n, vRel) * (1.0 - 0.5 * uLift) * ecl + fxLight(vRel, n);   // P8: highlight, effect lights
    if (uLift < 0.5) col += windows(vObj, vNo, diff, vW, uT);                          // P8: a station's lit windows
  }
  float dens = clamp((uSky.b - 0.09) / 0.7, 0.0, 1.0);                             // in air (uSky: the sky's light where the camera is) a far hull goes into the haze
  col = mix(col, uSky * 1.1, dens * (1.0 - exp(-vW / 7000.0)));
  o = vec4(col, 1.0);
  gl_FragDepth = z;
}`;

type Loc = Record<string, WebGLUniformLocation | null>;

export class PropLayer {
  private readonly prog: WebGLProgram; private readonly u: Loc = {};
  private readonly vao: WebGLVertexArrayObject;
  private readonly first: Int32Array; private readonly count: Int32Array;
  private readonly m = new Float32Array(9);
  /** Triangles drawn in the last frame. */
  tris = 0;

  constructor(private readonly gl: WebGL2RenderingContext, prog: (vs: string, fs: string) => WebGLProgram) {
    this.prog = prog(VS_PROP, FS_PROP);
    for (const n of ['uVP', 'uRot', 'uOff', 'uLivery', 'uGlow', 'uDep', 'uSky', 'uFC', 'uLift', 'uFxP', 'uFxC', 'uT', 'uPl']) this.u[n] = gl.getUniformLocation(this.prog, n);
    let verts = 0;
    this.first = new Int32Array(PROP_MESHES.length); this.count = new Int32Array(PROP_MESHES.length);
    PROP_MESHES.forEach((m, i) => { this.first[i] = verts; this.count[i] = m.pos.length / 3; verts += m.pos.length / 3; });
    const all = [new Float32Array(verts * 3), new Float32Array(verts * 3), new Float32Array(verts * 3)];
    PROP_MESHES.forEach((m, i) => { all[0].set(m.pos, this.first[i] * 3); all[1].set(m.nrm, this.first[i] * 3); all[2].set(m.col, this.first[i] * 3); });
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    all.forEach((data, loc) => {
      const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    });
    gl.bindVertexArray(null);
  }

  /** The props of `p` (positions relative to `cam`), into the bound ships' target (depth test on). Returns the triangles. */
  draw(p: Props, cam: Readonly<Vec3>, vp: Float32Array, fc: number, worldDepth: WebGLTexture, skyR: number, skyG: number, skyB: number, fx?: FxLights, time = 0, pl?: Float32Array): number {
    const gl = this.gl, u = this.u, m = this.m;
    this.tris = 0;
    if (p.n === 0) return 0;
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, worldDepth);
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform1f(u.uFC, fc); gl.uniform1i(u.uDep, 6); gl.uniform3f(u.uSky, skyR, skyG, skyB);
    gl.uniform1f(u.uT, time); if (pl) gl.uniform4fv(u.uPl, pl);
    if (fx) { gl.uniform4fv(u.uFxP, fx.pos); gl.uniform3fv(u.uFxC, fx.col); }
    gl.bindVertexArray(this.vao);
    for (let i = 0; i < p.n; i++) {
      const k = p.mesh[i];
      if (k >= this.count.length) continue;
      for (let j = 0; j < 9; j++) m[j] = p.rot[i * 9 + j];
      gl.uniformMatrix3fv(u.uRot, false, m);
      gl.uniform3f(u.uOff, p.pos[i * 3] - cam.x, p.pos[i * 3 + 1] - cam.y, p.pos[i * 3 + 2] - cam.z);
      gl.uniform3f(u.uLivery, p.livery[i * 3], p.livery[i * 3 + 1], p.livery[i * 3 + 2]); gl.uniform1f(u.uGlow, p.glow[i]); gl.uniform1f(u.uLift, p.lift[i]);
      gl.drawArrays(gl.TRIANGLES, this.first[k], this.count[k]);
      this.tris += this.count[k] / 3;
    }
    return this.tris;
  }
}
