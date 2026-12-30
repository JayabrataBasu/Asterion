/** The dogfight's rendering without a browser: on a stub context that writes down every call. */
import { describe, expect, it, vi } from 'vitest';
import { glStub, hashText, stubCanvas } from './glStub';

vi.mock('../src/gfx/atlas', async importOriginal => {
  const real = await importOriginal<typeof import('../src/gfx/atlas')>();
  return {
    ...real,
    buildAtlas: (cw: number, ch: number) => ({
      canvas: {} as HTMLCanvasElement, cw, ch, density: new Float32Array(256).map((_, i) => i / 255), sig: new Uint8Array(4 * 8 * 256),
    }),
  };
});

const { Renderer3 } = await import('./render');
const { makePlanet } = await import('./planet');
const { makeWorld } = await import('./world');
const { newFlare } = await import('./flare');
const { v3 } = await import('./math');
const { newSwarm } = await import('./combat');
const { CellCanvas, Projector, Pri, Role, COLOUR, CRISP, NOT_BY_SHIP, NEVER_HIDDEN } = await import('./dogCells');
const { EState, ROOM, newView } = await import('./dogTypes');
const { fillSwarm, newMarkState } = await import('./dogMarks');
const S = await import('./dogShaders');
const { FS_COMPOSITE } = await import('../src/gfx/shaders');
const { FS_SHIP, VS_SHIP } = await import('./shaders');
const { FS_SWARM_GLYPH, VS_SWARM_GLYPH, VS_SWARM_SHIP } = await import('./combatShaders');
type Frame3 = import('./render').Frame3;
type DogFrame = import('./dogLayer').DogFrame;

const planet = makePlanet(1);
/** A camera well out from the planet, looking at it, and a ship ahead of it. */
function frames(on = planet): Frame3[] {
  const planet = on;
  const camPos = v3(0, 0, planet.radius * 2.2), camQ = { x: 0, y: 0, z: 0, w: 1 };
  const ship = { pos: v3(0, -10, planet.radius * 2.2 - 40), q: { x: 0, y: 0, z: 0, w: 1 }, flare: { ...newFlare(), level: 0.8 } };
  return [
    { camPos, camQ, ship, planet, time: 1, stab: 2 },
    { camPos, camQ, ship: null, planet, time: 1 + 1 / 60, stab: 2 },
    { camPos, camQ, ship: { ...ship, flare: undefined }, planet, time: 1 + 2 / 60, stab: 0 },
  ];
}

/** Construction and resize as a hash; the frames and a read-back in full. */
function record(opts: Record<string, unknown>, on = planet): { setup: string; frames: string } {
  const s = glStub();
  const r = new Renderer3(stubCanvas(s), { sync: true, ...opts });
  r.resize(320, 200, 1);
  const setup = `${s.log.length} calls #${hashText(s.log.join('\n'))}`;
  s.log.length = 0;
  for (const f of frames(on)) r.render(f);
  r.readGlyphs(new Uint8Array(r.cols * r.rows));
  return { setup, frames: s.log.join('\n') };
}

describe('renderer call sequence', () => {
  it('a renderer without dog or overlay, and frames without swish, make the same calls as before T7', async () => {
    const { setup, frames: log } = record({});
    await expect(`setup ${setup}\n${log}\n`).toMatchFileSnapshot('./__snapshots__/render-calls.txt');
  });
});

describe('renderer call sequence of the world scenes', () => {
  for (const name of ['moon', 'gas', 'ring'] as const) {
    it(`${name}: the frames' calls are pinned (against 16941b6: the listed uniforms, and in moon and ring the default planet's new tiles)`, async () => {
      const world = makeWorld(name);
      const { frames: log } = record({ world }, world.planet);
      await expect(`${log}\n`).toMatchFileSnapshot(`./__snapshots__/render-calls-${name}.txt`);
    });
  }
});

// ------------------------------------------------------------------ the dogfight frame

/** A camera at the planet's pole looking out, and around it three raiders, two rocks and some cells. */
function dogScene() {
  const camPos = v3(0, 0, planet.radius * 2.2), camQ = { x: 0, y: 0, z: 0, w: 1 };
  const view = newView();
  view.foes = 3;
  view.enemies[0].state = EState.Dead;
  for (const [i, x, f] of [[1, -20, 0.7], [2, 25, 0.2]] as const) {
    const e = view.enemies[i];
    e.state = EState.Attack; e.flash = f;
    e.pos.x = x; e.pos.y = 0; e.pos.z = camPos.z - 120;
  }
  const rocks = view.rocks;
  rocks.count = 2;
  for (let i = 0; i < 2; i++) {
    rocks.pos[i * 3] = i === 0 ? 0 : 5000; rocks.pos[i * 3 + 1] = 30; rocks.pos[i * 3 + 2] = camPos.z - 300; // the second off screen
    rocks.r[i] = 20; rocks.kind[i] = 6 + i; rocks.q[i * 4 + 3] = 1;
  }
  const proj = new Projector(), swarm = newSwarm({ ships: ROOM.enemies, bolts: 0, particles: 0 });
  const flash = new Float32Array(ROOM.enemies);
  const canvas = new CellCanvas();
  const dog: DogFrame = {
    swarm, meshes: 0, flash, hit: { amount: 0.5, x: 1, y: 0, shield: true }, gunLight: new Float32Array([2, 0, -3, 1]), rocks,
  };
  const frame = (r: InstanceType<typeof Renderer3>, ship: boolean): Frame3 => {
    proj.set(camPos, camQ, r.cols, r.rows, Math.tan(Math.PI / 6));
    dog.meshes = fillSwarm(swarm, flash, view, proj, newMarkState());
    canvas.begin(r.cols, r.rows);
    canvas.put(3, 3, '●', Pri.MineHead, Role.Mine, COLOUR.mineHead, 1, 50, NOT_BY_SHIP | CRISP | DARK);
    canvas.put(4, 3, 'o', Pri.EnemyHead, Role.EnemyFire, COLOUR.enemyFire, 1, 80, CRISP | DARK);
    canvas.put(4, 3, '·', Pri.Dust, Role.Dust, COLOUR.dust, 1, 20, 0);
    canvas.text(1, 1, 'SH', Pri.Hud, Role.Hud, COLOUR.hud, 1, NEVER_HIDDEN);
    return {
      camPos, camQ, planet, time: 1, stab: 2, dog, overlay: canvas,
      ship: ship ? { pos: v3(0, -10, camPos.z - 40), q: { x: 0, y: 0, z: 0, w: 1 }, flare: { ...newFlare(), level: 0.8 } } : null,
    };
  };
  return { view, dog, frame, canvas };
}
const DARK = 2;

function dogRenderer() {
  const s = glStub();
  const r = new Renderer3(stubCanvas(s), { sync: true, dog: true });
  r.resize(1600, 900, 1); // raiders 120 ahead are then meshes, not markers
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { s, r, i: r as any };
}

describe('dogfight shaders', () => {
  it('are patched copies, each different from its source in the patched places only', () => {
    for (const [dog, base, has] of [
      [S.FS_COMPOSITE_DOG, FS_COMPOSITE, 'uHitDir'],
      [S.VS_DOG_GLYPH, VS_SWARM_GLYPH, 'uHide'], [S.FS_DOG_GLYPH, FS_SWARM_GLYPH, '0.12'],
      [S.VS_DOG_SHIP, VS_SHIP, 'vFlash = 0.0'], [S.VS_DOG_ENEMY, VS_SWARM_SHIP, 'uFlash['], [S.FS_DOG_SHIP, FS_SHIP, 'uGun'],
    ] as const) {
      expect(dog).not.toBe(base);
      expect(dog).toContain(has);
      expect(dog.length).toBeGreaterThan(base.length - 200);
    }
  });
  it('a replacement whose source text changed throws', () => {
    expect(() => S.patch('X', 'abc', 'zz', 'y')).toThrow(/X changed/);
  });
});

describe('dogfight renderer (stub context)', () => {
  it('takes no swarm, and times its passes under the swarm names', () => {
    expect(() => new Renderer3(stubCanvas(glStub()), { sync: true, dog: true, swarm: { ships: 1, bolts: 1, particles: 1 } })).toThrow(/no swarm/);
    const { r } = dogRenderer();
    expect(r.passNames).toContain('swarm ships');
    expect(r.passNames).toContain('swarm characters');
    const plain = new Renderer3(stubCanvas(glStub()), { sync: true });
    expect(plain.passNames).not.toContain('swarm ships');
    expect(() => plain.render(dogScene().frame(plain, true))).toThrow(/without room/);
  });

  it('runs `meanwhile` with the first programs issued, before it waits on any of them', () => {
    const s = glStub();
    let at: string[] = [];
    new Renderer3(stubCanvas(s), { sync: true, game: true, meanwhile: () => { at = s.log.slice(); } });
    const count = (log: string[], name: string) => log.filter(l => l.startsWith(name)).length;
    expect(count(at, 'linkProgram')).toBeGreaterThanOrEqual(11);
    expect(count(at, 'getProgramParameter') + count(at, 'getUniformLocation')).toBe(0);
    expect(at.at(-1)).toMatch(/^flush/); // sent to the graphics process, so that it compiles during the wait
    expect(count(s.log, 'getProgramParameter')).toBeGreaterThan(0);
  });

  it('attaches its own ship-depth texture at each resize', () => {
    const { s, r, i } = dogRenderer();
    const fbo = s.id(i.sprT.fbo), tex1 = s.id(i.dogLayer.shipDepth);
    const attach = (t: string) => s.log.lastIndexOf(`framebufferTexture2D(${s.id(r.gl.FRAMEBUFFER)}, ${s.id(r.gl.DEPTH_ATTACHMENT)}, ${s.id(r.gl.TEXTURE_2D)}, ${t}, 0)`);
    const bindShip = s.log.lastIndexOf(`bindFramebuffer(${s.id(r.gl.FRAMEBUFFER)}, ${fbo})`);
    expect(attach(tex1)).toBeGreaterThan(bindShip);
    r.resize(400, 240, 1);
    const tex2 = s.id(i.dogLayer.shipDepth);
    expect(tex2).not.toBe(tex1);
    expect(s.log).toContain(`deleteTexture(${tex1})`);
    expect(attach(tex2)).toBeGreaterThan(s.log.lastIndexOf(`bindFramebuffer(${s.id(r.gl.FRAMEBUFFER)}, ${s.id(i.sprT.fbo)})`));
  });

  it('draws the raiders first into a target cleared once, then the ship, and matches even with no ship', () => {
    const { s, r, i } = dogRenderer();
    const sc = dogScene();
    for (const ship of [true, false]) {
      s.log.length = 0;
      r.render(sc.frame(r, ship));
      const raid = s.log.findIndex(l => l.startsWith('drawArraysInstanced(') && l.endsWith(', 2)'));
      const match = s.log.indexOf(`useProgram(${s.id(i.pMatch)})`);
      const shipAt = s.log.indexOf(`useProgram(${s.id(i.pShipDog)})`);
      expect(raid).toBeGreaterThan(0);
      expect(match).toBeGreaterThan(raid);
      if (ship) { expect(shipAt).toBeGreaterThan(raid); expect(shipAt).toBeLessThan(match); } else expect(shipAt).toBe(-1);
      // one depth clear of the ship target between the resolve and the match
      const from = s.log.indexOf(`useProgram(${s.id(i.pResolveT)})`);
      const clears = s.log.slice(from, match).filter(l => l.startsWith(`clearBufferfv(${s.id(r.gl.DEPTH)}`)).length;
      expect(clears).toBe(1);
    }
  });

  it('writes the raiders in the compacted order with their own hit flash', () => {
    const { r, i } = dogRenderer();
    const sc = dogScene();
    r.render(sc.frame(r, true));
    expect(sc.dog.meshes).toBe(2);
    expect((Array.from(i.dogLayer.flash.slice(0, 3)) as number[]).map(v => +v.toFixed(3))).toEqual([0.7, 0.2, 0]);
    const d: Float32Array = i.dogLayer.shipData;
    expect(d[0]).toBeCloseTo(-20, 3); expect(d[12]).toBeCloseTo(25, 3); expect(d[2]).toBeCloseTo(-120, 3);
  });

  it('draws its own rocks, sized by the measured mesh radius, instead of the decorative field', () => {
    const { r, i } = dogRenderer();
    const sc = dogScene();
    r.render(sc.frame(r, true));
    const counts: number[] = Array.from(i.rockCount);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(1); // the second is off screen
    const kind = 6 % 4, o = kind * 150 * 8;
    expect(counts[kind]).toBe(1);
    expect(i.rockData[o + 3]).toBeCloseTo(20 / i.rockR[kind], 5);
    expect(i.rockData[o + 2]).toBeCloseTo(-300, 3);
    // a frame without dog draws the field again
    r.render({ ...sc.frame(r, true), dog: undefined, overlay: undefined });
    expect((Array.from(i.rockCount) as number[]).reduce((a, b) => a + b, 0)).not.toBe(1);
  });

  it('draws the cells in one call with their groups, and readGlyphs includes them while shown', () => {
    const { s, r } = dogRenderer();
    const sc = dogScene();
    r.render(sc.frame(r, true));
    // 4 cells: the enemy head over the dust fallback (hideable), the bolt head (by the ship), 'SH' (never hidden)
    const strip = (l: string) => l.startsWith(`drawArraysInstanced(${s.id(r.gl.TRIANGLE_STRIP)}, 0, 4, `);
    expect(s.log.filter(strip)).toEqual([`drawArraysInstanced(${s.id(r.gl.TRIANGLE_STRIP)}, 0, 4, 5)`]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const layer = (r as any).dogLayer;
    expect([layer.hide, layer.over, layer.free]).toEqual([2, 1, 2]);
    s.log.length = 0;
    r.readGlyphs(new Uint8Array(r.cols * r.rows));
    expect(s.log.filter(strip).length).toBe(1);
    r.render({ ...sc.frame(r, true), overlay: undefined });
    s.log.length = 0;
    r.readGlyphs(new Uint8Array(r.cols * r.rows));
    expect(s.log.filter(strip).length).toBe(0);
  });

  it('cells alone (overlay) need no dog, and a dog frame sets the hit flash and gun light', () => {
    const s = glStub();
    const r = new Renderer3(stubCanvas(s), { sync: true, overlay: true });
    r.resize(320, 200, 1);
    const sc = dogScene(), f = sc.frame(r, true);
    expect(() => r.render({ ...f, dog: undefined })).not.toThrow();
    expect(() => r.render(f)).toThrow(/without room for the dogfight/);
    const d = dogRenderer();
    d.s.log.length = 0;
    d.r.render(sc.frame(d.r, true));
    expect(d.s.log.some(l => l.startsWith(`uniform2f(${d.s.id(d.i.uCompDog.uHitDir)}, 1, 0)`))).toBe(true);
    expect(d.s.log.some(l => l.startsWith(`uniform1f(${d.s.id(d.i.uCompDog.uHit)}, 0.5)`))).toBe(true);
    expect(d.s.log.some(l => l.startsWith(`uniform3f(${d.s.id(d.i.uCompDog.uHitCol)}, 0, 0.04, 0.13)`))).toBe(true);
    // the ship 40 ahead of the camera and 10 down; the light 2 right and 3 ahead of it, full strength
    expect(d.s.log).toContain(`uniform4f(${d.s.id(d.i.uShipDog.uGun)}, 2, -10, -43, 1)`);
  });

  it('makes no graphics object in a frame, and a lost context throws nowhere', () => {
    const { s, r } = dogRenderer();
    const sc = dogScene();
    r.render(sc.frame(r, true));
    const made = s.creates();
    for (let k = 0; k < 5; k++) { r.render(sc.frame(r, k % 2 === 0)); r.readGlyphs(new Uint8Array(r.cols * r.rows)); }
    expect(s.creates()).toBe(made);
    s.lose();
    expect(() => { r.render(sc.frame(r, true)); r.readGlyphs(new Uint8Array(r.cols * r.rows)); r.resize(300, 180, 1); r.render(sc.frame(r, false)); }).not.toThrow();
  });
});

describe('the sun of another system', () => {
  it('is given to every program once, as a uniform, at the first frame after the change: nothing recompiles, later frames set nothing', async () => {
    const { Galaxy } = await import('../src/sim/galaxy');
    const { makeSystem } = await import('./system');
    const { SUN_DIR } = await import('./terrain/sun');
    const s = glStub();
    const r = new Renderer3(stubCanvas(s), { sync: true, game: true });
    r.resize(320, 200, 1);
    const helix = makeSystem(), other = makeSystem(new Galaxy(1).systems[7], 1);
    r.setSystem(helix, helix.bodies.map(() => v3()), 0);
    s.log.length = 0;
    r.render(frames()[1]);
    expect(s.log.filter(l => l.includes('uSunD')).length).toBe(0);   // HELIX: the programs' zero is HELIX's sun
    r.setSystem(other, other.bodies.map(() => v3()), 0);
    s.log.length = 0;
    const w = other.world(0);
    r.setWorld(w, 0);
    s.log.length = 0;
    r.render(frames(w.planet)[1]);
    const asked = s.log.filter(l => l.startsWith('getUniformLocation') && l.includes('"uSunD"')).length;
    const d = [other.sun.x - SUN_DIR.x, other.sun.y - SUN_DIR.y, other.sun.z - SUN_DIR.z];
    const given = s.log.filter(l => l.startsWith('uniform3fv(') && l.includes('Float32Array[3]#'));
    expect(asked).toBeGreaterThan(10);
    expect(given.length).toBeGreaterThanOrEqual(asked);
    expect(d.some(x => Math.abs(x) > 0.05)).toBe(true);
    s.log.length = 0;
    r.render(frames(w.planet)[1]);
    expect(s.log.filter(l => l.includes('uSunD')).length).toBeLessThanOrEqual(1);   // P6: a first bake of another nebula type makes (and gives the sun to) one more program
    expect(s.log.filter(l => l.startsWith('compileShader')).length).toBe(0);
    // back to HELIX: every program set back to zero once
    r.setSystem(helix, helix.bodies.map(() => v3()), 0);
    r.setWorld(helix.world(0), 0);
    s.log.length = 0;
    r.render(frames()[1]);
    expect(s.log.filter(l => l.startsWith('uniform3fv(')).length).toBeGreaterThanOrEqual(asked);
  });
});
