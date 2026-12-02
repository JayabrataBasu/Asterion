/** Where the goods in the hold were bought (M5 fix I3): per good, the units by the system they came from (-1: not recorded).
 *  A delivery can use only goods that came from a system other than its destination, so buying at the destination never
 *  completes it. The hold itself stays `Voyage.cargo`; a record that is missing counts as from elsewhere. Pure. */
export type Lots = Array<Record<number, number>>;
export const UNKNOWN = -1;

export const newLots = (goods: number): Lots => Array.from({ length: goods }, () => ({}));
const sum = (r: Record<number, number>): number => { let n = 0; for (const k in r) n += r[k]; return n; };

/** `n` units of good `com` bought in `system`. */
export function addLot(l: Lots, com: number, system: number, n: number): void {
  if (n > 0) l[com][system] = (l[com][system] ?? 0) + n;
}
/** Units of `com` in the hold that did not come from `dest` (what a delivery there may use). */
export const foreignUnits = (l: Lots, cargo: readonly number[], com: number, dest: number): number =>
  Math.max(0, (cargo[com] ?? 0) - Math.min(l[com]?.[dest] ?? 0, cargo[com] ?? 0));

function take(r: Record<number, number>, key: number, n: number): number {
  const k = Math.min(n, r[key] ?? 0);
  if (k > 0) { r[key] -= k; if (r[key] <= 0) delete r[key]; }
  return k;
}
/** Takes `n` units of `com` for a delivery to `dest`: never the ones from `dest`. Returns the units found in the records. */
export function removeForeign(l: Lots, com: number, n: number, dest: number): number {
  const r = l[com]; let left = n;
  for (const k of Object.keys(r).map(Number)) { if (k !== dest && left > 0) left -= take(r, k, left); }
  return n - left;
}
/** Takes `n` units of `com` out of the records for a sale: those bought in `system` first. */
export function removeSome(l: Lots, com: number, n: number, system: number): void {
  const r = l[com]; let left = n - take(r, system, n);
  for (const k of Object.keys(r).map(Number)) if (left > 0) left -= take(r, k, left);
}
/** Makes the records of each good match the hold: a short record gains unrecorded units, a long one loses them (unrecorded first). */
export function syncLots(l: Lots, cargo: readonly number[]): void {
  for (let c = 0; c < l.length; c++) {
    const have = cargo[c] ?? 0, s = sum(l[c]);
    if (s < have) l[c][UNKNOWN] = (l[c][UNKNOWN] ?? 0) + have - s;
    else if (s > have) removeSome(l, c, s - have, UNKNOWN);
  }
}
/** Lots from a save: whole positive counts by a whole system id (or -1), within the hold, the rest unrecorded. */
export function cleanLots(raw: unknown, cargo: readonly number[], systems = 1e6): Lots {
  const l = newLots(cargo.length);
  if (Array.isArray(raw)) for (let c = 0; c < l.length; c++) {
    const r = raw[c];
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    let room = cargo[c];
    for (const [k, v] of Object.entries(r)) {
      const sys = Number(k);
      if (!Number.isInteger(sys) || sys < UNKNOWN || sys >= systems || typeof v !== 'number' || !Number.isFinite(v) || room <= 0) continue;
      const n = Math.min(room, Math.floor(v));
      if (n > 0) { l[c][sys] = (l[c][sys] ?? 0) + n; room -= n; }
    }
  }
  syncLots(l, cargo);
  return l;
}
