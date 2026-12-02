/** The bolt pool: live entries 0..count-1 in the order they were fired, so the oldest is entry 0. Allocates nothing. */
import { ROOM, type Bolts } from './dogTypes';

/** Adds a bolt; when the pool is full the oldest is dropped first. Returns its index. */
export function addBolt(b: Bolts, ox: number, oy: number, oz: number, vx: number, vy: number, vz: number,
  born: number, mine: boolean, owner: number): number {
  if (b.count === ROOM.bolts) dropBolts(b, 1);
  const i = b.count++;
  b.origin[i * 3] = ox; b.origin[i * 3 + 1] = oy; b.origin[i * 3 + 2] = oz;
  b.vel[i * 3] = vx; b.vel[i * 3 + 1] = vy; b.vel[i * 3 + 2] = vz;
  b.born[i] = born; b.mine[i] = mine ? 1 : 0; b.owner[i] = owner;
  return i;
}

/** Drops the n oldest bolts. */
export function dropBolts(b: Bolts, n: number): void {
  n = Math.min(n, b.count);
  if (n <= 0) return;
  b.origin.copyWithin(0, n * 3, b.count * 3); b.vel.copyWithin(0, n * 3, b.count * 3);
  b.born.copyWithin(0, n, b.count); b.mine.copyWithin(0, n, b.count); b.owner.copyWithin(0, n, b.count);
  b.count -= n;
}

/** Copies entry `from` onto entry `to` (to <= from), for compacting in place. */
export function moveBolt(b: Bolts, to: number, from: number): void {
  if (to === from) return;
  for (let k = 0; k < 3; k++) { b.origin[to * 3 + k] = b.origin[from * 3 + k]; b.vel[to * 3 + k] = b.vel[from * 3 + k]; }
  b.born[to] = b.born[from]; b.mine[to] = b.mine[from]; b.owner[to] = b.owner[from];
}

/** Bolt i's position at time t, into out. */
export function boltAt(b: Bolts, i: number, t: number, out: { x: number; y: number; z: number }): void {
  const a = t - b.born[i];
  out.x = b.origin[i * 3] + b.vel[i * 3] * a; out.y = b.origin[i * 3 + 1] + b.vel[i * 3 + 1] * a; out.z = b.origin[i * 3 + 2] + b.vel[i * 3 + 2] * a;
}
