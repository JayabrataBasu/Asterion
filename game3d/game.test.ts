import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { CHASE } from './camera';
import { Controls, isGameKey } from './controls';
import { type DogParams, parseDog } from './dogConfig';
import { EState } from './dogTypes';
import { Cover, Game } from './game';
import { type DestId, DESTS, DEST_IDS, placeShip } from './gameDest';
import type { GameRenderer } from './gameRenderer';
import { type Vec3, addScaled, cross, len, norm, qFromBasis, scale, sub, v3 } from './math';
import { layoutPanel, newState } from './uiPanel';
import { Pri } from './dogCells';
import { MARGIN } from './flightHud';
import type { Frame3 } from './render';
import type { World } from './world';
import { makeSystem } from './system';
import { HYSTERESIS } from './systemFlight';

const options = (query = ''): DogParams => parseDog(new URLSearchParams(`scene=dogfight&${query}`))!;

function fake() {
  const log = {
    worlds: [] as World[], rockDirs: [] as unknown[], frames: 0, resets: 0, last: null as Frame3 | null, dog: false,
    systems: [] as { s: unknown; rel: readonly Vec3[]; active: number }[], prepared: [] as number[],
    changes: [] as { w: World; active: number; shift: Vec3; rockDir: Vec3 }[],
    /** The body the renderer takes for the active one, as Renderer3 keeps it. */
    active: -1,
  };
  const renderer = {
    cols: 160, rows: 45, rockDir: v3(), uiCols: 160, uiRows: 45, uiCwPx: 8, uiChPx: 16, uiOx: 0, uiOy: 0, cwPx: 8, chPx: 16, W: 1280, H: 720, ui: "normal", setUi() {},
    setWorld(w: World, active = log.active) { log.worlds.push(w); log.rockDirs.push({ ...this.rockDir }); log.active = active; },
    setSystem(s: unknown, rel: readonly Vec3[], active: number) { log.systems.push({ s, rel, active }); log.active = active; },
    changeWorld(w: World, active: number, shift: Vec3) {
      log.active = active;
      log.changes.push({ w, active, shift: { ...shift }, rockDir: { ...this.rockDir } });
    },
    prepare(i: number) { log.prepared.push(i); return Promise.resolve(); },
    render(f: Frame3) { log.frames++; log.last = f; log.dog = !!f.dog && !!f.overlay; },
    resetHistory() { log.resets++; },
    resize() {},
  };
  return { renderer: renderer as unknown as GameRenderer, log };
}
function game(dest: DestId = 'home', start: string | null = null, query = 'foes=3') {
  const { renderer, log } = fake(), controls = new Controls();
  const g = new Game(renderer, controls, options(query), dest, start);
  const run = (seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) g.tick(DT); };
  return { g, log, controls, run };
}

describe('a system with a destination built beforehand', () => {
  it('is flown as it is, and keeps its worlds across jumps', () => {
    const system = makeSystem(), ready = system.destination(0), { renderer, log } = fake();
    const g = new Game(renderer, new Controls(), options(), 'home', null, new URLSearchParams(), system);
    expect(g.dest).toBe(ready);
    expect(log.worlds).toEqual([ready.world]);
    g.jump('gas'); g.jump('home');
    expect(g.dest).toBe(ready);
  });
});

describe('the game in the star system', () => {
  it('gives the renderer the system once, and has every body built ahead, the nearest first', () => {
    const { g, log } = game('gas');
    g.jump('lava'); g.jump('home');
    expect(log.systems).toHaveLength(1);
    expect(log.systems[0].s).toBe(g.system);
    expect(log.systems[0].rel).toBe(g.flight.rel);
    expect(log.systems[0].active).toBe(g.system.index('gas'));
    expect([...log.prepared].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(log.prepared[0]).toBe(g.system.index('gas'));
  });

  it.each(['ice', 'desert', 'lava'] as const)('jumps to %s and flies it', id => {
    const { g, log, controls, run } = game();
    controls.resume(); run(0.2);
    g.jump(id, 'valley');
    expect([g.dest.id, g.start]).toEqual([id, 'valley']);
    expect(log.worlds.at(-1)).toBe(g.dest.world);
    expect(log.active).toBe(g.system.index(id));
    run(0.2);
    expect(log.last!.planet).toBe(g.dest.world.planet);
    expect(log.changes).toHaveLength(0);
    expect(g.session.ship.alt).toBeGreaterThan(0);
    expect(g.session.ship.alt).toBeLessThan(1000);
  });

  /** A ship cruising at body `to`, just short of the change, in a game at home. */
  function nearChange(to: number) {
    const all = game(), { g, controls, run } = all;
    controls.resume(); run(0.1);
    const rel = g.flight.rel[to], gap = len(rel), s = g.session.ship;
    const at = scale(v3(), rel, (gap / 2 + HYSTERESIS / 2 - 600) / gap);
    const back = norm(v3(), scale(v3(), rel, -1)), right = norm(v3(), cross(v3(), v3(0, 1, 0), back));
    Object.assign(s.q, qFromBasis(right, cross(v3(), back, right), back)); Object.assign(s.prevQ, s.q);
    Object.assign(s.pos, at); Object.assign(s.prevPos, at);
    g.session.moved();
    return all;
  }

  it('goes over to another body in flight: no new picture, the world and everything read from it follow', () => {
    const to = 1, { g, log, controls, run } = nearChange(to);
    const from = { ...g.flight.origin }, resets = log.resets;
    controls.keyDown('KeyY'); run(1);
    expect(g.flight.active).toBe(to);
    expect(g.dest.id).toBe('ringed');
    expect(g.start).toBe('ring');
    expect(log.changes).toHaveLength(1);
    expect(log.changes[0].w).toBe(g.flight.world);
    expect(log.changes[0].active).toBe(to);
    expect(log.changes[0].shift).toEqual(sub(v3(), from, g.flight.origin));
    expect(log.changes[0].rockDir).toEqual(g.dest.focus);
    expect(log.worlds).toHaveLength(1);
    expect(log.resets).toBe(resets);
    expect(log.last!.planet).toBe(g.flight.world.planet);
    expect(len(sub(v3(), log.last!.camPos, g.session.pos))).toBeLessThan(100);
    expect(g.status().line).toContain('ring');
    // restart, the next start and a fight are the new body's
    expect(g.jumpFor('place')).toEqual({ dest: 'ringed', start: 'orbit' });
    g.act('fight', 0); run(0.2);
    expect(g.dog).not.toBeNull();
    g.act('fight', 0);
    g.act('restart', 0);
    expect(g.flight.active).toBe(to);
    expect(len(g.session.ship.pos)).toBeLessThan(len(g.flight.rel[0]) / 4);
  });

  it('keeps the renderer on the active body after a start, jumps, restarts, a fight and a cruise', () => {
    expect(game('gas').log.active).toBe(makeSystem().index('gas'));
    const { g, log, controls, run } = nearChange(1);
    const on = (what: string) => {
      expect(log.active, what).toBe(g.flight.active);
      expect(log.worlds.at(-1) === g.flight.world || log.changes.at(-1)?.w === g.flight.world, what).toBe(true);
    };
    on('start');
    controls.keyDown('KeyY'); run(1);
    expect(g.flight.active).toBe(1);
    on('cruise');
    g.act('restart', 0); on('restart after a cruise');
    g.jump('home'); on('jump after a cruise');
    expect(g.flight.active).toBe(0);
    g.startFight(); run(0.2);
    g.jump('lava'); run(0.2); on('jump in a fight');
    const place = g.jumpFor('place')!;
    g.jump(place.dest, place.start); on('next start place');
    g.jump('gas'); on('jump');
  });

  it('ends a fight at a change of body without starting the picture again', () => {
    const { g, log, controls, run } = nearChange(1);
    g.startFight();
    const resets = log.resets, s = g.session.ship;
    // a fight holds cruise off: the speed is put in by hand
    const nose = norm(v3(), g.flight.rel[1]);
    for (let i = 0; i < 60 && g.flight.active === 0; i++) { addScaled(s.pos, s.pos, nose, 100); run(DT); }
    expect(g.flight.active).toBe(1);
    expect(g.dog).toBeNull();
    expect(controls.dogKeys).toBe(false);
    expect(log.resets).toBe(resets);
    expect(log.last!.dog).toBeUndefined();
    expect(log.last!.ship).not.toBeNull();
  });

  it('T chooses a target in free flight, keeps it across a change and drops it once reached', () => {
    const { g, log, controls, run } = nearChange(1);
    g.act('target', 0);
    expect(g.target.index).toBe(1);
    expect(log.prepared.at(-1)).toBe(1);
    controls.keyDown('KeyY'); run(1);
    expect(g.flight.active).toBe(1);
    expect(g.target.index).toBe(1);
    run(40);
    expect(g.session.ship.cruising).toBe(false);
    expect(g.target.index).toBe(-1);
  });

  it('T goes round the bodies, then none; paused or in a fight it chooses nothing', () => {
    const { g, controls, run } = game('home', 'space');
    g.act('target', 0);
    expect(g.target.index).toBe(-1);
    controls.resume(); run(0.1);
    const seen: number[] = [];
    for (let i = 0; i < 7; i++) { g.act('target', 0); seen.push(g.target.index); }
    expect(new Set(seen.slice(0, 6)).size).toBe(6);
    expect(seen[6]).toBe(-1);
    g.act('target', 0);
    const held = g.target.index;
    g.startFight(); g.act('target', 0);
    expect(g.target.index).toBe(held);
  });

  it('sets a course from the map while the flight stands: the same target T uses', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    controls.pause();
    const time = g.session.time, at = { ...g.session.ship.pos };
    expect(g.setCourse(2)).toBe(true);
    expect(g.target.index).toBe(2);
    expect(log.prepared.at(-1)).toBe(2);
    expect(g.chart().course).toBe(2);
    run(1);
    expect(g.session.time).toBe(time);
    expect(g.session.ship.pos).toEqual(at);
    controls.resume(); g.act('target', 0);
    expect(g.target.index).toBe(3);
  });

  it('sets no course to the body already reached', () => {
    const { g, controls, run } = game('home', 'valley');
    controls.resume(); run(0.1);
    expect(g.chart().bodies[0].here).toBe(true);
    expect(g.setCourse(0)).toBe(false);
    expect(g.target.index).toBe(-1);
  });

  it('marks the target in free flight only, never behind the title, a menu or a cover', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    g.target.index = 1; g.extras.showHints = false;
    const marked = (): boolean => {
      g.tick(DT);
      const o = log.last!.ui;
      if (!o) return false;
      // the marker: instruments outside the status block and the navigation cluster
      for (let r = 0; r < o.rows; r++) for (let c = 0; c < o.cols; c++) {
        if (o.at(c, r)?.pri === Pri.Hud && (c >= g.hud.cols || r >= g.hud.rows) && !(c >= o.cols - g.nav.cols && r < g.nav.rows)) return true;
      }
      return false;
    };
    expect(marked()).toBe(true);
    g.title = true; expect(marked()).toBe(false); g.title = false;
    g.holding = true; expect(marked()).toBe(false); g.holding = false;
    g.panel = layoutPanel({ title: 'PAUSED', rows: [] }, newState(), 160, 45);
    expect(marked()).toBe(false);
    g.panel = null; g.target.index = -1; expect(marked()).toBe(false);
  });
});

describe('the status block', () => {
  it('is in free flight with boost, speed and altitude only, and in a fight with one set of hull and shield bars', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.2);
    const labels = () => g.hud.text.map(l => l.label).filter(Boolean);
    expect(labels()).toEqual(['BOOST', 'SPEED', 'ALTITUDE']);
    expect(log.last!.ui?.at(MARGIN, 0)?.glyph).toBe('╚');
    g.act('fight', 0); run(0.2);
    expect(labels()).toEqual(['HULL', 'SHIELD', 'BOOST', 'SPEED', 'ALTITUDE']);
    const o = log.last!.ui!;
    // no second pair of bars: the old SH and HL labels at column 1 are gone
    expect(o.at(1, 2)?.glyph).not.toBe('S'); expect(o.at(1, 1)?.glyph).not.toBe('H');
    expect(g.hud.input.hull).toBeGreaterThan(0);
  });
  it('in a Voyage the page sets HULL and SHIELD and the flight keeps them; Free flight has neither (M4 D1)', () => {
    const { g, controls, run } = game('home', 'space');
    controls.resume(); run(0.2);
    const labels = () => g.hud.text.map(l => l.label).filter(Boolean);
    g.showHull = true;
    Object.assign(g.hud.input, { hull: 60, hullMax: 100, shield: 5, shieldMax: 20, fuelMax: 100, fuel: 50, data: 12, scrap: 3 });
    run(0.2);
    expect(labels()).toEqual(['HULL', 'SHIELD', 'BOOST', 'FUEL', 'DATA', 'SCRAP', 'RELICS', 'SPEED', 'ALTITUDE']);
    expect(g.hud.text.find(l => l.label === 'HULL')!.value).toBe('60/100');
    g.showHull = false; g.hud.input.fuelMax = 0; g.hud.input.data = 0; g.hud.input.scrap = 0;
    run(0.2);
    expect(labels()).toEqual(['BOOST', 'SPEED', 'ALTITUDE']);
  });
  it('is gone behind the title and a cover', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.2);
    g.title = true; g.tick(DT); expect(log.last!.ui).toBeUndefined();
    g.title = false; g.holding = true; g.tick(DT); expect(log.last!.ui).toBeUndefined();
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
      g.jump(dest);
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
    expect(log.last!.ui?.at(MARGIN, 0)?.glyph).toBe('╚'); // only the status block, no instruments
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
    for (const k of ['KeyF', 'KeyK', 'Tab', 'KeyT']) { expect(c.keyDown(k)).toBeNull(); expect(isGameKey(k)).toBe(false); }
    c.gameKeys = true;
    expect(['KeyF', 'KeyK', 'Tab', 'KeyT', 'KeyM'].map(k => c.keyDown(k))).toEqual(['fight', 'place', 'map', 'target', 'chart']);
    // no key jumps to another body
    for (const k of ['Digit7', 'Digit8', 'Digit9']) { expect(c.keyDown(k)).toBeNull(); expect(isGameKey(k, true, true)).toBe(false); }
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
  const corner = (f: Frame3) => f.ui?.at(panel.box.x, 45 - 1 - panel.box.y);

  it('is painted into the picture in free flight, and is gone with it', () => {
    const { g, log } = game();
    g.panel = panel; g.tick(DT);
    expect(corner(log.last!)).toMatchObject({ glyph: '\u2554', pri: Pri.Panel });
    g.tick(DT); // painted afresh each frame
    expect(corner(log.last!)).toMatchObject({ glyph: '\u2554' });
    g.panel = null; g.tick(DT);
    expect(corner(log.last!)?.pri).not.toBe(Pri.Panel);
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

describe('arrival in another system by hyperspace', () => {
  it('flies a generated system from deep space: nose to the star, the first body targeted, cruise ready', async () => {
    const { Galaxy } = await import('../src/sim/galaxy');
    const { SUN_DIR } = await import('./terrain/sun');
    const { ARRIVE_RADII } = await import('./hyperspace');
    const { qRotate } = await import('./math');
    const galaxy = new Galaxy(1), system = makeSystem(galaxy.systems[5], 1), { renderer, log } = fake();
    const controls = new Controls();
    const g = new Game(renderer, controls, options(), 0, null, new URLSearchParams(), system);
    g.arriveDeep();
    expect(log.systems[0].s).toBe(system);
    expect(g.flight.active).toBe(0);
    const ship = g.session.ship, r = system.bodies[0].radius;
    expect(len(ship.pos) / r).toBeCloseTo(ARRIVE_RADII, 3);
    const nose = qRotate(v3(), ship.q, v3(0, 0, -1));
    const sun = system.sun;   // this system's own sun, not HELIX's
    expect(sun.x * SUN_DIR.x + sun.y * SUN_DIR.y + sun.z * SUN_DIR.z).toBeLessThan(0.999);
    expect(nose.x * sun.x + nose.y * sun.y + nose.z * sun.z).toBeCloseTo(1, 5);
    expect(g.target.index).toBe(0);
    expect(g.jumpFor('place')).toEqual({ dest: 0, start: g.nextStart() });
    controls.resume();
    g.tick(DT);
    expect(g.target.index).toBe(0);     // not reached: the target stays
    // out of every well: cruise may be switched on at once (flight.ts ends it only below cruiseExit, at most a radius)
    expect(len(ship.pos) - r).toBeGreaterThan(r);
    g.jump(1);
    expect(g.flight.active).toBe(1);
  });

  it('paints the navigation cluster at the bottom right in free flight (and in every mode), small in a fight, never behind the title or a cover', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    const at = (): { cols: number; rows: number; hud: string } => {
      g.tick(DT);
      const o = log.last!.ui;
      let hud = '';
      if (o) for (let r = 0; r < g.nav.rows; r++) for (let c = o.cols - g.nav.cols; c < o.cols - MARGIN; c++) hud += o.at(c, r)?.glyph ?? ' ';
      return { cols: g.nav.cols, rows: g.nav.rows, hud };
    };
    const full = at();
    expect(full.cols).toBeGreaterThan(24); expect(full.hud).toContain('RANGE'); expect(full.hud).toContain('HELIX - ');
    expect(g.clear.rcols).toBe(full.cols + 1); expect(g.clear.rrows).toBe(full.rows + 1);
    g.title = true; expect(g.clear.rcols).toBe(full.cols + 1); g.tick(DT); expect(g.clear.rcols).toBe(0); g.title = false;
    g.holding = true; g.tick(DT); expect(g.clear.rcols).toBe(0); g.holding = false;
    g.startFight(); run(0.2);
    const small = at();
    expect(small.cols).toBeLessThan(full.cols); expect(small.hud).toContain('TGT');
  });

  it('gives the radar the target of the game and its distance', () => {
    const { g, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    g.target.index = 1; g.tick(DT);
    const v = g.nav.view;
    expect(v.target).toBe(1); expect(v.names[1]).toContain('HELIX');
    expect(g.nav.distance).toBeGreaterThan(0);
  });
});

describe('the HUD helpers in the game', () => {
  const cellsOf = (_g: unknown, log: { last: Frame3 | null }, role = 4) => log.last!.ui!.count(role);
  const topRow = (o: NonNullable<Frame3['overlay']>): string => { let s = ''; for (let c = 0; c < o.cols; c++) s += o.at(c, o.rows - 1)?.glyph ?? ' '; return s.trim().replace(/\s+/g, ' '); };

  it('shows the key hints of the mode at the top centre, and they fade once their key is used', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    expect(topRow(log.last!.ui!)).toBe('Space fire Tab map T target Y cruise F fight H hide HUD F1 help Esc menu');
    g.extras.hints.use('KeyT'); run(2);
    expect(topRow(log.last!.ui!)).toBe('Space fire Tab map Y cruise F fight H hide HUD F1 help Esc menu');
    g.startFight(); run(0.1);
    expect(topRow(log.last!.ui!)).toContain('Space fire');
    expect(topRow(log.last!.ui!)).toContain('F end fight');
  });
  it('H hides and shows the status block, the cluster and the hints, in free flight and in a fight; the warnings stay', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    const full = cellsOf(g, log);
    expect(full).toBeGreaterThan(400);
    g.act('hud', 0); run(0.1);
    expect(cellsOf(g, log)).toBe(0); expect(g.clear.cols).toBe(0); expect(g.clear.rcols).toBe(0);
    g.act('hud', 0); run(0.1); expect(cellsOf(g, log)).toBe(full);
    g.startFight(); run(0.1);
    const fight = cellsOf(g, log);
    g.act('hud', 0); run(0.1);
    expect(cellsOf(g, log)).toBeLessThan(fight - 300);          // the block, the cluster and the hints are gone
    g.act('hud', 0); run(0.1); expect(cellsOf(g, log)).toBe(fight);
  });
  it('writes none of the HUD under a menu panel or the chart (a full-screen panel hides it)', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    g.panel = layoutPanel({ title: 'PAUSED', rows: [] }, newState(), 160, 45);
    g.tick(DT);
    const o = log.last!.ui!;
    expect(o.count(4)).toBe(0);
    g.startFight(); g.panel = layoutPanel({ title: 'PAUSED', rows: [] }, newState(), 160, 45); g.tick(DT);
    expect(topRow(log.last!.ui!)).not.toContain('Esc menu');
  });
  it('the radar keys step its range and toggle its legend, which the HUD paints under the radar', () => {
    const { g, controls, log, run } = game('home', 'space');
    controls.resume(); run(0.1);
    expect(controls.keyDown('BracketRight')).toBe('radarOut'); expect(controls.keyDown('KeyV')).toBe('legend');
    g.act('radarOut', 0); expect(g.nav.view.zoom).toBe(1); g.act('radarIn', 0); g.act('radarIn', 0); expect(g.nav.view.zoom).toBe(-1);
    expect(g.extras.legend).toBe(true); g.tick(DT);
    expect(g.nav.legendShown).toBe(true);
    g.act('legend', 0); expect(g.extras.legend).toBe(false); g.tick(DT); expect(g.nav.legendShown).toBe(false);
    expect(log.last!.ui).toBeTruthy();
  });
  it('H toggles through the key', () => {
    const { g, controls } = game('home', 'space');
    expect(g.extras.visible).toBe(true);
    expect(controls.keyDown('KeyH')).toBe('hud');
    g.act('hud', 0); expect(g.extras.visible).toBe(false);
    expect(controls.keyDown('KeyL')).toBe('level');
  });
  it('keeps the target selected after a short cruise ends, until it is reached or cleared', () => {
    const { g, controls, run } = game('home', 'space');
    controls.resume(); run(0.1);
    g.act('target', 0);
    const t = g.target.index;
    expect(t).toBeGreaterThanOrEqual(0);
    controls.keyDown('KeyY'); run(0.5);
    controls.keyDown('KeyY'); run(0.5);                   // cruise on, then off again
    expect(g.session.ship.cruising).toBe(false);
    expect(g.target.index).toBe(t);
    run(2); expect(g.target.index).toBe(t);
  });
});

describe('sites in the flight (M4 D4)', () => {
  it('T reaches a known site only while the sites are on (a Voyage), and the target is dropped when they go off', () => {
    const { g, controls, run } = game('home', 'space');
    controls.resume(); run(0.05);
    const n = g.system.bodies.length, seen = new Set<number>();
    for (let k = 0; k < 20; k++) { g.act('target', 0); seen.add(g.target.index); }
    expect([...seen].some(i => i >= n)).toBe(false);   // Free flight: bodies only
    g.sites.enabled = true;
    seen.clear();
    for (let k = 0; k < 20; k++) { g.act('target', 0); seen.add(g.target.index); }
    expect(seen.has(n)).toBe(true);                     // the beacon
    expect(seen.has(n + 1)).toBe(false);                // the quiet signal, not heard
    while (g.target.index !== n) g.act('target', 0);
    g.tick(DT);
    expect(g.nav.view.names[g.target.index]).toBe('DISTRESS BEACON');
    g.sites.enabled = false; g.tick(DT);
    expect(g.target.index).toBe(-1);
  });
  it('draws a lit marker where a known site is, in a Voyage only', () => {
    const { g, log, controls, run } = game('home', 'space');
    controls.resume(); run(0.05);
    const glyphs = (): number => {
      const o = log.last!.overlay;
      let n = 0;
      if (o) for (let r = 0; r < o.rows; r++) for (let c = 0; c < o.cols; c++) { const x = o.at(c, r); if (x?.glyph === '!' && x.pri === Pri.Blast) n++; }
      return n;
    };
    // the ship 30 000 short of the beacon, nose (-z) on it
    const put = (): void => {
      const r = g.sites.rel[0], ship = g.session.ship;
      Object.assign(ship.pos, { x: r.x, y: r.y, z: r.z + 30000 }); Object.assign(ship.prevPos, ship.pos);
      Object.assign(ship.q, { x: 0, y: 0, z: 0, w: 1 }); Object.assign(ship.prevQ, ship.q);
      ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false;
      g.session.moved();
    };
    put(); run(0.5); put(); g.tick(DT);
    expect(glyphs()).toBe(0);           // Free flight: none
    g.sites.enabled = true; put(); g.tick(DT);
    expect(glyphs()).toBe(1);
  });

  it('keeps the sites in the active body\'s coordinates', () => {
    const { g, run, controls } = game('home', 'space');
    controls.resume(); run(0.05);
    const o = g.flight.origin, p = g.sites.list[0].pos, r = g.sites.rel[0];
    expect([r.x, r.y, r.z]).toEqual([p.x - o.x, p.y - o.y, p.z - o.z]);
  });
});

describe('K2: the harness hooks', () => {
  it('are put on window only through the ?hooks=1 gate, in every page source', () => {
    const fs = (globalThis as unknown as { process: { getBuiltinModule(n: string): { readFileSync(p: URL, e: 'utf8'): string; readdirSync(p: URL): string[] } } }).process.getBuiltinModule('node:fs');
    const dir = new URL('./', import.meta.url);
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
      const src = fs.readFileSync(new URL(f, dir), 'utf8');
      const raw = (src.match(/Object\.assign\(window/g) ?? []).length;
      if (f === 'gamePage.ts') {
        expect(raw, f).toBe(1);   // the gate itself
        expect(src).toContain("const hook = (o: object): void => { if (params.get('hooks') === '1') Object.assign(window, o); };");
      } else expect(raw, f).toBe(0);
    }
  });
});
