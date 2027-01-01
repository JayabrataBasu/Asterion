/** The travel autopilot (P14a): pick a body, a site or the station (T, the system map, a contract's destination) and press
 *  I (phone: the GO button) and the ship turns to it, cruises, slows and stops a safe distance short, then hands the
 *  controls back. The path bends round every body (ringed ones wider), the moon and the star; near a station it never
 *  cruises and keeps to the dock's safe speed. Any control (stick, key, button, a mouse move) or a fight (a hostile close,
 *  a hit taken) disengages it with a notice. The rules are pure (no browser); game.ts feeds it each flight step.
 *  Allocates nothing per step (the status line is rebuilt about twice a second). */
import { MOUSE_TAKE, aimAt } from './approach';
import type { Input } from './flight';
import { type Vec3, v3 } from './math';
import { SHIP } from './shipMods';
import { keepOut } from './sites';
import type { Body } from './system';

export type TravelState = 'off' | 'turn' | 'cruise' | 'fly' | 'slow' | 'hold' | 'arrived' | 'cancelled';

/** The path keeps this many times a body's keep-out (its ring's edge, its moon's orbit, else its radius) and a margin from
 *  it, and this far from the star. */
export const CLEAR_K = 2.2, CLEAR_MARGIN = 3_000, STAR_CLEAR = 60_000;
export const clearOf = (b: Body): number => keepOut(b) * CLEAR_K + CLEAR_MARGIN;
/** A station within this range (of its centre) caps the speed and stops the cruise; it is steered round (a wide berth) unless it is the goal. */
export const STATION_ZONE = 8_000, STATION_SPEED = 140, STATION_CLEAR = STATION_ZONE + 1_000;
/** The stop distance of a station target: the approach assist (approach.ts ASSIST_RANGE) takes over from here. */
export const STATION_STOP = 5_200;
/** Done: this slow, and this near the stopping point. */
const ARRIVE_SPEED = 30, ARRIVE_SLACK = 400;
/** Cruise is started (and kept) only this well aimed; a turn sharper than TURN_OUT ends it. */
const AIM_ON = 0.985, AIM_KEEP = 0.9, ALIGNED = 0.9;
/** Seconds between two switches of cruise. */
const SWITCH_S = 0.6;

/** What the autopilot needs of the world each step (held by the page, written in place, nothing made per step). */
export interface TravelWorld {
  /** Every body's centre seen from the active body (the ship's coordinates) and the distance the path keeps from each (clearOf). */
  rel: readonly Readonly<Vec3>[]; clear: readonly number[];
  /** The star's centre. */
  sun: Vec3;
  /** The station's centre and whether it is shown (a station in this system). */
  station: Readonly<Vec3>; stationShown: boolean;
  /** The target's centre (ship coordinates), the distance from it to stop at, the body it is (else -1; the path does not avoid it)
   *  and whether it is the station. */
  to: Vec3; stop: number; body: number; isStation: boolean;
}
export const newTravelWorld = (n: number): TravelWorld => ({
  rel: Array.from({ length: n }, () => v3()), clear: new Array<number>(n).fill(0),
  sun: v3(), station: v3(), stationShown: false, to: v3(), stop: 0, body: -1, isStation: false,
});

export interface TravelShip { pos: Readonly<Vec3>; vel: Readonly<Vec3>; q: Readonly<{ x: number; y: number; z: number; w: number }>; cruising: boolean }

const aim = v3();
const aim0 = (x: number, y: number, z: number): Vec3 => { aim.x = x; aim.y = y; aim.z = z; return aim; };
const stopped = (i: Input): void => { i.thrust = false; i.brake = false; i.boost = false; i.roll = 0; i.strafeX = 0; i.strafeY = 0; i.cruise = false; };

/** The nearest approach of the segment from the origin along `dir` (unit, length `len`) to a sphere at `c`: writes the
 *  distance along to `out.t` and the miss distance to `out.miss`. */
const hit = { t: 0, miss: 0 };
function passes(cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, len: number): void {
  const t = cx * dx + cy * dy + cz * dz, u = Math.max(0, Math.min(len, t));
  const ex = cx - dx * u, ey = cy - dy * u, ez = cz - dz * u;
  hit.t = t; hit.miss = Math.hypot(ex, ey, ez);
}

export class Travel {
  state: TravelState = 'off';
  /** Metres to go to the stopping point, seconds to it (0: not known yet) and the words for the warnings. */
  dist = 0; eta = 0; line = ''; note = '';
  /** The target's index in the page's targets, and its name, while engaged. */
  target = -1; name = '';
  /** The phone's automatic throttle would fly the ship on at once: on arrival the autopilot holds it still until a control is used. */
  keep = false;
  private cool = 0; private since = 0; private tick = 0;

  get on(): boolean { return this.state !== 'off' && this.state !== 'arrived' && this.state !== 'cancelled'; }


  /** Starts for target `i` named `name`. */
  engage(i: number, name: string, keep = false): void {
    this.keep = keep; this.target = i; this.name = name; this.state = 'turn'; this.cool = 0; this.since = 0; this.tick = 0; this.note = ''; this.line = `TRAVEL: ${name}`;
  }
  /** Ends it with a notice (the page shows `note` for a few seconds; cancelled, or arrived). */
  cancel(why: string): void {
    if (!this.on) return;
    this.state = 'cancelled'; this.note = `AUTOPILOT OFF: ${why}`; this.line = '';
  }
  reset(): void { this.state = 'off'; this.note = ''; this.line = ''; this.target = -1; }

  /** Whether the input holds a control the pilot used (read before the autopilot writes). `stick`: the touch stick is off
   *  centre; `motion`: mouse travel; `keepThrust`: a held thrust does not count (the phone's automatic throttle). */
  static manual(i: Readonly<Input>, motionX: number, motionY: number, stick: boolean, keepThrust: boolean): boolean {
    return (!keepThrust && i.thrust) || i.brake || i.boost || i.cruise || i.roll !== 0 || i.strafeX !== 0 || i.strafeY !== 0 || stick ||
      Math.abs(motionX) + Math.abs(motionY) > MOUSE_TAKE;
  }

  /** One flight step of `dt` seconds. `manual`: a control was used; `threat`: a hostile is close or the ship was hit. `input`
   *  is written when the autopilot flies; returns whether it did. */
  step(w: TravelWorld, ship: TravelShip, input: Input, dt: number, manual: boolean, threat: string): boolean {
    if (!this.on) return false;
    if (manual) {
      if (this.state === 'hold') { this.state = 'arrived'; this.line = ''; return false; }
      this.cancel('YOU HAVE THE CONTROLS'); return false;
    }
    if (threat) { this.cancel(threat); return false; }
    const px = ship.pos.x, py = ship.pos.y, pz = ship.pos.z, v = ship.vel;
    const speed = Math.hypot(v.x, v.y, v.z);
    const dx = w.to.x - px, dy = w.to.y - py, dz = w.to.z - pz, d = Math.hypot(dx, dy, dz) || 1;
    const remain = Math.max(0, d - w.stop);
    this.cool -= dt; this.since += dt;
    this.dist = remain;
    // arrived: at the stopping point and almost still
    if (this.state === 'hold') { aimAt(input, ship.q, aim0(dx, dy, dz)); stopped(input); if (speed > 8) input.brake = true; return true; }
    if (remain < ARRIVE_SLACK && speed < ARRIVE_SPEED) {
      this.note = w.isStation ? `ARRIVED AT ${this.name}: HOLD X TO AUTO-APPROACH, E TO DOCK` : `ARRIVED AT ${this.name}`;
      if (this.keep) { this.state = 'hold'; this.line = `HOLDING AT ${this.name}: ANY CONTROL TAKES OVER`; input.mx = 0; input.my = 0; stopped(input); return true; }
      this.state = 'arrived'; this.line = '';
      return false;
    }
    // the way: straight, or round the first thing in the path
    let ax = dx, ay = dy, az = dz;
    const len = Math.max(1, remain), ux = dx / d, uy = dy / d, uz = dz / d;
    let nearest = Infinity;
    const avoid = (cx: number, cy: number, cz: number, clear: number): void => {
      passes(cx - px, cy - py, cz - pz, ux, uy, uz, len);
      if (hit.t < -clear * 0.2 || hit.t > len + clear || hit.miss >= clear || hit.t >= nearest) return;
      nearest = hit.t;
      // the side: away from the centre, from where the line passes it; straight up when it goes through the middle
      const qx = cx - px - ux * hit.t, qy = cy - py - uy * hit.t, qz = cz - pz - uz * hit.t;
      let sx = -qx, sy = -qy, sz = -qz, sl = Math.hypot(sx, sy, sz);
      if (sl < 1) { sx = -uz; sy = 0; sz = ux; sl = Math.hypot(sx, sz) || 1; if (sl < 1e-6) { sx = 1; sy = 0; sz = 0; sl = 1; } }
      const k = clear * 1.25 / sl;
      ax = cx - px + sx * k; ay = cy - py + sy * k; az = cz - pz + sz * k;
    };
    for (let i = 0; i < w.rel.length; i++) {
      if (i === w.body) continue;
      avoid(w.rel[i].x, w.rel[i].y, w.rel[i].z, w.clear[i]);
    }
    avoid(w.sun.x, w.sun.y, w.sun.z, STAR_CLEAR);
    if (w.stationShown && !w.isStation) avoid(w.station.x, w.station.y, w.station.z, STATION_CLEAR);
    aim.x = ax; aim.y = ay; aim.z = az;
    const cos = aimAt(input, ship.q, aim);
    // speed limits near a station that is not the goal: the dock's safe speed, no cruise
    let near = false;
    if (w.stationShown) {
      const sx = w.station.x - px, sy = w.station.y - py, sz = w.station.z - pz, sd = Math.hypot(sx, sy, sz);
      near = sd < STATION_ZONE && (w.isStation || sd < STATION_ZONE * 0.5);
    }
    input.thrust = false; input.brake = false; input.boost = false; input.roll = 0; input.strafeX = 0; input.strafeY = 0; input.cruise = false;
    // the last leg takes this long to slow at the ship's brake; cruise ends with that much left (and a little more)
    const slowDist = speed / SHIP.brake * 1.6 + speed * 0.25 + 500;
    // a station that is the goal: the cruise ends before its zone, not in it
    const room = w.isStation && w.stationShown ? d - STATION_ZONE - 800 : remain;
    const wantCruise = !near && room > slowDist + 4_000 && cos > (ship.cruising ? AIM_KEEP : AIM_ON);
    if (ship.cruising) {
      if (!wantCruise && this.cool <= 0) { input.cruise = true; this.cool = SWITCH_S; }
      this.state = 'cruise';
    } else if (wantCruise && this.cool <= 0) {
      input.cruise = true; this.cool = SWITCH_S; this.state = 'cruise';
    } else {
      // under power: the speed wanted eases to a crawl at the stopping point; it is the station's safe one near one
      const top = near ? STATION_SPEED : w.isStation && w.stationShown ? STATION_SPEED + Math.max(0, d - STATION_ZONE) * 0.25 : 1e9;
      const want = Math.max(35, Math.min(top, 35 + remain * SHIP.brake * 0.45));
      if (cos < ALIGNED) { this.state = 'turn'; if (speed > Math.min(want, 150)) input.brake = true; }
      else {
        this.state = remain < slowDist + 2_000 ? 'slow' : 'fly';
        if (speed < want) { input.thrust = true; input.boost = !near && room > 20_000 && speed < want * 0.95; }
        else if (speed > want * 1.08) input.brake = true;
      }
      if (remain < ARRIVE_SLACK && speed > 8) { input.thrust = false; input.brake = true; }
    }
    this.tick -= dt;
    if (this.tick <= 0) { this.tick = 0.5; this.status(speed, remain); }
    return true;
  }

  /** The words for the warnings: distance and time to go, rebuilt only when they change at a glance (about twice a second). */
  private status(speed: number, remain: number): void {
    const cruising = this.state === 'cruise';
    const per = cruising ? Math.max(speed, 2_000) : Math.max(speed, 150);
    this.eta = remain / per + (cruising ? 3 : 0);
    const s = Math.round(this.eta), km = remain / 1000;
    this.line = `TRAVEL > ${this.name}  ${km >= 100 ? km.toFixed(0) : km.toFixed(1)} KM  ETA ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}${this.state === 'turn' ? '  TURNING' : ''}`;
  }
}
