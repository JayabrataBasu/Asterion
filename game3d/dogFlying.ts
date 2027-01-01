/** The dogfight in the live loop (?scene=dogfight): the session's step hooks, the keys and buttons of the fight, and
 *  each frame's raiders, cells, edge flash and gun light. Nothing here touches the page: flying.ts binds it. Made only
 *  in the scene, so every other page runs as before. */
import { touch } from './mobile';
import { MINI, heightOf } from './navHud';
import { DT } from '../src/sim/sim';
import { newSwarm } from './combat';
import { DogAudio } from './dogAudio';
import { type Action, type Controls, RETICLE_PX } from './controls';
import { COLOUR, CRISP, CellCanvas, NEVER_HIDDEN, Pri, Projector, Role } from './dogCells';
import { DOG, DOG_TIER, type DogParams, parseDog, tierOf } from './dogConfig';
import { paintDust } from './dogDust';
import { DogFx } from './dogFx';
import { newHudState, paintGrace, paintHud } from './dogHud';
import type { HudExtras } from './hudExtras';
import { type FlightHud, fromShip } from './flightHud';
import type { NavHud } from './navHud';
import type { DogFrame } from './dogLayer';
import { fillSwarm, newMarkState, paintMarks } from './dogMarks';
import { angleS, noseOf, normS, qLookS } from './dogMath';
import { createAi } from './dogAi';
import { DogSim } from './dogSim';
import { placeDogStart } from './dogStart';
import { type AimSteer, aimDirection, aimSteer, newAimSteer, resetAimSteer } from './dogSteer';
import { ROOM, newView } from './dogTypes';
import { WREN } from '../src/sim/ships';
import type { Input, ShipState } from './flight';
import { type Ground, makeGround } from './gameGround';
import { type Quat, type Vec3, addScaled, cross, dot, qIdentity, qRotate, scale, v3 } from './math';
import { CANNONS } from './meshes';
import type { Planet } from './planet';
import { FOV_Y, type Frame3 } from './render';
import { MODS } from './shipMods';

/** A restart puts the ship no nearer to the ground than this. Under `dive` over it, a nose steeper down than
 *  `steep` (the cosine to straight up) is levelled too. */
export const HOME = Object.freeze({ clear: 150, dive: 600, steep: -0.3 });
/** The edge flash: per second, as the player's hit flash fades (DOG.hitFlashDecay); below `off` it is gone. */
export const EDGE = Object.freeze({ decay: DOG.hitFlashDecay, off: 0.02 });
/** The gun light, at the middle of the four cannons: full while the newest bolt is younger than `hold` seconds (so
 *  held fire, a pair every DOG.pairEvery, keeps it steady: no pulse), then gone over `fade`. */
export const GUN = Object.freeze({ hold: 0.25, fade: 0.1 });
/** The readout in the fight: hidden at the start (P shows it), and then only the fps line and the fight's lines, so
 *  it covers little of the lower-right off-screen arrows. */
export const DOG_INFO = Object.freeze({ startHidden: true });
/** Aim travel (mouse units) a full touch stick adds each step: centre to limit in about half a second. */
const TOUCH_AIM = RETICLE_PX / (0.5 / DT);

/** The aim-steer mark ○ is not drawn while the aim is this close to the nose (the steering mark hidden when centred). */
export const AIM_MARK = Object.freeze({ hideWithin: 1 * Math.PI / 180, glyph: '○' });

export const DOG_HELP = `ASTERION 3D spike: dogfight, paused

CLICK TO FLY.  Esc frees the mouse and pauses.

Mouse   steer: move the + away from the centre and the ship
        turns that way (?steer=aim: move the ○ where the nose
        should go)
Left mouse or Space (hold)   fire
T or middle click   next target
W / S   thrust / brake         A / D   roll left / right
Z / C   strafe left / right    R / G   strafe up / down
Shift   boost (while thrusting)
H       level horizon on / off
1 2 3   stability mode
B       restart, while flying: press twice within a
        second (once when destroyed)
M       sound off / on
P       show / hide the figures (fps, graphics)`;

export const DOG_LEGEND = `What you see
  ● ─ amber     your bolt and its tracer; muzzle flash at the guns
  ─ ─  │ │      aim cross: where shots fired now cross
  ◆ ◇           lead: put the cross on it (solid: on target)
  ┌ ┐ └ ┘       enemy brackets (bright: your target), with range
                and ▼ closing / ▲ opening
  red arrowhead enemy: □ nose light, ▪ engine, fading trail
  [◆]           a far enemy
  magenta       enemy fire: o bolt, ◉ coming at you; magenta
                nose and brackets: charging to fire
  ▲ ▼ ◀ ▶       enemies off screen
  ×             your hit
  •▲•  •◀•      magenta, round the cross: someone is shooting at
                you from that side (their brackets turn magenta)
  @%#*+ █▓▒░    explosion (characters or blocks: start menu)
  · · ·  mint   ring closing on an enemy that just arrived
  ░ grey        smoke: that enemy is badly damaged
  ███░░░        detailed instruments: the target's hull
  SH  HL        shield and hull; red / blue edge flash: hit
                (hull / shield) from that side`;

/** Puts the help and the legend into `pre`, the legend's symbol column in fixed-width boxes: its glyphs come from a
 *  fallback font of another width, which would push the descriptions out of line. */
export function writeDogHelp(pre: HTMLElement, help: string = DOG_HELP): void {
  pre.textContent = `${help}\n\n`;
  for (const line of DOG_LEGEND.split('\n')) {
    if (!line.startsWith('  ')) { pre.append(`${line}\n`); continue; }
    const sym = document.createElement('span');
    sym.style.cssText = 'display:inline-block;width:14ch;white-space:pre';
    sym.textContent = line.slice(2, 16);
    pre.append('  ', sym, `${line.slice(16)}\n`);
  }
}

const tP = { x: 0, y: 0, depth: 0 }, tT = { x: 0, y: 0, behind: false };
const tV = v3(), tN = v3();
/** The middle of the four cannons (ship frame). */
const GUN_AT = [0, 1, 2].map(k => CANNONS.reduce((sum, c) => sum + c[k], 0) / CANNONS.length);

export class DogFlight {
  readonly sim: DogSim;
  readonly view = newView();
  readonly canvas = new CellCanvas();
  readonly proj = new Projector();
  readonly dog: DogFrame;
  steer: AimSteer | null;
  /** The fight's sound; null with ?sound=0. Its context is made by unlock() on the first fly click. */
  audio: DogAudio | null;
  /** Up and back of the chase camera, and its lag limit (null: today's). */
  camOffset: Vec3; camLag: number | null;
  private readonly marks = newMarkState();
  private readonly hud = newHudState();
  /** The joined game's status block (flightHud.ts), which then holds the shield and hull bars; null: the bars here. */
  hudBlock: FlightHud | null = null;
  /** The joined game's navigation cluster (navHud.ts), painted small beside the instruments when there is room. */
  navBlock: NavHud | null = null;
  /** The key hints and warnings (hudExtras.ts); `hudOn`: the status block and cluster show (H, no panel over); `covered`: a panel is up. */
  extras: HudExtras | null = null;
  hudOn = true; covered = false;
  private fx: DogFx;
  /** When the last B was pressed while alive (seconds of the page clock). */
  private bAt = -Infinity;
  /** Edge flash: the hit it shows, when it started, the last hit seen. */
  private edgeAt = -Infinity; private edgeShield = false; private seenHit = -Infinity;
  private readonly edgeFrom = v3();

  /** `ground`: the world's solid things; absent, the planet alone. */
  constructor(readonly planet: Planet, public params: DogParams, private readonly controls: Controls, private readonly dir: Vec3,
    private readonly ground: Ground = makeGround({ planet }), readonly tier = 3) {
    const k = tierOf(tier);
    this.sim = new DogSim(planet, createAi(planet, { graceFirst: DOG.graceFirst * DOG_TIER.grace[k], graceWave: DOG.graceWave }, ground), params.seed, { foes: params.foes, assist: params.assist, ground, tier: k });
    this.fx = new DogFx(params.seed, params.blast);
    this.steer = params.steer === 'aim' ? newAimSteer() : null;
    this.camOffset = camOffsetOf(params);
    this.camLag = params.lag;
    this.audio = params.sound ? new DogAudio(this.proj) : null;
    const swarm = newSwarm({ ships: ROOM.enemies, bolts: 0, particles: 0 });
    this.dog = { swarm, meshes: 0, flash: new Float32Array(ROOM.enemies), hit: { amount: 0, x: 0, y: 0, shield: false }, gunLight: new Float32Array(4), rocks: this.view.rocks };
    controls.dogKeys = true;
  }

  get alive(): boolean { return this.sim.player.alive; }

  /** Session Setup.start: the start of D 4.3, and the fight starts there (the clock waits for the first step). */
  start(ship: ShipState): void {
    placeDogStart(ship, this.planet, this.dir);
    this.sim.reset(ship);
  }

  /** Starts the fight where the ship is now, out of free flight: cruise off and no faster than the ship's top speed.
   *  A restart comes back here, but from low down never into the ground (HOME). */
  engage(ship: ShipState): void {
    ship.cruising = false;
    const v = ship.vel, speed = Math.sqrt(dot(v, v));
    if (speed > WREN.maxSpeed * MODS.top) scale(v, v, WREN.maxSpeed * MODS.top / speed);
    this.sim.reset(ship);
    const up = v3(), clear = this.ground.clearance(ship.pos, up);
    const nose = noseOf(v3(), ship.q), low = clear < HOME.clear;
    if (!low && !(clear < HOME.dive && dot(nose, up) < HOME.steep)) return;
    const pos = addScaled(v3(), ship.pos, up, Math.max(0, HOME.clear - clear));
    const ahead = addScaled(v3(), nose, up, -dot(nose, up));
    if (dot(ahead, ahead) < 1e-6) cross(ahead, up, Math.abs(up.x) < 0.9 ? v3(1, 0, 0) : v3(0, 1, 0));
    normS(ahead, ahead);
    const q = qIdentity();
    qLookS(q, ahead, up);
    this.sim.setHome(pos, q, scale(v3(), ahead, Math.max(DOG.startSpeed, Math.sqrt(dot(v, v)))));
  }

  /** Other options while the fight runs. The number of enemies stays until the next fight. A new sound object still
   *  needs unlock() from a click or key. */
  setParams(next: DogParams): void {
    const old = this.params;
    this.params = { ...next, foes: old.foes, seed: old.seed };
    if (next.steer !== old.steer) { this.steer = next.steer === 'aim' ? newAimSteer() : null; this.controls.neutral(); }
    this.camOffset = camOffsetOf(next); this.camLag = next.lag;
    if (next.blast !== old.blast) this.fx = new DogFx(old.seed, next.blast);
    if (next.sound && !this.audio) this.audio = new DogAudio(this.proj);
    if (!next.sound && this.audio) { this.audio.close(); this.audio = null; }
    this.sim.assist = next.assist;
  }

  /** The fight is over: silent, and its keys and trigger no longer count. */
  close(): void {
    this.audio?.close();
    this.controls.endDog();
  }

  /** Session Setup.beforeStep: no cruise; while destroyed nothing steers or thrusts; the aim steers the nose. */
  beforeStep(ship: ShipState, input: Input): void {
    input.cruise = false;
    const motion = this.controls.takeMotion();
    if (!this.sim.player.alive) {
      input.mx = 0; input.my = 0; input.thrust = false; input.brake = false; input.roll = 0;
      input.strafeX = 0; input.strafeY = 0; input.boost = false;
      return;
    }
    if (this.steer) {
      const c = this.controls;
      if (c.stickX !== 0 || c.stickY !== 0) { motion.x += c.stickX * TOUCH_AIM; motion.y += c.stickY * TOUCH_AIM; }   // P12b: the stick or tilt moves the aim at a rate
      aimSteer(this.steer, motion, ship, DT, input);
    }
  }

  /** Session Setup.afterStep: one step of the fight, the trigger as held now. */
  afterStep(ship: ShipState, _input: Readonly<Input>, dt: number): void {
    this.sim.step(ship, this.controls.fire, dt);
  }

  /** The fight's part of a key or button action; `now` the page clock in seconds. True when the ship was put back
   *  (the caller then snaps the camera and redraws). 'restart' while alive needs a second press within
   *  DOG.restartWindow; once destroyed, one. */
  act(a: Action, ship: ShipState, now: number): boolean {
    if (a === 'target') { this.sim.cycleTarget(); return false; }
    if (a !== 'restart' || this.controls.paused) return false; // paused: the sim would only half restart
    if (this.sim.player.alive && !(now - this.bAt <= DOG.restartWindow)) { this.bAt = now; return false; }
    this.bAt = -Infinity;
    this.sim.restart(ship);
    ship.boostE = MODS.boostCap;
    if (this.steer) resetAimSteer(this.steer);
    this.controls.neutral();
    return true;
  }

  /** Paints the drawn moment (alpha of the way through the last step) for the camera as it is now, and puts it in
   *  `frame.dog` and `frame.overlay`. `ui`: the interface's canvas (begun by the caller), which takes the status block,
   *  the cluster and the hints and warnings; without, they are painted in the scene's cells. */
  frame(frame: Frame3, ship: Readonly<ShipState>, alpha: number, camPos: Vec3, camQ: Quat, cols: number, rows: number, ui?: CellCanvas): void {
    const v = this.view, sim = this.sim, proj = this.proj, canvas = this.canvas, dog = this.dog;
    const time = sim.drawTime(alpha);
    sim.view(v, ship, alpha, time);
    proj.set(camPos, camQ, cols, rows, Math.tan(FOV_Y / 2));
    canvas.begin(cols, rows);
    dog.meshes = fillSwarm(dog.swarm, dog.flash, v, proj, this.marks);
    paintDust(canvas, proj, v);
    this.fx.paint(canvas, proj, v);
    paintMarks(canvas, proj, v, this.marks);
    const block = this.hudBlock;
    paintHud(canvas, proj, v, this.hud, this.params.hud, !block, ui);
    if (v.player.alive) paintGrace(ui ?? canvas, this.sim.openedAt + DOG.graceFirst * DOG_TIER.grace[tierOf(this.tier)] - time);
    if (block) {
      const i = block.input;
      i.hull = v.player.hull; i.hullMax = MODS.hullMax; i.shield = v.player.shield; i.shieldMax = DOG.shield;
      fromShip(i, ship);
      const at = ui ?? canvas;   // the interface's own grid when the page has one (UI SIZE)
      if (this.hudOn && touch.on) {   // P12: the block at the top left under the score line, the radar small at the top right
        block.update();
        at.shift = Math.max(0, at.rows - block.rows - 2); block.paint(at);
        at.shift = Math.max(0, at.rows - heightOf(MINI)); at.xshift = -8; this.navBlock?.paint(at, true, 0, true);
        at.shift = 0; at.xshift = 0;
      } else if (this.hudOn) { block.paint(at); this.navBlock?.paint(at, true, block.cols); }
      this.extras?.paint(at, 'fight', touch.on && this.hudOn ? Math.max(0, at.rows - block.rows - 3) : block.rows, this.covered);
    }
    if (this.steer && v.player.alive) this.aimMark(ship);
    this.edge(time);
    this.gunLight();
    frame.dog = dog; frame.overlay = canvas;
  }

  /** After frame(): the sound of the drawn moment; `seconds` since the last frame. Silent while paused. */
  sound(seconds: number): void {
    this.audio?.update(this.view, this.view.burn, !this.controls.paused, seconds);
  }

  /** Pause and silence now, for when no more frames will come to do it: a hidden tab, blur, Esc, or a lost graphics
   *  context (the loop stops for good; without this the engine hum would hold its last level). */
  halt(): void {
    this.controls.pause();
    this.sound(0);
  }

  /** The figures line(s) for the readout. */
  readout(): string {
    const p = this.sim.player, a = this.sim.aim, q = this.params;
    return `dogfight seed ${q.seed}  foes ${q.foes}  steer ${q.steer}  cam ${q.cam}  lag ${q.lag ?? 'off'}  hud ${q.hud}  assist ${q.assist ? 'on' : 'off'}\n` +
      `hull ${p.hull.toFixed(0)}  shield ${p.shield.toFixed(0)}  kills ${p.kills}  shots ${p.shots}  hits ${p.hits}  ` +
      `bolts ${this.sim.bolts.count}  target ${a.target < 0 ? '-' : `${a.target} at ${a.range.toFixed(0)}`}  cells ${this.canvas.used}` +
      (p.alive ? '' : '  DESTROYED');
  }

  /** The whole readout in the fight: the fps line (`figures`, `gpu`) and the fight's lines. */
  infoText(figures: string, gpu: string, paused: boolean): string {
    return `${figures}   ${gpu}${paused ? '   PAUSED' : ''}   P hides this\n${this.readout()}`;
  }

  /** ○ where the aim points, at the convergence distance like the cross; hidden while on the nose. */
  private aimMark(ship: Readonly<ShipState>): void {
    const aim = aimDirection(this.steer!), v = this.view;
    if (angleS(aim, noseOf(tN, ship.q)) < AIM_MARK.hideWithin) return;
    const c = v.aim.converge;
    tV.x = v.shipPos.x + aim.x * c; tV.y = v.shipPos.y + aim.y * c; tV.z = v.shipPos.z + aim.z * c;
    if (this.proj.project(tV, tP)) this.canvas.put(tP.x, tP.y, AIM_MARK.glyph, Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, NEVER_HIDDEN | CRISP);
  }

  /** The edge flash toward the shooter; a new one starts at most DOG.edgeFlashHz times a second. */
  private edge(time: number): void {
    const p = this.view.player, hit = this.dog.hit;
    if (time < this.edgeAt || p.lastHitAt < this.seenHit) { this.edgeAt = -Infinity; this.seenHit = -Infinity; } // restart, time back
    if (p.lastHitAt > this.seenHit && p.hitFlash > 0) {
      this.seenHit = p.lastHitAt;
      if (time - this.edgeAt >= 1 / DOG.edgeFlashHz) {
        this.edgeAt = time; this.edgeShield = p.shieldHit;
        this.edgeFrom.x = p.hitFrom.x; this.edgeFrom.y = p.hitFrom.y; this.edgeFrom.z = p.hitFrom.z;
      }
    }
    const k = Math.exp(-EDGE.decay * Math.max(0, time - this.edgeAt));
    if (!(k > EDGE.off) || !p.alive) { hit.amount = 0; return; }
    hit.amount = k; hit.shield = this.edgeShield;
    const s = this.view.shipPos, f = this.edgeFrom;
    tV.x = s.x + f.x * 100; tV.y = s.y + f.y * 100; tV.z = s.z + f.z * 100;
    this.proj.toward(tV, tT);
    hit.x = tT.x; hit.y = tT.y;
  }

  /** Warm light at the middle of the cannons while firing (GUN.hold after the newest bolt), then fading over
   *  GUN.fade. */
  private gunLight(): void {
    const v = this.view, g = this.dog.gunLight;
    let best = -1, age = Infinity;
    for (let i = 0; i < v.boltCount; i++) if (v.boltMine[i] && v.boltAge[i] < age) { age = v.boltAge[i]; best = i; }
    g[3] = 0;
    if (best < 0 || !(age < GUN.hold + GUN.fade) || !v.player.alive) return;
    tN.x = GUN_AT[0]; tN.y = GUN_AT[1]; tN.z = GUN_AT[2];
    qRotate(tV, v.shipQ, tN); // turned with the drawn ship
    g[0] = tV.x; g[1] = tV.y; g[2] = tV.z;
    g[3] = age < GUN.hold ? 1 : 1 - (age - GUN.hold) / GUN.fade;
  }
}

/** Up and back of the chase camera for ?cam=. */
function camOffsetOf(p: DogParams): Vec3 {
  return p.cam === 'far' ? v3(0, DOG.camFarUp, DOG.camFarBack) : v3(0, DOG.camUp, DOG.camBack);
}

/** The dogfight for this page's address, or null outside ?scene=dogfight. */
export function makeDogFlight(params: URLSearchParams, planet: Planet, controls: Controls, dir: Vec3): DogFlight | null {
  const p = parseDog(params);
  return p ? new DogFlight(planet, p, controls, dir) : null;
}
