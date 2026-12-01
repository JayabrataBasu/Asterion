/** The joined game without a browser: which destination is flown, the flight, the camera, and the dogfight when one
 *  is on. Jumps, starts, restarts and options all go through here; gamePage.ts binds it to the page. */
import { WREN } from '../../src/sim/ships';
import { ChaseCamera, swayCamera } from './camera';
import type { Action, Controls } from './controls';
import { parseSwish, type DogParams } from './dogConfig';
import { CellCanvas } from './dogCells';
import { DogFlight } from './dogFlying';
import { easeFlare, newFlare, newSwish, resetSwish, stepSwish } from './flare';
import { type DestId, type Destination, type StartId, DESTS, makeDestination, parseStartId, placeShip } from './gameDest';
import { makeGround } from './gameGround';
import type { GameRenderer } from './gameRenderer';
import { qIdentity, v3 } from './math';
import type { Frame3 } from './render';
import { FlightSession } from './session';
import { type SceneStatus, sceneStatus } from './status';
import { type Layout, paintPanel } from './uiPanel';

/** The actions that jump. */
const JUMPS: Partial<Record<Action, DestId>> = { toHome: 'home', toRinged: 'ringed', toGas: 'gas' };

export class Game {
  dest!: Destination;
  start!: StartId;
  session!: FlightSession;
  readonly camera = new ChaseCamera();
  dog: DogFlight | null = null;
  /** True while a jump covers the picture: the flight stands still. */
  holding = false;
  /** A menu panel to paint over the picture (gameScreens.ts), laid out for the renderer's grid; null without. */
  panel: Layout | null = null;
  /** True behind the title screen: the flight stands and the view sways round the ship. */
  title = false;
  frame!: Frame3;
  private swayed = 0;
  private readonly viewPos = v3();
  private readonly viewQ = qIdentity();
  /** The panel's cells in free flight; in a fight it goes over the instruments' (dogFlying.ts). */
  private readonly cells = new CellCanvas();
  private readonly flare = newFlare();
  private readonly swish = newSwish();
  private ship!: NonNullable<Frame3['ship']>;
  private drawnTime = 0;

  constructor(private readonly renderer: GameRenderer, private readonly controls: Controls, private options: DogParams,
    dest: DestId, start?: string | null, private readonly params = new URLSearchParams(), ready?: Destination) {
    controls.gameKeys = true;
    this.arrive(dest, parseStartId(dest, start), ready?.id === dest ? ready : undefined);
  }

  /** Goes to a destination's start (its first, unless one of its own is named). A running fight ends. The same
   *  destination keeps its world, and the flight moves within it. */
  jump(dest: DestId, start?: string | null): void {
    const to = parseStartId(dest, start);
    this.endFight();
    if (dest !== this.dest.id) { this.arrive(dest, to); return; }
    this.start = to;
    this.restartFlight();
  }

  /** The destination's next start place. */
  nextStart(): StartId {
    const starts = DESTS[this.dest.id].starts;
    return starts[(starts.indexOf(this.start) + 1) % starts.length];
  }

  /** Starts a dogfight where the ship is. */
  startFight(): void {
    if (this.dog) return;
    const { world } = this.dest, ship = this.session.ship;
    world.moon?.hold();
    this.controls.neutral();
    this.dog = new DogFlight(world.planet, this.options, this.controls, this.dest.focus, makeGround(world));
    this.dog.engage(ship);
    this.session.moved();
    this.camera.configure(this.dog.camOffset, this.dog.camLag);
    this.snap();
  }

  /** Back to free flight from where the ship is: no enemies, no instruments, silent. */
  endFight(): void {
    const dog = this.dog;
    if (!dog) return;
    dog.close();
    this.dog = null;
    this.dest.world.moon?.release();
    this.controls.neutral();
    this.camera.configure();
    this.frame.dog = undefined; this.frame.overlay = undefined;
    this.frame.ship = this.ship;
    this.snap();
  }

  toggleFight(): void { if (this.dog) this.endFight(); else this.startFight(); }

  /** Takes new options: remembered for the next fight, and put into a running one as far as that goes. */
  setOptions(options: DogParams): void {
    this.options = options;
    if (!this.dog) return;
    this.dog.setParams(options);
    this.camera.configure(this.dog.camOffset, this.dog.camLag);
    this.snap(); // seen at once, paused too
  }

  /** A key or button. `now`: the page's clock in seconds. Jumps are not made here: the page covers them first
   *  (jumpFor). */
  act(a: Action, now: number): void {
    const ship = this.session.ship;
    switch (a) {
      case 'level': ship.level = !ship.level; break;
      case 'restart':
        if (!this.dog) this.restartFlight();
        else if (this.dog.act(a, ship, now)) { this.session.moved(); this.snap(); }
        break;
      case 'mode0': this.frame.stab = 0; break;
      case 'mode1': this.frame.stab = 1; break;
      case 'mode2': this.frame.stab = 2; break;
      case 'target': this.dog?.act(a, ship, now); break;
      case 'mute': this.dog?.audio?.mute(); break;
      case 'fight': this.toggleFight(); break;
      // the page's own: the readout, and the jumps (jumpFor)
      case 'readout': case 'place': case 'toHome': case 'toRinged': case 'toGas': break;
      default: a satisfies never;
    }
  }

  /** Where a key jumps to; null for any other key. */
  jumpFor(a: Action): { dest: DestId; start?: StartId } | null {
    if (a === 'place') return { dest: this.dest.id, start: this.nextStart() };
    const dest = JUMPS[a];
    return dest ? { dest } : null;
  }

  /** One frame, `seconds` after the last, for a picture of the renderer's size. */
  tick(seconds: number): void {
    const { session, camera, frame, renderer, dog } = this;
    const { planet, moon, ring } = this.dest.world;
    if (!this.holding && !this.title) session.advance(seconds, this.controls);
    const passed = session.time - this.drawnTime;
    camera.update(session.pos, session.q, planet, passed, moon?.body, ring);
    easeFlare(this.flare, session.ship.burn, passed);
    stepSwish(this.swish, session.q, passed);
    this.drawnTime = frame.time = session.time;
    if (this.title) {
      this.swayed += seconds;
      swayCamera(this.viewPos, this.viewQ, camera.pos, camera.q, session.pos, this.swayed);
      frame.camPos = this.viewPos; frame.camQ = this.viewQ;
    } else {
      this.swayed = 0;
      frame.camPos = camera.pos; frame.camQ = camera.q;
    }
    if (dog) {
      // after the camera: the cells are painted for this frame's grid and view
      dog.frame(frame, session.ship, session.alpha, camera.pos, camera.q, renderer.cols, renderer.rows);
      frame.ship = dog.alive ? this.ship : null;
      dog.sound(this.holding ? 0 : seconds);
    } else frame.overlay = undefined;
    if (this.panel) {
      if (!dog) { this.cells.begin(renderer.cols, renderer.rows); frame.overlay = this.cells; }
      paintPanel(frame.overlay!, this.panel);
    }
    renderer.render(frame);
  }

  /** Pause and silence now, for when no more frames will come to do it. */
  halt(): void { if (this.dog) this.dog.halt(); else this.controls.pause(); }

  /** The destination's readout line and warning. */
  status(): SceneStatus { return sceneStatus(this.dest.world, this.session.ship, this.session.time); }

  /** The flight is back at the start place, the boost full. */
  private restartFlight(): void {
    this.session.restart(this.controls);
    this.session.ship.boostE = WREN.boostCap;
    this.snap();
  }

  private arrive(id: DestId, start: StartId, ready?: Destination): void {
    const dest = this.dest = ready ?? makeDestination(id);
    const { planet, moon, ring } = dest.world;
    this.start = start;
    const renderer = this.renderer;
    renderer.rockDir = dest.focus;
    renderer.setWorld(dest.world);
    this.controls.neutral();
    const level = this.session?.ship.level ?? true;
    this.session = new FlightSession(planet, dest.focus, {
      near: { moon, ring },
      start: ship => placeShip(this.dest, ship, this.start),
      beforeStep: (ship, input) => this.dog?.beforeStep(ship, input),
      afterStep: (ship, input, dt) => this.dog?.afterStep(ship, input, dt),
    });
    this.session.ship.level = level;
    this.ship = {
      pos: this.session.pos, q: this.session.q, flare: this.flare,
      swish: parseSwish(this.params) ? this.swish : undefined,
    };
    this.frame = {
      camPos: this.camera.pos, camQ: this.camera.q, ship: this.ship, planet, time: this.session.time,
      stab: this.frame?.stab ?? stabOf(this.params),
    };
    this.snap();
  }

  /** The picture starts again where the ship now is. */
  private snap(): void {
    const { planet, moon, ring } = this.dest.world, s = this.session;
    this.camera.snap(s.pos, s.q, planet, moon?.body, ring);
    resetSwish(this.swish);
    this.drawnTime = s.time;
    this.renderer.resetHistory();
  }
}

function stabOf(params: URLSearchParams): 0 | 1 | 2 {
  const v = params.get('stab');
  return v === '0' ? 0 : v === '1' ? 1 : 2;
}

/** The cover over a jump: it stands for `lead` ms before the jump is made (so that its message is on screen while
 *  the new place is built), and lifts once the picture is whole, or after `most` ms. */
export class Cover<T> {
  static readonly lead = 150;
  static readonly least = 250;
  static readonly most = 8000;
  private pending: T | null = null;
  private since = 0;
  up = false;

  show(to: T, now: number): void { this.pending = to; this.since = now; this.up = true; }

  /** Up with no jump to make: while the first picture is built. */
  raise(now: number): void { this.pending = null; this.since = now; this.up = true; }

  /** Each frame: the jump to make now, if one is due. */
  take(now: number): T | null {
    if (this.pending === null || now - this.since < Cover.lead) return null;
    const to = this.pending;
    this.pending = null; this.since = now;
    return to;
  }

  /** After the frame is drawn: true the one time the cover lifts. `settled`: the renderer's. */
  lift(now: number, settled: boolean): boolean {
    if (!this.up || this.pending !== null) return false;
    const stood = now - this.since;
    if (!(settled && stood >= Cover.least) && stood < Cover.most) return false;
    this.up = false;
    return true;
  }
}
