/** P7b: the Sortie's HUD, painted into the interface's cells (dogCells.ts) beside the flight HUD: the stage and its objective with a progress bar, the
 *  score and the chain, the stage banner, a wave's warning with its bearing (a rim arrow and a mark where it comes in), and a mark on every thing the
 *  objective names (pods, the beacon's ring, the convoy, the flagship), at the screen's edge with an arrow when it is off screen. Strings are made only
 *  when what they say changes; nothing is allocated per frame. Row 0 is the bottom of the grid. */
import { CRISP, type CellCanvas, Pri, type Projector, Role, type Rgb } from './dogCells';
import { FOES } from './foeTable';
import { FOE_CAP, type Foes } from './foes';
import { type Vec3, v3 } from './math';
import { BannerLanes, Lane, Prio, Src, topRow } from './bannerLanes';
import { BEACON_AT, OBJ_NAME, Obj, RING_R, STAGES, type SortieRun } from './sortie';

const CYAN: Rgb = [0.5, 1.9, 2.6], GOLD: Rgb = [3.0, 2.0, 0.3], RED: Rgb = [2.8, 0.5, 0.4], GREEN: Rgb = [0.5, 2.6, 0.9], DIM: Rgb = [0.9, 1.1, 1.3], WHITE: Rgb = [2.4, 2.4, 2.6];
const at = { x: 0, y: 0, depth: 0 }, dir = { x: 0, y: 0, behind: false };
const rel = v3(), ring = v3();
const RING_PTS = 28;

export class SortieHud {
  /** The column the stage, score and wave lines centre on (the phone's: between the status block and the radar); 0: the middle. */
  centre = 0;
  private stageKey = -1; private stageLine = '';
  private scoreKey = -1; private scoreLine = '';
  private bar = '';  private barKey = -1;
  private incKey = -1; private incLine = '';
  private readonly distText = new Array<string>(8).fill(''); private readonly nameSeen = new Array<string>(8).fill(''); private readonly kmSeen = new Float64Array(8).fill(-1);
  private bannerFor = ''; private bannerLines: string[] = [];
  private marks = 0;
  /** P15a: the banner lanes: the stage banner and a wave's warning share the TOP lane with the arrival card (danger first). */
  lanes: BannerLanes | null = null;

  /** Paints one frame. `o` is the active body's origin (system coordinates minus it gives the flight's); `pilot` the ship's place in the flight's. */
  paint(ui: CellCanvas, proj: Projector, run: SortieRun, fs: Foes, o: Readonly<Vec3>, pilot: Readonly<Vec3>, cols: number, rows: number): void {
    this.marks = 0;
    const cx = this.centre > 0 ? this.centre : Math.floor(cols / 2);
    this.header(ui, run, cx, rows);
    this.banner(ui, run, cx, rows);
    if (run.phase === 'live' || run.phase === 'withdraw') this.objectiveMarks(ui, proj, run, fs, o, pilot, cols, rows);
    if (run.incoming > 0) this.inbound(ui, proj, run, o, pilot, cx, cols, rows); else this.lanes?.drop(Src.SortieWave);
  }

  private header(ui: CellCanvas, run: SortieRun, cx: number, rows: number): void {
    const st = run.cur, key = run.stage * 16 + run.phase.length + (run.phase === 'brief' ? 99 : 0);
    if (key !== this.stageKey) { this.stageKey = key; this.stageLine = `SORTIE ${run.stage + 1}/${STAGES}  ${st.finale ? 'FINALE ' : ''}${OBJ_NAME[st.obj]}${run.hard ? '  HARD' : ''}`; }
    const w = this.stageLine.length;
    ui.text(cx - (w >> 1), rows - 7, this.stageLine, Pri.Hud, Role.Hud, CYAN, 1.5, CRISP);
    // the progress bar and the objective's words
    const bk = Math.round(run.progress * 24) * 8 + (run.phase === 'live' ? 1 : 0);
    if (bk !== this.barKey) { this.barKey = bk; const n = Math.round(run.progress * 24); this.bar = '[' + '#'.repeat(n) + '.'.repeat(24 - n) + ']'; }
    if (run.phase !== 'brief') {
      ui.text(cx - 13, rows - 9, this.bar, Pri.Hud, Role.Hud, run.outcome[run.stage] === 2 ? RED : run.outcome[run.stage] === 1 ? GREEN : GOLD, 1.3, CRISP);
      ui.text(cx - (run.sub.length >> 1), rows - 10, run.sub, Pri.Hud, Role.Hud, WHITE, 1.2, CRISP);
    }
    // the score, the chain, the time
    const sk = Math.floor(run.shown) * 64 + Math.min(40, run.combo) + (Math.floor(run.time) % 3600) * 1e9;
    if (sk !== this.scoreKey) {
      this.scoreKey = sk;
      const t = Math.floor(run.time);
      this.scoreLine = `SCORE ${Math.floor(run.shown)}   ${run.combo > 1 ? `CHAIN ${run.combo} x${run.mult.toFixed(1)}` : 'CHAIN -'}   ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    }
    ui.text(cx - (this.scoreLine.length >> 1), rows - 8, this.scoreLine, Pri.Hud, Role.Hud, run.combo > 1 ? GOLD : DIM, 1.2, CRISP);
  }

  private banner(ui: CellCanvas, run: SortieRun, cx: number, rows: number): void {
    const L = this.lanes;
    if (run.bannerT <= 0) { L?.drop(Src.SortieBanner); return; }
    L?.post(Lane.Top, Src.SortieBanner, Prio.Objective, run.bannerT);
    if (L && !L.shows(Lane.Top, Src.SortieBanner)) return;
    if (run.banner !== this.bannerFor) { this.bannerFor = run.banner; this.bannerLines = run.banner.split('\n'); }
    const k = Math.min(1, run.bannerT * 1.5), r0 = rows - 1 - topRow(rows);   // the TOP lane's slot: two lines, one under the other
    for (let i = 0; i < this.bannerLines.length && i < 2; i++) {
      const l = this.bannerLines[i];
      ui.text(cx - (l.length >> 1), r0 - i, l, Pri.Hud, Role.Hud, i === 0 ? GOLD : WHITE, (i === 0 ? 2.2 : 1.5) * k, CRISP);
    }
  }

  /** The wave's warning: a line, its bearing at the screen's rim, and a mark where it comes in. */
  private inbound(ui: CellCanvas, proj: Projector, run: SortieRun, o: Readonly<Vec3>, pilot: Readonly<Vec3>, cx: number, cols: number, rows: number): void {
    const sec = Math.ceil(run.incoming), key = run.incomingN * 16 + sec;
    if (key !== this.incKey) { this.incKey = key; this.incLine = `WAVE INBOUND  ${run.incomingN} HOSTILES  ${sec}`; }
    const blink = (run.incoming * 4) % 1 < 0.6 ? 1 : 0.35;
    const L = this.lanes;
    L?.post(Lane.Top, Src.SortieWave, Prio.Danger, 0.5);   // danger first: the banner and the arrival card wait
    if (!L || L.shows(Lane.Top, Src.SortieWave)) ui.text(cx - (this.incLine.length >> 1), rows - 1 - topRow(rows), this.incLine, Pri.Hud, Role.Hud, RED, 2.2 * blink, CRISP);
    rel.x = run.at.x - o.x; rel.y = run.at.y - o.y; rel.z = run.at.z - o.z;
    this.mark(ui, proj, rel, '◈', 'INBOUND', RED, 2.2 * blink, cols, rows, pilot, true);
  }

  private objectiveMarks(ui: CellCanvas, proj: Projector, run: SortieRun, fs: Foes, o: Readonly<Vec3>, pilot: Readonly<Vec3>, cols: number, rows: number): void {
    const st = run.cur;
    if (run.phase === 'withdraw') return;
    if (st.obj === Obj.Retrieve) {
      for (let i = 0; i < run.podN; i++) {
        if (run.podTaken[i]) continue;
        rel.x = run.pods[i * 3] - o.x; rel.y = run.pods[i * 3 + 1] - o.y; rel.z = run.pods[i * 3 + 2] - o.z;
        this.mark(ui, proj, rel, '◆', 'POD', GOLD, 2.4, cols, rows, pilot, false);
      }
    } else if (st.obj === Obj.Defend && run.beaconOn) {
      rel.x = run.beacon.x - o.x; rel.y = run.beacon.y - o.y; rel.z = run.beacon.z - o.z;
      this.ringAround(ui, proj, rel, run.inRing ? GREEN : GOLD, cols, rows);
      this.mark(ui, proj, rel, '◎', 'BEACON', run.inRing ? GREEN : GOLD, 2.4, cols, rows, pilot, false);
    } else if (st.obj === Obj.Escort && run.convoyOn) {
      rel.x = run.convoy.x - o.x; rel.y = run.convoy.y - o.y; rel.z = run.convoy.z - o.z;
      this.mark(ui, proj, rel, '▣', 'CONVOY', run.convoyGo ? GREEN : GOLD, 2.6, cols, rows, pilot, false);
    } else if (st.obj === Obj.Assassinate && run.flag >= 0) {
      const i = fs.slotOf(run.flag);
      if (i >= 0) {
        const p = fs.pos[i];
        rel.x = p.x - o.x; rel.y = p.y - o.y; rel.z = p.z - o.z;
        this.mark(ui, proj, rel, '◈', st.finale ? 'DREADNOUGHT' : 'FLAGSHIP', RED, 2.6, cols, rows, pilot, false);
      }
    }
    void FOES; void FOE_CAP; void BEACON_AT;
  }

  /** The ring's rim, as dots in the plane across the view's depth axis: it reads as a gate you fly into. */
  private ringAround(ui: CellCanvas, proj: Projector, c: Readonly<Vec3>, rgb: Rgb, cols: number, rows: number): void {
    for (let k = 0; k < RING_PTS; k++) {
      const a = (k / RING_PTS) * 6.2832;
      ring.x = c.x + Math.cos(a) * RING_R; ring.y = c.y; ring.z = c.z + Math.sin(a) * RING_R;
      if (proj.project(ring, at) && at.x > 0 && at.x < cols && at.y > 0 && at.y < rows) ui.put(at.x, at.y, '·', Pri.Hud, Role.Hud, rgb, 1.8, at.depth, CRISP);
    }
  }

  /** A mark at a point: its glyph and name on screen, or at the rim with an arrow when it is off screen or behind. The distance follows in km. */
  private mark(ui: CellCanvas, proj: Projector, p: Readonly<Vec3>, glyph: string, name: string, rgb: Rgb, k: number, cols: number, rows: number, pilot: Readonly<Vec3>, bearingOnly: boolean): void {
    const dx = p.x - pilot.x, dy = p.y - pilot.y, dz = p.z - pilot.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const slot = this.marks++ & 7, km = Math.round(d / 100) / 10;
    if (this.kmSeen[slot] !== km || this.nameSeen[slot] !== name) { this.kmSeen[slot] = km; this.nameSeen[slot] = name; this.distText[slot] = `${name} ${km}K`; }
    const label = bearingOnly ? name : this.distText[slot];
    if (proj.project(p, at) && at.x > 1 && at.x < cols - 1 && at.y > 1 && at.y < rows - 1) {
      ui.put(at.x, at.y, glyph, Pri.Hud, Role.Hud, rgb, k, at.depth, CRISP);
      ui.text(Math.floor(at.x) + 2, Math.floor(at.y), label, Pri.Hud, Role.Hud, rgb, k * 0.8, CRISP);
      return;
    }
    proj.toward(p, dir);
    const ex = Math.max(2, Math.min(cols - 3, Math.round(cols * 0.5 + dir.x * cols * 0.46))), ey = Math.max(2, Math.min(rows - 3, Math.round(rows * 0.5 + dir.y * rows * 0.44)));
    const g = Math.abs(dir.x) > Math.abs(dir.y) * 1.6 ? (dir.x > 0 ? '▶' : '◀') : dir.y > 0 ? '▲' : '▼';
    ui.put(ex, ey, g, Pri.Hud, Role.Hud, rgb, k, 0, CRISP);
    const lx = dir.x > 0 ? ex - label.length - 1 : ex + 2;
    ui.text(Math.max(1, Math.min(cols - label.length - 1, lx)), ey, label, Pri.Hud, Role.Hud, rgb, k * 0.7, CRISP);
  }
}
