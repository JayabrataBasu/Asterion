/** The graphics side of the dogfight, made only when the renderer is asked for it (`dog`, or `overlay` for cells
 *  alone). Renderer3 calls it between its own passes: the raiders into the ship target (before the player's ship
 *  and the matching), then the cell canvas over the character picture, before bloom. Everything is made once, or
 *  again at a resize; a frame makes no graphics object and allocates nothing. */
import type { Swarm } from './combat';
import { GLYPH_FLOATS, SHIP_FLOATS } from './combatDraw';
import { CELL_INSTANCES, type CellCanvas } from './dogCells';
import { FS_DOG_GLYPH, FS_DOG_SHIP, VS_DOG_ENEMY, VS_DOG_GLYPH } from './dogShaders';
import { ROOM, type Rocks } from './dogTypes';
import type { Vec3 } from './math';
import { raiderMesh } from './meshes';

/** What a dogfight frame brings besides the world and the player's ship (Frame3.dog). */
export interface DogFrame {
  /** The raiders to draw as meshes: entries 0..meshes-1 (dogMarks.ts fillSwarm fills it and returns the count). */
  swarm: Swarm; meshes: number;
  /** Hit flash 0..1 per mesh, in the same compacted order. */
  flash: Float32Array;
  /** Edge flash toward the shooter: amount 0..1; x, y the screen direction to the shooter (right, up; any length,
   *  0, 0 all round); shield: blue (the shield took it) instead of red. */
  hit: { amount: number; x: number; y: number; shield: boolean };
  /** A warm light near the firing cannon: [0..2] its place relative to the drawn ship's position (world axes),
   *  [3] its strength 0..1 (0 off). */
  gunLight: Float32Array;
  /** Drawn instead of the default planet's decorative rock field. */
  rocks: Rocks;
}

/** Hull colours of the raiders: the mesh's own (the tint leaves them). */
const TINT = [1, 1, 1] as const;
// texture units no pass of the renderer uses
const UNIT_DEPTH = 9, UNIT_SHIP_DEPTH = 10, UNIT_SCENE = 11;
const UNIT_ATLAS = 1; // where the renderer keeps it

type Loc = Record<string, WebGLUniformLocation | null>;

export class DogLayer {
  /** False only for the occlusion check's control: nothing hides the cells. */
  occlude = true;
  /** Instances of the last uploaded canvas, by group. */
  hide = 0; over = 0; free = 0;

  private readonly pGlyph: WebGLProgram; private readonly uGlyph: Loc;
  private readonly cellBuf: WebGLBuffer; private readonly cellVao: WebGLVertexArrayObject;
  private readonly pShip: WebGLProgram | null = null; private readonly uShip: Loc = {};
  private readonly shipBuf: WebGLBuffer | null = null; private readonly shipVao: WebGLVertexArrayObject | null = null;
  private readonly shipVerts: number = 0;
  private readonly shipData = new Float32Array(ROOM.enemies * SHIP_FLOATS);
  private readonly flash = new Float32Array(ROOM.enemies);
  private shipDepth: WebGLTexture | null = null;
  private cols = 0; private rows = 0;

  /** `ships`: also the raiders (the `dog` option); without, only cells (`overlay`). */
  constructor(private readonly gl: WebGL2RenderingContext, ships: boolean, prog: (vs: string, fs: string) => WebGLProgram) {
    const locs = (p: WebGLProgram, names: string[]): Loc => {
      const o: Loc = {};
      for (const n of names) o[n] = gl.getUniformLocation(p, n);
      return o;
    };
    const attr = (loc: number, buf: WebGLBuffer, size: number, stride: number, off: number, divisor: number): void => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(loc, divisor);
    };
    const buffer = (bytes: number): WebGLBuffer => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
      return b;
    };
    this.pGlyph = prog(VS_DOG_GLYPH, FS_DOG_GLYPH);
    this.uGlyph = locs(this.pGlyph, ['uDep', 'uShipDep', 'uFC', 'uMode', 'uOcclude', 'uHide', 'uOver', 'uViewport', 'uOrigin',
      'uCellPx', 'uAtlas', 'uScene', 'uBgK']);
    this.cellBuf = buffer(CELL_INSTANCES * GLYPH_FLOATS * 4);
    this.cellVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.cellVao);
    attr(0, this.cellBuf, 4, GLYPH_FLOATS * 4, 0, 1); attr(1, this.cellBuf, 4, GLYPH_FLOATS * 4, 16, 1);
    if (ships) {
      this.pShip = prog(VS_DOG_ENEMY, FS_DOG_SHIP);
      this.uShip = locs(this.pShip, ['uVP', 'uTint', 'uFC', 'uDep', 'uSky', 'uGun', 'uFlash']);
      this.shipBuf = buffer(this.shipData.byteLength);
      const mesh = raiderMesh();
      this.shipVerts = mesh.pos.length / 3;
      this.shipVao = gl.createVertexArray()!;
      gl.bindVertexArray(this.shipVao);
      [mesh.pos, mesh.nrm, mesh.col].forEach((data, loc) => {
        const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        attr(loc, b, 3, 0, 0, 0);
      });
      for (let k = 0; k < 4; k++) attr(3 + k, this.shipBuf, 3, SHIP_FLOATS * 4, k * 12, 1);
    }
    gl.bindVertexArray(null);
  }

  /** After the renderer has made its targets: the ship target's depth becomes a texture the cells can read. */
  resize(cols: number, rows: number, shipFbo: WebGLFramebuffer): void {
    const gl = this.gl;
    if (this.shipDepth) gl.deleteTexture(this.shipDepth);
    this.cols = cols; this.rows = rows;
    const t = this.shipDepth = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + UNIT_SCENE); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, cols * 4, rows * 8);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shipFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
    const s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (s !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`ship framebuffer incomplete: 0x${s.toString(16)}`);
  }

  /** Writes and uploads the raiders of `dog` relative to the camera; returns how many will be drawn. */
  prepareShips(dog: DogFrame, cam: Vec3): number {
    const n = Math.max(0, Math.min(dog.meshes | 0, ROOM.enemies, dog.swarm.ships));
    if (!this.shipBuf || n === 0) return 0;
    const d = this.shipData, p = dog.swarm.shipPos, r = dog.swarm.shipRot;
    for (let i = 0; i < n; i++) {
      const o = i * SHIP_FLOATS;
      d[o] = p[i * 3] - cam.x; d[o + 1] = p[i * 3 + 1] - cam.y; d[o + 2] = p[i * 3 + 2] - cam.z;
      for (let j = 0; j < 9; j++) d[o + 3 + j] = r[i * 9 + j];
    }
    for (let i = 0; i < ROOM.enemies; i++) this.flash[i] = i < n && i < dog.flash.length ? dog.flash[i] : 0;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shipBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d, 0, n * SHIP_FLOATS);
    return n;
  }

  /** The raiders, into the bound ship target (cleared, depth test on). Returns the triangles drawn. */
  drawShips(n: number, vp: Float32Array, fc: number, worldDepth: WebGLTexture, skyR: number, skyG: number, skyB: number): number {
    const gl = this.gl, u = this.uShip;
    if (!this.pShip || n === 0) return 0;
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, worldDepth);
    gl.useProgram(this.pShip);
    gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform3f(u.uTint, TINT[0], TINT[1], TINT[2]);
    gl.uniform1f(u.uFC, fc); gl.uniform1i(u.uDep, 6); gl.uniform3f(u.uSky, skyR, skyG, skyB);
    gl.uniform4f(u.uGun, 0, 0, 0, 0); gl.uniform1fv(u.uFlash, this.flash);
    gl.bindVertexArray(this.shipVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, this.shipVerts, n);
    return this.shipVerts / 3 * n;
  }

  /** Finishes the canvas and uploads its instances. */
  uploadCells(canvas: CellCanvas): void {
    const f = canvas.finish(), n = f.hideable + f.overShip + f.free;
    this.hide = f.hideable; this.over = f.overShip; this.free = f.free;
    if (n === 0) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cellBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.data, 0, n * GLYPH_FLOATS);
  }

  private cells(mode: number, worldDepth: WebGLTexture, fc: number, w: number, h: number, ox: number, oy: number,
    cw: number, ch: number, scene: WebGLTexture | null, bgK: number): void {
    const n = this.hide + this.over + this.free;
    if (n === 0) return;
    const gl = this.gl, u = this.uGlyph;
    gl.useProgram(this.pGlyph); gl.bindVertexArray(this.cellVao);
    gl.activeTexture(gl.TEXTURE0 + UNIT_DEPTH); gl.bindTexture(gl.TEXTURE_2D, worldDepth);
    gl.activeTexture(gl.TEXTURE0 + UNIT_SHIP_DEPTH); gl.bindTexture(gl.TEXTURE_2D, this.shipDepth);
    gl.activeTexture(gl.TEXTURE0 + UNIT_SCENE); gl.bindTexture(gl.TEXTURE_2D, scene);
    gl.uniform1i(u.uDep, UNIT_DEPTH); gl.uniform1i(u.uShipDep, UNIT_SHIP_DEPTH); gl.uniform1i(u.uScene, UNIT_SCENE);
    gl.uniform1i(u.uAtlas, UNIT_ATLAS);
    gl.uniform1f(u.uFC, fc); gl.uniform1i(u.uMode, mode); gl.uniform1i(u.uOcclude, this.occlude ? 1 : 0);
    gl.uniform1i(u.uHide, this.hide); gl.uniform1i(u.uOver, this.over);
    gl.uniform2f(u.uViewport, w, h); gl.uniform2i(u.uOrigin, ox, oy); gl.uniform2i(u.uCellPx, cw, ch); gl.uniform1f(u.uBgK, bgK);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    // let go of the depth textures: they are drawn into again next frame
    gl.activeTexture(gl.TEXTURE0 + UNIT_DEPTH); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + UNIT_SHIP_DEPTH); gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** The cells, onto the bound full-size picture. `scene` is the resolve's colour, for their backdrop. */
  drawPicture(worldDepth: WebGLTexture, fc: number, W: number, H: number, ox: number, oy: number, cw: number, ch: number,
    scene: WebGLTexture, bgK: number): void {
    this.cells(0, worldDepth, fc, W, H, ox, oy, cw, ch, scene, bgK);
  }

  /** The indices of the cells that show, into the bound one-pixel-per-cell target. */
  drawIndices(worldDepth: WebGLTexture, fc: number): void {
    this.cells(1, worldDepth, fc, this.cols, this.rows, 0, 0, 1, 1, null, 0);
  }
}
