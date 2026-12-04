/** Hazard sites inside a dogfight (M4-H). The fight used to idle every hazard, so F was an escape button from a pulsar,
 *  a comet or a belt. Now, in a Voyage near an active site, the same rules (hazards.ts) act on every party of the fight:
 *  the player's hull and shield, and every enemy ship (the dogfight has no neutral ships). Free flight has no sites
 *  and is unchanged; a fight is never refused.
 *
 *  The player's side is the page's own `Hazards.step` (so the warning cue is the same one), with its rock strikes off:
 *  a belt's rocks are put among the fight's own rocks instead (`sim.rockHook`), so the player bounces and chips as off
 *  any dogfight rock (DOG.rockChip 3 against 8 and more in free flight) and the enemy AI steers round them as round
 *  the others. The enemies are tested here by position: radiation in the beam, the comet's head. Enemy hulls are small
 *  (DOG.enemyHull 18) beside the player's (100), so what hurts them is scaled by the same share of hull as the player's.
 *
 *  Not here, by what the sim has: enemies have no shield and no boost, so an ion storm costs them nothing (it takes
 *  the player's shield and cuts the boost's recharge); the enemy ships have no EM resist (none). A bot does not steer
 *  round a comet. Nothing is made per frame once a fight's belts are listed (made on first sight of a belt). */
import { Poi } from '../src/sim/galaxy';
import { COMET_DAMAGE, COMET_HEAD, COMET_PAUSE, type Hazards, PULSAR_RANGE, STORM_BOOST_K, jetAt, pulsarDps } from './hazards';
import { DOG } from './dogConfig';
import { rockGrowth } from './dogRocks';
import type { DogSim } from './dogSim';
import { ROOM, EState, type Rocks } from './dogTypes';
import type { ShipState } from './flight';
import { type Vec3, v3 } from './math';

/** How hard each hazard hits in a fight, as a share of its free-flight rate ("moderate": about 40 to 50 per cent). */
export const HAZ_FIGHT = Object.freeze({
  /** Pulsar radiation: times the free-flight damage a second (12 at the pulsar, falling with distance, in the beam). */
  pulsar: 0.45,
  /** Comet head: times its contact damage (40), to the player and, by hull share, to each enemy touched. */
  comet: 0.45,
  /** Ion storm: shields are out above this level (free flight 0.3: here only the deeper half of the cloud) ... */
  stormLevel: 0.6,
  /** ... and the boost keeps this share of its recharge (free flight STORM_BOOST_K 0.25: 1 - 0.75 * 0.45 = 0.66). */
  stormBoost: 1 - (1 - STORM_BOOST_K) * 0.45,
});

/** The share of hull an enemy has against the player's, which the damage to an enemy is scaled by. */
export const ENEMY_HULL_SHARE = DOG.enemyHull / DOG.hull;
/** The enemy's radius for a comet's head (its hit sphere, DOG.enemyHitR). */
const FOE_R = DOG.enemyHitR;

const jet = v3();

export class FightHazards {
  private boostSeen = NaN;
  private readonly cometAt = new Float64Array(ROOM.enemies);
  /** Rocks of the belts, listed this step (for the tests). */
  listed = 0;
  /** The fight taken up. */
  sim: DogSim | null = null;
  private readonly addRocks = (rocks: Rocks, ship: Readonly<ShipState>): void => this.rocksInto(rocks, ship.pos);

  constructor(readonly hz: Hazards) {}

  /** Takes up a fight: its rocks gain the belts', and the cooldowns start afresh. */
  attach(sim: DogSim): void {
    this.sim = sim; this.boostSeen = NaN; this.cometAt.fill(-1e9);
    sim.rockHook = this.addRocks;
  }

  /** One frame of `dt` seconds at the Voyage clock `clock`: the hazards' effects on the player and on every enemy. */
  step(ship: ShipState, clock: number, dt: number, speed: number): void {
    const sim = this.sim, hz = this.hz;
    if (!sim) return;
    hz.collide = false;
    hz.step(clock, dt, ship.pos, speed);
    hz.collide = true;
    // the player: radiation in the beam, a comet's touch (a hit with a flash), an ion storm
    if (hz.radiation > 0) sim.hazardHurt(hz.radiation * HAZ_FIGHT.pulsar * dt, false);
    if (hz.contact > 0) sim.hazardHurt(hz.contact * HAZ_FIGHT.comet, true, this.fromHead(ship.pos), this.fy, this.fz);
    sim.shieldsOut = hz.storm > HAZ_FIGHT.stormLevel;
    if (hz.storm > 0.3) {
      if (this.boostSeen === this.boostSeen && ship.boostE > this.boostSeen) ship.boostE = this.boostSeen + (ship.boostE - this.boostSeen) * HAZ_FIGHT.stormBoost;
      this.boostSeen = ship.boostE;
    } else this.boostSeen = NaN;
    this.foes(sim, clock, dt);
  }

  private fy = 0; private fz = 0;
  /** Toward the nearest comet head from `p` (x returned, y and z in fy, fz): where the flash comes from. */
  private fromHead(p: Readonly<Vec3>): number {
    const hz = this.hz, sites = hz.sites;
    let best = Infinity, bx = 0;
    this.fy = 0; this.fz = 0;
    for (let i = 0; i < sites.count; i++) {
      if (sites.list[i].kind !== Poi.Comet) continue;
      const h = hz.heads[i], dx = h.x - p.x, dy = h.y - p.y, dz = h.z - p.z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; bx = dx; this.fy = dy; this.fz = dz; }
    }
    return bx;
  }

  /** The enemies: radiation in a pulsar's beam, and a comet's head. Their EM resist is none. */
  private foes(sim: DogSim, clock: number, dt: number): void {
    const hz = this.hz, sites = hz.sites;
    if (!sites.enabled) return;
    for (let i = 0; i < sites.count; i++) {
      const kind = sites.list[i].kind;
      if (kind !== Poi.Pulsar && kind !== Poi.Comet) continue;
      const r = sites.rel[i];
      for (let k = 0; k < sim.count; k++) {
        const e = sim.enemies[k];
        if (e.state === EState.Dead) continue;
        if (kind === Poi.Pulsar) {
          const dx = e.pos.x - r.x, dy = e.pos.y - r.y, dz = e.pos.z - r.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (!(d < PULSAR_RANGE)) continue;
          jetAt(sites.list[i].seed, clock, jet);
          const dps = pulsarDps(d, Math.abs((dx * jet.x + dy * jet.y + dz * jet.z) / (d || 1)), 0);
          if (dps > 0) sim.hazardHurtEnemy(k, dps * HAZ_FIGHT.pulsar * ENEMY_HULL_SHARE * dt, false);
        } else {
          const h = hz.heads[i], dx = e.pos.x - h.x, dy = e.pos.y - h.y, dz = e.pos.z - h.z, reach = COMET_HEAD + FOE_R;
          if (dx * dx + dy * dy + dz * dz < reach * reach && clock - this.cometAt[k] >= COMET_PAUSE) {
            this.cometAt[k] = clock;
            sim.hazardHurtEnemy(k, COMET_DAMAGE * HAZ_FIGHT.comet * ENEMY_HULL_SHARE, true);
          }
        }
      }
    }
  }

  /** The belts' rocks within the fight's rock range (DOG.rockGone) of `at`, after the fight's own, as many as there is room for. */
  private rocksInto(rocks: Rocks, at: Readonly<Vec3>): void {
    const hz = this.hz, sites = hz.sites;
    this.listed = 0;
    if (!sites.enabled) return;
    for (let i = 0; i < sites.count; i++) {
      const a = hz.rocks[i];
      if (!a || sites.list[i].kind !== Poi.OreBelt) continue;
      const r = sites.rel[i];
      for (let k = 0, n = hz.rockCount[i]; k < n && rocks.count < ROOM.rocks; k++) {
        if (a[k * 4 + 3] <= 0) continue;   // shot to pieces in Voyage flight
        const x = r.x + a[k * 4], y = r.y + a[k * 4 + 1], z = r.z + a[k * 4 + 2];
        const dx = x - at.x, dy = y - at.y, dz = z - at.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const g = rockGrowth(d);
        if (g <= 0) continue;
        const s = rocks.count++;
        rocks.pos[s * 3] = x; rocks.pos[s * 3 + 1] = y; rocks.pos[s * 3 + 2] = z;
        rocks.r[s] = a[k * 4 + 3] * g; rocks.kind[s] = (i * 31 + k) & 255;
        rocks.q[s * 4] = 0; rocks.q[s * 4 + 1] = 0; rocks.q[s * 4 + 2] = 0; rocks.q[s * 4 + 3] = 1;
        this.listed++;
      }
    }
  }
}
