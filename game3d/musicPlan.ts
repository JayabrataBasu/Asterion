/** The music's score, without sound (P10): what the generative music plays, as pure functions of a seed, so it is the same
 *  every time and testable. A mood gives a scale, a root, a tempo and a brightness; a chord is four notes of the scale
 *  stacked in thirds, walking by steps from the last; the arpeggio picks notes of the chord and the scale by step number. */

/** What is playing: the title, the station's calm, or space (by star class). */
export const enum Place { Title, Docked, Space }

export interface Mood {
  /** Scale as semitones from the root. */ scale: readonly number[];
  /** Root as a MIDI note (the pad's lowest voice sits near it). */ root: number;
  /** Beats per minute of the arpeggio and the tension's pulse. */ bpm: number;
  /** 0..1: how open the pad's filter is. */ bright: number;
  /** 0..1: the chance of a note per arpeggio step. */ arp: number;
  /** Seconds between chord changes. */ chord: number;
  /** Pad level 0..1 of this mood. */ level: number;
}

const DORIAN = [0, 2, 3, 5, 7, 9, 10], AEOLIAN = [0, 2, 3, 5, 7, 8, 10], LYDIAN = [0, 2, 4, 6, 7, 9, 11],
  MIXO = [0, 2, 4, 5, 7, 9, 10], PHRYG = [0, 1, 3, 5, 7, 8, 10], IONIAN = [0, 2, 4, 5, 7, 9, 11];
/** By the galaxy's star type: yellow dwarf, red dwarf, blue giant, white star, orange giant. */
const STAR_SCALE = [DORIAN, AEOLIAN, LYDIAN, MIXO, PHRYG];
const STAR_BRIGHT = [0.5, 0.3, 0.8, 0.7, 0.4], STAR_BPM = [84, 70, 96, 90, 76];

/** Integer hash of a few numbers (deterministic, no state). */
export function mix(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b) ^ Math.imul(c | 0, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return h >>> 0;
}
/** 0..1 from a hash. */
export const unit = (h: number): number => h / 4294967296;

export function moodOf(place: Place, seed: number, star: number): Mood {
  const s = ((star % 5) + 5) % 5, rootOff = mix(seed, 7) % 7;   // a root from E2 to B2 by the system's seed
  if (place === Place.Title) return { scale: LYDIAN, root: 38, bpm: 72, bright: 0.55, arp: 0.5, chord: 16, level: 1 };
  if (place === Place.Docked) return { scale: IONIAN, root: 40 + rootOff, bpm: 64, bright: 0.22, arp: 0.18, chord: 22, level: 0.8 };
  return { scale: STAR_SCALE[s], root: 40 + rootOff, bpm: STAR_BPM[s], bright: STAR_BRIGHT[s], arp: 0.3 + 0.25 * unit(mix(seed, 9)), chord: 14 + 8 * unit(mix(seed, 11)), level: 0.75 };
}

/** The note `degree` (any integer, octaves wrap) of a scale above `root`, as a MIDI number. */
export function degreeNote(m: Mood, degree: number): number {
  const n = m.scale.length, oct = Math.floor(degree / n), d = degree - oct * n;
  return m.root + 12 * oct + m.scale[d];
}
export const hzOf = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/** The chord's four scale degrees at step `n` (n = 0, 1, 2...): the root degree walks by -2..+2 steps, kept within the octave
 *  above the root. The first chord of a seed is its tonic. */
export function chordDegree(seed: number, n: number): number {
  let d = 0;
  for (let i = 1; i <= n; i++) {
    const w = (mix(seed, i, 3) % 5) - 2;   // -2..2
    d += w === 0 ? 2 : w;
    if (d < -2) d += 4; if (d > 5) d -= 4;
  }
  return d;
}
/** The four pad notes (MIDI) of chord `n`: root, third, fifth and seventh of the scale from that degree, the root an octave low. */
export function chordNotes(m: Mood, seed: number, n: number, out: Int32Array | number[] = new Array<number>(4)): Int32Array | number[] {
  const d = chordDegree(seed, n);
  out[0] = degreeNote(m, d) + 12; out[1] = degreeNote(m, d + 2) + 12; out[2] = degreeNote(m, d + 4) + 12; out[3] = degreeNote(m, d + 6) + 12;
  return out;
}
/** Arpeggio step `i` of chord `n`: -1 a rest, or the MIDI note (two octaves above the pad's), by the mood's density. */
export function arpNote(m: Mood, seed: number, n: number, i: number): number {
  const h = mix(seed, n * 977 + i, 5);
  if (unit(h) >= m.arp) return -1;
  const k = (h >>> 8) % 4, d = chordDegree(seed, n);
  return degreeNote(m, d + 2 * k + ((h >>> 12) & 1 ? 0 : 0)) + 24;
}
