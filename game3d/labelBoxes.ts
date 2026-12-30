/** P6b: the label priority of the interface grid. Every tag (the target's marker, a foe's bracket and name, the station's
 *  name, a ship's bracket and name) claims its cells here in order of importance within one frame; a later, less important
 *  tag that would fall on a claimed box is dropped (never moved, so it cannot jitter). Fixed arrays: nothing is allocated. */
export const LABEL_CAP = 96;
export class LabelBoxes {
  private readonly b = new Int16Array(4 * LABEL_CAP); n = 0;
  /** A new frame: nothing is claimed. */
  reset(): void { this.n = 0; }
  /** Whether the box x0..x1, y0..y1 (cells, inclusive; `pad` cells of air each way) touches nothing claimed. */
  free(x0: number, x1: number, y0: number, y1: number, pad = 0): boolean {
    const b = this.b;
    for (let i = 0; i < this.n; i++) { const o = 4 * i; if (x0 - pad <= b[o + 1] && x1 + pad >= b[o] && y0 - pad <= b[o + 3] && y1 + pad >= b[o + 2]) return false; }
    return true;
  }
  /** Claims the box (when there is room in the table: a full table claims nothing, so tags past it are not hidden). */
  claim(x0: number, x1: number, y0: number, y1: number): void {
    if (this.n >= LABEL_CAP) return;
    const o = 4 * this.n++; this.b[o] = x0; this.b[o + 1] = x1; this.b[o + 2] = y0; this.b[o + 3] = y1;
  }
  /** Claims the box when it is free; whether it was. */
  take(x0: number, x1: number, y0: number, y1: number, pad = 0): boolean {
    if (!this.free(x0, x1, y0, y1, pad)) return false;
    this.claim(x0, x1, y0, y1); return true;
  }
}
/** The sort key of a ship's tag: nearer first, a tag shown last frame counting 16% nearer so that two close ones do not trade
 *  places from frame to frame. `d2`: the squared distance. */
export function tagRank(d2: number, shownLast: boolean): number { return shownLast ? d2 * 0.7 : d2; }
