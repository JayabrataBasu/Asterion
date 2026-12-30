/** Where a sound is (P10): pan and loudness from a position relative to the listener and the camera's orientation.
 *  Pure, allocation-free (results go into a caller's object). */
export const SPACE = Object.freeze({
  /** Loudness falls to half at about this distance (units). */ near: 900,
  /** Pan reached at 90 degrees off the nose. */ width: 0.9,
  /** Loudness of a sound behind the listener, against the same one ahead. */ behind: 0.75,
  /** Gain floor so a far sound is still faintly there. */ floor: 0.02,
});

export interface Placed { pan: number; gain: number; dist: number }
export const newPlaced = (): Placed => ({ pan: 0, gain: 1, dist: 0 });

/** The listener's right and back axes from the camera quaternion (the rows of the same matrix Projector builds). */
export function axesOf(q: Readonly<{ x: number; y: number; z: number; w: number }>, out: Float64Array): void {
  const { x, y, z, w } = q;
  out[0] = 1 - 2 * (y * y + z * z); out[1] = 2 * (x * y + w * z); out[2] = 2 * (x * z - w * y);   // right
  out[3] = 2 * (x * z + w * y); out[4] = 2 * (y * z - w * x); out[5] = 1 - 2 * (x * x + y * y);   // back
}

/** Pan -1..1 and gain 0..1 for a source at (dx,dy,dz) from the listener, `axes` from `axesOf`. `near`: the half-loudness distance. */
export function place(dx: number, dy: number, dz: number, axes: Float64Array, out: Placed, near: number = SPACE.near): Placed {
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  out.dist = d;
  if (d < 1e-6) { out.pan = 0; out.gain = 1; return out; }
  const r = (dx * axes[0] + dy * axes[1] + dz * axes[2]) / d, b = (dx * axes[3] + dy * axes[4] + dz * axes[5]) / d;
  const p = r * SPACE.width;
  out.pan = p > 1 ? 1 : p < -1 ? -1 : p;
  const k = d / near, g = 1 / (1 + k * k) * (b > 0 ? 1 - (1 - SPACE.behind) * b : 1);
  out.gain = g < SPACE.floor ? SPACE.floor : g;
  return out;
}
