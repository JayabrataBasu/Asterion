/** P9: sets a sky bake program's uniforms for one system (render.ts bakeSky, and the harness's flat sky view). */
import { nebulaSpec } from './nebula';
import { MAX_BIG, MAX_CLU, type SkySpec } from './skyField';
import { SKY_FIELDS } from './shaders';
import { GAL_LOOP } from './skyShaders';

export function setSkyUniforms(gl: WebGL2RenderingContext, prog: WebGLProgram, seed: number, sk: SkySpec): void {
  const u = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(prog, n);
  gl.uniform1i(u('uFields'), SKY_FIELDS); gl.uniform1i(u('uGalLoop'), GAL_LOOP); gl.uniform1i(u('uCluN'), MAX_CLU);
  // the palette's hue turns with the seed (the golden ratio spreads neighbouring seeds apart); seed 1 is magenta-blue
  gl.uniform4f(u('uStyle'), (0.85 + (seed - 1) * 0.618034) % 1, (seed * 0.37) % 1, 0.45 * sk.nebAmt, 0.5);
  // P6: the system's large nebula (nebula.ts): type, place, palette
  const nb = nebulaSpec(seed);
  gl.uniform4f(u('uNeb'), nb.typeId, nb.size, nb.aspect, 0); gl.uniform3f(u('uNebC'), ...nb.c); gl.uniform3f(u('uNebU'), ...nb.u);
  gl.uniform3f(u('uNebA'), ...nb.colours[0]); gl.uniform3f(u('uNebB'), ...nb.colours[1]); gl.uniform3f(u('uNebD'), ...nb.colours[2]);
  gl.uniform4f(u('uNebL'), nb.light[0], nb.light[1], nb.offset[0], nb.offset[1]);
  // P9: the rest of the backdrop (skyField.ts)
  gl.uniform4f(u('uSkyM'), sk.moodId, sk.band, sk.coreGlow, sk.galDens); gl.uniform4f(u('uSkyS'), sk.starDens, sk.nebAmt, sk.light, sk.hazeAmt);
  gl.uniform3f(u('uGalN'), ...sk.galN); gl.uniform3f(u('uGalC'), ...sk.galC); gl.uniform3f(u('uHaze'), ...sk.haze); gl.uniform3f(u('uHazeAx'), ...sk.hazeAxis);
  const bA = new Float32Array(MAX_BIG * 4), bB = new Float32Array(MAX_BIG * 4), bC = new Float32Array(MAX_BIG * 3), cA = new Float32Array(MAX_CLU * 4), cB = new Float32Array(MAX_CLU * 4);
  sk.big.forEach((g, i) => { bA.set([...g.dir, g.size], i * 4); bB.set([g.angle, g.ratio, g.kind, g.seed], i * 4); bC.set(g.colour, i * 3); });
  sk.clusters.forEach((c, i) => { cA.set([...c.dir, c.size], i * 4); cB.set([...c.colour, c.kind], i * 4); });
  gl.uniform4fv(u('uBigA'), bA); gl.uniform4fv(u('uBigB'), bB); gl.uniform3fv(u('uBigC'), bC); gl.uniform4fv(u('uCluA'), cA); gl.uniform4fv(u('uCluB'), cB);
  gl.uniform4f(u('uFeat'), sk.featureId, Math.tan(sk.fSize), sk.fTilt, sk.fSeed); gl.uniform3f(u('uFeatD'), ...sk.fDir); gl.uniform3f(u('uFeatL'), ...sk.fLight);
  gl.uniform3f(u('uFeatA'), ...sk.fColA); gl.uniform3f(u('uFeatB'), ...sk.fColB);
}
