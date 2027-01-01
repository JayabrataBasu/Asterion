/** P15a: the banner lanes. The HUD has three places where a line of words can stand, each with a fixed slot on the screen:
 *  TOP (centre, under the hints: the arrival card, the Sortie's stage banner, a wave inbound, the guide's NEXT line and its tips),
 *  WARN (above the status block: hull, fuel and hazard warnings) and NEWS (under the hints: a scan's toast, the news, a ship's
 *  radio). Each lane shows one claim at a time, the highest priority first (danger, arrival, objective, tip; of the same
 *  priority the one that came first stays), each claim timed, so two lines never print on top of each other.
 *  A claim is made with `post` (again and again while the source still wants the slot: it only renews the time). Fixed
 *  arrays, ids are small numbers: nothing is made per frame. Pure: no DOM, no graphics. */

export const enum Lane { Top, Warn, News }
export const LANES = 3;
/** Higher wins. */
export const enum Prio { Tip, Objective, Arrival, Danger }
/** Who is speaking: one id each. */
export const enum Src { Arrival, SortieBanner, SortieWave, Guide, Warnings, Toast, News, Radio, Travel }
const SLOTS = 6;

export class BannerLanes {
  private readonly src = new Int8Array(LANES * SLOTS).fill(-1);
  private readonly pri = new Int8Array(LANES * SLOTS);
  private readonly left = new Float32Array(LANES * SLOTS);
  private readonly seq = new Uint32Array(LANES * SLOTS);
  private readonly win = new Int8Array(LANES).fill(-1);
  private n = 0;

  /** `src` asks for `lane` at `prio` for `seconds` more. The same source in the lane only renews; a full lane drops its weakest. */
  post(lane: Lane, src: Src, prio: Prio, seconds: number): void {
    if (!(seconds > 0)) return;
    const o = lane * SLOTS;
    let at = -1, free = -1, weak = -1;
    for (let i = o; i < o + SLOTS; i++) {
      if (this.src[i] === src) { at = i; break; }
      if (this.src[i] < 0) { if (free < 0) free = i; } else if (weak < 0 || this.pri[i] < this.pri[weak]) weak = i;
    }
    if (at >= 0) { this.pri[at] = prio; this.left[at] = seconds; this.pick(lane); return; }
    at = free >= 0 ? free : weak;
    if (at < 0 || (free < 0 && this.pri[at] > prio)) return;
    this.src[at] = src; this.pri[at] = prio; this.left[at] = seconds; this.seq[at] = ++this.n;
    this.pick(lane);
  }
  /** `src` has nothing more to say (in every lane). */
  drop(src: Src): void {
    for (let i = 0; i < LANES * SLOTS; i++) if (this.src[i] === src) { this.src[i] = -1; this.pick((i / SLOTS) | 0); }
  }
  clear(): void { this.src.fill(-1); this.win.fill(-1); }
  /** Time passes: claims run out. */
  update(dt: number): void {
    for (let l = 0; l < LANES; l++) {
      let changed = false;
      for (let i = l * SLOTS; i < (l + 1) * SLOTS; i++) if (this.src[i] >= 0 && (this.left[i] -= dt) <= 0) { this.src[i] = -1; changed = true; }
      if (changed) this.pick(l);
    }
  }
  private pick(lane: Lane): void {
    let best = -1;
    for (let i = lane * SLOTS; i < (lane + 1) * SLOTS; i++) {
      if (this.src[i] < 0) continue;
      if (best < 0 || this.pri[i] > this.pri[best] || (this.pri[i] === this.pri[best] && this.seq[i] < this.seq[best])) best = i;
    }
    this.win[lane] = best;
  }
  /** Who holds the lane now (-1: nobody). */
  owner(lane: Lane): number { const w = this.win[lane]; return w < 0 ? -1 : this.src[w]; }
  /** Whether `src` may print in `lane` this frame. */
  shows(lane: Lane, src: Src): boolean { return this.owner(lane) === src; }
  /** Seconds the holder has left (0: none). */
  remaining(lane: Lane): number { const w = this.win[lane]; return w < 0 ? 0 : this.left[w]; }
}

/** The slots: rows from the TOP of the grid (y = rows - 1 - row when painting, the canvas counts from the bottom). The hints take row 0;
 *  NEWS row 1; TOP starts at row 3 and is at most 5 rows tall; the WARN lane is the row above the status block. */
export const SLOT = Object.freeze({ hints: 0, news: 1, top: 3, topRows: 5 });
/** The TOP lane's first row from the top for a grid of `rows`: shifted down on a tiny grid so the lanes keep apart. */
export const topRow = (rows: number): number => (rows >= 14 ? SLOT.top : SLOT.top - 1);
