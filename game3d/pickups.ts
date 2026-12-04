/** Pickups (blueprint A10, M5 E7): scrap, repair and ammunition that drift in Voyage flight, are pulled by the scrap magnet and
 *  taken by flying through them. They are only the way rewards the sites already pay are delivered (belt chips, derelict
 *  pieces, cargo caches, surface wrecks) plus small capped drops from the kills of a fight: the sites' own caps and records
 *  are untouched, so a pickup is never extra. Whatever is not taken (the lifetime ends, the ship leaves, a jump, a save, a
 *  dock) is credited as it stands: nothing is lost and nothing is paid twice. Nothing about a live pickup is saved.
 *
 *  2D (src/sim/sim.ts spawnScrap/updateScrap): a lifetime of 25 s, drag exp(-1.5 dt), pulled within the tractor radius with a
 *  speed that grows toward the ship, taken at a short distance; kind 0 scrap, 1 repair, 2 ammunition (missiles, M6).
 *  Pure: no DOM, no graphics; fixed pools, nothing allocated in a step. */
import { segment } from './hazards';
import { type Vec3, v3 } from './math';

export const enum PickKind { Scrap = 0, Repair = 1, Ammo = 2, Ore = 3 }
/** Pool size, lifetime (2D), the magnet's base reach and the distance a pickup is taken at, the range beyond which one is
 *  banked, the drag (2D) and the pull's strength near and far. */
export const MAX_PICKUPS = 64, PICK_LIFE = 25, MAGNET_BASE = 600, TAKE_RANGE = 110, LEAVE_RANGE = 30_000, DRAG = 1.5;
export const PULL_NEAR = 400, PULL_FAR = 1500;
/** Kill drops: scrap a kill leaves, the most a fight leaves, the chance of a repair (below 80% hull), its hull, and the most
 *  repairs a fight leaves. Ammunition drops wait for missiles (M6): none is spawned. */
export const KILL_SCRAP = 5, FIGHT_SCRAP_CAP = 30, KILL_REPAIR_CHANCE = 0.14, KILL_REPAIR = 3, FIGHT_REPAIR_CAP = 2;
/** A surface wreck's repair (hull) when its seed is under WRECK_REPAIR_BELOW; a derelict's is salvage.ts. */
export const WRECK_REPAIR = 2, WRECK_REPAIR_BELOW = 0.5;
/** Scrap in one cache or find is spread over pieces of at most this size. */
export const PIECE_MAX = 8;

/** Hull after a repair of `add`, never above `max`. */
export const mend = (hull: number, add: number, max: number): number => Math.min(max, hull + add);
/** The magnet's reach at a module multiplier. */
export const magnetRange = (mult: number): number => MAGNET_BASE * mult;

export class Pickups {
  readonly x = new Float32Array(MAX_PICKUPS); readonly y = new Float32Array(MAX_PICKUPS); readonly z = new Float32Array(MAX_PICKUPS);
  private readonly vx = new Float32Array(MAX_PICKUPS); private readonly vy = new Float32Array(MAX_PICKUPS); private readonly vz = new Float32Array(MAX_PICKUPS);
  readonly life = new Float32Array(MAX_PICKUPS); readonly val = new Float32Array(MAX_PICKUPS); readonly kind = new Uint8Array(MAX_PICKUPS);
  /** Live pickups. */
  count = 0;
  /** Taken by flying through since the last `flush`, and credited without being taken (expired, left behind, pool full, banked). */
  scrap = 0; heal = 0; ammo = 0; ore = 0; bankScrap = 0; bankHeal = 0; bankAmmo = 0; bankOre = 0;
  private cur = 0; private seed = 0x9e3779b1;
  private readonly prev = v3(); private havePrev = false; private readonly near = v3();

  private rnd(): number { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0 || 1; return (this.seed >>> 8) / 16777216; }

  /** A pickup of `value` at (x, y, z), drifting off at random. A full pool credits the value at once (nothing is lost). */
  spawn(kind: PickKind, x: number, y: number, z: number, value: number): void {
    if (!(value > 0)) return;
    let i = -1;
    for (let k = 0; k < MAX_PICKUPS; k++) { const j = (this.cur + k) % MAX_PICKUPS; if (this.life[j] <= 0) { i = j; break; } }
    if (i < 0) { this.credit(kind, value, true); return; }
    this.cur = (i + 1) % MAX_PICKUPS;
    const a = this.rnd() * 6.2832, u = this.rnd() * 2 - 1, s = Math.sqrt(1 - u * u), sp = 20 + this.rnd() * 40;
    this.x[i] = x; this.y[i] = y; this.z[i] = z;
    this.vx[i] = Math.cos(a) * s * sp; this.vy[i] = u * sp; this.vz[i] = Math.sin(a) * s * sp;
    this.life[i] = PICK_LIFE; this.val[i] = value; this.kind[i] = kind; this.count++;
  }

  /** `total` scrap as pieces of at most PIECE_MAX round (x, y, z) (a cache, a find). */
  spawnScrap(x: number, y: number, z: number, total: number): void {
    for (let left = total; left > 0; left -= PIECE_MAX) this.spawn(PickKind.Scrap, x, y, z, Math.min(PIECE_MAX, left));
  }

  private credit(kind: number, v: number, banked: boolean): void {
    if (kind === PickKind.Repair) { if (banked) this.bankHeal += v; else this.heal += v; }
    else if (kind === PickKind.Ammo) { if (banked) this.bankAmmo += v; else this.ammo += v; }
    else if (kind === PickKind.Ore) { if (banked) this.bankOre += v; else this.ore += v; }
    else if (banked) this.bankScrap += v; else this.scrap += v;
  }
  private drop(i: number, banked: boolean): void { this.credit(this.kind[i], this.val[i], banked); this.life[i] = 0; this.count--; }

  /** What the live pickups would credit (a save counts it in without taking it). */
  pending(kind: PickKind): number { let n = 0; for (let i = 0; i < MAX_PICKUPS; i++) if (this.life[i] > 0 && this.kind[i] === kind) n += this.val[i]; return n; }
  /** Credits every live pickup as it stands (a jump, a save, a dock, a new body). */
  bankAll(): void { for (let i = 0; i < MAX_PICKUPS; i++) if (this.life[i] > 0) this.drop(i, true); }
  /** Forgets every pickup and every credit (a new voyage). */
  clear(): void { this.life.fill(0); this.count = 0; this.flush(); this.havePrev = false; }
  /** The credits handed on. */
  flush(): void { this.scrap = this.heal = this.ammo = this.ore = this.bankScrap = this.bankHeal = this.bankAmmo = this.bankOre = 0; }
  /** Forgets the last position (a new flight or a jump of the ship). */
  idle(): void { this.havePrev = false; }

  /** One step of `dt` seconds, the ship at `pos`, the magnet at multiplier `mult`. Allocates nothing. */
  step(dt: number, pos: Readonly<Vec3>, mult: number): void {
    const p = this.prev, jx = pos.x - p.x, jy = pos.y - p.y, jz = pos.z - p.z, far = 30_000 * dt + 50;
    if (!this.havePrev || jx * jx + jy * jy + jz * jz > far * far) { p.x = pos.x; p.y = pos.y; p.z = pos.z; }
    this.havePrev = true;
    if (this.count > 0) {
      const mr = magnetRange(mult), mr2 = mr * mr, k = Math.exp(-DRAG * dt), take2 = TAKE_RANGE * TAKE_RANGE, leave2 = LEAVE_RANGE * LEAVE_RANGE;
      for (let i = 0; i < MAX_PICKUPS; i++) {
        if (this.life[i] <= 0) continue;
        this.life[i] -= dt;
        if (this.life[i] <= 0) { this.life[i] = 1; this.drop(i, true); continue; }   // the lifetime ended: credited as it stands
        this.vx[i] *= k; this.vy[i] *= k; this.vz[i] *= k;
        const dx = pos.x - this.x[i], dy = pos.y - this.y[i], dz = pos.z - this.z[i], d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > leave2) { this.drop(i, true); continue; }   // left behind
        if (d2 < mr2) {
          const d = Math.sqrt(d2) + 1e-4, pull = (PULL_FAR * (1 - d / mr) + PULL_NEAR) * dt / d;
          this.vx[i] += dx * pull; this.vy[i] += dy * pull; this.vz[i] += dz * pull;
        }
        this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
        // swept along the ship's step, so a cruise step cannot skip one
        if (segment(p.x, p.y, p.z, pos.x, pos.y, pos.z, this.x[i], this.y[i], this.z[i], this.near) < take2) this.drop(i, false);
      }
    }
    p.x = pos.x; p.y = pos.y; p.z = pos.z;
  }
}

/** What the kills of a fight leave, capped per fight: `spent` is what this fight has left so far (updated). */
export interface FightDrops { scrap: number; repairs: number }
export const newDrops = (): FightDrops => ({ scrap: 0, repairs: 0 });
/** The drop of one kill: scrap (to the fight's cap) and maybe a repair when the hull is under 80% and `roll` (0-1) is low
 *  enough and the fight's repairs are not used up. Returns the scrap; `repair` out via the second call. */
export function killScrap(spent: FightDrops): number {
  const n = Math.max(0, Math.min(KILL_SCRAP, FIGHT_SCRAP_CAP - spent.scrap));
  spent.scrap += n; return n;
}
export function killRepair(spent: FightDrops, hullFrac: number, roll: number): number {
  if (spent.repairs >= FIGHT_REPAIR_CAP || hullFrac >= 0.8 || roll >= KILL_REPAIR_CHANCE) return 0;
  spent.repairs++; return KILL_REPAIR;
}

/** The toast of what was taken, batched: a line once the taking has paused for QUIET seconds (or MOST seconds after the first). */
export class PickupToast {
  static readonly QUIET = 0.7; static readonly MOST = 2.0;
  private scrap = 0; private heal = 0; private ore = 0; private since = 0; private idle = 0;
  note(scrap: number, heal: number, ore = 0): void { if (scrap <= 0 && heal <= 0 && ore <= 0) return; this.scrap += scrap; this.heal += heal; this.ore += ore; this.idle = 0; }
  /** The line to show now, or ''. */
  step(dt: number): string {
    if (this.scrap <= 0 && this.heal <= 0 && this.ore <= 0) { this.since = 0; return ''; }
    this.since += dt; this.idle += dt;
    if (this.idle < PickupToast.QUIET && this.since < PickupToast.MOST) return '';
    const s = this.scrap, h = this.heal, o = this.ore; this.scrap = this.heal = this.ore = this.since = this.idle = 0;
    const parts: string[] = [];
    if (s > 0) parts.push(`+${Math.round(s)} SCRAP`);
    if (o > 0) parts.push(`+${Math.round(o)} ORE`);
    if (h > 0) parts.push(`+${Math.round(h)} HULL`);
    return parts.join('  ');
  }
}
