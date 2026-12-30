/** The first hour's guide (review P1, P3, P10): one objective line that says what to do next, and short tips that show
 *  once, when they are relevant, and fade. Voyage only (Free flight and the dogfight have no goals, no contracts and no
 *  station to teach, so they show none of it). Light and skippable: the options switch it off, the help screen too.
 *  State (the steps seen done, the tips shown, off) lives in the Voyage save (voyage.ts version 13). The model is pure
 *  and cold: `refresh` reads the Voyage a few times a second and builds a string only when what it says changes; the
 *  frame only reads `line`, `tip` and `tipK`. */
import type { Voyage } from './voyage';

/** Steps in the order they are taught; each one's bit in `Guide.steps`. */
export const enum Step { Job, Fit, Launch, Scan, Jump, Deliver, Sell }
export const STEP_N = 7;
export const ALL_STEPS = (1 << STEP_N) - 1;
/** Tips: one bit each, shown once. */
export const enum Tip { Steer, Boost, Fire, Approach, Trade, Charge, Fuel, Relaunch, Scoop }
export const TIP_N = 9;
export const ALL_TIPS = (1 << TIP_N) - 1;
/** Seconds a tip stays and takes to fade; the pause between two tips. */
export const TIP_S = 9, TIP_FADE = 1.5, TIP_GAP = 2.5;
/** The cheapest first module (economy.ts: level 1 at a depot); the objective says what is missing for it. */
export const FIRST_MODULE_SCRAP = 25;

/** The first hour is safe (review P1, P3): no hostile pack and no beacon ambush before the second station is docked at, or for the first 20 minutes. */
export const SAFE_CLOCK = 1200;
export const starterSafe = (v: Pick<Voyage, 'docks' | 'clock'>): boolean => v.docks.length < 2 && v.clock < SAFE_CLOCK;

export interface GuideSave { steps: number; tips: number; off: boolean }
export const newGuide = (): GuideSave => ({ steps: 0, tips: 0, off: false });
/** A save's guide: whole bits only; anything else is a new player's. */
export function cleanGuide(raw: unknown): GuideSave {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const bits = (x: unknown, all: number): number => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x & all : 0);
  return { steps: bits(o.steps, ALL_STEPS), tips: bits(o.tips, ALL_TIPS), off: o.off === true };
}
/** A save made before the guide existed: a pilot who has played is not taught the first hour again. */
export function guideForOld(v: Pick<Voyage, 'stats' | 'docks' | 'levels' | 'done' | 'clock'>): GuideSave {
  const played = v.stats.jumps > 0 || v.docks.length > 1 || v.stats.scans > 2 || v.done.length > 0 || v.clock > 900 || v.levels.some(l => l > 0);
  return played ? { steps: ALL_STEPS, tips: ALL_TIPS, off: false } : newGuide();
}

/** What the page tells the guide about the moment (filled in place). */
export interface GuideCtx {
  /** In the station's screens. */ docked: boolean;
  /** Flying a Voyage (not paused, not in the title, no hyperspace). */ flying: boolean;
  /** Seconds of flight since the launch (reset by a relaunch). */ flown: number;
  /** The system name now, and the target of the first jump (the job's destination, else the starter's) with its name. */ here: number; hereName: string;
  /** Target system id (-1 none) and its name. */ target: number; targetName: string;
  /** The station of the target: its name and whether the pilot is in that system. */ stationName: string;
  /** Metres to the station of this system (Infinity: none shown). */ stationDist: number;
  /** Hostiles alive, a jump charging, a boost used this flight (the flag stays), the guns fired (the flag stays). */
  hostiles: number; charging: boolean; boosted: boolean;
  /** The fuel and the cheapest jump's fuel (0: none in range), and whether the pilot sits in a scooping band. */
  fuel: number; fuelNeed: number; scooping: boolean;
  /** The pilot was destroyed since the last launch (shows the relaunch tip once). */ relaunched: boolean;
}
export const newGuideCtx = (): GuideCtx => ({ docked: true, flying: false, flown: 0, here: 0, hereName: '', target: -1, targetName: '', stationName: '', stationDist: Infinity,
  hostiles: 0, charging: false, boosted: false, fuel: 100, fuelNeed: 0, scooping: false, relaunched: false });

const TIPS: readonly string[] = [
  'MOUSE STEERS: MOVE THE + AWAY FROM THE CENTRE.   W / S THRUST AND BRAKE   A / D ROLL',
  'SHIFT BOOSTS WHILE YOU THRUST: THE BOOST BAR DRAINS AND REFILLS',
  'HOSTILES: SPACE OR LEFT MOUSE FIRES. T PICKS A TARGET, THE RED ARROWS SHOW WHERE THEY ARE',
  'HOLD X NEAR THE STATION TO AUTO-APPROACH, THEN E TO DOCK ONCE YOU ARE SLOW AND CLOSE',
  'TRADE: BUY A GOOD WHERE IT IS CHEAP, SELL IT WHERE IT IS DEARER. THE BOARD SHOWS EACH PRICE',
  'THE JUMP CHARGES FOR A FEW SECONDS: KEEP CLEAR OF FIGHTS. J CANCELS IT',
  'LOW FUEL: DOCK TO REFILL, OR FLY LOW OVER A GAS GIANT OR NEAR A STAR TO SCOOP',
  'YOU RELAUNCHED AT HELIX. SCRAP AND MODULES ARE KEPT; UNSOLD DATA AND CARGO ARE LOST',
  'SCOOPING FUEL: STAY IN THE BAND, THE FUEL BAR CLIMBS',
];

/** The objective's words, by step and where the pilot is. Built only when the situation changes. */
function words(step: number, c: GuideCtx, v: Pick<Voyage, 'scrap' | 'data' | 'jobs'>): string {
  const D = c.docked;
  switch (step) {
    case Step.Job: return D ? 'CONTRACTS: TAKE THE FIRST ONE, ITS GOODS COME FREE' : 'FLY TO THE STATION AND DOCK (E): TAKE A CONTRACT FROM ITS BOARD';
    case Step.Fit: return v.scrap >= FIRST_MODULE_SCRAP
      ? (D ? `MODULES: FIT YOUR FIRST ONE (FROM ${FIRST_MODULE_SCRAP} SCRAP)` : 'DOCK (E) TO FIT A MODULE: YOU CAN AFFORD ONE')
      : `EARN ${FIRST_MODULE_SCRAP} SCRAP FOR A MODULE: SCAN WORLDS (HOLD Q) AND SELL THE DATA`;
    case Step.Launch: return D ? 'UNDOCK TO LAUNCH, THEN FLY WITH THE MOUSE' : 'FLY ON';
    case Step.Scan: return 'HOLD Q ON A PLANET TO SCAN IT: SURVEY DATA SELLS FOR SCRAP AT A STATION';
    case Step.Jump: return c.target >= 0 ? `PRESS M, SELECT ${c.targetName} AND ENGAGE (G): YOUR FIRST JUMP, A SAFE ONE WITH A STATION` : 'PRESS M: PICK A STAR IN RANGE AND ENGAGE YOUR FIRST JUMP';
    case Step.Deliver: return v.jobs.some(j => j.kind === 0)
      ? (c.target >= 0 && c.here !== c.target ? `FLY ON TO ${c.targetName} (M): YOUR CONTRACT GOODS GO THERE` : `FLY TO ${c.stationName || 'THE STATION'} (HOLD X) AND DOCK (E): DELIVER THE GOODS`)
      : `DOCK AT ${c.stationName || 'THE STATION'} (E)`;
    default: return v.data > 0 ? 'SELL DATA: TURN YOUR SURVEY INTO SCRAP' : 'SCAN A WORLD (HOLD Q) AND SELL ITS DATA';
  }
}

export class Guide {
  /** The objective line ('' none) and its step (-1 none). */
  line = ''; step = -1;
  /** The tip showing ('' none) and how bright it is (0 to 1). */
  tip = ''; tipK = 0;
  /** Set for a few seconds when the whole chain is done: "GUIDE COMPLETE". */
  private doneFor = 0;
  private tipAge = -1; private tipIdx = -1; private gap = 0;
  private key = -1;
  constructor(public save: GuideSave = newGuide()) {}

  get off(): boolean { return this.save.off; }
  setOff(off: boolean): void { this.save.off = off; if (off) { this.line = ''; this.tip = ''; this.tipK = 0; this.tipIdx = -1; this.step = -1; this.key = -1; } }
  /** Starts the lessons again (the help screen's choice). */
  restart(): void { this.save.steps = 0; this.save.tips = 0; this.save.off = false; this.doneFor = 0; this.key = -1; this.tipIdx = -1; }

  /** Which steps the Voyage shows done now (cheap reads, no allocation). */
  static stepsOf(v: Voyage, flying: boolean): number {
    let s = 0;
    if (v.jobs.length > 0 || v.done.length > 0) s |= 1 << Step.Job;
    let lv = 0; for (let i = 0; i < v.levels.length; i++) lv += v.levels[i];
    if (lv > 0) s |= 1 << Step.Fit;
    if (flying || v.stats.scans > 0 || v.stats.jumps > 0) s |= 1 << Step.Launch;
    if (v.stats.scans > 0 || v.stats.survey > 0) s |= 1 << Step.Scan;
    if (v.stats.jumps > 0) s |= 1 << Step.Jump;
    if (v.stats.delivered > 0 || v.docks.length > 1) s |= 1 << Step.Deliver;
    if (v.stats.survey > 0) s |= 1 << Step.Sell;
    return s;
  }

  /** Reads the Voyage and the moment; a few times a second. Steps done stay done. */
  refresh(v: Voyage, c: Readonly<GuideCtx>): void {
    if (this.save.off) return;
    const now = Guide.stepsOf(v, c.flying);
    const first = this.save.steps;
    this.save.steps |= now;
    let step = -1;
    for (let i = 0; i < STEP_N; i++) if (!(this.save.steps & (1 << i))) { step = i; break; }
    if (step < 0 && first !== ALL_STEPS && this.doneFor === 0) this.doneFor = 8;
    // an out-of-fuel pilot is told the way out before anything else
    const stuck = !c.docked && c.flying && c.fuelNeed > 0 && c.fuel < c.fuelNeed && !c.scooping;
    const k = ((((((((step + 1) * 2 + (stuck ? 1 : 0)) * 2 + (c.docked ? 1 : 0)) * 2 + (v.scrap >= FIRST_MODULE_SCRAP ? 1 : 0)) * 64 + (c.target + 1)) * 64 + c.here) * 2 + (v.data > 0 ? 1 : 0)) * 4 + Math.min(3, v.jobs.length)) * 2 + (this.doneFor > 0 ? 1 : 0);   // numbers, so a refresh makes no string unless the words change
    if (k !== this.key) {
      this.key = k; this.step = step;
      this.line = stuck ? 'OUT OF FUEL: PRESS M AND ENGAGE A RESERVE JUMP (IT COSTS SCRAP), OR DOCK (E) TO REFILL'
        : step >= 0 ? words(step, c, v) : this.doneFor > 0 ? 'FIRST HOUR DONE. F1 OPENS HELP. SOME GOODS AND CONTRACTS PAY BEST FARTHER OUT' : '';
    }
    if (this.line && step < 0 && this.doneFor <= 0) { this.line = ''; this.key = -1; }
    // the tip: one at a time, once each
    if (this.tipIdx < 0 && this.gap <= 0 && c.flying) {
      const t = this.save.tips;
      const want = (i: number, on: boolean): boolean => on && !(t & (1 << i));
      let pick = -1;
      if (want(Tip.Relaunch, c.relaunched)) pick = Tip.Relaunch;
      else if (want(Tip.Fuel, !c.docked && c.fuelNeed > 0 && c.fuel < c.fuelNeed * 1.6)) pick = Tip.Fuel;
      else if (want(Tip.Charge, c.charging)) pick = Tip.Charge;
      else if (want(Tip.Fire, c.hostiles > 0)) pick = Tip.Fire;
      else if (want(Tip.Approach, c.stationDist < 9000 && c.stationDist > 300 && step >= 0)) pick = Tip.Approach;
      else if (want(Tip.Steer, c.flown > 0.5 && c.flown < 60 && step <= Step.Launch + 1)) pick = Tip.Steer;
      else if (want(Tip.Boost, c.flown > 45 && !c.boosted)) pick = Tip.Boost;
      if (pick >= 0) { this.tipIdx = pick; this.tipAge = 0; this.tip = TIPS[pick]; this.save.tips |= 1 << pick; }
    }
  }
  /** The first docking shows its own tip in the station's screens (the page asks once). */
  takeTradeTip(): string {
    if (this.save.off || (this.save.tips & (1 << Tip.Trade))) return '';
    this.save.tips |= 1 << Tip.Trade; return TIPS[Tip.Trade];
  }

  /** Time passes (every frame; nothing is made). */
  update(dt: number): void {
    if (this.doneFor > 0) { this.doneFor -= dt; if (this.doneFor <= 0) { this.doneFor = -1; this.key = -1; } }
    if (this.gap > 0) this.gap -= dt;
    if (this.tipIdx >= 0) {
      this.tipAge += dt;
      const left = TIP_S - this.tipAge;
      this.tipK = this.tipAge < 0.4 ? this.tipAge / 0.4 : left < TIP_FADE ? Math.max(0, left / TIP_FADE) : 1;
      if (left <= 0) { this.tipIdx = -1; this.tip = ''; this.tipK = 0; this.gap = TIP_GAP; }
    }
  }
  /** Whether the line shows at all. */
  get lit(): boolean { return !this.save.off && this.line !== ''; }
}
