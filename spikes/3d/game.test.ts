import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/sim';
import { CHASE } from './camera';
import { Controls, isGameKey } from './controls';
import { type DogParams, parseDog } from './dogConfig';
import { EState } from './dogTypes';
import { Cover, Game } from './game';
import { DESTS, DEST_IDS, makeDestination, placeShip } from './gameDest';
import type { GameRenderer } from './gameRenderer';
import { len, sub, v3 } from './math';
import { layoutPanel, newState } from './uiPanel';
import { Pri } from './dogCells';
import type { Frame3 } from './render';
import type { World } from './world';

const options = (query = ''): DogParams => parseDog(new URLSearchParams(`scene=dogfight&${query}`))!;

function fake() {
  const log = { worlds: [] as World[], rockDirs: [] as unknown[], frames: 0, resets: 0, last: null as Frame3 | null, dog: false };
  const renderer = {
    cols: 160, rows: 45, rockDir: v3(),
    setWorld(w: World) { log.worlds.push(w); log.rockDirs.push({ ...this.rockDir }); },
    render(f: Frame3) { log.frames++; log.last = f; log.dog = !!f.dog && !!f.overlay; },
    resetHistory() { log.resets++; },
    resize() {},
  };
  return { renderer: renderer as unknown as GameRenderer, log };
}
function game(dest: 'home' | 'ringed' | 'gas' = 'home', start: string | null = null, query = 'foes=3') {
  const { renderer, log } = fake(), controls = new Controls();
  const g = new Game(renderer, controls, options(query), dest, start);
  const run = (seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) g.tick(DT); };
  return { g, log, controls, run };
}

describe('a destination built beforehand', () => {
  it('is flown as it is, and a jump away builds the next one', () => {
    const ready = makeDestination('home'), { renderer, log } = fake();
    const g = new Game(renderer, new Controls(), options(), 'home', null, new URLSearchParams(), ready);
    expect(g.dest).toBe(ready);
    expect(log.worlds).toEqual([ready.world]);
    g.jump('gas'); g.jump('home');
    expect(g.dest).not.toBe(ready);
    expect(g.dest.id).toBe('home');
  });
  it('is not used for another destination', () => {
    const ready = makeDestination('gas'), { renderer } = fake();
    const g = new Game(renderer, new Controls(), options(), 'home', null, new URLSearchParams(), ready);
    expect(g.dest.id).toBe('home');
  });
});

describe('the joined game', () => {
  it('draws the destination it starts at, in free flight', () => {
    const { g, log, controls, run } = game('ringed', 'valley');
    expect(log.worlds).toEqual([g.dest.world]);
    expect(log.rockDirs[0]).toEqual(g.dest.focus);
    expect(g.start).toBe('valley');
    expect(controls.gameKeys).toBe(true);
    controls.resume(); run(1);
    expect(log.frames).toBe(60);
    expect(log.dog).toBe(false);
    expect(log.last!.planet).toBe(g.dest.world.planet);
    expect(g.session.time).toBeGreaterThan(0.9);
  });

  it('jumps between all destinations, switching the renderer each time and keeping level and stability mode', () => {
    const { g, log, controls, run } = game();
    controls.resume();
    g.act('level', 0); g.act('mode0', 0);
    for (const dest of ['ringed', 'gas', 'home'] as const) {
      const to = g.jumpFor(dest === 'home' ? 'toHome' : dest === 'ringed' ? 'toRinged' : 'toGas')!;
      g.jump(to.dest, to.start);
      expect(g.dest.id).toBe(dest);
      expect(g.start).toBe(DESTS[dest].starts[0]);
      expect(log.worlds.at(-1)).toBe(g.dest.world);
      run(0.5);
      expect(log.last!.planet).toBe(g.dest.world.planet);
      expect(log.last!.stab).toBe(0);
      expect(g.session.ship.level).toBe(false);
    }
    expect(log.worlds).toHaveLength(4);
  });

  it('moves to another start of the same destination without switching the world', () => {
    const { g, log, controls, run } = game();
    controls.resume(); run(1);
    expect(g.jumpFor('place')).toEqual({ dest: 'home', start: 'chain' });
    g.jump('home', 'chain');
    expect(log.worlds).toHaveLength(1);
    const want = { ...g.session.ship.pos };
    run(1);
    expect(len(sub(v3(), g.session.ship.pos, want))).toBeGreaterThan(10);
    g.act('restart', 0);
    expect(g.session.ship.pos).toEqual(want);
  });

  it('walks the start places round', () => {
    for (const id of DEST_IDS) {
      const { g } = game(id);
      const seen = [g.start];
      for (let i = 1; i < DESTS[id].starts.length; i++) { g.jump(id, g.nextStart()); seen.push(g.start); }
      expect(seen).toEqual(DESTS[id].starts);
      expect(g.nextStart()).toBe(DESTS[id].starts[0]);
    }
  });

  it.each(DEST_IDS)('starts and ends a dogfight in free flight at %s', id => {
    const { g, log, controls, run } = game(id);
    controls.resume(); run(0.5);
    const pos = { ...g.session.ship.pos };
    g.act('fight', 0);
    expect(g.dog).not.toBeNull();
    expect(controls.dogKeys).toBe(true);
    expect(g.session.ship.pos).toEqual(pos);
    controls.keyDown('Space'); run(2);
    expect(log.dog).toBe(true);
    expect(log.worlds).toHaveLength(1);
    expect(g.dog!.sim.player.shots).toBeGreaterThan(0);
    expect(g.dog!.sim.count).toBe(3);
    const at = { ...g.session.ship.pos };
    g.act('fight', 0);
    expect(g.dog).toBeNull();
    expect(controls.dogKeys).toBe(false);
    expect(controls.fire).toBe(false);
    run(1 / 60);
    expect(log.last!.dog).toBeUndefined();
    expect(log.last!.overlay).toBeUndefined();
    expect(log.last!.ship).not.toBeNull();
    expect(len(sub(v3(), g.session.ship.pos, at))).toBeLessThan(10);
    run(1);
    expect(log.dog).toBe(false);
  });

  it('holds the moon still for a fight and lets it go on after', () => {
    const { g, controls, run } = game('home', 'moon');
    const moon = g.dest.world.moon!;
    controls.resume(); run(1);
    g.startFight();
    moon.place(moon.time);
    const held = { ...moon.body.center };
    run(2);
    expect(moon.body.center).toEqual(held);
    g.endFight(); run(1);
    expect(len(sub(v3(), moon.body.center, held))).toBeGreaterThan(100);
  });

  it('a jump during a fight ends it', () => {
    const { g, log, controls, run } = game();
    controls.resume(); g.startFight(); run(1);
    g.jump('gas');
    expect(g.dog).toBeNull();
    expect(controls.dogKeys).toBe(false);
    run(0.1);
    expect(log.dog).toBe(false);
  });

  it('destroyed: the ship is not drawn; B fights again, F goes back to free flight', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); g.startFight(); run(3);
    const die = () => { const p = g.dog!.sim.player; p.alive = false; p.hull = 0; };
    die(); run(0.1);
    expect(log.last!.ship).toBeNull();
    g.act('restart', 100); run(0.1);
    expect(g.dog!.sim.player.alive).toBe(true);
    expect(log.last!.ship).not.toBeNull();
    die(); run(0.1);
    g.act('fight', 101); run(0.1);
    expect(g.dog).toBeNull();
    expect(log.last!.ship).not.toBeNull();
    controls.keyDown('KeyW'); run(1);
    expect(g.session.ship.burn).toBe(1);
  });

  it('while alive a restart takes two presses', () => {
    const { g, controls, run } = game('home', 'space');
    controls.resume(); g.startFight();
    const start = { ...g.session.ship.pos };
    run(2);
    g.act('restart', 10);
    expect(g.session.ship.pos).not.toEqual(start);
    g.act('restart', 10.5);
    expect(g.session.ship.pos).toEqual(start);
  });

  it('options change a running fight (the enemy number from the next one)', () => {
    const { g, controls, run } = game('home', 'space');
    controls.resume(); g.startFight(); run(0.5);
    g.setOptions(options('foes=5&steer=aim&cam=far&hud=full&assist=0&blast=block&sound=0&lag=0.12'));
    const dog = g.dog!;
    expect(dog.sim.count).toBe(3);
    expect(dog.steer).not.toBeNull();
    expect([dog.params.hud, dog.params.blast, dog.sim.assist, dog.camLag, dog.audio]).toEqual(['full', 'block', false, 0.12, null]);
    expect(dog.camOffset.z).toBeGreaterThan(CHASE.z);
    run(1);
    g.setOptions(options('foes=5'));
    expect(dog.steer).toBeNull();
    expect(dog.audio).not.toBeNull();
    g.endFight(); g.startFight();
    expect(g.dog!.sim.count).toBe(5);
  });

  it('the camera goes back to the free flight offset after a far-camera fight', () => {
    const { g, controls, run } = game('home', 'orbit', 'cam=far');
    controls.resume();
    const dist = () => len(sub(v3(), g.camera.pos, g.session.pos));
    run(0.2); const free = dist();
    g.startFight(); run(0.5);
    expect(dist()).toBeGreaterThan(free + 5);
    g.endFight(); run(0.5);
    expect(dist()).toBeCloseTo(free, 6);
  });

  it('stands still while a jump covers the picture', () => {
    const { g, controls, run } = game();
    controls.resume(); controls.keyDown('KeyW');
    g.holding = true; run(1);
    expect(g.session.time).toBeLessThanOrEqual(0);
    g.holding = false; run(1);
    expect(g.session.time).toBeGreaterThan(0.9);
  });

  it('halt pauses', () => {
    const { g, controls } = game();
    controls.resume(); g.startFight(); g.halt();
    expect(controls.paused).toBe(true);
  });

  it('restart in free flight fills the boost and returns to the start place', () => {
    const { g, controls, run } = game('gas');
    controls.resume(); g.session.ship.boostE = 1; run(0.5);
    g.act('restart', 0);
    const fresh = g.session.ship;
    expect(fresh.boostE).toBeGreaterThan(50);
    const d = g.dest, ship = { ...fresh, pos: v3(), prevPos: v3(), q: { ...fresh.q }, prevQ: { ...fresh.q }, vel: v3() };
    placeShip(d, ship, 'arrive');
    expect(fresh.pos).toEqual(ship.pos);
  });

  it('the fight keeps every enemy in play', () => {
    const { g, controls, run } = game('ringed', 'ring');
    controls.resume(); g.startFight(); run(5);
    expect(g.dog!.sim.enemies.slice(0, 3).some(e => e.state !== EState.Dead)).toBe(true);
  });
});

describe('the game keys', () => {
  it('count only in the joined game', () => {
    const c = new Controls();
    for (const k of ['KeyF', 'KeyK', 'Digit7', 'Digit8', 'Digit9']) { expect(c.keyDown(k)).toBeNull(); expect(isGameKey(k)).toBe(false); }
    c.gameKeys = true;
    expect(['KeyF', 'KeyK', 'Digit7', 'Digit8', 'Digit9'].map(k => c.keyDown(k))).toEqual(['fight', 'place', 'toHome', 'toRinged', 'toGas']);
    expect(isGameKey('KeyF', false, true)).toBe(true);
    expect(c.keyDown('KeyF', true)).toBeNull();
    expect(c.keyDown('KeyF', false, true)).toBeNull(); // Ctrl+F stays the browser's
  });
  it('the end of a fight lets the trigger go', () => {
    const c = new Controls(); c.resume(); c.dogKeys = true;
    c.mouseDown(0); expect(c.fire).toBe(true);
    c.endDog(); expect(c.fire).toBe(false);
    c.dogKeys = true; expect(c.fire).toBe(false);
  });
});

describe('the cover over a jump', () => {
  it('stands before the jump, then lifts once the picture is whole', () => {
    const c = new Cover<string>();
    c.show('gas', 1000);
    expect(c.up).toBe(true);
    expect(c.take(1000)).toBeNull();
    expect(c.lift(1000, true)).toBe(false); // not before the jump
    expect(c.take(1000 + Cover.lead)).toBe('gas');
    expect(c.take(2000)).toBeNull();
    const made = 1000 + Cover.lead;
    expect(c.lift(made + 10, true)).toBe(false);
    expect(c.lift(made + Cover.least + 10, false)).toBe(false);
    expect(c.lift(made + Cover.least + 10, true)).toBe(true);
    expect(c.up).toBe(false);
    expect(c.lift(made + 5000, true)).toBe(false);
  });
  it('lifts at the latest after Cover.most', () => {
    const c = new Cover<string>();
    c.raise(0);
    expect(c.take(500)).toBeNull();
    expect(c.lift(Cover.most - 1, false)).toBe(false);
    expect(c.lift(Cover.most, false)).toBe(true);
  });
});

describe('a menu panel over the flight', () => {
  const panel = layoutPanel({ title: 'PAUSED', rows: [{ kind: 'action', id: 'resume', label: 'Resume' }] }, newState(), 160, 45);
  const corner = (f: Frame3) => f.overlay?.at(panel.box.x, 45 - 1 - panel.box.y);

  it('is painted into the picture in free flight, and is gone with it', () => {
    const { g, log } = game();
    g.panel = panel; g.tick(DT);
    expect(corner(log.last!)).toMatchObject({ glyph: '\u2554', pri: Pri.Panel });
    g.tick(DT); // painted afresh each frame
    expect(corner(log.last!)).toMatchObject({ glyph: '\u2554' });
    g.panel = null; g.tick(DT);
    expect(log.last!.overlay).toBeUndefined();
  });

  it('is painted over the fight\'s instruments, which stay without it', () => {
    const { g, log } = game();
    g.startFight(); g.panel = panel; g.tick(DT);
    expect(corner(log.last!)).toMatchObject({ glyph: '\u2554', pri: Pri.Panel });
    g.panel = null; g.tick(DT);
    expect(log.dog).toBe(true);
    expect(corner(log.last!)?.pri).not.toBe(Pri.Panel);
    g.panel = panel; g.endFight(); g.tick(DT);
    expect(corner(log.last!)).toMatchObject({ glyph: '\u2554' });
  });
});

describe('the view behind the title', () => {
  it('sways round the ship while the flight stands, and is the chase camera again after', () => {
    const { g, log, run } = game();
    const stood = { ...g.session.ship.pos };
    g.title = true; run(5);
    const from = len(sub(v3(), log.last!.camPos, g.session.pos));
    expect(len(sub(v3(), log.last!.camPos, g.camera.pos))).toBeGreaterThan(1);
    expect(from).toBeCloseTo(len(sub(v3(), g.camera.pos, g.session.pos)), 6);
    expect(g.session.ship.pos).toEqual(stood);
    g.title = false; g.tick(DT);
    expect(log.last!.camPos).toBe(g.camera.pos);
    expect(log.last!.camQ).toBe(g.camera.q);
  });
});
