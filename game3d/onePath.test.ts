/** One drawing path (joined game): every world and the dogfight draw the same terrain, sky and bloom, on a stub
 *  context that writes down every call. */
import { describe, expect, it, vi } from 'vitest';
import { glStub, stubCanvas } from './glStub';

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
const { makeWorld } = await import('./world');
const { v3, cross, norm, qFromBasis } = await import('./math');
const { SUN_DIR } = await import('./terrain/sun');
const { makeSystem } = await import('./system');
const { newSwarm } = await import('./combat');
const { ROOM, newView } = await import('./dogTypes');
type Frame3 = import('./render').Frame3;
type World = import('./world').World;
type DogFrame = import('./dogLayer').DogFrame;

/** A camera near the world's planet, looking at it; a dogfight frame if `fight`. */
function frame(w: World, fight: boolean, time = 1): Frame3 {
  const p = w.planet, camPos = v3(p.center.x, p.center.y, p.center.z + p.radius * 1.3), camQ = { x: 0, y: 0, z: 0, w: 1 };
  const dog: DogFrame | undefined = fight ? {
    swarm: newSwarm({ ships: ROOM.enemies, bolts: 0, particles: 0 }), meshes: 0, flash: new Float32Array(ROOM.enemies),
    hit: { amount: 0, x: 0, y: 0, shield: false }, gunLight: new Float32Array(4), rocks: newView().rocks,
  } : undefined;
  return { camPos, camQ, ship: { pos: v3(camPos.x, camPos.y - 10, camPos.z - 40), q: camQ }, planet: p, time, stab: 2, dog };
}

function game() {
  const s = glStub();
  const r = new Renderer3(stubCanvas(s), { sync: true, game: true });
  r.resize(320, 200, 1);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { s, r, i: r as any };
}

const used = (s: ReturnType<typeof glStub>, prog: unknown): boolean => s.log.includes(`useProgram(${s.id(prog)})`);
const set1f = (s: ReturnType<typeof glStub>, loc: unknown, v: number): boolean => s.log.includes(`uniform1f(${s.id(loc)}, ${v})`);

describe('one drawing path', () => {
  it('free flight and a dogfight frame draw the same terrain and resolve; the fight only calms the sky', () => {
    const { s, r, i } = game();
    const home = makeWorld('moon', 1);
    r.setWorld(home);
    for (const fight of [false, true]) {
      s.log.length = 0;
      r.render(frame(home, fight));
      expect(used(s, i.pTerrain), `fight ${fight}`).toBe(true);
      expect(used(s, i.pResolveT), `fight ${fight}`).toBe(true);
      expect(set1f(s, i.uResolveT.uFight, fight ? 1 : 0)).toBe(true);
      // the sun still overexposes (and so blooms) in a fight, less
      const over = s.log.find(l => l.startsWith(`uniform1f(${s.id(i.uAscii.uOver)}, `))!;
      expect(Number(over.split(', ')[1].slice(0, -1))).toBeGreaterThan(fight ? 0.2 : 0.99);
    }
  });

  it('switches world at any time: moon, ring (seed 2), gas and home again, each with its own layer', () => {
    const { s, r, i } = game();
    const worlds = [makeWorld('moon', 1), makeWorld('ring', 2), makeWorld('gas'), makeWorld('moon', 1)];
    for (const [n, w] of worlds.entries()) {
      r.setWorld(w);
      expect(r.settled).toBe(false);
      for (const fight of [false, true]) {
        s.log.length = 0;
        expect(() => r.render(frame(w, fight, 1 + n))).not.toThrow();
        const scene = i.scene;
        expect(used(s, i.pTerrain), `${w.scene} terrain`).toBe(w.scene !== 'gas');
        if (scene.resolve) {
          expect(used(s, scene.resolve.program)).toBe(true);
          expect(set1f(s, scene.resolve.u.uFight, fight ? 1 : 0)).toBe(true);
        } else expect(used(s, i.pResolveT)).toBe(true);
      }
    }
  });

  it('draws far every body but the one a jump went to', () => {
    const { r, i } = game(), system = makeSystem();
    const rel = system.bodies.map(b => v3(b.pos.x, b.pos.y, b.pos.z));
    r.setSystem(system, rel, 0);
    r.setWorld(system.world(0), 0);
    const draw = vi.spyOn(i.far, 'draw');
    for (const to of [2, 4, 0]) {
      const p = system.bodies[to].pos;
      system.bodies.forEach((b, k) => Object.assign(rel[k], v3(b.pos.x - p.x, b.pos.y - p.y, b.pos.z - p.z)));
      r.setWorld(system.world(to), to);
      r.render(frame(system.world(to), false));
      expect(draw.mock.lastCall![2], `body ${to}`).toBe(to);
      expect(i.far.own.has(to), `body ${to} drawn by its own layer too`).toBe(false);
    }
  });

  it('frees the old world\'s layer and tiles, and compiles no layer program twice', () => {
    const { s, r, i } = game();
    const moon = makeWorld('moon', 1), ring = makeWorld('ring', 2);
    r.setWorld(moon); r.render(frame(moon, false));
    const tiles = i.cache.size;
    expect(tiles).toBeGreaterThan(0);
    const programs = s.log.filter(l => l.startsWith('createProgram(')).length;
    s.log.length = 0;
    r.setWorld(ring);
    expect(i.cache.size).toBe(0);
    expect(s.log.some(l => l.startsWith('deleteBuffer('))).toBe(true);   // the moon layer's
    r.render(frame(ring, false));
    r.setWorld(moon); r.render(frame(moon, false));
    r.setWorld(ring); r.render(frame(ring, true));
    // the ring's rock program once (its haze is the terrain resolve's, F1); the moon's again from the cache
    expect(s.log.filter(l => l.startsWith('createProgram(')).length).toBeLessThanOrEqual(2);   // P6: plus at most one sky bake program, for a world whose sky has another nebula type
    expect(programs).toBeGreaterThan(0);
  });

  it('makes no graphics object in a frame, in any world, with or without the fight', () => {
    const { s, r } = game();
    for (const w of [makeWorld('moon', 1), makeWorld('ring', 2), makeWorld('gas')]) {
      r.setWorld(w);
      r.render(frame(w, false));
      const made = s.creates();
      for (let k = 0; k < 4; k++) r.render(frame(w, k % 2 === 0, 1 + k / 60));
      expect(s.creates(), String(w.scene)).toBe(made);
    }
  });

  it('draws the cloud layer over a land world with air, never over lava', () => {
    const { s, r, i } = game(), system = makeSystem();
    const clouds = (id: Parameters<typeof system.index>[0]): number => {
      const w = system.world(system.index(id));
      r.setWorld(w);
      s.log.length = 0;
      r.render(frame(w, false));
      const l = s.log.find(x => x.startsWith(`uniform4f(${s.id(i.uResolveT.uCloud)}, `))!;
      return Number(l.slice(0, -1).split(', ')[4]);
    };
    expect(clouds('home')).toBe(1);
    expect(clouds('lava')).toBe(0);
    expect(clouds('ice')).toBe(1);
  });

  it('effects: the lens flare shows facing the sun by day, never in a fight; no speed streaks for a still frame', () => {
    const { s, r, i } = game();
    const home = makeWorld('moon', 1), p = home.planet;
    r.setWorld(home);
    const back = v3(-SUN_DIR.x, -SUN_DIR.y, -SUN_DIR.z), right = norm(v3(), cross(v3(), v3(0, 1, 0), back));
    const camQ = qFromBasis(right, cross(v3(), back, right), back);
    const camPos = v3(p.center.x + SUN_DIR.x * (p.radius + 900), p.center.y + SUN_DIR.y * (p.radius + 900), p.center.z + SUN_DIR.z * (p.radius + 900));
    const flare = (fight: boolean): number => {
      s.log.length = 0;
      r.render({ ...frame(home, fight), camPos, camQ, ship: null });
      const l = s.log.find(x => x.startsWith(`uniform4f(${s.id(i.uResolveT.uSunS)}, `))!;
      return Number(l.slice(0, -1).split(', ')[4]);
    };
    expect(flare(false)).toBeGreaterThan(0.5);
    expect(flare(true)).toBe(0);
    expect(s.log).toContain(`uniform4f(${s.id(i.uResolveT.uStreak)}, 0, 0, 0, 0)`);
  });
});
