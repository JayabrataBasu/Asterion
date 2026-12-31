/** P12: tilt steering. The phone's tilt from a neutral it was calibrated at is the reticle's deflection, as the mouse's
 *  position is, and goes through the same controls (controls.ts `touchStick`). Gravity-based (the beta and gamma of
 *  deviceorientation, never alpha: no compass, no drift), so it is the same in either landscape. Pure maths first; the
 *  sensor wrapper at the end is the only part that touches the browser. */

/** The tilt that is a full deflection, in degrees, at sensitivity 1; and the dead zone round the neutral. */
export const FULL_DEG = 22, DEAD_DEG = 1.5;
/** The smoothing's time constant, seconds (a low-pass: a hand's tremor goes, a turn of the wrist stays). */
export const SMOOTH_S = 0.07;

const RAD = Math.PI / 180;
const wrap = (a: number): number => (a > 180 ? a - 360 : a < -180 ? a + 360 : a);

/** The world's up as the screen sees it: x to the screen's right, y up the screen, z out of it. `beta`, `gamma` as
 *  deviceorientation gives them (degrees); `angle`: screen.orientation.angle (0, 90, 180, 270). */
export function upInScreen(beta: number, gamma: number, angle: number, out = { x: 0, y: 0, z: 0 }): { x: number; y: number; z: number } {
  const b = beta * RAD, g = gamma * RAD, a = angle * RAD;
  // the device frame (W3C: Rz(alpha) Rx(beta) Ry(gamma)): the up vector does not depend on alpha
  const ux = -Math.sin(g) * Math.cos(b), uy = Math.sin(b), uz = Math.cos(g) * Math.cos(b);
  const c = Math.cos(a), s = Math.sin(a);
  out.x = ux * c - uy * s; out.y = ux * s + uy * c; out.z = uz;
  return out;
}

/** Degrees: `pitch` is the top edge going away (nose up, positive), `roll` the right edge going down (turn right, positive). */
export function tiltOf(beta: number, gamma: number, angle: number, out = { pitch: 0, roll: 0 }): { pitch: number; roll: number } {
  const u = upInScreen(beta, gamma, angle, scratch);
  out.pitch = Math.atan2(u.z, u.y) / RAD;
  out.roll = Math.asin(Math.max(-1, Math.min(1, -u.x))) / RAD;
  return out;
}
const scratch = { x: 0, y: 0, z: 0 };

export class Tilt {
  /** A usable reading has come. */
  live = false;
  private rawP = 0; private rawR = 0; private p = 0; private r = 0;
  private p0 = 0; private r0 = 0;
  private pending = true;
  private readonly tmp = { pitch: 0, roll: 0 };

  /** One sensor reading. Null or NaN (desktop browsers send them) is ignored. */
  feed(beta: number | null, gamma: number | null, angle: number): boolean {
    if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return false;
    const t = tiltOf(beta, gamma, angle, this.tmp);
    this.rawP = t.pitch; this.rawR = t.roll; this.live = true;
    return true;
  }

  /** The next reading is the neutral (on enabling, on each flight start, and the recentre button). */
  recenter(): void { this.pending = true; }

  /** The deflection for a frame of `dt` seconds, written to `out`: x right, y up, inside the unit circle. */
  step(dt: number, sens: number, invertY: boolean, out: { x: number; y: number }): void {
    if (!this.live) { out.x = 0; out.y = 0; return; }
    if (this.pending) { this.p = this.p0 = this.rawP; this.r = this.r0 = this.rawR; this.pending = false; }
    const k = dt > 0 ? 1 - Math.exp(-dt / SMOOTH_S) : 1;
    this.p += wrap(this.rawP - this.p) * k; this.r += wrap(this.rawR - this.r) * k;
    const full = FULL_DEG / Math.max(0.1, sens);
    let x = dead(wrap(this.r - this.r0)) / full, y = dead(wrap(this.p - this.p0)) / full;
    if (invertY) y = -y;
    const over = Math.max(1, Math.hypot(x, y));
    out.x = x / over; out.y = y / over;
  }
}
/** A reading with the dead zone taken out: nothing within DEAD_DEG of the neutral, and the rest continuous from there. */
export function dead(deg: number): number {
  const m = Math.abs(deg);
  return m <= DEAD_DEG ? 0 : Math.sign(deg) * (m - DEAD_DEG);
}

/** An Apple touch device (iPhone, iPad, also an iPad that says Macintosh): the only place the sensor waits for a tap. */
export function appleTouch(ua: string, platform: string, points: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Mac/.test(platform) && points > 1);
}
export type SensorState = 'idle' | 'asking' | 'live' | 'denied' | 'none';
interface Permissioned { requestPermission?: () => Promise<string> }

/** The browser's sensor: `needsPermission` on iOS (the request must come from a tap), none needed elsewhere. Never
 *  throws: no sensor, a refusal and a desktop browser are all states, and the stick is what is left. */
export class Sensor {
  state: SensorState = 'idle';
  /** A reading has come at some time: the prompt is never shown after that. */
  everLive = false;
  readonly tilt = new Tilt();
  private bound = false; private since = 0;
  private readonly on = (e: Event): void => {
    const o = e as DeviceOrientationEvent;
    const a = typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : (typeof window !== 'undefined' && typeof window.orientation === 'number' ? window.orientation : 0);
    if (this.tilt.feed(o.beta, o.gamma, a) && this.state !== 'live') { this.state = 'live'; this.everLive = true; this.tilt.recenter(); }
  };

  get needsPermission(): boolean {
    const D = (globalThis as unknown as { DeviceOrientationEvent?: Permissioned }).DeviceOrientationEvent;
    if (!D || typeof D.requestPermission !== 'function') return false;
    // Chromium has the function too, and sends readings without a tap: only Apple's browsers wait for one
    return typeof navigator !== 'undefined' && appleTouch(navigator.userAgent, navigator.platform || '', navigator.maxTouchPoints | 0);
  }
  get supported(): boolean { return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window; }

  /** Listens (where no permission is needed, at load; where it is, after a tap's `ask`). */
  start(now: number): void {
    if (this.bound || !this.supported) { if (!this.supported) this.state = 'none'; return; }
    this.bound = true; this.since = now;
    window.addEventListener('deviceorientation', this.on);
  }

  /** From a tap (iOS needs that). Resolves true when readings may come. */
  async ask(now: number): Promise<boolean> {
    if (!this.supported) { this.state = 'none'; return false; }
    if (this.needsPermission) {
      this.state = 'asking';
      try {
        const D = (globalThis as unknown as { DeviceOrientationEvent: Permissioned }).DeviceOrientationEvent;
        const r = await D.requestPermission!();
        if (r !== 'granted') { this.state = 'denied'; return false; }
      } catch { this.state = 'denied'; return false; }
    }
    this.start(now);
    this.state = this.tilt.live ? 'live' : 'idle'; this.since = now;
    return true;
  }

  /** Called each frame: no reading within `waitMs` of listening means there is no sensor (a desktop, or an emulation without one). */
  settle(now: number, waitMs = 1500): void {
    if (this.bound && this.state === 'idle' && now - this.since > waitMs) this.state = 'none';
  }
  get usable(): boolean { return this.state === 'live'; }
}
