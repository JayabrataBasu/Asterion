/** One flight among the bodies of a system. The nearest body is the active one: its planet sits at the origin and its
 *  world is what there is to fly among. When another becomes the nearest, everything the flight holds is moved into
 *  that body's coordinates between two steps: the same place in the system, the same velocity, turn and time. */
import type { Controls } from './controls';
import type { Input, ShipState, Surroundings } from './flight';
import { placeShip, type StartId } from './gameDest';
import { type Vec3, sub, v3 } from './math';
import { FlightSession } from './session';
import type { Body, BodyId, LocalSystem } from './system';
import type { World } from './world';

/** Another body becomes active once it is this much nearer than the active one, from centre to centre: so a ship
 *  must go this far back across the halfway surface before it changes again. */
export const HYSTERESIS = 8000;

/** The active body for a ship at `pos`, given in the coordinates of `bodies[active]`: the nearest of those nearer
 *  than the active one by HYSTERESIS, else the active one. Allocates nothing. */
export function nearestBody(bodies: readonly Body[], active: number, pos: Readonly<Vec3>): number {
  const from = bodies[active].pos;
  let best = active, bar = Math.hypot(pos.x, pos.y, pos.z) - HYSTERESIS;
  for (let i = 0; i < bodies.length; i++) {
    if (i === active) continue;
    const p = bodies[i].pos;
    const d = Math.hypot(pos.x - (p.x - from.x), pos.y - (p.y - from.y), pos.z - (p.z - from.z));
    if (d < bar) { best = i; bar = d; }
  }
  return best;
}

export interface BodyChange {
  /** Indices into the system's bodies. */
  readonly from: number; readonly to: number;
  /** What is added to a position in the old body's coordinates to have it in the new one's. */
  readonly shift: Readonly<Vec3>;
}

export interface FlightHooks {
  /** As in a session's Setup. */
  beforeStep?(ship: ShipState, input: Input): void;
  afterStep?(ship: ShipState, input: Readonly<Input>, dt: number): void;
  /** The active body is about to change: nothing has moved yet (a fight ends here). */
  onSwitch?(change: BodyChange): void;
  /** The chase camera, moved along with the ship at a change. */
  camera?: { shift(by: Readonly<Vec3>): void };
}

export class SystemFlight {
  /** Advance, restart and read the flight through this; its planet is the active body's. */
  readonly session: FlightSession;
  /** The start a restart goes to: the one asked for, and after a change the new body's first. */
  start: StartId;
  /** Changes of the active body so far, and the offset of the last one (BodyChange.shift): whatever keeps positions
   *  between frames moves them by it. */
  switches = 0;
  readonly shift = v3();
  /** Every body's centre seen from the active body, in the system's order. The same vectors for the whole flight,
   *  rewritten at a change. */
  readonly rel: readonly Vec3[];
  private index: number;

  /** `start`: a start of `body`; absent: its first. */
  constructor(readonly system: LocalSystem, body: BodyId | number, start?: StartId, private readonly hooks: FlightHooks = {}) {
    this.index = typeof body === 'number' ? body : system.index(body);
    this.start = start ?? this.body.starts[0];
    this.rel = system.bodies.map(() => v3());
    this.look();
    const { world, focus } = system.destination(this.index);
    this.session = new FlightSession(world.planet, focus, {
      near: surroundings(world),
      start: ship => placeShip(system.destination(this.index), ship, this.start),
      beforeStep: (ship, input) => this.hooks.beforeStep?.(ship, input),
      afterStep: (ship, input, dt) => this.hooks.afterStep?.(ship, input, dt),
      between: ship => this.follow(ship),
    });
  }

  /** The active body's index, itself, its world and its place in the system. */
  get active(): number { return this.index; }
  get body(): Body { return this.system.bodies[this.index]; }
  get world(): World { return this.system.world(this.index); }
  get origin(): Readonly<Vec3> { return this.body.pos; }

  /** A jump to a start of body `i` (absent: its first): a new ship there, not a flight there. It is not counted as a
   *  change; the level-horizon setting stays, and `rel` and `session` are the same objects. Builds the body's land,
   *  if that is still to do. */
  jump(i: number, start: StartId | undefined, controls: Controls): void {
    const { world } = this.system.destination(i);
    this.index = i;
    this.start = start ?? this.body.starts[0];
    this.look();
    this.session.rebase(world.planet, surroundings(world), NOWHERE);
    this.session.restart(controls);
  }

  private look(): void {
    for (let i = 0; i < this.rel.length; i++) sub(this.rel[i], this.system.bodies[i].pos, this.origin);
  }

  private follow(ship: ShipState): void {
    const to = nearestBody(this.system.bodies, this.index, ship.pos);
    if (to === this.index) return;
    const from = this.index, shift = sub(v3(), this.origin, this.system.bodies[to].pos);
    this.hooks.onSwitch?.({ from, to, shift });
    this.index = to;
    this.start = this.body.starts[0];
    this.switches++;
    Object.assign(this.shift, shift);
    this.look();
    const world = this.world;
    this.session.rebase(world.planet, surroundings(world), shift);
    this.hooks.camera?.shift(shift);
  }
}

const NOWHERE = v3();
function surroundings(world: World): Surroundings { return { moon: world.moon, ring: world.ring }; }
