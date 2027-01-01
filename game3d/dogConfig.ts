/** Every number of the dogfight design (artifacts/docs/specs/2026-11-28-3d-dogfight-design.md, "D") in one frozen
 *  object, and the URL switches of ?scene=dogfight. Changed only by the contract task, the tuning task and rulings;
 *  other tasks keep their own constants in their own files.
 *
 *  Superseded research numbers that must not come back: flashing at 14 Hz or 8 Hz, fire every 0.105 s, hit radius 13
 *  or 9, a 30 deg target cone, fire range 450, enemy bolt speed 320, 4 enemies, convergence floor 120, bolt life 1.2,
 *  enemy hull 8 or 12, enemy damage 4 or 6, burst of 4 or 5, error 1.5 deg steady, 2 attackers, attack gap 1.2 s,
 *  half the ship's velocity (or only its forward part) given to the bolts. Lengths in world units, times in seconds,
 *  angles in radians, speeds in units a second. */
import { WREN } from '../src/sim/ships';
import { DEG } from './dogMath';

export const DOG = Object.freeze({
  // ---- player guns (D 4.1)
  /** One diagonal pair of the four cannons fires this often while the trigger is held. */
  pairEvery: 0.14,
  /** Relative to the ship; the bolt also gets the ship's whole velocity. */
  boltSpeed: 500, boltLife: 1.4, boltDamage: 1,
  /** Angular radius of the disc over which each bolt's direction is spread. */
  spread: 0.25 * DEG,
  /** Convergence distance C: the lead point's distance (clamped) when it is within convCone of the nose, else
   *  convDefault; moves at most convRate a second. */
  convMin: 30, convMax: 700, convDefault: 350, convCone: 10 * DEG, convRate: 800,
  /** Aim assist: bend toward the lead point by at most assistMax when it is within assistCone and assistRange; full
   *  inside assistFull, falling linearly to 0 at assistCone. Applied once, at firing. */
  assistMax: 1.5 * DEG, assistCone: 4 * DEG, assistFull: 1.5 * DEG, assistRange: 650,
  /** Swept hit spheres: enemies against the player's bolts, the player against enemy bolts. */
  enemyHitR: 11, playerHitR: 8,

  // ---- player defence (D 4.1; 2D Wren numbers)
  shield: WREN.shieldMax, hull: WREN.hullMax,
  shieldRegen: WREN.shieldRegen, shieldDelay: WREN.shieldDelay, hullRegen: WREN.hullRegen, hullDelay: WREN.hullRegenDelay,
  /** 2D rule: damage = max(d * 0.25, d - armor), shield first, then hull. */
  armor: WREN.armor, armorFloor: 0.25,
  /** Per second, multiplicative: flash *= exp(-decay * dt). */
  hitFlashDecay: 6, enemyFlashDecay: 6,
  /** Ramming: centres closer than ramDist cost both ships ramDamage, at most once per ramCooldown per enemy. */
  ramDist: 20, ramDamage: 10, ramCooldown: 1,
  /** Protection after the start and after a restart. */
  protect: 2,
  /** While alive, B must be pressed twice within this to restart. */
  restartWindow: 1,

  // ---- target and lead (D 4.1)
  /** Target: smallest angleOffNose * targetAngleK + distance within targetRange; kept until another scores below
   *  targetKeep times its score. */
  targetRange: 1500, targetAngleK: 400, targetKeep: 0.75,

  // ---- enemies (D 4.2)
  foes: 6, foesMax: 8, enemyHull: 18,
  cruise: 130, attack: 155, sprint: 220,
  /** Evading: player speed minus evadeBelow, clamped evadeMin..evadeMax; inside holdAt it adds holdGain for each unit
   *  under holdAt, at most up to sprint. */
  evadeBelow: 35, evadeMin: 95, evadeMax: 120, holdAt: 180, holdGain: 0.6,
  /** Passes are aimed passOffset to the side; the guard keeps guard clear. */
  passOffset: 55, guard: 40,
  /** At most maxAttackers in Attack, starts at least attackGap apart; tail attacks last at most tailMax. */
  maxAttackers: 3, attackGap: 0.8, tailMax: 3.5,
  /** Each burst: its own charge of chargeTime (may start inside chargeFrom), then burst bolts burstGap apart inside
   *  fireIn and within gimbal of the nose, then burstRest. */
  chargeTime: 0.6, chargeFrom: 650, burst: 7, burstGap: 0.12, burstRest: 0.9, fireIn: 500, gimbal: 8 * DEG,
  /** Every enemy bolt follows at least this many 60 Hz ticks of charge (0.6 s). */
  chargeTicks: 36,
  /** Aim error, uniform over a disc: steady, and while the player turns faster than manRate or strafes. */
  errSteady: 1.0 * DEG, errManoeuvre: 3.0 * DEG, manRate: 0.8,
  eBoltSpeed: 400, eBoltLife: 1.6, eDamage: 8,
  /** Respawn respawn seconds after a kill, respawnMin..respawnMax from the player, never inside respawnNever nor
   *  closer than respawnAheadMin within respawnAheadCone of the nose. Enemy bolts leave from RAIDER.nose. */
  respawn: 4, respawnMin: 700, respawnMax: 900, respawnNever: 400, respawnAheadMin: 600, respawnAheadCone: 30 * DEG,
  /** The fight follows the player. */
  leash: 1100,

  // ---- start (D 4.3)
  /** The planet centre this far below and to the left of the nose; the ship startRadii planet radii from its centre
   *  (the planet then spans about 20 deg of radius); first speed along the nose. */
  startBelow: 20 * DEG, startLeft: 25 * DEG, startRadii: 2.9, startSpeed: 120,
  /** First enemies: two from startAhead ahead, two from the flanks at startFlank, two from startFar. */
  startAhead: 800, startFlank: 700, startFar: 1000,
  /** P14b fair opening: nobody attacks for graceFirst seconds (tier 3; graceTier scales it by the danger tier of the
   *  system) and the first two raiders are the only ones until then; each later pair waits graceWave more. */
  graceFirst: 4, graceWave: 6,
  /** The first pass should come within this. */
  firstPass: 4,

  // ---- rocks (D 4.4)
  /** A seeded field repeating every rockPeriod cells of rockCell; a cell holds a rock with rockChance; radius
   *  rockMin..rockMax; full size inside rockFull, growing from 0 at rockGone. No rock within rockClear of the start
   *  or inside the planet's atmosphere. */
  rockCell: 200, rockChance: 0.21, rockPeriod: 32, rockMin: 6, rockMax: 30, rockFull: 800, rockGone: 900, rockClear: 250,
  /** The player bounces off rocks as off ring rocks (flight.ts) and loses rockChip when closing faster than
   *  rockChipSpeed. */
  rockBounce: 1.6, rockChipSpeed: 5, rockChip: 3,

  // ---- the player's view, for AiWorld.onScreen (chase camera, render.ts FOV_Y)
  screenTanY: Math.tan(Math.PI / 6), screenAspect: 16 / 9, camUp: 10, camBack: 40,

  // ---- switches (D 4.5)
  /** ?cam=far: camera camFarUp up, camFarBack back. ?steer=aim: the aim point at most aimMaxOff off the nose, the
   *  nose turning no faster than aimTurnMax. */
  camFarUp: 12, camFarBack: 55, aimMaxOff: 35 * DEG, aimTurnMax: 2.6,

  // ---- marks (D 5)
  /** Tracer: from head - dir * L to the head, L at least tracerMinUnits and tracerMinCells, at most tracerMaxCells;
   *  joined to the muzzle on the first tracerMuzzleFrames frames. */
  tracerMinUnits: 30, tracerMinCells: 3, tracerMaxCells: 12, tracerMuzzleFrames: 3,
  /** Enemy engine trail length; the [◆] marker below markerIn columns of size, back to a hull above markerOut;
   *  corner brackets at least bracketCols x bracketRows. */
  enemyTrail: 0.8, markerIn: 6, markerOut: 8, bracketCols: 7, bracketRows: 3,
  /** Aim cross: an empty centre, its arms crossGapCols columns and crossGapRows rows out. */
  crossGapCols: 2, crossGapRows: 1,
  /** Flare trail of the last flareTrail seconds; speed dust motes. */
  flareTrail: 0.35, dustMotes: 160,
  /** Nothing pulses faster; the edge flash starts at most this often. */
  maxPulseHz: 3, edgeFlashHz: 3,

  // ---- the human model of the bots (D 8)
  humanDelay: 0.2, humanNoise: 1.5 * DEG, humanCorr: 0.4, humanGain: 2.5, humanFireCone: 3 * DEG,
});

/** The acceptance numbers of D 8.1 to 8.6 (measured by bots, 5 seeds of 300 s). */
/** By danger tier 0..3 (SAFE, RAIDED, PIRATE SPACE, LAWLESS; foeTable.ts dangerTier): the grace before the first attack
 *  (x), and the damage an enemy bolt does (x; foeTable.ts TIER_DMG). Tier 3 is the fight as designed. */
export const DOG_TIER = Object.freeze({ grace: [1.6, 1.3, 1.1, 1] as readonly number[], damage: [0.7, 0.8, 0.9, 1] as readonly number[] });
export const tierOf = (tier: number): number => Math.max(0, Math.min(3, Math.floor(tier) || 0));

export const DOG_CHECK = Object.freeze({
  seeds: 5, seconds: 300,
  firstDeathMin: 10, firstDeathMax: 60, humanLowHull: 60, humanLowHullSeeds: 3, shieldBreaksPerMin: 1.5, humanDeaths: 1,
  killsPerMin: 3, aheadCone: 25 * DEG, aheadRange: 600, aheadHuman: 0.7, aheadPerfect: 0.75,
  noneOnScreenHuman: 6, noneOnScreenStraight: 10, passGapMedian: 6, passSeen: 0.25,
  maxAttackers: 3,
  gunnery: [[200, 0.9], [400, 0.7], [600, 0.4]] as readonly (readonly [number, number])[], middleAt400: 0.1, chaseAt: [40, 60] as readonly number[],
  boltDirection: 25 * DEG,
  flareTipCols: 5, flareNozzleCols: 1.5, flareSwingBack: 1.2,
});

export interface DogParams {
  seed: number; assist: boolean; steer: 'rate' | 'aim'; cam: 'near' | 'far';
  /** Most angle (radians) the camera may trail the ship by; null: today's camera. */
  lag: number | null;
  hud: 'min' | 'full'; foes: number; sound: boolean; blast: 'ramp' | 'block';
}

const LAG_MIN = 0.01, LAG_MAX = 1.5, SEED_MAX = 2 ** 31 - 1;

function word<T extends string>(params: URLSearchParams, key: string, words: readonly T[]): T {
  const raw = params.get(key)?.trim() as T | undefined;
  return raw !== undefined && words.includes(raw) ? raw : words[0];
}

/** ?scene=dogfight and its switches; null in any other scene. A value that is not one of the allowed ones is not
 *  taken: that switch keeps its default. Defaults: seed 1, assist on, steer rate, cam near, no lag limit, hud min,
 *  6 foes, sound on, blast ramp. */
export function parseDog(params: URLSearchParams): DogParams | null {
  if (params.get('scene') !== 'dogfight') return null;
  const num = (key: string): number => {
    const raw = params.get(key)?.trim(); // Number('') is 0, so blanks are skipped first
    return raw ? Number(raw) : NaN;
  };
  const seed = num('seed'), foes = num('foes'), lag = num('lag');
  return {
    seed: Number.isInteger(seed) && seed >= 0 && seed <= SEED_MAX ? seed : 1,
    assist: params.get('assist') !== '0',
    steer: word(params, 'steer', ['rate', 'aim'] as const),
    cam: word(params, 'cam', ['near', 'far'] as const),
    lag: Number.isFinite(lag) && lag >= LAG_MIN && lag <= LAG_MAX ? lag : null,
    hud: word(params, 'hud', ['min', 'full'] as const),
    foes: Number.isInteger(foes) && foes >= 1 && foes <= DOG.foesMax ? foes : DOG.foes,
    sound: params.get('sound') !== '0',
    blast: word(params, 'blast', ['ramp', 'block'] as const),
  };
}

/** ?swish=0 turns the flare's swish off, in every scene. */
export function parseSwish(params: URLSearchParams): boolean { return params.get('swish') !== '0'; }
