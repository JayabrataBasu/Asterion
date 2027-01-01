/** The joined game's page (game.html?game=home|ringed|gas|ice|desert|lava&start=...&fight=1; ?menu=1, as play.html opens it, shows
 *  the title): the mouse and keys, the menu in the picture, the cover over a jump, the readout and the loop. The rules
 *  are in game.ts and the menu in gameScreens.ts. The document's title is 'ready' whenever the picture of the place is
 *  whole. */
import { nebulaSpec } from './nebula';
import { CARD_S, cardLines } from './arrivalCard';
import { Lane, Prio, Src, topRow } from './bannerLanes';
import { type Action, Controls, modeLabel } from './controls';
import { legendShown } from './radarKinds';
import { CHOICES, load, reloadWhenRestored, remember } from './gameOptions';
import { galaxyChartOf } from './chart';
import { codexOf, givenNames, systemFrom } from './codex';
import { Cover, Game } from './game';
import { director } from './audioDirector';
import { prefs as audioPrefs } from './audioBus';
import { Fx } from './sfx';
import {
  type Charge, IDLE, SCOOP_RATE, jumpCost, chargeRefusal, fuelAfter, inScoopBand, scoop, startCharge, stepCharge,
} from './hyperdrive';
import {
  HYPER_IDLE, type Hyper, type HyperKind, hyperBusy, hyperCovers, spendsFuel, startHyper, stepHyper, tunnelRows, tunnelColours, warpAt, warpTime,
} from './hyperspace';
import { megaPieces, megaPoint, wormArrival, wormLink } from './largeSites';
import { type DestId, type StartId, addressDest, parseDest } from './gameDest';
import { bindInput } from './gameInput';
import { settings } from '../src/core/config';
import { KEYPAD_CSS_PX, detectTouch, newTouchState, TEXT_K, parsePrefs, quality, qualitySettings, touch } from './mobile';
import { TouchUi, loadPrefs } from './touchUi';
import { makeGameRenderer } from './gameRenderer';
import { type Command, type FarPick, Menu, type MenuView, type Place, type SystemPlaces, placesOf, visitedPlaces } from './gameScreens';
import { guardedFrame, noStartText } from './lost';
import { HudExtras } from './hudExtras';
import { Guide, newGuideCtx, starterSafe } from './onboard';
import { starterSeed, starterTarget } from './starter';
import { altitude } from './planet';
import { type Vec3, cross, len, qAxisAngle, qFromBasis, qIdentity, qMul, qRotate, qSlerp, v3 } from './math';
import { noseOf } from './dogMath';
import { DOCK_SIT, DOCK_TIME, LAUNCH_SPEED, type StationDef, dockedPose, launchPose, newPose, poseQ } from './stations';
import { shapeOfDef } from './baseShape';
/** The launch out of the slot, seconds (M5b F4). */
const LAUNCH_TIME = 1.1;
import { doRefuel, doSell, quoteOf, stationRows } from './stationScreen';
import { syncLots } from './lots';
import { abandonJob, acceptJob, activeLines, boardFor, creditKills, jobDetail, jobProgress, jobTitle, settleJobs, standingLabel, standingLine, whyNot, bucketOf } from './jobs';
import { addScan, dockRepair, reserveJumpCost, selfRepairLimit } from './economy';
import { SITE, finishScan } from './scan';
import { Role, ShipScan, TRAFFIC_CAP, buildPlan, countNear, newShipPose, poseAt } from './traffic';
import { beaconKindOf, beaconNeedsSalvage, resolveSite, resolvedKey, siteTag } from './sites';
import { DETECTED_TEXT, SignalKind, carriesSignals, signalKey } from './surfaceSignals';
import { ALERT as SALVAGE_ALERT, AMBUSH_FOES, BEACON_SCRAP, CACHE_HEAL, CACHE_SCRAP, DERELICT_SCRAP, ambushAt, cacheKey, hullAxes, salvagedKey, tradeStub } from './salvage';
import { Poi } from '../src/sim/galaxy';
import { element, intParam, params, watchScreen } from './page';
import { HOME_SYSTEM, type LocalSystem, bodyName, bodyStartLabel, makeSystem } from './system';
import { cellAt } from './uiPanel';
import { TIER_LOOK, tier } from './hudTier';
import { NEED_HUD, UI_K, UI_LEVELS, touchCell, type UiLevel, levelFor, shrunkNote } from './uiSize';
import {
  type Voyage, type VoyageStorage, eraseVoyage, loadVoyage, newVoyage, parseSeed, randomSeed, onArrive, onDestroyed, onJump, onLeave, onPause, onScan,
} from './voyage';
import { BLASTS, DEATH_S, dueBlasts } from './deathSeq';
import { type Fx as SortieFx, OBJ_NAME, STAGES, SortieRun, dailySeed, dateKey, runKey, dayKey } from './sortie';
import { SORTIE_ACH, type SortieData, earned, shareTier, emptyData, loadSortie, recordRun, runOf, saveSortie } from './sortieSave';
import { PickKind, PickupToast, killRepair, killScrap, mend, newDrops, WRECK_REPAIR, WRECK_REPAIR_BELOW } from './pickups';
import { FightHazards } from './dogHazards';
import { STORM_BOOST_K, STORM_LEVEL, cometOffset } from './hazards';
import { DRIVE, MODS, SHIP, setMods, setShip } from './shipMods';
import { HULL_IDS, handlingOf, accelOf } from './hulls';
import { hullIndex } from './hullMeshes';
import { type HangarOp, hangarOp, hangarRows } from './hangar';
import { baseLevelHere, homeOp, homeView } from './homeBase';
import { ACHIEVEMENTS, statLines, unlock } from './achievements';
import { shipById } from '../src/sim/ships';
import { GOODS, doBuy, doSellGood, goodRows, holdUsed, nomadTrade, GOOD_NAMES, tradeHint } from './trade';
import { doBuyModule, modsFor, moduleRows, partsReward } from './modules';
import { loadoutFor, missilePrice, rearmQuote } from './weaponTable';
import { stationFactor } from './economy';
import { DREAD_GAIN, FOES, FoeKind, KILL_GAIN, SHOT_COST, foeCard, dangerTier, hash4, killLine, lootOf, newLoot, relationOf } from './foeTable';
import { FOE_CAP, KILL_RING } from './foes';
import { applyRep } from '../src/game/contracts';
import { addBoss } from './economy';
import { factionWord } from './traffic';
import { Projector } from './dogCells';
import { FOV_Y } from './render';
import { shipShape, variantOf } from './shipShapes';
import { fightSummary, fightWarning } from './fightAdvice';
import { afterFight, destroyed, hurt, intake, newSeen, step as stepHull, stormOut, syncSeen } from './voyageHull';

const READOUT_MS = 250;
/** How long the screen says that a dogfight has no system map. */
const NO_MAP_MS = 2500;
/** The reticle circle's radius on screen, as a share of the window's shorter side. */
const RETICLE_SCREEN = 0.25;

/** A jump the cover stands over: to a HELIX destination or a body (by index) of the system flown. `fight`: a dogfight
 *  starts on arrival; `once`: not remembered as the place last chosen. */
interface Jump { dest: DestId | number; /** The galaxy system the body (by index) is of, if not the one flown (Free flight). */ system?: number; start?: StartId; fight?: boolean; once?: boolean }

/** What a jump through hyperspace measured (the harness reads window.asterionJumps): ms of the main thread to swap the
 *  systems and to make the new flight, seconds of tunnel, and over the first frames after arrival the longest frame
 *  callback and the longest time between frames. */
interface JumpStats { to: number; swapMs: number; buildMs: number; tunnelS: number; arriveWorstMs: number; arriveGapMs: number; frames: number }
const ARRIVAL_FRAMES = 120;

/** A Sortie flown or just finished (P7b, sortie.ts): the director, its seed and choices, the director's gifts to the page, and the end screen's words. */
interface SortieLive {
  run: SortieRun; seed: number; hard: boolean; hull: string; daily: string; ended: boolean;
  fx: SortieFx & { hs: number };
  end?: NonNullable<NonNullable<MenuView['sortie']>['end']>;
}

function play(): void {
  // P12: a phone (or ?touch=1) switches the touch profile on, before anything is sized
  touch.on = detectTouch(location.search, matchMedia('(pointer: coarse)').matches, matchMedia('(pointer: fine)').matches, navigator.maxTouchPoints | 0);
  if (touch.on) { document.documentElement.classList.add('touch'); loadPrefs(parsePrefs); Object.assign(settings, qualitySettings(quality())); touchCell.k = TEXT_K[touch.prefs.text].flight; }
  const canvas = element<HTMLCanvasElement>('c'), info = element<HTMLPreElement>('info'), warn = element('warn');
  const hint = element('hint'), reticle = element('reticle'), centre = element('centre'), fade = element('fade');
  reloadWhenRestored(window, () => location.reload()); // the address holds the place and the fight
  const saved = load(params);
  tier.active = !touch.on; tier.v = saved.hudTier;   // P15a: the desktop HUD's density (the phone has its own light HUD)
  const first = parseDest(saved.dest);
  const titled = params.get('menu') === '1';
  /** The test harness's hooks (window.asterion*: figures read, the ship moved, stock and standing set) exist only with ?hooks=1. */
  const hook = (o: object): void => { if (params.get('hooks') === '1') Object.assign(window, o); };
  const system = makeSystem();
  const renderer = makeGameRenderer(canvas, {
    sync: params.get('sync') === '1', timers: intParam('timers', 6, 600, 6),
    meanwhile: () => { system.destination(system.index(first)); }, // the place's world, built while the shaders compile
  });
  renderer.debug = intParam('dbg', 0, 1, 0);
  renderer.profile = params.get('profile') === '1'; // graphics time per pass
  /** The UI SIZE chosen (the one shown can be a step smaller where the screen is too small: `uiShown`). */
  let uiChosen: UiLevel = saved.ui, uiShown: UiLevel = saved.ui, uiNoteUntil = 0;
  const showUi = (level: UiLevel): void => {
    uiShown = level; renderer.setUi(level);
    document.documentElement.style.setProperty('--ui', String(UI_K[level]));   // the page's own text (game.html)
  };
  showUi(uiChosen);
  const { fit, lost } = watchScreen(canvas, renderer);
  fit();
  const controls = new Controls();
  /** The debug figures (fps, tiles, triangles...): hidden unless the option or P shows them; remembered. */
  let debugOn = saved.debug;
  /** The key hints, the warnings and the HUD's switch: one for the page, handed to each flight made. */
  const extras = new HudExtras(undefined, saved.hintsUsed);
  extras.showHints = saved.hints && !touch.on;   // the key hints name keys; a phone has buttons
  /** The first-hour guide (onboard.ts): its progress is the active Voyage's (`guide.save`); a Voyage only. */
  const guide = new Guide(), gctx = newGuideCtx();
  extras.guide = guide;
  let guideOnNew = saved.guide;
  /** Ship radio lines (trafficRadio.ts): an option, remembered; each game made is given it. */
  let radioOn = saved.radio;
  // the radar's legend: shown for the first sessions, then as the player chose (V); this session is counted
  extras.legend = legendShown(saved.legend, saved.runs + 1);
  remember({ runs: Math.min(9999, saved.runs + 1) });
  let options = saved.options, pick: Place = { dest: saved.dest, start: saved.start };
  let game = new Game(renderer, controls, options, first, saved.start, params, system, extras);
  game.radio.on = radioOn;
  game.title = titled;
  if (!titled && params.get('fight') === '1') game.startFight();

  // ---- the Voyage (voyage.ts): saved only while one is being flown; Free flight touches nothing of it
  let store: VoyageStorage | null = null;
  try { store = window.localStorage; } catch { /* storage refused: no voyage can be saved */ }
  /** The real storage, kept while a Sortie runs with `store` null (so nothing of the Voyage is written, by any path). */
  const realStore = store;
  try { audioPrefs.attach(window.localStorage); } catch { /* no stored volumes: the defaults */ }
  hook({ asterionAudio: () => { const b = director.bus; return { live: b.live, state: b.ctx?.state ?? 'none', made: b.made, voices: b.voices, peak: b.peak, refused: b.refused, worstMs: director.worstMs, p95: director.p95(), sumMs: director.sumMs, frames: director.frames, fx: Array.from(director.sfx.count), root: director.music.mood.root, chords: director.music.chords, notes: director.music.notes, pulses: director.music.pulses, tension: director.music.tension, engineHz: director.engine.target.hz }; }, asterionAudioReset: () => { director.worstMs = director.sumMs = director.frames = 0; }, asterionAudioUnlock: () => director.unlock() });
  let asideSave = false, uncopied = false;
  let kept: Voyage | null = null, voyageNote: string | null = null;
  /** The Voyage being flown, or null in Free flight and at the title. */
  let active: Voyage | null = null;
  /** What the last home base operation did, and the screen it was done on (gameScreens.ts shows it there). */
  let homeNote: { key: string; text: string } | undefined;
  /** A save with what the live pickups hold counted in (they are credited as they stand, so a reload loses nothing), the
   *  stock itself left as it was: the pickups are then taken or credited in the flight as usual. */
  function counted<T>(save: (v: Voyage, s: VoyageStorage, now: number) => T): T | undefined {
    if (!active || !store) return undefined;
    const v = active, pk = game.pickups, scrap = Math.floor(pk.pending(PickKind.Scrap)), heal = pk.pending(PickKind.Repair), ore = Math.floor(pk.pending(PickKind.Ore)), hull = v.hull.hull, earned = v.stats.earned;
    v.scrap += scrap; v.stats.scrap += scrap; v.ore += ore; v.hull.hull = mend(hull, heal, MODS.hullMax);
    try { return save(v, store, performance.now()); } finally { v.scrap -= scrap; v.stats.scrap -= scrap; v.ore -= ore; v.hull.hull = hull; v.stats.earned = earned; }
  }
  function readSave(): void {
    kept = null; voyageNote = null; asideSave = false; uncopied = false;
    const got = store ? loadVoyage(store) : { kind: 'none' as const };
    if (got.kind === 'ok') kept = got.voyage;
    else if (got.kind === 'aside') {
      asideSave = true; uncopied = got.backupKey === null;
      const what = got.reason === 'newer' ? 'is from a newer game' : 'could not be read';
      voyageNote = `The saved voyage ${what}; ${uncopied ? 'it could not be copied' : 'a copy is kept'}.`;
    }
  }
  readSave();

  // ---- the hyperdrive (hyperdrive.ts): a charge counts down while flying; at its end the jump (hyperspace.ts)
  let charge: Charge = IDLE;
  const abandon = (): void => { charge = IDLE; };
  /** The jump through hyperspace under way; the system it goes to, once made, and the flight there, once made. */
  let hyper: Hyper = HYPER_IDLE;
  let next: LocalSystem | null = null, nextGame: Game | null = null, nextPrepared = false;
  const jumps: JumpStats[] = [];
  hook({ asterionJumps: jumps, asterionHeld: () => renderer.held }); // for the harness
  let measuring: JumpStats | null = null, tunnelFrom = 0;
  const scratchRel: never[] = [];
  let jumpReserve = false;
  /** A wormhole's throw (D7): the system it was entered from and the far end's wormhole (site index, -1: none, the
   *  arrival is in deep space as a jump's). */
  let wormFrom = -1, wormPartner = -1;
  /** The charge has ended (or a voyage continues in another system, `quiet`): spends the fuel and begins the jump. A
   *  reserve jump goes the same way and spends none; so does a wormhole's (`kind`), which arrives by `partner`. */
  function beginJump(to: number, reserve: boolean, quiet = false, kind: HyperKind = 'jump', partner = -1): void {
    if (!active) return;
    wormFrom = kind === 'wormhole' ? active.galaxy.st.current : -1; wormPartner = kind === 'wormhole' ? partner : -1;
    jumpReserve = reserve; // the fuel is spent at the swap, with the arrival: a page closed in the flash keeps both
    charge = IDLE;
    game.endFight(); refresh();   // hostiles and fights are cleared
    controls.neutral();
    hyper = startHyper(to, quiet, kind);
    next = null; nextGame = null; nextPrepared = false;
    measuring = { to, swapMs: 0, buildMs: 0, tunnelS: 0, arriveWorstMs: 0, arriveGapMs: 0, frames: 0 };
    fade.classList.add('on');
    if (quiet) fade.textContent = active.galaxy.systems[to].name;
    else { fade.classList.add('flash'); fade.textContent = ''; }
    fade.classList.toggle('worm', kind === 'wormhole');
    document.title = 'jumping';
  }
  /** Behind the flash: the system left is let go (its worlds' layers, tiles, far layer and workers) and the new one's
   *  first body is made ready off the main thread. Recorded in the Voyage now, so a page closed in the tunnel
   *  continues there. */
  function swap(to: number): void {
    if (!active) return;
    const t0 = performance.now();
    next = makeSystem(active.galaxy.systems[to], active.galaxy.seed);
    renderer.warmSky(next.skySeed);   // the nebula's bake program compiles while the tunnel runs
    renderer.setSystem(next, scratchRel, 0);
    void renderer.prepare(0).then(() => { nextPrepared = true; });
    if (spendsFuel(hyper)) {
      const d = active.galaxy.dist(active.galaxy.st.current, to);
      active.fuel = fuelAfter(DRIVE, active.fuel, d, jumpReserve);
      // the reserve jump is no longer free: 1 scrap for each unit of fuel the jump would have taken, as much as is held
      if (jumpReserve) active.scrap -= reserveJumpCost(jumpCost(DRIVE, d), active.scrap, true);
    }
    if (wormFrom >= 0) {
      // the far end is known from here on (its record, before the save), and the news has the throw
      if (!active.galaxy.st.visited.includes(to)) active.stats.systems++;
      active.galaxy.arrive(to);
      if (wormPartner >= 0) active.galaxy.recordScan(resolvedKey(wormPartner));
      active.galaxy.news(`WORMHOLE ${active.galaxy.systems[wormFrom].name} -> ${active.galaxy.systems[to].name}`);
    }
    if (store) counted((v, st, now) => onJump(v, st, to, now, (hyper.phase === 'flash' || hyper.phase === 'tunnel') && hyper.quiet)); else active.galaxy.arrive(to);
    if (measuring) measuring.swapMs = performance.now() - t0;
    tunnelFrom = performance.now();
    fade.classList.remove('flash');
    if (hyper.phase === 'tunnel' && !hyper.quiet) {
      fade.classList.add('tunnel');
      if (hyper.kind === 'jump') { const c = tunnelColours((next ?? game.system).tint); fade.style.color = c.fg; fade.style.textShadow = `0 0 6px ${c.glow}`; }   // P6b: the destination star's colour
    }
  }
  /** P6: the arrival card for the system now flown (name, star class, nebula, danger), a CSS fade of 4.5 s. */
  function showCard(): void {
    const el = document.getElementById('card'); if (!el || sortie) return;   // a Sortie has its own banner
    const sys = game.system, tier = dangerTier(active?.galaxy.st.sys[sys.id]?.piracy ?? 0);
    const l = cardLines(sys.name, sys.starName, tier, nebulaSpec(sys.skySeed).type);
    renderer.setGrade(tier);
    el.className = `t${tier}`; el.innerHTML = `<b>${l[0]}</b>${l[1]}\n${l[2]}`;
    void el.offsetWidth; el.classList.add('show');
    game.lanes.post(Lane.Top, Src.Arrival, Prio.Arrival, CARD_S);   // P15a: the TOP lane's slot; a danger line or a higher claim holds it back (cardTick)
  }
  /** P15a: the arrival card stands in the TOP lane's slot (a fixed row under the hints) and is held back (hidden) while another claim holds the lane. */
  const cardEl = document.getElementById('card');
  let cardHeld = false, cardRows = -1;
  function cardTick(): void {
    if (!cardEl) return;
    const held = !game.lanes.shows(Lane.Top, Src.Arrival) && cardEl.classList.contains('show');
    if (held !== cardHeld) { cardHeld = held; cardEl.classList.toggle('held', held); }
    if (renderer.uiRows !== cardRows) { cardRows = renderer.uiRows; cardEl.style.top = `${(topRow(cardRows) * innerHeight / Math.max(1, cardRows)).toFixed(1)}px`; }
  }
  /** In the tunnel, once the first body's land is ready: the flight in the new system, in deep space. Its frames are
   *  drawn under the tunnel, so the sky, the tiles and every world's programs are whole when it lifts. */
  function build(): void {
    if (!next || nextGame || !nextPrepared) return;
    const t0 = performance.now();
    nextGame = new Game(renderer, controls, options, 0, null, params, next, extras);
    game = nextGame; game.radio.on = radioOn;
    game.holding = true;
    game.arriveDeep();
    // thrown by a wormhole whose far end leads back: out of that one's eye
    const far = wormPartner >= 0 ? game.sites.list[wormPartner] : undefined;
    if (far) { const a = wormArrival(far.pos, far.seed, game.system.sun); game.arriveAt(a.pos, a.fwd, a.up); }
    if (pendingDock) { pendingDock = false; placeDocked(); }
    switches = game.flight.switches;
    refresh();
    if (measuring) measuring.buildMs = performance.now() - t0;
  }
  const whole = (): boolean => !!nextGame && renderer.prepared(0) && renderer.settled && renderer.warmed;
  /** Each frame: the jump's phases. Returns whether the picture may be drawn (not while the new system's flight is
   *  still to be made). */
  function hyperTick(seconds: number): boolean {
    if (!hyperBusy(hyper)) return true;
    const r = stepHyper(hyper, Math.min(seconds, 0.1), whole());
    hyper = r.hyper;
    if (r.event === 'swap' && hyper.phase === 'tunnel') swap(hyper.to);
    if (hyper.phase === 'tunnel') {
      build();
      if (!hyper.quiet) drawTunnel(hyper.t, hyper.to, hyper.kind);
    }
    if (r.event === 'arrive') {
      // the tunnel's longest time ran out before the first body was ready: it is made here, on the main thread
      if (!nextGame) { nextPrepared = true; build(); }
      if (measuring) { measuring.tunnelS = (performance.now() - tunnelFrom) / 1000; jumps.push(measuring); }
      fade.classList.remove('on', 'flash'); // 'tunnel' stays until the fade is done
      if (fade.classList.contains('tunnel')) { fade.classList.remove('burst'); void fade.offsetWidth; fade.classList.add('burst'); }   // P6b: the arrival flash
      document.title = 'ready';
      showCard();
      if (active && store) onArrive(active, store, performance.now());
      nextReadout = 0;
      menu.invalidate();
    }
    if (hyper.phase === 'idle' && fade.classList.contains('tunnel')) { fade.classList.remove('tunnel', 'worm', 'burst'); fade.style.color = fade.style.textShadow = ''; fade.textContent = ''; wormFrom = wormPartner = -1; }
    return hyper.phase === 'flash' ? true : hyper.phase === 'exit' || !!nextGame;
  }
  const TUNNEL_PX = 14;
  let tunnelDrawn = 0;
  /** P6b: the map's and the chart's nebula backdrop, made once per system. */
  const backSpec: { seed: number; back: { spec: ReturnType<typeof nebulaSpec>; seed: number } } = { seed: -1, back: { spec: nebulaSpec(1), seed: 1 } };
  /** Harness only (P6b): re-sets a held explosion's age each frame. */
  let boomHold: (() => void) | null = null;
  /** A wormhole's tunnel winds this many radians a second (and is violet: game.html #fade.worm). */
  const WORM_TWIST = 1.4;
  function drawTunnel(t: number, to: number, kind: HyperKind): void {
    const now = performance.now();
    if (now - tunnelDrawn < 33) return; // 30 Hz is plenty for the characters
    tunnelDrawn = now;
    const cols = Math.floor(innerWidth / (TUNNEL_PX * 0.6)), rows = Math.floor(innerHeight / TUNNEL_PX);
    const there = active ? active.galaxy.systems[to].name : '';
    const name = kind === 'wormhole' ? `WORMHOLE  >  ${there}   NO FUEL SPENT` : there ? `HYPERSPACE  >  ${there}` : 'HYPERSPACE';
    fade.textContent = tunnelRows(cols, rows, warpTime(t), to + 1, name, kind === 'wormhole' ? WORM_TWIST : 0, warpAt(t)).join('\n');
  }
  /** Everything of the drive that follows flight time: the charge, the scoop. */
  function driveTick(seconds: number): void {
    scooping = false;
    if (!active || game.title || controls.paused || cover.up || hyperBusy(hyper) || docking || launching) return;
    if (game.dog) { abandon(); return; }
    const ship = game.session.ship;
    if (ship !== seenShip) { seenShip = ship; crushSeen = ship.crushDamage; } // a new flight's ship starts afresh
    if (charge.kind === 'charging' && ship.crushDamage > crushSeen) abandon(); // hull damage cancels
    crushSeen = ship.crushDamage;
    if (charge.kind === 'charging') {
      const was = charge, r = stepCharge(charge, seconds);
      charge = r.charge;
      if (r.done) { beginJump(was.to, was.reserve); return; }
    }
    scooping = inScoopBand(game.flight.world.planet, ship.pos);
    active.fuel = scoop(DRIVE, active.fuel, seconds, scooping);
    if (scooping) { scoopVol += seconds * SCOOP_VOL; if (scoopVol >= 1) { const n = Math.floor(scoopVol); scoopVol -= n; findMaterial(active, 'vol', n); } }
  }
  let crushSeen = 0, seenShip: unknown = null;
  let scooping = false, selSystem = -1;
  /** Volatiles a gas giant's scoop gathers, a second: one whole unit each few seconds (the bay bounds it). */
  const SCOOP_VOL = 0.3; let scoopVol = 0;
  /** The missile magazine, in step between the Voyage (saved, refilled at a station) and the flight's weapon: the weapon's own count
   *  wins when it changed since the last look (a launch); the Voyage's when it changed (a rearm, a load) or a new Game or Voyage began. */
  let ammoGame: unknown = null, ammoVoyage: unknown = null, ammoSeen = 0;
  function syncAmmo(): void {
    const w = game.weapon;
    if (!active) { ammoVoyage = null; ammoGame = game; return; }
    if (game !== ammoGame || active !== ammoVoyage) { ammoGame = game; ammoVoyage = active; w.ammo = ammoSeen = active.missiles; return; }
    if (w.ammo !== ammoSeen) active.missiles = ammoSeen = w.ammo;
    else if (active.missiles !== w.ammo) w.ammo = ammoSeen = active.missiles;
  }
  /** The status block's fuel figures (flightHud.ts): only in a Voyage; the cost is of the system selected on the chart. */
  function driveHud(): void {
    const i = game.hud.input;
    game.showHull = !!active;
    syncAmmo();
    if (!active) { i.fuelMax = 0; i.data = 0; i.scrap = 0; i.parts = 0; i.cargo = 0; i.cargoCap = 0; i.alert = ''; i.ore = 0; i.depleted = false; game.shatter.pool = 0; return; }
    const here = game.system.id === active.galaxy.st.current, left = here ? active.richLeft(game.system.id) : 0;
    game.shatter.pool = left; i.ore = active.ore; i.depleted = here && left <= 0;
    const hz = game.hazards, sv = game.salvage;
    if (game.station.prompt && game.station.canDock && game.approachHud.box.w === 0 && !game.dog && !active.docked && !launching) { i.alert = game.station.prompt; i.alertLevel = 'low'; }
    else if (hz.alert) { i.alert = hz.alert; i.alertLevel = hz.alertLevel; }
    else if (game.approach.line && !game.dog && !active.docked) { i.alert = game.approach.line; i.alertLevel = 'low'; }
    else if (game.travel.on && game.travel.line && !game.dog && !active.docked) { i.alert = game.travel.line; i.alertLevel = 'low'; }
    else if (game.station.prompt && game.approachHud.box.w === 0 && !game.dog && !active.docked && !launching) { i.alert = game.station.prompt; i.alertLevel = 'low'; }
    else if (ambush >= 0 && game.dog) { i.alert = ambushDone ? AMBUSH_CLEARED : AMBUSH_ON; i.alertLevel = ambushDone ? 'low' : 'critical'; }
    else if (sv.alert) { i.alert = sv.alert; i.alertLevel = sv.alertLevel; }
    else if (jobNote && performance.now() < jobNoteUntil) { i.alert = jobNote; i.alertLevel = 'low'; }
    else { i.alert = game.large.alert; i.alertLevel = 'low'; }
    const sel = menu.chartSystem();
    if (sel !== null) selSystem = sel;
    if (selSystem === active.galaxy.st.current || !active.galaxy.systems[selSystem]) selSystem = -1;
    i.fuel = active.fuel; i.fuelMax = DRIVE.fuelMax;
    i.data = active.data; i.scrap = active.scrap; i.parts = active.parts; i.cargo = holdUsed(active); i.cargoCap = active.holdCap; hullHud(i);
    if (!game.dog) { i.hull = active.hull.hull; i.hullMax = MODS.hullMax; i.shield = active.hull.shield; i.shieldMax = SHIP.shieldMax; }
    if (sortie) { i.fuelMax = 0; i.fuel = 0; i.cargoCap = 0; i.data = 0; i.scrap = 0; i.parts = 0; i.ore = 0; }   // a sortie has no fuel, hold or stocks to show
    i.jump = selSystem >= 0 ? jumpCost(DRIVE, active.galaxy.dist(active.galaxy.st.current, selSystem)) : -1;
    i.scoop = scooping ? SCOOP_RATE : 0;
    i.charge = charge.kind === 'charging' ? charge.left : -1;
    i.reserve = charge.kind === 'charging' && charge.reserve;
  }

  /** The ore the rocks gave this frame is taken off the system's pool (kept in the Voyage, so leaving does not refill it). */
  function richTick(): void {
    const sh = game.shatter;
    if (active && sh.spent > 0) active.spendRich(game.system.id, sh.spent);
    sh.spent = 0;
    if (sh.ranOut && active) { game.scanned.announce('ROCKS DEPLETED HERE'); saveNow(); }
  }
  // ---- the Voyage's hull (voyageHull.ts): damage from the flight's counters, recovery, destruction. A dogfight keeps
  // its own hull; when it ends the Voyage keeps the worse of the two (afterFight) and is never killed by it.
  const seen = newSeen();
  let seenFor: unknown = null;
  let fightHaz: FightHazards | null = null;   // one per Game (a jump makes a new Hazards)
  const fought = { on: false, hull: 0, shield: 0, kills: 0, before: 0 };   // one object, reused: no allocation per frame of a fight
  /** The ship is destroyed and the DESTROYED screen is up; `lostData`: the unsold data it cost. */
  let dead = false, lostData = 0, lostBy = -1;
  /** The Sortie being flown or just finished (P7b), or null. While it is set `store` is null. */
  let sortie: SortieLive | null = null;
  /** A fight is on: the Voyage's hull takes the fight's damage so far (before any save; the fight's end applies it again). */
  function settleFight(): void {
    if (active && game.dog) { const p = game.dog.sim.player; afterFight(active.hull, p.hull, p.shield); }
  }
  /** The pilot's death throes (deathSeq.ts): seconds since the hull went, -1 when not dying. */
  let dying = -1; const dueNow: number[] = [];
  function dyingTick(seconds: number): void {
    const from = dying, p = game.session.ship.pos, o = game.flight.origin;
    dying += seconds;
    const n = dueBlasts(from, dying, dueNow);
    for (let k = 0; k < n; k++) {
      const b = BLASTS[dueNow[k]];
      game.weapon.boom(p.x + b.dx, p.y + b.dy, p.z + b.dz, b.r, false, false);
      game.foes.wreckBlast(p.x + o.x + b.dx, p.y + o.y + b.dy, p.z + o.z + b.dz, b.debris, 160);
    }
    if (dying >= DEATH_S) { dying = -1; destroy(); }   // the hull stays hidden behind the DESTROYED screen (dead = false shows it again)
  }
  function hullTick(seconds: number): void {
    if (active && !sortie && !game.title) { achClock += seconds; if (achClock > 1) { achClock = 0; checkAch(); } }
    if (active && !dead && !controls.paused && (cover.up || hyperBusy(hyper) || docking || active.docked) && game.pickups.count > 0) bankPickups();
    if (!active || dead || game.title || controls.paused || cover.up || hyperBusy(hyper) || docking || launching || active.docked) { game.pickups.idle(); game.hazards.idle(); game.salvage.idle(); game.large.idle(); return; }
    const ship = game.session.ship;
    if (dying >= 0) { dyingTick(seconds); return; }
    if (game.dog) {
      game.salvage.idle(); game.large.idle(); game.pickups.idle();
      // the hazard sites act on every ship of the fight (dogHazards.ts); a belt's rocks are the fight's rocks
      active.stamp(performance.now()); game.hazardClock = active.clock;
      game.hazards.load(savedBelt);
      if (!fightHaz || fightHaz.hz !== game.hazards) fightHaz = new FightHazards(game.hazards);
      if (fightHaz.sim !== game.dog.sim) fightHaz.attach(game.dog.sim);
      fightHaz.step(ship, active.clock, seconds, len(ship.vel));
      const p = game.dog.sim.player;
      if (!fought.on) fought.before = active.hull.hull;
      fought.on = true; fought.hull = p.hull; fought.shield = p.shield; fought.kills = p.kills;
      syncSeen(seen, ship); seenFor = ship;   // the fight's own sim counted these
      return;
    }
    if (fought.on) {
      afterFight(active.hull, fought.hull, fought.shield); fought.on = false; syncSeen(seen, ship);
      if (!sortie) game.scanned.announce(fightSummary(fought.kills, fought.before, active.hull.hull, MODS.hullMax, game.station.def ? game.station.name : ''));
    }
    if (ship !== seenFor) { seenFor = ship; syncSeen(seen, ship); }   // a new flight's ship starts afresh
    intake(active.hull, ship, seen);
    active.stats.distance += len(ship.vel) * Math.min(seconds, 0.1);
    hazardTick(seconds, ship);
    if (sortie) { const sh0 = active.hull.shield; stepHull(active.hull, seconds, 0); if (sortie.hard) active.hull.shield = Math.min(active.hull.shield, sh0); }   // a sortie: no passive repair; hard: no shield regeneration
    else stepHull(active.hull, seconds, selfRepairLimit(MODS.hullMax, true));   // a station exists in every Voyage: the hull mends to 25% only, the station does the rest
    if (destroyed(active.hull)) { dying = 0; game.hideShip = true; game.scanned.dismissNews(); dyingTick(0); }   // the hull is hidden at once; the screen comes after the blasts
  }
  // ---- the hazard sites (hazards.ts): the sky is a function of the Voyage's clock, which runs with the frames here
  let boostSeen = NaN;
  function hazardTick(seconds: number, ship: typeof game.session.ship): void {
    const v = active!, hz = game.hazards;
    v.stamp(performance.now());
    game.hazardClock = v.clock;
    hz.load(savedBelt);
    hz.step(v.clock, seconds, ship.pos, len(ship.vel));
    // radiation in the beam (the EM resist is in the figure), a comet's head, a rock struck hard
    if (hz.radiation > 0) hurt(v.hull, hz.radiation * seconds);
    if (hz.contact > 0) { hurt(v.hull, hz.contact); abandon(); }
    // an ion storm: shields out, no recharge, the boost's recharge cut (the scan's slowing is in scanTick)
    stormOut(v.hull, hz.storm);
    if (destroyed(v.hull)) return;   // the ship is lost on this frame: no jump, no ambush, nothing more (hullTick destroys it)
    if (hz.storm > STORM_LEVEL) {
      if (boostSeen === boostSeen && ship.boostE > boostSeen) ship.boostE = boostSeen + (ship.boostE - boostSeen) * STORM_BOOST_K;
      boostSeen = ship.boostE;
    } else boostSeen = NaN;
    // a rock stopped the ship: out to its surface, most of the speed gone, and a cruise ended
    if (hz.bounced) {
      ship.pos.x = hz.push.x; ship.pos.y = hz.push.y; ship.pos.z = hz.push.z;
      Object.assign(ship.prevPos, ship.pos);
      ship.vel.x *= 0.15; ship.vel.y *= 0.15; ship.vel.z *= 0.15; ship.cruising = false;
      game.session.moved();
    }
    if (hz.scrap > 0) {
      // the chip flies off as scrap to be picked up (the site's 80 stay capped: `gathered` is the record, kept at once)
      game.pickups.spawn(PickKind.Scrap, hz.chip.x, hz.chip.y, hz.chip.z, hz.scrap);
      for (let i = 0; i < hz.gathered.length; i++) if (hz.gathered[i] > 0) v.setTaken(game.system.id, 'b', i, hz.gathered[i]);
    }
    salvageTick(seconds, ship);
    pickupTick(seconds, ship);
    largeTick(seconds, ship);
  }

  // ---- pickups (pickups.ts): stepped with the flight, the credits handed to the Voyage, one batched line when taken
  const pickToast = new PickupToast();
  function pickupTick(seconds: number, ship: typeof game.session.ship): void {
    game.pickups.step(seconds, ship.pos, MODS.magnet);
    if (game.pickups.scrap + game.pickups.heal + game.pickups.ammo + game.pickups.ore > 0) director.fx(Fx.Pickup);
    handPickups(seconds);
  }
  /** The materials bay is full: what does not fit is left behind (said at most every few seconds). */
  let bayNoteAt = -99;
  function bayFull(): void { const t = performance.now(); if (t - bayNoteAt > 4000) { bayNoteAt = t; game.scanned.announce('MATERIALS BAY FULL'); } }
  /** Volatiles or crystals found (whole units, as far as the bay holds them): said, and the bay-full note when some were lost. */
  function findMaterial(v: Voyage, kind: 'vol' | 'crys', n: number): void {
    if (sortie) return;   // a sortie reads and writes none of the Voyage's stocks
    const kept = kind === 'vol' ? v.collectVolatiles(n) : v.collectCrystals(n);
    if (kept > 0) game.scanned.announce(`+${kept} ${kind === 'vol' ? 'VOLATILES' : 'CRYSTALS'}`);
    if (kept < n) bayFull();
  }
  function handPickups(seconds: number): void {
    const v = active!, pk = game.pickups, scrap = pk.scrap + pk.bankScrap, heal = pk.heal + pk.bankHeal, ore = pk.ore + pk.bankOre;
    if (sortie) { sortiePickups(v, pk, heal, ore); return; }
    if (scrap > 0) v.collect(scrap);
    if (ore > 0) { const kept = v.collectOre(ore); if (kept < ore - 0.01) bayFull(); }
    if (heal > 0) v.hull.hull = mend(v.hull.hull, heal, MODS.hullMax);
    pickToast.note(pk.scrap, pk.heal, pk.ore);
    pk.flush();
    const line = pickToast.step(seconds);
    if (line) game.scanned.announce(line);
  }
  /** Everything out is credited as it stands (a dock, a jump, a destruction, a new flight). */
  function bankPickups(): void {
    if (!active) { game.pickups.clear(); return; }
    game.pickups.bankAll(); handPickups(0);
  }

  // ---- the large sites (largeSites.ts): a wormhole's eye throws the ship on, free; a megastructure is reached along its arc
  function largeTick(seconds: number, ship: typeof game.session.ship): void {
    const v = active!, lg = game.large;
    lg.step(seconds, ship.pos);
    if (lg.reached >= 0) {
      const r = resolveSite(v.galaxy, game.system, lg.reached);
      if (r) { game.scanned.announce(r.text); v.noteScan(game.system.id); saveNow(); }
    }
    if (lg.entered >= 0 && !game.dog && !hyperBusy(hyper) && game.system.id === v.galaxy.st.current) enterWormhole(lg.entered);
  }
  /** Through a wormhole's eye: both ends known, the throw to its far system by the hyperspace path, no fuel. */
  function enterWormhole(i: number): void {
    const v = active!, l = wormLink(v.galaxy.systems, game.system.id, i);
    if (!l) return;
    abandon();
    v.galaxy.recordScan(resolvedKey(i));
    v.noteScan(game.system.id);
    beginJump(l.to, false, false, 'wormhole', l.partner);
  }

  // ---- the salvage and story sites (salvage.ts): the beacon's salvage and ambush, the derelict's hull, the caches, the nomads
  const AMBUSH_ON = 'AMBUSH - DESTROY THE RAIDERS (F LEAVES)', AMBUSH_CLEARED = 'AMBUSH CLEARED - F LEAVES THE FIGHT';
  /** The beacon whose ambush is on (-1 none), the system it is in, and whether its raiders are down. `ambushMs`: the last start's cost. */
  let ambush = -1, ambushSys = -1, ambushDone = false, ambushMs = 0, ambushParts = '';
  const saveNow = (): void => { counted(onScan); };
  /** The first audio context of a page costs about 60 ms to open, which an ambush's start must not pay: one is opened and
   *  closed in an idle moment on the way to a beacon, so the fight's own opens at once. */
  let audioWarm = false;
  function warmAudio(): void {
    audioWarm = true;
    const AC = (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return;
    const open = (): void => { try { void new AC().close(); } catch { /* none */ } };
    const idle = (window as unknown as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback;
    if (idle) idle(open); else setTimeout(open, 200);
  }
  const savedPieces = (i: number): number => active ? active.takenAt(game.system.id, 'p', i) : 0;
  const savedBelt = (i: number): number => active ? active.takenAt(game.system.id, 'b', i) : 0;
  function salvageTick(seconds: number, ship: typeof game.session.ship): void {
    const v = active!, sv = game.salvage;
    sv.loadPieces(savedPieces);
    sv.step(v.clock, seconds, ship.pos);
    if (!audioWarm && sv.alert === SALVAGE_ALERT.beacon) warmAudio();
    const pk = game.pickups, cacheScrap = sv.cache >= 0 ? CACHE_SCRAP : 0, cacheHeal = sv.cache >= 0 ? CACHE_HEAL : 0;
    if (sv.scrap > cacheScrap || sv.heal > cacheHeal) {
      // the derelict's pieces, between the hull and the ship (and its repair at the fourth)
      pk.spawnScrap(sv.scrapAt.x, sv.scrapAt.y, sv.scrapAt.z, sv.scrap - cacheScrap);
      pk.spawn(PickKind.Repair, sv.scrapAt.x, sv.scrapAt.y, sv.scrapAt.z, sv.heal - cacheHeal);
      for (let i = 0; i < sv.pieces.length; i++) if (sv.pieces[i] > 0) v.setTaken(game.system.id, 'p', i, sv.pieces[i]);
    }
    if (sv.cache >= 0) {
      // the cache's scrap and repair fly out of it; no room in the record: no pay
      if (v.galaxy.recordScan(cacheKey(sv.cache))) {
        const at = game.salvage.caches.findIndex(c => c.n === sv.cache), r = game.salvage.cacheRel[at];
        pk.spawnScrap(r.x, r.y, r.z, CACHE_SCRAP); pk.spawn(PickKind.Repair, r.x, r.y, r.z, CACHE_HEAL);
        game.scanned.announce('CARGO CACHE OPENED - FLY THROUGH THE SCRAP');
      }
      saveNow();
    }
    if (sv.beacon >= 0) beaconReached(sv.beacon);
    if (sv.derelict >= 0) {
      const r = resolveSite(v.galaxy, game.system, sv.derelict);
      const np = r ? partsReward(game.sites.list[sv.derelict].seed) : 0;   // once per site: resolveSite is null after the first
      v.findParts(np);
      game.scanned.announce(`HULL SALVAGED +${DERELICT_SCRAP} SCRAP${np ? ` +${np} RELICS` : ''}${r ? ' - ' + r.text : ''}`);
      v.noteScan(game.system.id); saveNow();
    }
    if (sv.nomad >= 0) {
      const r = resolveSite(v.galaxy, game.system, sv.nomad);
      const t = nomadTrade(v, game.system.id, sv.nomad, game.sites.list[sv.nomad].seed);
      game.scanned.announce(t && t.n > 0 ? `NOMADS BUY ${t.n} ${GOOD_NAMES[t.com]} AT ${t.each}: +${t.scrap} SCRAP` : t ? `NOMADS WANT ${GOOD_NAMES[t.com]} AT ${t.each} - COME BACK WITH SOME` : 'NOMAD FLEET: NEUTRAL TRADERS, THEY WILL NOT FIRE');
      if (r || (t && t.n > 0)) { v.noteScan(game.system.id); saveNow(); }
    }
  }
  function beaconReached(i: number): void {
    const v = active!, first = v.galaxy.recordScan(salvagedKey(i)), idle = !game.dog;
    if (first) v.collect(BEACON_SCRAP);
    if (first && ambushAt(game.sites.list[i].seed) && idle && !safeStart()) {
      // half the time the beacon was bait: raiders, by the existing fight (F's own start)
      const t0 = performance.now();
      game.startFight(); const t1 = performance.now(); game.dog?.audio?.unlock(); const t2 = performance.now(); refresh();
      ambushMs = performance.now() - t0; ambushParts = `${(t1 - t0).toFixed(1)}/${(t2 - t1).toFixed(1)}/${(performance.now() - t2).toFixed(1)}`;
      ambush = i; ambushSys = game.system.id; ambushDone = false;
      saveNow();
      return;
    }
    settleBeacon(i, first ? `DISTRESS BEACON: SALVAGED +${BEACON_SCRAP} SCRAP` : 'DISTRESS BEACON: NOTHING LEFT TO SALVAGE');
  }
  /** A distress beacon scanned (M5d H1): a SIGNAL one is finished by it (its data paid, its lore kept, and it is gone); a SIGNAL+SALVAGE
   *  one now takes its salvage (scan.ts offers the scan, salvage.ts waits for it). */
  function beaconScanned(i: number): void {
    const v = active, s = game.sites.list[i];
    if (!v || !s || game.system.id !== v.galaxy.st.current) return;
    if (beaconNeedsSalvage(beaconKindOf(s.seed))) { game.scanned.announce('SIGNAL DECODED - FLY IN TO SALVAGE THE WRECK'); return; }
    const r = resolveSite(v.galaxy, game.system, i);
    game.scanned.announce(`BEACON SIGNAL DECODED${r && r.frag >= 0 ? ' - ' + r.text : ''}`); v.noteScan(game.system.id); saveNow();
  }
  function settleBeacon(i: number, text: string): void {
    const v = active;
    if (!v || game.system.id !== v.galaxy.st.current) return;
    resolveSite(v.galaxy, game.system, i);
    game.scanned.announce(text); v.noteScan(game.system.id); saveNow();
  }
  /** Hostiles destroyed in fights (ambush and F) in a Voyage count for the hunt jobs of the system flown, from where the fight's own
   *  counter stood when it was first seen; one line when a job moved (at most one per change). */
  let killsFight: unknown = null, killsSeen = 0, jobNote = '', jobNoteUntil = 0;
  /** What a fight's kills left (capped: pickups.ts), spawned where the ship is when the fight ends. */
  let fightAmbush = false, fightDrops = newDrops(), dropScrap = 0, dropRepair = 0, dropSeed = 1;
  function killTick(): void {
    const d = game.dog;
    if (!active || dead || !d) {
      if (killsFight && active && !dead && (dropScrap > 0 || dropRepair > 0)) {
        const sp = game.session.ship.pos, pk = game.pickups;
        pk.spawnScrap(sp.x, sp.y + 80, sp.z, dropScrap);
        pk.spawn(PickKind.Repair, sp.x, sp.y - 80, sp.z, dropRepair);
      }
      if (killsFight) { dropScrap = dropRepair = 0; fightDrops = newDrops(); }
      killsFight = null; return;
    }
    const k = d.sim.player.kills;
    if (d !== killsFight) { killsFight = d; killsSeen = k; fightDrops = newDrops(); dropScrap = dropRepair = 0; fightAmbush = ambush >= 0 && ambushSys === game.system.id; return; }
    if (k < killsSeen) { killsSeen = k; return; }
    if (k === killsSeen) return;
    const n = k - killsSeen; killsSeen = k;
    // an F fight is practice: it drops nothing and counts for hunts only where piracy is high (jobs.creditKills); an ambush or a
    // kill that counted for a hunt drops the capped scrap and sometimes a repair (never ammunition: missiles are M6)
    const counted = creditKills(active, n, game.system.id, !fightAmbush), drops = fightAmbush ? n : counted;
    for (let q = 0; q < drops; q++) {
      dropScrap += killScrap(fightDrops);
      dropSeed = (Math.imul(dropSeed, 1103515245) + 12345 + k) >>> 0;
      dropRepair += killRepair(fightDrops, d.sim.player.hull / Math.max(1, MODS.hullMax), (dropSeed >>> 8) / 16777216);
    }
    if (counted > 0) {
      const j = active.jobs.find(x => x.kind === 1 && x.from === game.system.id);
      if (j) { jobNote = `HUNT ${jobProgress(active, j)}`; jobNoteUntil = performance.now() + 6000; }
    }
    saveNow();
  }
  /** An ambush runs until its raiders are down (the site resolves) or the fight ends some other way (it resolves then). */
  function ambushTick(): void {
    if (ambush < 0) return;
    const d = game.dog;
    if (d && game.system.id === ambushSys) {
      if (!ambushDone && d.sim.player.kills >= Math.min(AMBUSH_FOES, d.sim.count)) {
        ambushDone = true; settleBeacon(ambush, `AMBUSH CLEARED - SALVAGED +${BEACON_SCRAP} SCRAP`);
      }
      return;
    }
    if (!ambushDone && game.system.id === ambushSys) settleBeacon(ambush, `AMBUSH OVER - SALVAGED +${BEACON_SCRAP} SCRAP`);
    ambush = -1;
  }
  hook({ asterionHurt: (n: number, through = true) => { if (active) hurt(active.hull, n, through); } }); // for the harness
  /** Saved at once in its relaunched state (a reload then continues at HELIX); the screen waits for the pilot. */
  function destroy(): void {
    if (!active) return;
    if (sortie) { sortie.run.fail(); sortieFinish(); return; }
    bankPickups();
    dead = true; lostData = active.data; guideDeaths++;
    lostBy = deathBy >= 0 && active.clock - deathAt < 10 ? deathBy : -1;
    abandon();
    onDestroyed(active, store ?? { getItem: () => null, setItem: () => { /* no store */ }, removeItem: () => { /* no store */ } }, performance.now());
    game.halt();
    menu.open('destroyed', performance.now());
    document.exitPointerLock?.();
  }

  /** A surface find collected (surfaceSignals.ts): recorded in the scan list (version safe, apart from the survey), its data or
   *  scrap taken, a ship log kept when it has one, the scan card and a line. */
  function collectSignal(i: number): void {
    const v = active!, sg = game.signals, s = sg.list[i], g = v.galaxy, b = game.system.bodies[sg.body];
    if (!g.recordScan(signalKey(sg.body, s.n))) return;
    v.data += s.data;
    if (s.scrap > 0) {   // a wreck's scrap (and sometimes a repair) drifts out of it, round the ship
      const sp = game.session.ship.pos;
      game.pickups.spawnScrap(sp.x, sp.y + 60, sp.z, s.scrap);
      if (s.kind === SignalKind.Wreck && s.seed < WRECK_REPAIR_BELOW) game.pickups.spawn(PickKind.Repair, sp.x, sp.y - 60, sp.z, WRECK_REPAIR);
    }
    const np = s.kind === SignalKind.Wreck ? partsReward(s.seed) : 0;   // a wreck's parts, once: the scan record above refuses a second
    v.findParts(np);
    let logged = false;
    if (s.log && !g.st.logs.includes(s.log)) { g.st.logs.push(s.log); if (g.st.logs.length > 24) g.st.logs.shift(); logged = true; }
    const reward = s.kind === SignalKind.Wreck ? `+${s.scrap} SCRAP +${np} RELICS` : `+${s.data} DATA`, n = sg.collected();
    game.scanned.showFind(s.name, `${b.name} ${b.label}`, [s.line, reward, ...(logged ? ['SHIP LOG RECOVERED'] : []), `SURFACE FINDS HERE ${n}`],
      s.kind === SignalKind.Wreck ? '%' : '+', [0.5, 1.5, 1.3], `${s.name} COLLECTED   ${reward}`);
    v.noteScan(game.system.id);
    saveNow();
  }

  const LISTENING = 'LISTENING...';
  // ---- scanning (scan.ts): hold Q in a Voyage; nothing of it exists in Free flight or a fight
  const shipScan = new ShipScan(), foeScan = new ShipScan();
  /** A foe can be scanned from this far. */
  const FOE_SCAN_RANGE = 4_000, TRAFFIC_SLOTS = TRAFFIC_CAP;
  let trafficOff = false;   // harness only: asterionTrafficOff
  const SHIP_GLYPH = ['■', '◆', '▲', '✦'] as const, SHIP_RGB: [number, number, number] = [0.75, 0.75, 0.85];
  /** The ambient ships (traffic.ts) at the Voyage's clock, the player's place in the system's coordinates. Docked they stand
   *  still with the clock (a frozen picture behind the panel); in a fight, a jump or a menu they are off. */
  function trafficTick(seconds: number): void {
    const tr = game.traffic;
    if (!tr.enabled) { if (shipScan.progress > 0) shipScan.reset(); return; }
    if (!active || dead || game.title || hyperBusy(hyper)) return;
    const o = game.flight.origin, p = game.session.ship.pos, ps = trafficAt;
    ps.x = p.x + o.x; ps.y = p.y + o.y; ps.z = p.z + o.z;
    // the fly-bys (trafficPass.ts) take their line from the pilot as each window opens; none while docked
    const sh = game.session.ship; pilotNow.vel = sh.vel; noseOf(pilotNow.nose, sh.q); qRotate(pilotNow.up, sh.q, UP_Y);
    const mn = game.flight.world.moon?.body, tm = tr.moon; if (mn) { tm.x = mn.center.x + o.x; tm.y = mn.center.y + o.y; tm.z = mn.center.z + o.z; tm.r = mn.radius; } else tm.r = 0;
    tr.step(active.clock, controls.paused ? 0 : seconds, ps, active.docked ? null : pilotNow);
  }
  const trafficAt = { x: 0, y: 0, z: 0 }, UP_Y = v3(0, 1, 0);
  const pilotNow = { vel: v3(), nose: v3(), up: v3() };

  // ---- the hostiles of the system flown (foes.ts, M6 I4): configured once a visit from its piracy and faction; stepped at the
  // Voyage's clock like the traffic (still behind a panel, off in a fight, Free flight, a jump, the title); the damage they do goes
  // to the Voyage's hull, the standing follows the shots and the kills, and each kill of the pilot's leaves its loot
  let foesOff = false, foesFrozen = false, foesWere = false, killSeen = 0, penSeen = 0, clearSeen = 0;
  const foeAt = { x: 0, y: 0, z: 0 }, stationAt = { x: 0, y: 0, z: 0 }, foeLoot = newLoot();
  /** The height of a system point over the active world's ground or sea, for the hostiles' floor (foes.ts `ground`, B3). */
  const gpos = v3();
  const foeGround = (x: number, y: number, z: number, up: Vec3): number => {
    const pl = game.flight.world.planet, o = game.foes.org, c = pl.center;
    gpos.x = x - o.x; gpos.y = y - o.y; gpos.z = z - o.z;
    const dx = gpos.x - c.x, dy = gpos.y - c.y, dz = gpos.z - c.z, d = Math.hypot(dx, dy, dz) || 1;
    if (pl.kind === 'gas' || d > pl.radius + pl.relief * 1.5 + 400) return Infinity;
    up.x = dx / d; up.y = dy / d; up.z = dz / d;
    return altitude(pl, gpos);
  };
  // ---- the first-hour guide (onboard.ts): what the pilot is told to do next, a few times a second
  let guideFlown = 0, guideBoosted = false, guideDeaths = 0, guideClock = 0, guideSteps = 0, guideTips = 0, guideShown = '';
  /** The kind of hostile that last hurt the pilot and when (Voyage clock): the DESTROYED screen names it. */
  let deathBy = -1, deathAt = -99;
  const targetCache = { seed: -1, id: -1 };
  /** The contract whose destination was last set as the target in-system (memory only: one pin per offer, a cleared target stays cleared). */
  let pinnedJob = '';
  /** The survey world named `name` as the target, when it is in this system. */
  function pinBody(name: string): boolean {
    const i = game.system.bodies.findIndex(b => bodyName(b) === name);
    if (i < 0 || !game.setCourse(i)) return false;
    return true;
  }
  const jobWords = (j: { kind: number; units: number; com: number; bodyName: string }): string =>
    j.kind === 0 ? `DELIVER ${j.units} ${GOOD_NAMES[j.com] ?? 'GOODS'}` : `CHART ${j.bodyName}`;
  /** The first hour is safe: no pack and no ambush before the second station is docked at (or 20 minutes), review P1/P3. */
  const safeStart = (): boolean => !!active && starterSafe(active);
  function guideTick(seconds: number): void {
    const v = active;
    guide.update(controls.paused ? 0 : seconds);
    if (!v || guide.off || game.title || dead) return;
    const flying = !controls.paused && !cover.up && !hyperBusy(hyper) && !docking && !launching && !v.docked && !game.dog;
    if (flying) guideFlown += seconds;
    guideClock += seconds;
    if (guideClock < 0.25) return;
    guideClock = 0;
    const c = gctx, g = v.galaxy;
    let job: (typeof v.jobs)[number] | undefined;
    for (let i = 0; i < v.jobs.length; i++) if (v.jobs[i].kind === 0) { job = v.jobs[i]; break; }
    if (targetCache.seed !== g.seed) { targetCache.seed = g.seed; targetCache.id = starterTarget(g.seed)?.id ?? -1; }
    c.docked = v.docked; c.flying = flying; c.flown = guideFlown; c.here = g.st.current; c.hereName = game.system.name;
    let work: (typeof v.jobs)[number] | undefined;   // the job the guide follows: a delivery, a survey or a hunt
    for (let i = 0; i < v.jobs.length; i++) if (v.jobs[i].kind !== 1 || !work) { work = v.jobs[i]; if (work.kind !== 1) break; }
    c.jobKind = work ? work.kind : -1; c.jobSystem = work ? work.to : -1; c.jobSystemName = work ? g.systems[work.to]?.name ?? '' : '';
    c.jobText = work ? jobWords(work) : ''; c.jobDone = work ? work.got : 0; c.jobNeed = work ? work.kills : 0;
    c.touch = touch.on; c.travelOn = game.travel.on && game.travel.state !== 'hold'; c.targetSet = game.target.index >= 0;
    game.jobGoal = work && work.kind !== 1 && g.systems[work.to] ? { system: work.to, text: jobWords(work) } : null;
    if (work && work.kind !== 1 && game.system.id === work.to && pinnedJob !== work.key && flying) {
      if (work.kind === 0 ? game.pinStation() : pinBody(work.bodyName)) { pinnedJob = work.key; game.scanned.announce(work.kind === 0 ? 'CONTRACT STATION SET AS TARGET' : 'SURVEY WORLD SET AS TARGET'); }
    }
    c.target = job ? job.to : targetCache.id;
    const ts = g.systems[c.target];
    c.targetName = ts ? ts.name : ''; c.stationName = game.station.shown ? game.station.name : '';
    c.stationDist = game.station.shown ? game.approachHud.input.distance : Infinity;
    c.hostiles = game.foes.hostiles; c.charging = charge.kind === 'charging'; c.boosted = guideBoosted;
    c.fuel = v.fuel; c.scooping = scooping; c.relaunched = guideDeaths > 0;
    let need = 0;
    for (let i = 0; i < g.systems.length; i++) if (i !== g.st.current) { const d = g.dist(g.st.current, i); if (d <= DRIVE.range) { const f = jumpCost(DRIVE, d); if (need === 0 || f < need) need = f; } }
    c.fuelNeed = need;
    guide.refresh(v, c);
    if (guide.line !== guideShown) { guideShown = guide.line; if (v.docked) menu.invalidate(); }   // P15b: the station screens show the line, so they are laid out again when it changes
    if (guide.save.steps !== guideSteps || guide.save.tips !== guideTips) { guideSteps = guide.save.steps; guideTips = guide.save.tips; saveNow(); }
  }
  function foeTick(seconds: number): void {
    const fs = game.foes, v = active;
    fs.ground = foeGround;
    game.sortieRun = sortie && !sortie.ended ? sortie.run : null;
    if (sortie) { sortieTick(seconds); return; }
    const here = !!v && !dead && game.system.id === v.galaxy.st.current;
    fs.enabled = here && !game.dog && !game.title && !foesOff && !safeStart();
    if (fs.enabled && !foesWere) fs.arrive();
    foesWere = fs.enabled;
    if (!fs.enabled || !v) { fs.step(0, 0, foeAt, foeAt, null); game.nav.view.relation = 0; return; }
    const g = v.galaxy, sid = game.system.id, info = g.systems[sid], faction = info?.faction ?? 0;
    if (!fs.configured || fs.system !== sid) { fs.spent = v.packs; fs.configure(g.seed, sid, g.st.sys[sid]?.piracy ?? 0, faction, factionWord(g.factions[faction] ?? '')); killSeen = fs.kills; penSeen = fs.penalties; clearSeen = fs.clears; }
    const rel = relationOf(v.rep[faction] ?? 0, fs.flagged);
    fs.relation = rel; game.nav.view.relation = rel;
    const frozen = foesFrozen || v.docked || game.holding || controls.paused || hyperBusy(hyper) || cover.up;
    const o = game.flight.origin, p = game.session.ship.pos;
    foeAt.x = p.x + o.x; foeAt.y = p.y + o.y; foeAt.z = p.z + o.z;
    const st = game.station.shown ? game.station.rel : null;
    if (st) { stationAt.x = st.x + o.x; stationAt.y = st.y + o.y; stationAt.z = st.z + o.z; }
    fs.step(frozen ? 0 : Math.min(seconds, 0.1), v.clock, foeAt, game.session.ship.vel, st ? stationAt : null);
    if (fs.damage > 0 && !destroyed(v.hull)) hurt(v.hull, fs.damage);
    if (fs.damage > 0) { deathBy = fs.lastBy; deathAt = v.clock; game.travel.cancel('HULL HIT'); }
    if (fs.damage > 0 || fs.kills > killSeen) game.scanned.dismissNews();   // a fight clears the travel messages (B6)
    if (fs.news) { game.scanned.announce(fs.news); fs.news = ''; }
    if (fs.radio) { game.scanned.radio(fs.radio); fs.radio = ''; }
    let changed = false;
    // shots on ships not at war: standing lost (spread to the faction's friends, as the station's jobs do)
    for (; penSeen < fs.penalties; penSeen++) { applyRep(v.rep, faction, -SHOT_COST, g.st.rel); changed = true; }
    // kills: loot from the pilot's own (pickups where it died; data and relics straight in), counted for hunts and the stats,
    // standing for pirates killed in the faction's space; every kill in the feed
    if (fs.kills - killSeen > KILL_RING) killSeen = fs.kills - KILL_RING;
    for (; killSeen < fs.kills; killSeen++) {
      const r = killSeen % KILL_RING, kind = fs.killKind[r] as FoeKind, pirate = fs.killOwner[r] < 0, mine = fs.killMine[r] === 1, hostile = fs.killSide[r] === 0;
      if (!hostile) { game.scanned.radio(`PATROL DOWN - ${fs.factionWord}`); continue; }
      lootOf(kind, hash4(g.seed, sid, killSeen, 7), hash4(g.seed, sid, killSeen, 8), foeLoot, fs.tier);
      if (!pirate) { foeLoot.ore = 0; foeLoot.data = 0; foeLoot.relics = 0; }
      if (!mine) { foeLoot.data = 0; foeLoot.relics = 0; }
      const x = fs.killX[r] - o.x, y = fs.killY[r] - o.y, z = fs.killZ[r] - o.z;
      game.pickups.spawnScrap(x, y, z, foeLoot.scrap);
      if (foeLoot.ore > 0) game.pickups.spawn(PickKind.Ore, x, y + 30, z, foeLoot.ore);
      if (foeLoot.data > 0) v.data += foeLoot.data;
      if (foeLoot.relics > 0) v.findParts(foeLoot.relics);
      if (mine) {
        creditKills(v, 1, sid, false);
        if (kind === FoeKind.Dreadnought) { addBoss(v.stats); findMaterial(v, 'crys', 3); }
        if (pirate) applyRep(v.rep, faction, kind === FoeKind.Dreadnought ? DREAD_GAIN : KILL_GAIN, g.st.rel);
        const j = v.jobs.find(x => x.kind === 1 && x.from === sid);
        if (j) { jobNote = `HUNT ${jobProgress(v, j)}`; jobNoteUntil = performance.now() + 6000; }
      }
      game.foeHud.feed.push(killLine(kind, pirate ? 'PIRATE' : fs.factionWord, foeLoot));
      changed = true;
    }
    // a whole pack cleared pays a bounty by the danger of the system (P3)
    for (; clearSeen < fs.clears; clearSeen++) {
      v.scrap += fs.clearPay; v.stats.scrap += fs.clearPay;
      game.foeHud.feed.push(`PACK CLEARED  +${fs.clearPay} SCRAP BOUNTY`); game.foeHud.note(`PACK CLEARED  +${fs.clearPay} SCRAP`); changed = true;
    }
    if (changed) saveNow();
  }
  /** A finished scan of a foe: its card (kind, hull, threat, hint). */
  function foeScanned(i: number): void {
    const fs = game.foes;
    if (!fs.live[i]) return;
    const c = foeCard(fs.kind[i] as FoeKind, fs.name[i], fs.owner[i] < 0 ? 'PIRATE' : fs.factionWord, fs.hp[i], fs.side[i] === 0);
    game.scanned.showFind(c.name, c.body, c.lines, '◆', fs.side[i] === 0 ? [1.9, 0.3, 0.25] : [0.4, 1.7, 0.55], `SCANNED ${c.name}`);
  }
  // ---- the Sortie (P7b): a scored run of this same flight and combat. `store` is null for its whole length, so no path of the Voyage writes; only
  // sortieSave.ts's own key and, once at the end, the Needle's tier in the Voyage save (shareTier) are written. The ship is any hull at a fixed loadout.
  let sdata: SortieData = emptyData(), sNote = '', sLoaded = false;
  const spick = { hull: 'wren', hard: false, seedMode: 'random' as 'random' | 'daily' | 'typed', typed: 0, rnd: randomSeed() };
  function sortieRecords(): SortieData {
    if (sLoaded) return sdata;
    sLoaded = true;
    const l = realStore ? loadSortie(realStore) : { kind: 'none' as const, data: emptyData() };
    sdata = l.data;
    if (l.kind === 'aside') sNote = l.reason === 'newer' ? 'The sortie records are from a newer game: kept, and this session\'s scores are not saved.' : 'The sortie records could not be read; a copy is kept.';
    return sdata;
  }
  const sortieSeed = (): number => (spick.seedMode === 'daily' ? dailySeed(dateKey()) : spick.seedMode === 'typed' && spick.typed > 0 ? spick.typed : spick.rnd);
  const nameOf = (id: string): string => shipById(id).name;
  const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t) % 60).padStart(2, '0')}`;
  function sortieView(): NonNullable<MenuView['sortie']> {
    const d = sortieRecords(), S = sortie, seed = sortieSeed(), hard = spick.hard;
    const b = d.best[runKey(seed, hard)], bd = spick.seedMode === 'daily' ? d.best[dayKey(dateKey(), hard)] : undefined;
    const best = b ? `BEST ON THIS SEED ${b.score}  (${b.victory ? 'WON' : `${b.stage} OF ${STAGES}`}, ${nameOf(b.hull)})${bd ? `   TODAY ${bd.score}` : ''}` : 'NO RUN ON THIS SEED YET';
    return {
      hull: spick.hull, hulls: HULL_IDS.map(id => [id, nameOf(id)] as const), hard, seedMode: spick.seedMode, seed, date: dateKey(), typed: spick.typed > 0,
      best, top: d.top.slice(0, 3).map((r, i) => `${i + 1}. ${r.score}  ${nameOf(r.hull)}  ${r.hard ? 'HARD' : 'NORMAL'}  ${r.victory ? 'WON' : `${r.stage} OF ${STAGES}`}  SEED ${r.seed}`),
      ach: `ACHIEVEMENTS ${d.ach.length} OF ${SORTIE_ACH.length}`, note: sNote,
      run: S && !S.ended ? { stage: `STAGE ${S.run.stage + 1} OF ${STAGES}  ${OBJ_NAME[S.run.cur.obj]}`, score: String(S.run.shown) } : undefined,
      end: S?.ended ? S.end : undefined,
    };
  }
  /** A new sortie: everything of a flight begun anew, in a system the seed picks, in deep space; the voyage save is not touched. */
  function sortieBegin(seed: number, hard: boolean, hull: string, daily: string): void {
    settleFight();
    store = null;
    const v = newVoyage(seed);
    v.docked = false; v.docks.length = 0; v.ship = hull; v.owned = ['wren', hull].filter((x, i, a) => a.indexOf(x) === i);
    v.levels.fill(2); for (const i of [0, 5, 6, 7]) v.levels[i] = 3;   // a standard loadout: every weapon open, the rest at level 2
    v.scrap = 0; v.missiles = 6;
    guide.save = v.guide; guide.setOff(true); guideFlown = 0; guideBoosted = false; guideDeaths = 0; deathBy = -1;
    active = v; applyShip();
    v.fuel = v.fuelMax; v.hull.hull = MODS.hullMax; v.hull.shield = SHIP.shieldMax; v.hull.calm = 1e9;
    const run = new SortieRun(seed, hard), self = { lost: 0, hullFrac: 1, shieldFrac: 1, ammoFrac: 1, hs: -1 };
    sortie = { run, seed, hard, hull, daily, ended: false, fx: Object.assign(self, {
      say: (t: string): void => game.scanned.announce(t),
      drop: (kind: PickKind, x: number, y: number, z: number, val: number): void => { const o = game.flight.origin; game.pickups.spawn(kind, x - o.x, y - o.y, z - o.z, val); },
      restock: (h: boolean): void => {
        const sp = game.session.ship.pos, pk = game.pickups;
        if (!h) pk.spawn(PickKind.Repair, sp.x, sp.y + 90, sp.z + 40, 15);
        pk.spawn(PickKind.Ammo, sp.x, sp.y - 90, sp.z - 40, h ? 1 : 2); pk.spawn(PickKind.Ore, sp.x + 60, sp.y, sp.z, 14);
      },
    }) };
    charge = IDLE; crushSeen = 0;
    dead = false; dying = -1; game.hideShip = false; fought.on = false; seenFor = null; ambush = -1; menu.forget(); game.foes.reset(); game.approach.reset(); game.travel.reset(); game.salvage.reset(); game.traffic.reset(); shipScan.reset(); game.pickups.clear(); game.signals.reset(); game.hazards.dispose(); game.large.reset();
    voyageNote = null; docking = null; launching = null; repairedNow = false; pendingDock = false;
    game.foes.scripted = true; game.foes.hpMul = hard ? 1.4 : 1; foesWere = false;
    game.title = false;
    menu.open('pause', performance.now());
    refresh();
    const n = v.galaxy.systems.length, at = n > 1 ? 1 + Math.floor(hash4(seed, 77, 0, 0) * (n - 1)) : 0;
    beginJump(at, false, true);
    capture();
  }
  /** Each frame of a sortie in place of the Voyage's hostiles: the foes are configured and stepped, their damage goes to the hull, the director plays. */
  function sortieTick(seconds: number): void {
    const S = sortie!, run = S.run, fs = game.foes, v = active!, fx = S.fx;
    const here = !!v && !dead && game.system.id === v.galaxy.st.current;
    fs.enabled = here && !game.dog && !game.title && !run.over;
    if (!fs.enabled) { fs.step(0, 0, foeAt, foeAt, null); game.nav.view.relation = 0; return; }
    const g = v.galaxy, sid = game.system.id;
    if (!fs.configured || fs.system !== sid) { fs.configure(g.seed, sid, 0.5, g.systems[sid]?.faction ?? 0, ''); fs.scripted = true; fs.hpMul = S.hard ? 1.4 : 1; }
    fs.relation = 0; game.nav.view.relation = 0;
    const frozen = v.docked || game.holding || controls.paused || hyperBusy(hyper) || cover.up;
    const o = game.flight.origin, p = game.session.ship.pos;
    foeAt.x = p.x + o.x; foeAt.y = p.y + o.y; foeAt.z = p.z + o.z;
    const dt = frozen ? 0 : Math.min(seconds, 0.1);
    fs.step(dt, run.time, foeAt, game.session.ship.vel, null);
    if (fs.damage > 0 && !destroyed(v.hull)) hurt(v.hull, fs.damage);
    if (fs.damage > 0) { deathBy = fs.lastBy; deathAt = v.clock; }
    if (fs.news) fs.news = '';
    if (fs.radio) fs.radio = '';
    const hs = v.hull.hull + v.hull.shield;
    if (fx.hs >= 0 && hs < fx.hs) fx.lost += fx.hs - hs;
    fx.hs = hs; fx.hullFrac = v.hull.hull / Math.max(1, MODS.hullMax); fx.shieldFrac = v.hull.shield / Math.max(1, SHIP.shieldMax);
    const w = game.weapon; fx.ammoFrac = w.loadout.missile.cap > 0 ? w.ammo / w.loadout.missile.cap : 1;
    if (dt > 0) { run.gun(w.shots, w.hits, fx.hullFrac); run.step(dt, fs, foeAt, game.session.ship.vel, fx); }
    if (run.phase === 'won' && !S.ended) sortieFinish();
    else if (run.phase === 'lost' && !S.ended) sortieFinish();
  }
  /** What the pickups of a sortie give: a repair mends the hull, a shield cell the shield, ammunition the magazine. */
  function sortiePickups(v: Voyage, pk: typeof game.pickups, heal: number, cells: number): void {
    const ammo = pk.ammo + pk.bankAmmo;
    if (heal > 0) { v.hull.hull = mend(v.hull.hull, heal, MODS.hullMax); game.scanned.announce(`REPAIR +${Math.round(heal)} HULL`); }
    if (cells > 0) { v.hull.shield = Math.min(SHIP.shieldMax, v.hull.shield + cells); game.scanned.announce(`SHIELD CELL +${Math.round(cells)}`); }
    if (ammo > 0) { const w = game.weapon; w.ammo = Math.min(w.loadout.missile.cap, w.ammo + ammo); game.scanned.announce(`MISSILES +${Math.round(ammo)}`); }
    pk.flush();
  }
  /** The run is over (won, lost or abandoned): its record kept apart, the Sortie achievements earned, the Needle's tier shared, the end screen up. */
  function sortieFinish(): void {
    const S = sortie!;
    if (S.ended) return;
    S.ended = true;
    if (!S.run.over) S.run.fail();
    const r = S.run.result!, d = sortieRecords();
    const rec = runOf(r, S.seed, S.hull, S.daily, Date.now());
    const beat = recordRun(d, rec);
    const got = earned(d.ach, r, !!S.daily);
    for (const a of got) d.ach.push(a.id);
    const kept = realStore ? saveSortie(realStore, d) : false;
    if (realStore && r.objectives > 0) shareTier(realStore, r.objectives);
    const lines: [string, string][] = r.lines.map(l => [l.label, l.value < 0 ? `-${-l.value}` : String(l.value)]);
    lines.push(['TOTAL', String(r.total)]);
    const bl: string[] = [];
    if (beat.seed && beat.previous > 0) bl.push(`NEW BEST ON THIS SEED (was ${beat.previous})`); else if (beat.seed) bl.push('FIRST SCORE ON THIS SEED');
    if (S.daily) bl.push(beat.day ? 'TODAY\'S BEST' : `TODAY'S BEST IS ${beat.previousDay}`);
    if (beat.top >= 0) bl.push(`RANK ${beat.top + 1} OF YOUR TOP ${d.top.length}`);
    if (!kept) bl.push(d.readOnly ? 'Not saved: the records are from a newer game.' : 'The score could not be saved.');
    S.end = {
      victory: r.victory,
      head: `SEED ${S.seed}  ${S.hard ? 'HARD' : 'NORMAL'}  ${nameOf(S.hull).toUpperCase()}${S.daily ? '  DAILY ' + S.daily : ''}\n${r.objectives} OF ${STAGES} OBJECTIVES  ${r.kills} KILLS  ACCURACY ${Math.round(r.accuracy * 100)}%  ${clock(r.time)}  CHAIN ${r.bestCombo}`,
      lines, beat: bl, ach: got.map(a => `ACHIEVEMENT: ${a.name}`),
    };
    dead = true; game.halt(); game.hideShip = false;
    menu.open('destroyed', performance.now());
    document.exitPointerLock?.();
    menu.invalidate();
  }
  hook({ asterionSortie: () => { const S = sortie, r = S?.run; return S && r ? `phase ${r.phase} stage ${r.stage} obj ${OBJ_NAME[r.cur.obj]} t ${r.time.toFixed(1)} score ${r.shown} kills ${r.kills} combo ${r.combo} waves ${r.waves}/${r.waveCap} inc ${r.incoming.toFixed(1)} hostiles ${game.foes.hostiles} prog ${r.progress.toFixed(2)} sub '${r.sub}' ended ${S.ended} done ${r.objectives} failed ${r.failed} dmg ${r.damage.toFixed(0)} hull ${active?.hull.hull.toFixed(0)} sh ${active?.hull.shield.toFixed(0)} seed ${S.seed} ${S.hard ? 'hard' : 'normal'}` : 'none'; },
    asterionSortieSkip: () => { const r = sortie?.run; if (!r) return 'none'; (r as unknown as { endStage(d: boolean): void }).endStage(true); return 'ok'; },
    asterionSortieStart: (seed: number, hard: boolean, hull = 'wren') => { sortieBegin(seed, hard, hull, ''); return 'ok'; },
    // harness: the nose turned to the nearest hostile (kind: 0), else to the objective's thing (1: pod, beacon, convoy, flagship); `near`: the ship also put that close to it
    // harness: a pilot on the real stick (no teleport, real gun, real foes): turns toward the goal, thrusts, strafes. Hold Space for the gun.
    asterionBot: (on = true) => {
      if (!on) { game.bot = null; return 'off'; }
      let t = 0, lastM = 0;
      game.bot = (ship, input) => {
        const S = sortie; if (!S) return;
        t += 1 / 60;
        const fs = game.foes, o = game.flight.origin, p = ship.pos, run = S.run, obj = run.cur.obj, live = run.phase === 'live';
        const dist = (x: number, y: number, z: number): number => Math.hypot(x - o.x - p.x, y - o.y - p.y, z - o.z - p.z);
        let tx = 0, ty = 0, tz = 0, found = false, want = 600;
        const pt = (x: number, y: number, z: number, w: number): void => { tx = x; ty = y; tz = z; found = true; want = w; };
        if (live && obj === 3) { for (let i = 0; i < run.podN; i++) if (!run.podTaken[i]) { pt(run.pods[i * 3], run.pods[i * 3 + 1], run.pods[i * 3 + 2], 40); break; } }
        else if (live && obj === 4 && run.beaconOn && !run.inRing) pt(run.beacon.x, run.beacon.y, run.beacon.z, 300);
        else if (live && obj === 5 && run.convoyOn && dist(run.convoy.x, run.convoy.y, run.convoy.z) > 1000) pt(run.convoy.x, run.convoy.y, run.convoy.z, 500);
        if (!found && fs.nearestSlot >= 0 && fs.hostiles > 0) { const q = fs.pos[fs.nearestSlot]; pt(q.x, q.y, q.z, 380); if (t - lastM > 4 && dist(q.x, q.y, q.z) < 1800) { lastM = t; game.weapon.wantMissile = true; } }
        else if (!found && live && obj === 4 && run.beaconOn) pt(run.beacon.x, run.beacon.y, run.beacon.z, 300);
        else if (!found && live && obj === 5 && run.convoyOn) pt(run.convoy.x, run.convoy.y, run.convoy.z, 600);
        if (!found) { input.thrust = false; input.mx = input.my = 0; return; }
        const w = qRotate(v3(), { x: -ship.q.x, y: -ship.q.y, z: -ship.q.z, w: ship.q.w }, v3(tx - o.x - p.x, ty - o.y - p.y, tz - o.z - p.z));
        const d = Math.hypot(w.x, w.y, w.z) || 1, fwd = -w.z;
        const ax = Math.atan2(w.x, Math.max(fwd, 1e-3)), ay = Math.atan2(w.y, Math.max(fwd, 1e-3));
        const flip = fwd < 0 ? 1 : 0;
        input.mx = Math.max(-1, Math.min(1, flip ? (w.x >= 0 ? 1 : -1) : ax * 2.5));
        input.my = Math.max(-1, Math.min(1, flip ? (w.y >= 0 ? 1 : -1) : ay * 2.5));
        input.thrust = d > want && fwd > 0; input.brake = d < want * 0.5;
        input.boost = d > want * 4 && fwd > 0;
        input.strafeX = Math.sin(t * 1.3) * 0.6; input.strafeY = Math.cos(t * 0.9) * 0.4;
      };
      return 'on';
    },
    asterionGoal: (near = 0) => {
      const S = sortie, fs = game.foes, ship = game.session.ship, o = game.flight.origin, p = ship.pos;
      if (!S) return 'none';
      let tx = 0, ty = 0, tz = 0, found = false, go = 0;
      const run = S.run, obj = run.cur.obj, live = run.phase === 'live';
      const pt = (x: number, y: number, z: number, n: number): void => { tx = x; ty = y; tz = z; found = true; go = n; };
      const dist = (x: number, y: number, z: number): number => Math.hypot(x - o.x - p.x, y - o.y - p.y, z - o.z - p.z);
      if (live && obj === 3) { for (let i = 0; i < run.podN; i++) if (!run.podTaken[i]) { pt(run.pods[i * 3], run.pods[i * 3 + 1], run.pods[i * 3 + 2], 60); break; } }
      else if (live && obj === 4 && run.beaconOn && !run.inRing) pt(run.beacon.x, run.beacon.y, run.beacon.z, 300);
      else if (live && obj === 5 && run.convoyOn && dist(run.convoy.x, run.convoy.y, run.convoy.z) > 1400) pt(run.convoy.x, run.convoy.y, run.convoy.z, 500);
      else if (live && obj === 2 && run.flag >= 0 && fs.slotOf(run.flag) >= 0) { const q = fs.pos[fs.slotOf(run.flag)]; pt(q.x, q.y, q.z, 600); }
      else if (fs.nearestSlot >= 0 && fs.hostiles > 0) { const q = fs.pos[fs.nearestSlot]; pt(q.x, q.y, q.z, (obj === 4 && run.inRing) || obj === 5 ? 0 : 600); }
      if (!found) return 'idle';
      void near;
      let dx = tx - o.x - p.x, dy = ty - o.y - p.y, dz = tz - o.z - p.z; const d = Math.hypot(dx, dy, dz) || 1;
      dx /= d; dy /= d; dz /= d;
      if (go > 0 && d > go) { p.x += dx * (d - go); p.y += dy * (d - go); p.z += dz * (d - go); Object.assign(ship.prevPos, p); }
      const back = v3(-dx, -dy, -dz), right = cross(v3(), v3(0, 1, 0), back), rl = Math.hypot(right.x, right.y, right.z) || 1;
      right.x /= rl; right.y /= rl; right.z /= rl;
      const up = cross(v3(), back, right);
      Object.assign(ship.q, qFromBasis(right, up, back)); Object.assign(ship.prevQ, ship.q);
      game.session.moved();
      return `d ${d.toFixed(0)}`;
    },
    asterionSortieKill: () => { const fs = game.foes; let n = 0; for (let i = 0; i < FOE_CAP; i++) if (fs.live[i] && fs.side[i] === 0) { fs.damageFoe(i, 1e6, 0, true); n++; } return n; } });

  // for the harness: the foes' figures, a foe put ahead of the ship, the standing here set, the foes switched off
  hook({
    asterionFoes: () => { const fs = game.foes, v = active, f = fs.faction; return `en ${fs.enabled} conf ${fs.configured} sys ${fs.system} tier ${fs.tier} rel ${fs.relation} flagged ${fs.flagged} hostiles ${fs.hostiles} allies ${fs.allies} nearest ${fs.nearest.toFixed(0)} kills ${fs.kills} bolts ${fs.bc} debris ${fs.debris} turret ${fs.turretShots} hits ${fs.hits} pen ${fs.penalties} ms ${fs.lastMs.toFixed(3)} hull ${v?.hull.hull.toFixed(1)} shield ${v?.hull.shield.toFixed(1)} rep ${v?.rep[f]?.toFixed(3)} scrap ${v?.scrap} ore ${v?.ore} data ${v?.data} relics ${v?.parts} kills ${v?.stats.kills} bosses ${v?.stats.bosses} target ${game.target.index - game.foeIndex} danger ${game.hud.input.danger} feed '${game.foeHud.feed.lines[0]}' clock ${v?.clock.toFixed(1)}`; },
    asterionFoeList: () => { const fs = game.foes, out: string[] = []; for (let i = 0; i < FOE_CAP; i++) if (fs.live[i]) out.push(`${i}:${fs.kind[i]}${fs.side[i] ? 'a' : 'h'}@${fs.dist[i] < 1e9 ? fs.dist[i].toFixed(0) : '-'} hp ${fs.hp[i].hull.toFixed(0)}/${fs.hp[i].shield.toFixed(0)}`); return out.join(' '); },
    asterionFoeSpawn: (kind: number, dist: number, side = 0, lateral = 0, yaw = 0, up = 0) => {
      const fs = game.foes, ship = game.session.ship, o = game.flight.origin, q = ship.q;
      const nx = 2 * (q.x * q.z + q.w * q.y) * -1, ny = 2 * (q.y * q.z - q.w * q.x) * -1, nz = (1 - 2 * (q.x * q.x + q.y * q.y)) * -1;
      const rx = 1 - 2 * (q.y * q.y + q.z * q.z), ry = 2 * (q.x * q.y + q.w * q.z), rz = 2 * (q.x * q.z - q.w * q.y);
      const x = ship.pos.x + o.x + nx * dist + rx * lateral, y = ship.pos.y + o.y + ny * dist + ry * lateral, z = ship.pos.z + o.z + nz * dist + rz * lateral;
      const ux = 2 * (q.x * q.y - q.w * q.z), uy = 1 - 2 * (q.x * q.x + q.z * q.z), uz = 2 * (q.y * q.z + q.w * q.x);
      const c = Math.cos(yaw), sn = Math.sin(yaw), fx = -nx * c + rx * sn, fy = -ny * c + ry * sn, fz = -nz * c + rz * sn;
      const i = fs.spawn(kind as FoeKind, x + ux * up, y + uy * up, z + uz * up, fx, fy, fz, side);
      if (i >= 0) fs.name[i] = `TEST-${i}`;
      return i;
    },
    asterionRep: (x: number) => { if (active) active.rep[game.foes.faction] = x; return active?.rep[game.foes.faction]; },
    asterionFoesOff: (off: boolean) => { foesOff = off; },
    asterionFoesFreeze: (on: boolean) => { foesFrozen = on; },
    asterionHeal: () => { if (active) { active.hull.hull = MODS.hullMax; active.hull.shield = SHIP.shieldMax; } },
    asterionPatrols: () => game.traffic.plan().map((d, i) => d.role === Role.Patrol ? i : -1).filter(i => i >= 0).join(),
    asterionTurn: () => { const q = game.session.ship.q; const x = q.x, y = q.y, z = q.z, w = q.w; q.x = -z; q.y = w; q.z = x; q.w = -y; Object.assign(game.session.ship.prevQ, q); return 1; },
    asterionFoesClear: () => { game.foes.dispose(); },
    asterionFace: () => {
      const fs = game.foes, ship = game.session.ship; let i = game.target.index - game.foeIndex;
      if (!(i >= 0 && i < FOE_CAP && fs.live[i])) i = fs.nearestSlot;
      if (i < 0 || !fs.live[i]) return -1;
      const c = fs.rel[i], f = v3(c.x - ship.pos.x, c.y - ship.pos.y, c.z - ship.pos.z), fl = len(f) || 1;
      const bk = v3(-f.x / fl, -f.y / fl, -f.z / fl), upw = Math.abs(bk.y) < 0.95 ? v3(0, 1, 0) : v3(1, 0, 0), right = cross(v3(), upw, bk), rl = len(right) || 1;
      right.x /= rl; right.y /= rl; right.z /= rl;
      Object.assign(ship.q, qFromBasis(right, cross(v3(), bk, right), bk)); Object.assign(ship.prevQ, ship.q);
      return i;
    },
    /** Harness only (P6): the system's sky as that sky seed's (a nebula type shown by `hook`), the ship turned to look at its centre, `off` radians aside. */
    asterionNebula: (seed: number, off = 0, pitch = 0) => {
      const sys = game.system as { skySeed: number }; sys.skySeed = seed;
      const nb = nebulaSpec(seed), ship = game.session.ship;
      const f = v3(nb.c[0], nb.c[1], nb.c[2]), bk = v3(-f.x, -f.y, -f.z), upw = Math.abs(bk.y) < 0.95 ? v3(0, 1, 0) : v3(1, 0, 0), right = cross(v3(), upw, bk), rl = len(right) || 1;
      right.x /= rl; right.y /= rl; right.z /= rl;
      Object.assign(ship.q, qFromBasis(right, cross(v3(), bk, right), bk)); Object.assign(ship.prevQ, ship.q);
      if (off) { const d = qIdentity(); qMul(ship.q, ship.q, qAxisAngle(d, v3(0, 1, 0), off)); Object.assign(ship.prevQ, ship.q); }
      { const d = qIdentity(); qMul(ship.q, ship.q, qAxisAngle(d, v3(1, 0, 0), pitch)); Object.assign(ship.prevQ, ship.q); }
      return nb.type;
    },
    asterionBoom: (dist: number, r: number, age = 0, hold = false) => { const p = game.session.ship.pos, f = qRotate(v3(), game.session.ship.q, v3(0, 0, -dist)); const w = game.weapon, i = (w as unknown as { boomAt: number }).boomAt; w.boom(p.x + f.x, p.y + f.y, p.z + f.z, r, false, false); w.bt[i] -= age;
      // P6b: hold = true keeps the blast at that age every frame (a fast capture of one moment); asterionBoomRelease lets it go
      if (hold) { const keep = w.bt[i]; boomHold = () => { w.bt[i] = keep; }; }
      return 1; },
    asterionBoomRelease: () => { boomHold = null; return 1; },
    asterionCard: () => { showCard(); return 1; },
    asterionHoldAt: (d: number) => { const fs = game.foes, ship = game.session.ship; const i = fs.nearestSlot; if (i < 0) return -1; const c = fs.rel[i], dx = ship.pos.x - c.x, dy = ship.pos.y - c.y, dz = ship.pos.z - c.z, l = Math.hypot(dx, dy, dz) || 1; ship.pos.x = c.x + dx / l * d; ship.pos.y = c.y + dy / l * d; ship.pos.z = c.z + dz / l * d; Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; game.session.moved(); return i; },
    asterionPiracy: (x: number) => { if (!active) return -1; const q = active.galaxy.st.sys[game.system.id]; if (q) q.piracy = x; game.foes.reset(); return game.system.id; },
    asterionFoeStep: (s: number) => { const fs = game.foes; fs.arrive(); for (let k = 0; k < Math.round(s * 10); k++) fs.step(0.1, (active?.clock ?? 0) + k * 0.1, fs.player, fs.playerVel, null); return fs.hostiles; },
  });
  void FOE_CAP;
  function scanTick(seconds: number): void {
    const v = game.nav.view, sc = game.scan, sites = game.sites;
    // the sites (sites.ts) show in a Voyage of the system flown, as its record has them
    const here = !!active && !dead && !sortie && game.system.id === active.galaxy.st.current;   // a sortie: no sites, station, traffic or surface finds
    sites.enabled = here;
    game.station.enabled = here;
    if (game.station.def) game.station.def.base = here && active!.base && active!.base.system === game.system.id ? active!.base.level : 0;
    // the ambient ships live in the system of the Voyage's record, not in a fight; their plan is made once a visit from the
    // system's wealth and piracy and its faction (traffic.ts), then the clock alone decides where each is
    const tr = game.traffic;
    tr.enabled = here && !game.dog && !trafficOff;
    if (here && !tr.isConfigured) {
      const g = active!.galaxy, sid = game.system.id, q = g.st.sys[sid], info = g.systems[sid];
      tr.configure(buildPlan(game.system, game.station.def, { wealth: q.wealth, piracy: q.piracy, faction: g.factions[info.faction], factionIndex: info.faction }), game.system.bodies, game.sites.list, game.station.def, q.piracy);
    }
    const sg = game.signals;
    sg.enabled = here;
    if (here) {
      sites.sync(active!.galaxy.scannedIn(game.system.id)); game.salvage.sync(active!.galaxy.scannedIn(game.system.id));
      // the world's surface signals, made once on arrival at it (Free flight never gets here)
      if (sg.body !== game.flight.active) {
        const b = game.system.bodies[game.flight.active];
        sg.enter(game.flight.active, b && carriesSignals(b) ? game.flight.world.planet : null);
      }
      sg.sync(active!.galaxy.scannedIn(game.system.id));
    }
    if (!active || dead || sortie || game.title || game.holding || game.dog || controls.paused || cover.up || hyperBusy(hyper) ||
      game.system.id !== active.galaxy.st.current) {
      sg.idle();
      if (sc.progress > 0 || sc.prompt) sc.reset();
      v.scanPrompt = ''; v.scanProgress = 0;
      return;
    }
    sc.slowed = game.hazards.storm > STORM_LEVEL;   // an ion storm: the scan takes twice as long
    // a low pass over a land world: the surface signals take the key when one is in reach (the body scan waits)
    sg.step(sc.slowed ? seconds * 0.5 : seconds, controls.scanning, v.pos, game.session.ship.cruising);
    if (sg.detectedNow >= 0) game.scanned.announce(DETECTED_TEXT);
    if (sg.collectedNow >= 0) collectSignal(sg.collectedNow);
    if (sg.engaged) {
      if (sc.progress > 0 || sc.prompt) sc.reset();
      v.scanPrompt = sg.prompt; v.scanProgress = sg.progress;
      return;
    }
    // an ambient ship: the one targeted within reach takes the key; else the nearest within a short reach when nothing else
    // is on offer. A short scan, a card, no data (nothing to survey); it is never hostile (traffic.ts)
    // a hostile or an ally targeted within reach: a quick scan gives its card (kind, hull, threat, the way to beat it)
    const fi = game.target.index - game.foeIndex, fsx = game.foes;
    if (fi >= 0 && fi < FOE_CAP && fsx.enabled && fsx.live[fi] && Math.hypot(fsx.rel[fi].x - v.pos.x, fsx.rel[fi].y - v.pos.y, fsx.rel[fi].z - v.pos.z) < FOE_SCAN_RANGE) {
      if (sc.progress > 0 || sc.prompt) sc.reset();
      const done = foeScan.step(seconds, controls.scanning, fi, 1.5 * sc.scanRate * MODS.sensor);
      v.scanPrompt = foeScan.progress > 0 ? 'SCANNING CONTACT' : 'Q SCAN CONTACT'; v.scanProgress = foeScan.progress;
      if (done >= 0) foeScanned(done);
      return;
    }
    const ti = game.target.index - (game.stationIndex + 1), cand = tr.candidate(v.pos, ti >= 0 && ti < TRAFFIC_SLOTS ? ti : -1);
    const shipCand = cand >= 0 && (cand === ti || (sc.near < 0 && sc.progress === 0)) ? cand : -1;
    const shipDone = shipScan.step(seconds * (sc.slowed ? 0.5 : 1), controls.scanning, shipCand, sc.scanRate * MODS.sensor);
    if (shipCand >= 0) {
      if (sc.progress > 0 || sc.prompt) sc.reset();
      v.scanPrompt = tr.prompt(shipCand, shipScan.progress > 0); v.scanProgress = shipScan.progress;
      if (shipDone >= 0) {
        const c = tr.card(shipDone), d = tr.def(shipDone);
        if (c && d) { game.scanned.showFind(c.name, c.body, c.lines, SHIP_GLYPH[d.role], SHIP_RGB, `SCANNED ${c.name}`); }
      }
      return;
    }
    const id = sc.step(seconds, controls.scanning, v, active.galaxy.scannedIn(game.system.id));
    v.scanPrompt = sc.prompt; v.scanProgress = sc.progress;
    // listening for quiet signals: the key held near one, with nothing else to scan, fills the ring
    const heard = sites.listen(seconds, controls.scanning, v.pos), listen = sites.listening();
    if (!sc.prompt && listen > 0) { v.scanPrompt = LISTENING; v.scanProgress = listen; }
    if (heard >= 0) game.scanned.announce('QUIET SIGNAL FOUND - HOLD Q CLOSER TO SCAN');
    // a site reached: resolved for good, its lore kept
    const at = sites.reached(v.pos);
    if (at >= 0) {
      const r = resolveSite(active.galaxy, game.system, at);
      if (r) { game.scanned.announce(r.text); active.noteScan(game.system.id); if (store) counted(onScan); }
    }
    if (id < 0) return;
    const r = finishScan(active, sc, id, v.moon?.radius ?? 0);
    if (!r) return;
    active.noteScan(game.system.id);   // the codex lists the newest scans first
    addScan(active.stats);
    game.scanned.show(r); director.fx(Fx.ScanPing);
    if (r.site === Poi.Beacon) beaconScanned(id - SITE);
    if (r.site === Poi.Nomads) { const n = game.sites.list.find(x => x.kind === Poi.Nomads && Math.floor(x.seed * 0x7fffffff) === r.seed); if (n) game.scanned.announce(tradeStub(n.seed)); }
    if (r.fully) game.scanned.announce(`${game.system.name} FULLY SURVEYED`);
    if (r.site === Poi.Pulsar || r.site === Poi.IonStorm) findMaterial(active, 'crys', 2 + (r.seed % 2));
    else if (r.site === Poi.Rogue) findMaterial(active, 'crys', 2);
    else if (r.site === Poi.Comet) findMaterial(active, 'vol', 8);
    if (r.site === Poi.Mega) { const np = partsReward(r.seed / 0x7fffffff); active.findParts(np); game.scanned.announce(`+${np} RELICS`); }
    if (store) counted(onScan);
  }

  // for the harness: the sites' states, and the ship put `by` units short of site `i` (looking at it)
  hook({
    asterionSites: () => game.sites.list.map(x => `${x.kind}:${x.state}`).join(' ') + (game.sites.enabled ? '' : ' (off)'),
    // hazard sites: what they do now; a site made a pulsar (the harness's system has no pulsar); the ship by a comet's head
    asterionHazards: () => { const h = game.hazards; return `clock ${game.hazardClock.toFixed(1)} rad ${h.radiation.toFixed(2)} storm ${h.storm.toFixed(2)} contact ${h.contact} scrap ${h.scrap} alert '${h.alert}' hull ${active?.hull.hull.toFixed(1)} shield ${active?.hull.shield.toFixed(1)} sc ${active?.scrap} slowed ${game.scan.slowed} cells ${game.hazardCells}`; },
    /** Harness only (M5d H1): site `i` made a distress beacon of beacon kind `bk` (0 salvage, 1 signal, 2 both). */
    asterionBeacon: (i: number, bk: number) => { const s = game.sites.list[i] as { kind: number; seed: number }; if (!s) return false; for (let q = 1; q < 999; q++) if (beaconKindOf(q / 1000) === bk) { s.seed = q / 1000; break; } s.kind = 0; return siteTag(0, s.seed); },
    asterionKind: (i: number, kind: number) => { (game.sites.list[i] as { kind: number }).kind = kind; },
    // the ship put into the belt's rock `k` (site `i`) with the speed (along its heading): a chip when gentle, a strike when fast
    asterionToRock: (i: number, k: number, speed: number) => {
      const a = game.hazards.rocks[i], r = game.sites.rel[i], ship = game.session.ship;
      if (!a) return false;
      ship.pos.x = r.x + a[k * 4]; ship.pos.y = r.y + a[k * 4 + 1]; ship.pos.z = r.z + a[k * 4 + 2] + a[k * 4 + 3] * 0.5;
      Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = 0; ship.vel.z = -speed; ship.cruising = false;
      game.session.moved();
      return true;
    },
    // the gun (M6 I1): the counters, and the ship put `dist` units before rock `k` (-1: the first large one) of belt site `i`, nose to it
    asterionGun: () => { const w = game.weapon, sh = game.shatter, g = w.gun; return `shots ${w.shots} hits ${w.hits} kills ${w.kills} heat ${g.heat.toFixed(2)} locked ${g.locked} bolts ${w.count} sparks ${w.sparks} frags ${sh.count} destroyed ${sh.destroyed} pool ${sh.pool} ore ${active?.ore ?? '-'} left ${active ? active.richLeft(game.system.id) : '-'} warn '${w.warning}' pickups ${game.pickups.count} scrap ${active?.scrap ?? '-'} cells ${game.hazardCells}`; },
    // the weapons (M6 I3): module levels cannons, spread, missiles, reactor and the magazine, set as a station purchase would (Voyage only)
    asterionArm: (c: number, sp: number, m: number, r: number, ammo: number) => {
      if (!active) return 'free flight: full loadout';
      active.levels[0] = c; active.levels[5] = sp; active.levels[6] = m; active.levels[7] = r; applyShip(); active.missiles = ammo;
      return `levels ${active.levels.join("")} ammo ${ammo} mods ${MODS.weap.join("")}`;
    },
    asterionWeap: () => { const w = game.weapon, l = w.lock; return `sel ${w.sel} ammo ${w.ammo} mc ${w.mc} lock ${l.state}/${l.progress.toFixed(2)} launches ${w.launches} booms ${w.booms} spreads ${w.spreads} beam ${w.beamOn}/${w.beamTicks} dry ${w.dry} smoke ${w.smt.reduce((n, t) => n + (t > 0 ? 1 : 0), 0)} has ${w.loadout.has.join()} m ${w.loadout.missiles} voy ${active?.missiles ?? '-'} levels ${active?.levels.join('') ?? '-'}`; },
    asterionAim: (i: number, k: number, dist: number) => {
      const a = game.hazards.rocks[i], r = game.sites.rel[i], ship = game.session.ship;
      if (!a) return false;
      if (k < 0) { k = 0; for (let j = 0; j < game.hazards.rockCount[i]; j++) if (a[j * 4 + 3] > 100) { k = j; break; } }
      ship.pos.x = r.x + a[k * 4]; ship.pos.y = r.y + a[k * 4 + 1]; ship.pos.z = r.z + a[k * 4 + 2] + dist;
      Object.assign(ship.prevPos, ship.pos); ship.q.x = 0; ship.q.y = 0; ship.q.z = 0; ship.q.w = 1; Object.assign(ship.prevQ, ship.q);
      ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false;
      game.session.moved();
      return k;
    },
    asterionToComet: (i: number, by: number) => {
      const r = game.sites.rel[i], ship = game.session.ship, o = cometOffset(game.sites.list[i].seed, game.hazardClock + 0.5, { x: 0, y: 0, z: 0 });
      ship.pos.x = r.x + o.x; ship.pos.y = r.y + o.y; ship.pos.z = r.z + o.z + by;
      Object.assign(ship.prevPos, ship.pos);
      ship.q.x = 0; ship.q.y = 0; ship.q.z = 0; ship.q.w = 1; Object.assign(ship.prevQ, ship.q);
      ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false;
      game.session.moved();
    },
    // surface signals: the list, what is in sight, the ship put over signal i (`h` over the ground, looking down)
    asterionSignals: () => { const sg = game.signals; return `body ${sg.body} enabled ${sg.enabled} n ${sg.list.length} ms ${sg.lastMs.toFixed(2)} ${sg.list.map((x, i) => `${x.n}${x.kind ? 'W' : 'm'}${sg.found[i] ? 'x' : sg.detected[i] ? 'd' : '-'}${sg.near[i] ? 's' : '.'}`).join(' ')} prompt '${sg.prompt}' data ${active?.data} scrap ${active?.scrap} logs ${active?.galaxy.st.logs.length} scanned ${active?.galaxy.scannedIn(game.system.id).join(',')}`; },
    asterionToSignal: (i: number, h: number, back = 0) => {
      const s = game.signals.list[i], ship = game.session.ship; if (!s) return false;
      // `back` along the ground behind it (from a fixed side), `h` over the ground, nose toward the signal
      const t = Math.abs(s.up.y) < 0.9 ? v3(s.up.z, 0, -s.up.x) : v3(0, -s.up.z, s.up.y), tl = len(t) || 1;
      ship.pos.x = s.pos.x + s.up.x * h - t.x / tl * back; ship.pos.y = s.pos.y + s.up.y * h - t.y / tl * back; ship.pos.z = s.pos.z + s.up.z * h - t.z / tl * back;
      const f = v3(s.pos.x - ship.pos.x, s.pos.y - ship.pos.y, s.pos.z - ship.pos.z), fl = len(f) || 1;
      const bk = v3(-f.x / fl, -f.y / fl, -f.z / fl), right = cross(v3(), s.up, bk), rl = len(right) || 1;
      right.x /= rl; right.y /= rl; right.z /= rl;
      const upv = cross(v3(), bk, right);
      Object.assign(ship.q, qFromBasis(right, upv, bk)); Object.assign(ship.prevQ, ship.q);
      Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false; game.session.moved(); return true;
    },
    asterionSalvage: () => { const sv = game.salvage; return `scrap ${active?.scrap} hull ${active?.hull.hull.toFixed(1)} beaconSalvaged ${[...sv.salvaged].join('')} pieces ${[...sv.pieces].join(',')} caches ${sv.caches.map(c => c.n + (sv.cacheTaken[c.n] ? 'x' : '')).join(',')} live ${[...sv.live].join('')} alert '${sv.alert}' ambush ${ambush} done ${ambushDone} ms ${ambushMs.toFixed(1)} (${ambushParts}) fight ${!!game.dog} scanned ${active?.galaxy.scannedIn(game.system.id).join(',')} frags ${active?.galaxy.st.frags.length} logs ${active?.galaxy.st.logs.length}`; },
    // the ship put by cache n (index in the list), alongside a hull (site i) and by a convoy's lead ship
    asterionPickups: (op?: string, a = 0, b = 0, c = 0, d = 0) => {
      const pk = game.pickups;
      if (op === 'spawn' && active) { const sp = game.session.ship.pos; pk.spawn(a === 1 ? PickKind.Repair : PickKind.Scrap, sp.x + b, sp.y + c, sp.z + d, 8); }
      const sp = game.session.ship.pos, i0 = pk.life.findIndex(l => l > 0), d0 = i0 < 0 ? -1 : Math.hypot(pk.x[i0] - sp.x, pk.y[i0] - sp.y, pk.z[i0] - sp.z);
      return `count ${pk.count} nearest ${d0.toFixed(0)} fight ${!!game.dog} held ${controls.paused} scrap ${active?.scrap} stat ${active?.stats.scrap} hull ${active?.hull.hull.toFixed(1)} magnet ${MODS.magnet} toast '${game.scanned.news}'`;
    },
    asterionToCache: (n: number, by: number) => { const r = game.salvage.cacheRel[n], ship = game.session.ship; if (!r) return false; ship.pos.x = r.x; ship.pos.y = r.y; ship.pos.z = r.z + by; Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; game.session.moved(); return true; },
    asterionToHull: (i: number, off: number) => { const r = game.sites.rel[i], e1 = { x: 0, y: 0, z: 0 }, e2 = { x: 0, y: 0, z: 0 }, ship = game.session.ship; if (!r) return false; hullAxes(game.sites.list[i].seed, e1, e2); ship.pos.x = r.x + e2.x * off - e1.x * 1200; ship.pos.y = r.y + e2.y * off - e1.y * 1200; ship.pos.z = r.z + e2.z * off - e1.z * 1200; Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; game.session.moved(); return true; },
    // ambient traffic (traffic.ts): what is in range now; the ship put `by` units from ship `i` of the plan at the clock (looking along -z),
    // the Voyage clock set (harness only)
    asterionTraffic: () => { const t = game.traffic, o = game.flight.origin, p = game.session.ship.pos; return `enabled ${t.enabled} plan ${t.count} used ${t.used} shown ${t.shown} ms ${t.lastMs.toFixed(3)} cells ${game.trafficCells} clock ${active?.clock.toFixed(1)} target ${game.target.index - game.stationIndex - 1} blips ${t.neutrals.count} | ` + t.plan().map((d, i) => { const k = t.ship.indexOf(i); const q = newShipPose(); poseAt(d, active?.clock ?? 0, q); return `${i}:${d.name}${k >= 0 ? `@${k}${t.visible[k] ? '' : 'h'}` : ''} d${Math.round(Math.hypot(q.x - o.x - p.x, q.y - o.y - p.y, q.z - o.z - p.z))}`; }).join(' '); },
    asterionToTraffic: (i: number, by: number, side = 0) => { const d = game.traffic.plan()[i], ship = game.session.ship, q = newShipPose(); if (!d || !active) return false; poseAt(d, active.clock, q); const o = game.flight.origin; ship.pos.x = q.x - o.x + side; ship.pos.y = q.y - o.y; ship.pos.z = q.z - o.z + by; Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; game.session.moved(); return true; },
    /** Harness only: the pilot `dist` from ship `i` of the plan (now), seen from a bearing `az`/`el` degrees off its heading's side, nose on it. */
    asterionLookAtTraffic: (i: number, dist: number, az = 40, el = 12) => {
      const d = game.traffic.plan()[i]; if (!d || !active) return false;
      const q = newShipPose(); poseAt(d, active.clock, q); const o = game.flight.origin;
      // a direction square to the ship's heading, turned by az, lifted by el
      let sx = -q.fz, sz = q.fx; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const a = az * Math.PI / 180, e = el * Math.PI / 180, cx = Math.cos(a), sn = Math.sin(a);
      const dx = (sx * cx + q.fx * sn) * Math.cos(e), dy = Math.sin(e), dz = (sz * cx + q.fz * sn) * Math.cos(e);
      const p = newPose(); p.pos.x = q.x - o.x + dx * dist; p.pos.y = q.y - o.y + dy * dist; p.pos.z = q.z - o.z + dz * dist;
      p.fwd.x = -dx; p.fwd.y = -dy; p.fwd.z = -dz;
      const k = p.fwd.y; p.up.x = -p.fwd.x * k; p.up.y = 1 - p.fwd.y * k; p.up.z = -p.fwd.z * k;
      const ul = Math.hypot(p.up.x, p.up.y, p.up.z) || 1; p.up.x /= ul; p.up.y /= ul; p.up.z /= ul;
      p.speed = 0; game.placeShip(p); return true;
    },
    asterionTrafficOff: (b: boolean) => { trafficOff = b; return b; },
    asterionGame: () => game, asterionVoyage: () => active, asterionRen: () => renderer,
    // M6 J2 harness: the pilot put at a point of the system (system coordinates), at rest; the bodies and sites to choose from; the ships near the pilot
    asterionToPoint: (x: number, y: number, z: number) => { if (!active) return false; const ship = game.session.ship, o = game.flight.origin; ship.pos.x = x - o.x; ship.pos.y = y - o.y; ship.pos.z = z - o.z; Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; game.session.moved(); return true; },
    asterionPlaces: () => game.system.bodies.map((b, i) => `B${i} ${b.kind}${b.ring ? ' ring' : ''}${b.moon ? ' moon' : ''} r${Math.round(b.radius)} @${Math.round(b.pos.x)},${Math.round(b.pos.y)},${Math.round(b.pos.z)}`).concat(game.sites.list.map((s, i) => `S${i} kind${s.kind} @${s.pos.x},${s.pos.y},${s.pos.z}`)).concat(['ST ' + (game.station.def ? `${Math.round(game.station.def.pos.x)},${Math.round(game.station.def.pos.y)},${Math.round(game.station.def.pos.z)}` : 'none')]).join(' | '),
    asterionShips: (r = 25000) => { const t = game.traffic, p = game.session.ship.pos, o = game.flight.origin, out: string[] = []; for (let k = 0; k < TRAFFIC_CAP; k++) if (t.isShown(k)) { const c = t.rel[k], d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z); if (d <= r) out.push(`${k}|${t.name[k]}:${Math.round(d)}@${Math.round(c.x + o.x)},${Math.round(c.z + o.z)}`); } return out.join(' '); },
    /** Harness only (M6 I2): how many shown ships are within `r` of the pilot. */
    asterionTrafficCount: (r: number) => { const t = game.traffic, p = game.session.ship.pos; let n = 0; for (let k = 0; k < 12; k++) if (t.isShown(k)) { const c = t.rel[k]; if (Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) <= r) n++; } return n; },
    /** Harness only (M6 I2): per shown slot, its name, state, speed, launch age, bank, trail length, distance, and the radio's last line. */
    asterionTrails: () => { const t = game.traffic, p = game.session.ship.pos; let o = ''; for (let k = 0; k < 12; k++) if (t.isShown(k)) { const c = t.rel[k]; o += `${k}:${t.name[k]} st${t.state[k]} v${t.speed[k].toFixed(0)} L${t.launch[k].toFixed(1)} b${t.bank[k].toFixed(2)} tr${t.trails.count(k)} d${Math.round(Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z))} | `; } return o + 'radio: ' + game.radio.text; },
    /** Harness only (M5d H1): ships out in the open within `r` of the station now, those in a slot (drawn), and the nearest one's distance from the player. */
    asterionTrafficNear: (r = 8000) => { const st = game.station.def; if (!st || !active) return 'no station'; const t = game.traffic, near = countNear(t.plan(), st.pos, active.clock, r); let best = -1; const p = game.session.ship.pos; for (let k = 0; k < 12; k++) if (t.isShown(k)) { const c = t.rel[k], d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z); if (best < 0 || d < best) best = d; } return `near ${near} slots ${t.shown} nearestShip ${Math.round(best)} clock ${active.clock.toFixed(0)}`; },
    /** Harness only (M5c G2): hide (or show) the player's ship. */
    asterionHideShip: (on: boolean) => { game.hideShip = on; return on; },
    /** Harness only (M5c G2): this system's traffic plan made again as if its wealth and piracy were these (a busy system
     *  for a cost measure). */
    asterionTrafficPlan: (wealth: number, piracy: number) => {
      if (!active) return false;
      const g = active.galaxy, sid = game.system.id, info = g.systems[sid];
      game.traffic.configure(buildPlan(game.system, game.station.def, { wealth, piracy, faction: g.factions[info.faction], factionIndex: info.faction }), game.system.bodies, game.sites.list, game.station.def, piracy);
      return game.traffic.count;
    },
    /** Harness only (M5c G2): the ship `dist` from traffic slot `k` as drawn now (its keep-clear offset included), square to
     *  its heading turned by `az`, lifted by `el` (degrees), nose on it (or `lift` of the distance below it, so the ship
     *  shows above the player's). */
    asterionViewSlot: (k: number, dist: number, az = 40, el = 12, lift = 0) => {
      const t = game.traffic; if (!t.isShown(k)) return false;
      const c = t.rel[k], f = t.fwd[k];
      let sx = -f.z, sz = f.x; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const a = az * Math.PI / 180, e = el * Math.PI / 180, cx = Math.cos(a), sn = Math.sin(a);
      const dx = (sx * cx + f.x * sn) * Math.cos(e), dy = Math.sin(e), dz = (sz * cx + f.z * sn) * Math.cos(e);
      const p = newPose(); p.pos.x = c.x + dx * dist; p.pos.y = c.y + dy * dist; p.pos.z = c.z + dz * dist;
      { const fx = -dx, fy = -dy - lift, fz = -dz, fl = Math.hypot(fx, fy, fz) || 1; p.fwd.x = fx / fl; p.fwd.y = fy / fl; p.fwd.z = fz / fl; }
      const kk = p.fwd.y; p.up.x = -p.fwd.x * kk; p.up.y = 1 - p.fwd.y * kk; p.up.z = -p.fwd.z * kk;
      const ul = Math.hypot(p.up.x, p.up.y, p.up.z) || 1; p.up.x /= ul; p.up.y /= ul; p.up.z /= ul;
      p.speed = 0; game.placeShip(p); return true;
    },
    /** Harness only (M6 J1): plan ship `i` now: its slot, role, hull variant, distance from the camera and its centre's
     *  scene cell (x from the left, y from the top), for measuring its drawn size in a screenshot. */
    asterionShipCell: (i: number) => {
      const t = game.traffic, k = t.ship.indexOf(i); if (k < 0 || !t.isShown(k)) return 'none';
      const pr = new Projector(), at = { x: 0, y: 0, depth: 0 }, cam = game.camera;
      pr.set(cam.pos, cam.q, renderer.cols, renderer.rows, Math.tan(FOV_Y / 2));
      const c = t.rel[k]; if (!pr.project(c, at)) return `slot ${k} behind`;
      const d = t.def(k)!;
      return `slot ${k} role ${t.role[k]} variant ${shipShape(t.role[k], d.seed).name} dist ${Math.round(Math.hypot(c.x - cam.pos.x, c.y - cam.pos.y, c.z - cam.pos.z))} cell ${at.x.toFixed(1)} ${(renderer.rows - at.y).toFixed(1)} boost ${t.boost[k].toFixed(2)} grid ${renderer.cols}x${renderer.rows}`;
    },
    /** Harness only (M6 J1): plan ship `i` made into a `role` of hull `variant` (its seed changed to one that picks it), for
     *  shots of every hull in one system; the slots are let go so it is taken up again as that. */
    asterionShipAs: (i: number, role: number, variant: number) => {
      const d = game.traffic.plan()[i] as { role: number; seed: number } | undefined; if (!d) return false;
      let seed = d.seed; while (variantOf(seed, role) !== variant) seed++;
      d.role = role; d.seed = seed; game.traffic.dispose(); return shipShape(role, seed).name;
    },
    /** Harness only (L1): this frame's ship and camera (place, turn), and every shown ambient ship and hostile: its slot, distance from the
     *  camera, size on the scene grid in rows, centre's cell, lean, heading and place in the system's coordinates. */
    asterionFrame: () => {
      const s = game.session, cam = game.camera, pr = new Projector(), at = { x: 0, y: 0, depth: 0 }, T = Math.tan(FOV_Y / 2), ships: number[][] = [];
      pr.set(cam.pos, cam.q, renderer.cols, renderer.rows, T);
      const add = (id: number, c: Readonly<Vec3>, p: Readonly<Vec3>, f: Readonly<Vec3>, length: number, boost: number, lean: number): void => {
        const on = pr.project(c, at), d = Math.hypot(c.x - cam.pos.x, c.y - cam.pos.y, c.z - cam.pos.z);
        ships.push([id, d, length * boost * renderer.rows / (d * 2 * T), on ? at.x : -1, on ? renderer.rows - at.y : -1, lean, f.x, f.y, f.z, p.x, p.y, p.z]);
      };
      const t = game.traffic, fs = game.foes;
      for (let k = 0; k < TRAFFIC_CAP; k++) if (t.isShown(k)) add(k, t.rel[k], t.sys[k], t.fwd[k], t.len[k], t.boost[k], t.bank[k] + t.roll[k]);
      if (fs.enabled) for (let i = 0; i < FOE_CAP; i++) if (fs.live[i]) add(100 + i, fs.rel[i], fs.pos[i], fs.fwd[i], FOES[fs.kind[i]].length, fs.boost[i], fs.bank[i] + fs.roll[i]);
      return { t: s.time, clock: active?.clock ?? 0, shots: game.dog ? game.dog.sim.player.shots : game.weapon.shots, cols: renderer.cols, rows: renderer.rows,
        ship: [s.pos.x, s.pos.y, s.pos.z, s.q.x, s.q.y, s.q.z, s.q.w], vel: [s.ship.vel.x, s.ship.vel.y, s.ship.vel.z], cam: [cam.pos.x, cam.pos.y, cam.pos.z, cam.q.x, cam.q.y, cam.q.z, cam.q.w], ships };
    },
    /** Harness only (L1): the ship turned by these angles (radians) about its own up, right and nose, as a steady hand would. */
    asterionSwing: (yaw: number, pitch: number, roll = 0) => {
      const q = game.session.ship.q, d = qIdentity();
      Object.assign(game.session.ship.prevQ, q);
      qMul(q, q, qAxisAngle(d, v3(0, 1, 0), yaw)); qMul(q, q, qAxisAngle(d, v3(1, 0, 0), pitch)); qMul(q, q, qAxisAngle(d, v3(0, 0, 1), roll));
    },
    asterionTrafficLights: (on: boolean) => { game.trafficLightsOff = !on; return on; },
    asterionClock: (t: number) => { if (active) { active.clock = t; } return active?.clock; },
    asterionToConvoy: (i: number, by: number) => { const a = game.salvage.ships[i], ship = game.session.ship; if (!a) return false; ship.pos.x = a[0].x; ship.pos.y = a[0].y; ship.pos.z = a[0].z + by; Object.assign(ship.prevPos, ship.pos); ship.vel.x = ship.vel.y = ship.vel.z = 0; game.session.moved(); return true; },
    // large sites: what they do now; the ship put on a megastructure's arc (`up` over its first piece's middle), and
    // over a rogue planet (`alt` over its surface, looking down at it)
    asterionLarge: () => { const lg = game.large; return `live ${[...lg.live].join('')} alert '${lg.alert}' system ${game.system.id} current ${active?.galaxy.st.current} fuel ${active?.fuel} body ${game.flight.active} visited ${active?.galaxy.st.visited.join(',')} scanned ${active?.galaxy.scannedIn(game.system.id).join(',')} hyper ${hyper.phase}${hyper.phase === 'flash' || hyper.phase === 'tunnel' ? ':' + hyper.kind : ''} bodies ${game.system.bodies.length} rogueR ${[...lg.rogueR].join(',')} data ${active?.data} enabled ${game.sites.enabled}`; },
    asterionWorms: () => { const g = active?.galaxy; if (!g) return ''; const out: string[] = []; for (const s of g.systems) s.pois.forEach((_, i) => { const l = wormLink(g.systems, s.id, i); if (l) out.push(`${s.id}:${i}->${l.to}:${l.partner}`); }); return out.join(' '); },
    // a wormhole's link turned (to try a mutual pair where the galaxy has none)
    asterionLink: (sys: number, i: number, to: number) => { const p = active?.galaxy.systems[sys]?.pois[i]; if (!p) return false; (p as { link: number }).link = to; return true; },
    asterionToMega: (i: number, up: number) => {
      const s = game.sites.list[i], r = game.sites.rel[i], ship = game.session.ship, o = { x: 0, y: 0, z: 0 };
      if (!s) return false;
      const p = megaPieces(s.seed); megaPoint(s.seed, (p[0] + p[1]) / 2, 0, up, o);
      ship.pos.x = r.x + o.x; ship.pos.y = r.y + o.y; ship.pos.z = r.z + o.z; Object.assign(ship.prevPos, ship.pos);
      ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false; game.session.moved(); return true;
    },
    asterionToSite: (i: number, by: number) => {
      const r = game.sites.rel[i], ship = game.session.ship;
      if (!r) return false;
      ship.pos.x = r.x; ship.pos.y = r.y; ship.pos.z = r.z + by;
      Object.assign(ship.prevPos, ship.pos);
      ship.q.x = 0; ship.q.y = 0; ship.q.z = 0; ship.q.w = 1; Object.assign(ship.prevQ, ship.q);
      ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false;
      game.session.moved();
      return true;
    },
  });

  // ---- the station (stations.ts): E near its bay and slow docks: a short glide in, then the DOCKED screen with the scene
  // behind it; docking repairs hull and shield and refills the boost (free), saves, and stands everything still (no hazards,
  // no fight). Undock puts the ship in front of the bay, facing out, slow. A new voyage, a continued docked one and a
  // relaunch begin docked (pendingDock: placed once the place is made).
  /** The glide in: seconds so far (null: none), from where, to where. */
  let docking: { t: number } | null = null, pendingDock = false, repairedNow = false;
  const dockFrom = v3(), dockFromQ = { x: 0, y: 0, z: 0, w: 1 }, dockToQ = { x: 0, y: 0, z: 0, w: 1 }, dockTo = newPose();
  /** The glide's bend: a point out on the lane it curves through when it starts in front of the bay (else straight). */
  const dockVia = v3();
  let dockBend = false;
  /** The launch (M5b F4): seconds so far (null: none), out of the slot along the lane to the launch pose, fast then easing. */
  let launching: { t: number } | null = null;
  const launchFrom = v3(), launchTo = newPose();
  let dockMs = 0;
  function tryDock(): void {
    const st = game.station;
    if (!active || dead || game.dog || docking || active.docked || !st.def || !st.canDock || controls.paused || cover.up || hyperBusy(hyper)) return;
    abandon();
    game.approach.reset(); game.travel.reset();
    const ship = game.session.ship;
    Object.assign(dockFrom, ship.pos); Object.assign(dockFromQ, ship.q);
    dockedPose(st.def, game.flight.origin, dockTo); poseQ(dockTo, dockToQ);
    // in front of the bay the glide swings onto the lane first, so it comes in along the guide rings
    const A = st.def.axis, r = st.rel, px = ship.pos.x - r.x, py = ship.pos.y - r.y, pz = ship.pos.z - r.z, d = Math.hypot(px, py, pz) || 1;
    dockBend = (px * A.x + py * A.y + pz * A.z) / d > 0.2;
    const out = Math.max(DOCK_SIT + 600, Math.min(d, DOCK_SIT + 1_800));
    dockVia.x = r.x + A.x * out; dockVia.y = r.y + A.y * out; dockVia.z = r.z + A.z * out;
    controls.neutral();
    docking = { t: 0 };
    game.scanned.announce(`DOCKING AT ${st.name}`);
  }
  /** Each frame of the glide: the ship eased from where it was to the docked pose, turned on the way; then docked. */
  function dockTick(seconds: number): void {
    if (!docking) return;
    const t0 = performance.now();
    docking.t += Math.min(seconds, 0.1);
    const u = Math.min(1, docking.t / DOCK_TIME), k = u * u * (3 - 2 * u), ship = game.session.ship;
    if (dockBend) {   // a quadratic curve through the lane point
      const a = (1 - k) * (1 - k), b = 2 * k * (1 - k), c = k * k;
      ship.pos.x = dockFrom.x * a + dockVia.x * b + dockTo.pos.x * c; ship.pos.y = dockFrom.y * a + dockVia.y * b + dockTo.pos.y * c; ship.pos.z = dockFrom.z * a + dockVia.z * b + dockTo.pos.z * c;
    } else { ship.pos.x = dockFrom.x + (dockTo.pos.x - dockFrom.x) * k; ship.pos.y = dockFrom.y + (dockTo.pos.y - dockFrom.y) * k; ship.pos.z = dockFrom.z + (dockTo.pos.z - dockFrom.z) * k; }
    qSlerp(ship.q, dockFromQ, dockToQ, Math.min(1, k * 1.4));
    game.stationGlow = u;
    Object.assign(ship.prevPos, ship.pos); Object.assign(ship.prevQ, ship.q);
    ship.vel.x = ship.vel.y = ship.vel.z = 0; ship.cruising = false;
    game.session.moved();
    if (u >= 1) { docking = null; finishDock(); }
    dockMs = Math.max(dockMs, performance.now() - t0);
  }
  /** Each frame of the launch: the ship shot out along the lane, its speed shown (the guide rings rush by), the bay's
   *  lights dimming behind; then the launch pose, flying. */
  function launchTick(seconds: number): void {
    if (!launching) return;
    launching.t += Math.min(seconds, 0.1);
    const u = Math.min(1, launching.t / LAUNCH_TIME), k = 1 - (1 - u) * (1 - u), ship = game.session.ship, to = launchTo.pos;
    const dx = to.x - launchFrom.x, dy = to.y - launchFrom.y, dz = to.z - launchFrom.z, span = Math.hypot(dx, dy, dz);
    ship.pos.x = launchFrom.x + dx * k; ship.pos.y = launchFrom.y + dy * k; ship.pos.z = launchFrom.z + dz * k;
    Object.assign(ship.prevPos, ship.pos);
    const speed = Math.max(LAUNCH_SPEED, 2 * (1 - u) * span / LAUNCH_TIME), f = launchTo.fwd;
    ship.vel.x = f.x * speed; ship.vel.y = f.y * speed; ship.vel.z = f.z * speed;
    game.stationGlow = 1 - u; game.stationLaunch = true;
    game.session.moved();
    if (u >= 1) { launching = null; game.stationLaunch = false; game.stationGlow = 0; game.placeShip(launchTo, false); }
  }
  function finishDock(): void {
    const v = active;
    if (!v) return;
    const ship = game.session.ship;
    repairedNow = v.hull.hull < MODS.hullMax || v.hull.shield < SHIP.shieldMax || ship.boostE < MODS.boostCap;
    v.dock();
    dockRepair(v.hull, MODS.hullMax, SHIP.shieldMax);
    ship.boostE = MODS.boostCap;
    saveNow();
    standDocked();
  }
  /** The ship at the docked pose of the system's station, still, under the DOCKED screen (a save that says docked where
   *  there is no station flies on). */
  function placeDocked(): void {
    const v = active, st = game.station;
    if (!v) return;
    if (!st.def || game.system.id !== v.galaxy.st.current) { v.docked = false; return; }
    if (!v.docks.includes(v.galaxy.st.current)) v.dock();
    game.placeShip(dockedPose(st.def, game.flight.origin, dockTo));
    standDocked();
  }
  function standDocked(): void {
    stationNote = ''; homeNote = undefined;
    settle();
    game.halt();
    if (document.pointerLockElement) document.exitPointerLock();
    menu.open('docked', performance.now());
    refresh();
  }
  /** The hull flown in Free flight (practice: any hull, nothing bought, nothing saved). */
  let freeHull = 'wren';
  /** Makes the hull and the module numbers what the Voyage has (or Free flight's chosen hull with the plain loadout): the live ship, the
   *  mods, the model drawn. Called whenever the active Voyage, a module or the hull changes. */
  function applyShip(): void {
    const id = active ? active.ship : freeHull;
    setShip(id); setMods(modsFor(active ? active.levels : null, id));
    game.hullId = id;
    const b = game.session.ship; if (b.boostE > MODS.boostCap) b.boostE = MODS.boostCap;
  }
  applyShip();
  /** The HUD's ship lines (name, handling, thrust, turn) for the hull flown. */
  function hullHud(i: typeof game.hud.input): void {
    const d = shipById(game.hullId);
    i.ship = `${d.name} - ${d.role}`; i.handling = handlingOf(d); i.thrust = accelOf(d); i.turn = d.turnRate;
  }
  /** The hangar's buy, fly and trade-in: done, saved at once, the hull's numbers follow (docked: repairs are free). */
  function hangarCommand(op: HangarOp, id: string): void {
    const v = active;
    if (!v || !v.docked) return;
    const r = hangarOp(v, op, id);
    stationNote = r.note;
    if (r.ok) {
      if (op === 'fly') { applyShip(); dockRepair(v.hull, MODS.hullMax, SHIP.shieldMax); game.session.ship.boostE = MODS.boostCap; }
      game.scanned.announce(r.note); checkAch(); saveNow();
    }
    menu.invalidate();
  }
  /** The home base's and the vaults' operations (homeBase.ts): done, said, saved at once; module levels and missiles follow the ship. */
  function homeCommand(op: string, arg: string): void {
    const v = active;
    if (!v || !v.docked) return;
    const r = homeOp(v, op, arg, DRIVE.fuelMax);
    homeNote = { key: menu.screenKey, text: r.note };
    if (r.ok) {
      if (op === 'refit' || op === 'craft') { applyShip(); dockRepair(v.hull, MODS.hullMax, SHIP.shieldMax); game.session.ship.boostE = MODS.boostCap; }
      if (op === 'claim') { const st = game.station; if (st.def) st.def.base = v.base?.level ?? 0; }
      game.scanned.announce(r.note); checkAch(); saveNow();
    }
    menu.invalidate();
  }
  /** The achievements newly met are marked, announced (the first, and how many more) and saved. */
  function checkAch(): void {
    const v = active;
    if (!v) return;
    const got = unlock(v);
    if (!got.length) return;
    game.scanned.announce(`ACHIEVEMENT: ${got[0].name}${got.length > 1 ? `  +${got.length - 1} MORE` : ''}`);
    saveNow(); menu.invalidate();
  }
  let achClock = 0;
  /** The figures the stats and achievements screens show, rebuilt when the screen is laid out. */
  function progressView(): NonNullable<MenuView['progress']> {
    const v = active!;
    return { stats: statLines(v), ach: ACHIEVEMENTS.map(a => ({ id: a.id, name: a.name, group: a.group, desc: a.desc, done: v.ach.includes(a.id), pct: a.frac(v) })), done: v.ach.length };
  }
  /** What the station screen shows (rebuilt only when the screen is laid out; the rows are made here, not per frame). */
  let stationNote = '';
  let dockedMemo: NonNullable<MenuView['docked']> | null = null, dockedKey = '';
  function dockedView(): NonNullable<MenuView['docked']> {
    const v = active!, key = `${game.station.name}|${repairedNow}|${v.scrap}|${v.data}|${Math.floor(v.ore)}|${v.fuel}|${v.parts}|${v.levels.join('')}|${v.missiles}|${v.cargo.join(',')}|${v.jobs.map(j => j.key + j.got).join(',')}|${v.rep.map(r => r.toFixed(2)).join(',')}|${bucketOf(v.clock)}|${v.done.length}|${v.galaxy.st.sys[v.galaxy.st.current].supply.join(',')}|${stationNote}|${homeNote?.key}${homeNote?.text}|${guide.lit ? guide.line : ''}|${v.ship}|${v.owned.join(',')}|${v.volatiles}|${v.crystals}|${v.ach.length}|${v.base ? `${v.base.system},${v.base.level},${v.base.rooms.join('')},${v.base.goods.join(',')}` : ''}|${(v.vaults.get(v.galaxy.st.current) ?? []).join(',')}|${v.stats.kills},${v.stats.scans},${v.stats.scrap},${v.stats.bosses},${v.stats.survey},${v.stats.delivered},${v.stats.systems}`;
    if (dockedMemo && key === dockedKey) return dockedMemo;
    const q = quoteOf(v, DRIVE.fuelMax);
    dockedKey = key;
    return dockedMemo = { name: game.station.name, repaired: repairedNow, scrap: Math.floor(v.scrap), rows: stationRows(v, DRIVE.fuelMax, game.station.def?.type ?? 0), ore: Math.floor(v.ore), note: stationNote, sell: { units: q.dataUnits, scrap: q.dataScrap, ore: q.oreUnits, oreScrap: q.oreScrap },
      parts: v.parts, modules: moduleRows(v, game.station.def?.type ?? 0), trade: { used: holdUsed(v), cap: v.holdCap, goods: goodRows(v), hint: tradeHint(v) }, hangar: hangarRows(v),
      home: homeView(v, game.system.name), homeNote, base: baseLevelHere(v), guide: guide.lit ? guide.line : undefined, standing: standingLine(v), standingWord: standingLabel(v), type: game.station.def?.type ?? 0, system: game.system.name, jobs: { offers: boardFor(v).map(j => ({ key: j.key, title: jobTitle(v, j), progress: '', detail: jobDetail(v, j), why: whyNot(v, j) })),
        active: v.jobs.map(j => ({ key: j.key, title: jobTitle(v, j), progress: jobProgress(v, j), detail: jobDetail(v, j), why: '' })) } };
  }
  /** Pays the jobs that are ready here (job removed, scrap and standing given, saved at once so a reload cannot pay twice). */
  function settle(): void {
    const v = active;
    if (!v) return;
    const lines = settleJobs(v);
    if (!lines.length) return;
    stationNote = lines.join('  ');
    game.scanned.announce(lines[0]); saveNow();
    menu.invalidate();
  }
  /** Takes an offer or abandons a job: saved at once. */
  function jobCommand(op: 'accept' | 'abandon', key: string): void {
    const v = active;
    if (!v || !v.docked) return;
    if (op === 'accept') {
      const why = acceptJob(v, key);
      stationNote = why ? why : 'CONTRACT ACCEPTED';
      if (!why) { game.scanned.announce('CONTRACT ACCEPTED'); settle(); saveNow(); }
    } else if (abandonJob(v, key)) { stationNote = 'JOB ABANDONED: A LITTLE STANDING LOST'; saveNow(); }
    menu.invalidate();
  }
  function sellData(): void {
    const v = active;
    if (!v || !v.docked) return;
    const r = doSell(v);
    stationNote = r.units > 0 && r.ore > 0 ? `SOLD ${r.units} DATA AND ${r.ore} ORE FOR ${r.scrap + r.oreScrap} SCRAP` : r.units > 0 ? `SOLD ${r.units} DATA FOR ${r.scrap} SCRAP`
      : r.ore > 0 ? `SOLD ${r.ore} ORE FOR ${r.oreScrap} SCRAP` : 'NOTHING TO SELL';
    if (r.units > 0 || r.ore > 0) { game.scanned.announce(stationNote); saveNow(); }
    menu.invalidate();
  }
  /** Installs the next level of module `i` at this station: spent and saved at once; the ship numbers follow (a bigger hull
   *  and boost tank are filled, as the station is docked and repairs are free). */
  function buyModule(i: number): void {
    const v = active;
    if (!v || !v.docked) return;
    const r = doBuyModule(v, i, game.station.def?.type ?? 0);
    if (r.ok) {
      applyShip();
      dockRepair(v.hull, MODS.hullMax, SHIP.shieldMax); game.session.ship.boostE = MODS.boostCap;
      const name = moduleRows(v, 0).find(m => m.i === i)?.name ?? 'MODULE';
      stationNote = `INSTALLED ${name} LEVEL ${r.paid.target} FOR ${r.paid.scrap} SCRAP${r.paid.ore ? `${r.paid.parts ? ',' : ' AND'} ${r.paid.ore} ORE` : ''}${r.paid.parts ? ` AND ${r.paid.parts} RELICS` : ''}`;
      if (i === 6 && r.paid.target === 1) stationNote += '   MISSILES NEED REARMING';
      game.scanned.announce(stationNote); saveNow();
    } else stationNote = r.why === 'scrap' ? 'NOT ENOUGH SCRAP' : r.why === 'parts' ? 'NOT ENOUGH RELICS' : r.why === 'ore' ? 'NOT ENOUGH ORE' : r.why === 'max' ? 'ALREADY AT LEVEL 5' : 'NOT AVAILABLE';
    menu.invalidate();
  }
  /** Buys or sells `qty` units (-1: as many as can be) of good `com` at this station: paid, moved and saved at once. */
  function tradeGood(com: number, buy: boolean, qty: number): void {
    const v = active;
    if (!v || !v.docked || !(com >= 0 && com < GOODS)) return;
    const r = buy ? doBuy(v, com, qty < 0 ? 999 : qty) : doSellGood(v, com, qty < 0 ? 999 : qty), name = GOOD_NAMES[com];
    if (r.n > 0) { stationNote = `${buy ? 'BOUGHT' : 'SOLD'} ${r.n} ${name} FOR ${r.total} SCRAP`; game.scanned.announce(stationNote); saveNow(); if (buy) settle(); }
    else stationNote = buy ? (v.cargo.reduce((a, b) => a + b, 0) >= v.holdCap ? 'HOLD FULL' : 'NOT ENOUGH SCRAP') : `NO ${name} IN THE HOLD`;
    menu.invalidate();
  }
  function buyFuel(): void {
    const v = active;
    if (!v || !v.docked) return;
    const r = doRefuel(v, DRIVE.fuelMax);
    stationNote = r.units > 0 ? `BOUGHT ${r.units} FUEL FOR ${r.cost} SCRAP${v.fuel < DRIVE.fuelMax ? ' (TANK NOT FULL)' : ''}` : v.fuel >= DRIVE.fuelMax ? 'TANK FULL' : 'NO SCRAP FOR FUEL';
    if (r.units > 0) { game.scanned.announce(stationNote); saveNow(); }
    menu.invalidate();
  }
  /** Refills the missile magazine at this station's price for as many as the scrap pays: spent and saved at once. */
  function buyMissiles(): void {
    const v = active;
    if (!v || !v.docked) return;
    const cap = loadoutFor(v.levels).missile.cap, f = stationFactor(game.station.def?.type ?? 0), q = rearmQuote(v.missiles, cap, v.scrap, f);
    if (q.units > 0) {
      v.scrap -= q.cost; v.missiles += q.units;
      stationNote = `BOUGHT ${q.units} MISSILE${q.units > 1 ? 'S' : ''} FOR ${q.cost} SCRAP (${missilePrice(f)} EACH)${v.missiles < cap ? ' (MAGAZINE NOT FULL)' : ''}`;
      game.scanned.announce(stationNote); saveNow();
    } else stationNote = q.full ? 'MAGAZINE FULL' : 'NO SCRAP FOR MISSILES';
    menu.invalidate();
  }
  function undock(): void {
    const v = active, st = game.station;
    if (!v || !v.docked) return;
    v.docked = false; repairedNow = false; stationNote = '';
    if (st.def) {
      // out of the slot: from just in front of the bay face, fast, easing to the launch pose's speed
      launchPose(st.def, game.flight.origin, launchTo);
      const A = st.def.axis, out = shapeOfDef(st.def).slot.x + 220;
      launchFrom.x = st.rel.x + A.x * out; launchFrom.y = st.rel.y + A.y * out; launchFrom.z = st.rel.z + A.z * out;
      game.placeShip(launchPose(st.def, game.flight.origin, dockTo));
      launching = { t: 0 };
      launchTick(0);
      game.scanned.announce(`LAUNCHED FROM ${st.name}`);
    }
    saveNow();
    menu.open('pause', performance.now());
    refresh();
    capture();
  }
  hook({ // for the harness
    /** 'list': the jobs and standing as text; 'engage' (arg: system id): start the jump as the chart's ENGAGE does; 'hold' (arg: good, then units); 'hunt': mark hunts done and claim. */
    asterionJobs: (op: string, a = 0, b = 0) => {
      const v = active; if (!v) return 'no voyage';
      if (op === 'engage') { run({ type: 'engage', system: a, reserve: false }); return `charge ${charge.kind}`; }
      if (op === 'hold') { v.cargo[a] = b; syncLots(v.lots, v.cargo); menu.invalidate(); return 'ok'; }
      if (op === 'hunt') { for (const j of v.jobs) if (j.kind === 1) j.got = j.kills; settle(); return 'ok'; }
      return `jobs ${JSON.stringify(v.jobs)} rep ${v.rep.map(r => r.toFixed(2)).join(',')} scrap ${v.scrap} cargo ${v.cargo.join(',')} delivered ${v.stats.delivered} kills ${v.stats.kills} system ${v.galaxy.st.current} docked ${v.docked} done ${v.done.join(',')} board ${boardFor(v).map(j => j.key + '/' + j.kind + '/' + j.to).join(' ')}`;
    },
    /** Harness only (M5b F6): mark systems visited, for a chart with something on it. */
    asterionVisit: (...ids: number[]) => { if (!active) return false; for (const id of ids) if (!active.galaxy.st.visited.includes(id)) active.galaxy.st.visited.push(id); menu.invalidate(); return true; },
    asterionStats: (json: string) => { if (!active) return 'no voyage'; Object.assign(active.stats, JSON.parse(json)); menu.invalidate(); checkAch(); return JSON.stringify(active.stats); },   // for the harness
    asterionHull: (id: string) => { if (active) { active.ship = id; if (!active.owned.includes(id)) active.owned.push(id); active.hull.hull = active.hullMax; applyShip(); menu.invalidate(); } else { freeHull = id; applyShip(); } return game.hullId; },
    /** Harness only (P7c): the base, the bay, the vaults and the materials as text. */
    asterionHome: () => { const v = active; return v ? `base ${JSON.stringify(v.base)} bay ${v.ore}/${v.volatiles}/${v.crystals} cap ${v.bayCap} vaults ${JSON.stringify([...v.vaults])} scrap ${v.scrap} levels ${v.levels.join('')} system ${v.galaxy.st.current} look ${game.station.def?.base ?? '-'} saved ${store?.getItem('asterion3d.voyage.v1')?.length ?? 0}` : 'no voyage'; },
    asterionMenu: () => `${menu.screen} ${menu.selected}`,
    /** Harness only: the client pixel of the centre of row `id` of the panel on screen (for touch and mouse taps), or ''. */
    asterionRowPx: (id: string) => {
      const h = menu.layout().hits.find(x => x.id === id && x.part === 'row'); if (!h) return '';
      const g = uiGridPx, r = canvas.getBoundingClientRect(), k = touch.on ? canvas.width / Math.max(1, r.width) : devicePixelRatio;
      return JSON.stringify({ x: (touch.on ? r.left : 0) + (g.ox + (h.x + h.w / 2) * g.cwPx) / k, y: (touch.on ? r.top : 0) + (g.H - g.oy - (g.rows - 1 - h.y + 0.5) * g.chPx) / k });
    },
    asterionHangar: () => `ship ${active?.ship} owned ${active?.owned.join(',')} ach ${active?.ach.length} scrap ${active?.scrap} hold ${active?.holdCap} hullMax ${MODS.hullMax} fuelMax ${MODS.fuelMax} boostCap ${MODS.boostCap} shield ${SHIP.shieldMax} preview ${game.previewHull} model ${game.hullId} turnRate ${SHIP.turnRate} top ${SHIP.maxSpeed} saved ${store?.getItem('asterion3d.voyage.v1')?.length ?? 0}`,
    asterionStock: (data: number, scrap: number, fuel: number, parts = 0) => { if (active) { active.data = data; active.scrap = scrap; active.fuel = fuel; active.parts = parts; menu.invalidate(); } },   // for the harness
    asterionStation: () => { const s = game.station; return `name '${s.name}' enabled ${s.enabled} dist ${s.distance.toFixed(0)} canDock ${s.canDock} prompt '${s.prompt}' docked ${active?.docked} scrap ${active?.scrap} data ${active?.data} fuel ${active?.fuel} stats ${JSON.stringify(active?.stats)} docks ${active?.docks.join(',')} docking ${!!docking} dockMs ${dockMs.toFixed(2)} cells ${game.stationCells} hull ${active?.hull.hull.toFixed(1)} shield ${active?.hull.shield.toFixed(1)} boost ${game.session.ship.boostE.toFixed(0)} root ${menu.root} system ${game.system.id} body ${game.flight.active} speed ${len(game.session.ship.vel).toFixed(0)} cruising ${game.session.ship.cruising} target ${game.target.index}/${game.stationIndex} alert '${game.hud.input.alert}'`; },
    // the ship `by` units out along the bay's axis, facing the station, moving toward it at `speed` (cruising when asked)
    asterionToStation: (by: number, speed = 0, cruise = false) => {
      const d = game.station.def; if (!d) return false;
      const p = dockedPose(d, game.flight.origin, newPose());
      p.pos.x += d.axis.x * (by - 2000); p.pos.y += d.axis.y * (by - 2000); p.pos.z += d.axis.z * (by - 2000); p.speed = speed;
      game.placeShip(p); game.session.ship.cruising = cruise; return true;
    },
    asterionDock: () => tryDock(),
    /** Harness only (P15b): the guide's line, its step and whether it shows. */
    asterionGuide: () => JSON.stringify({ line: guide.line, step: guide.step, lit: guide.lit, off: guide.off, steps: guide.save.steps }),
    /** Harness only (M5b F4): show this system's station as type `t` (0 depot, 1 armory) for a look. */
    asterionStationType: (t: number) => { const d = game.station.def; if (!d) return false; (game.station as unknown as { def: StationDef }).def = { ...d, type: t }; menu.invalidate(); return true; },
    /** Harness only: the ship `by` out along the bay's axis, `side` along its up and `across` along the third, still, nose
     *  on the station's centre (or `lift` of the distance below it, so the station shows above the ship). */
    asterionStationView: (by: number, side = 0, lift = 0, across = 0) => {
      const d = game.station.def; if (!d) return false;
      const p = dockedPose(d, game.flight.origin, newPose()), u = d.up, a = d.axis;
      const vx = a.y * u.z - a.z * u.y, vy = a.z * u.x - a.x * u.z, vz = a.x * u.y - a.y * u.x;
      p.pos.x += a.x * (by - DOCK_SIT) + u.x * side + vx * across; p.pos.y += a.y * (by - DOCK_SIT) + u.y * side + vy * across; p.pos.z += a.z * (by - DOCK_SIT) + u.z * side + vz * across;
      const r = game.station.rel, l0 = Math.hypot(r.x - p.pos.x, r.y - p.pos.y, r.z - p.pos.z) * lift;
      const fx = r.x - u.x * l0 - p.pos.x, fy = r.y - u.y * l0 - p.pos.y, fz = r.z - u.z * l0 - p.pos.z, l = Math.hypot(fx, fy, fz) || 1;
      p.fwd.x = fx / l; p.fwd.y = fy / l; p.fwd.z = fz / l;
      const k = p.fwd.x * u.x + p.fwd.y * u.y + p.fwd.z * u.z;   // up square to the nose
      p.up.x = u.x - p.fwd.x * k; p.up.y = u.y - p.fwd.y * k; p.up.z = u.z - p.fwd.z * k;
      const ul = Math.hypot(p.up.x, p.up.y, p.up.z) || 1; p.up.x /= ul; p.up.y /= ul; p.up.z /= ul;
      p.speed = 0; game.placeShip(p); return true;
    },
  });

  /** The systems of the voyage flown as the codex reads them (made once per voyage). */
  let systemsFor: Voyage | null = null, systemsMade: ReturnType<typeof systemFrom> | null = null;
  function systemsOf(): ReturnType<typeof systemFrom> {
    if (active && systemsFor !== active) { systemsFor = active; systemsMade = systemFrom(active.galaxy); }
    return systemsMade ?? (systemsMade = systemFrom(newVoyage().galaxy));
  }
  /** The pilot's names for the worlds of the system flown go to the radar and the map; Free flight has none. */
  let namedGame: Game | null = null, namedVoyage: Voyage | null = null, namedRev = -1, namedHere = false;
  function applyNames(): void {
    const v = active && !dead ? active : null, here = !!v && game.system.id === v.galaxy.st.current;
    if (namedGame === game && namedVoyage === v && namedRev === (v?.namesRev ?? -1) && namedHere === here) return;
    namedGame = game; namedVoyage = v; namedRev = v?.namesRev ?? -1; namedHere = here;
    game.setGiven(v && here ? givenNames(v, game.system) : []);
    menu.invalidate();
  }

  /** Free flight's places beyond HELIX: the systems the save (read only) has visited, made once per save read. */
  let visitedOf: Voyage | null = null, visitedList: SystemPlaces[] = [];
  function visitedNow(): SystemPlaces[] | undefined {
    if (active || !kept) return undefined;
    if (visitedOf !== kept) { visitedOf = kept; visitedList = visitedPlaces(kept.galaxy.st.visited, systemOf); }
    return visitedList;
  }
  /** A system of the save's galaxy (HELIX: the fixed one); built bodies-only, the worlds come when flown to. */
  function systemOf(id: number): LocalSystem {
    return id === HOME_SYSTEM || !kept ? makeSystem() : makeSystem(kept.galaxy.systems[id], kept.galaxy.seed);
  }
  /** The galaxy system a jump goes to: asked for, else the one flown for a body's index, else HELIX. */
  const wantSystem = (to: Jump): number => to.system ?? (typeof to.dest === 'number' ? game.system.id : HOME_SYSTEM);

  /** The browser refused the mouse (gameInput.ts); the menu says so. */
  let refused = false;
  /** The title's choice when it is a body of a visited system (not remembered; the save is only read). */
  let far: FarPick | null = null;
  /** The galaxy seed of the next new voyage: random each time (a typed seed replaces it); shown on the title. */
  let nextSeed = parseSeed(new URLSearchParams(location.search).get('seed') ?? '') ?? starterSeed();   // ?seed= fixes it (harness, shared galaxies)
  const menu = new Menu(() => ({
    debug: debugOn, hints: extras.showHints, guide: active ? !guide.off : undefined, radio: radioOn, ui: uiChosen, hudTier: tier.v, here: game.flight.body.dest ? { dest: game.flight.body.dest, start: game.start } : pick, pick, options, fighting: !!game.dog, refused,
    system: placesOf(game.system, game.flight.active, game.start), voyaging: !!active && !sortie, sortie: sortieView(), charging: charge.kind === 'charging', visited: visitedNow(), far,
    lost: dead ? { data: lostData, by: lostBy >= 0 ? FOES[lostBy]?.name : undefined, hint: lostBy >= 0 ? FOES[lostBy]?.hint : undefined, at: active?.base && active.galaxy.st.current === active.base.system && active.galaxy.st.current !== HOME_SYSTEM ? 'YOUR HOME BASE' : undefined } : undefined, jobLines: active && !sortie ? activeLines(active) : undefined, docked: active?.docked ? dockedView() : undefined,
    progress: active && !sortie ? progressView() : undefined, hullPick: active ? undefined : { value: freeHull, values: HULL_IDS.map(id => [id, shipById(id).name] as const) },
    chart: () => game.chart(), galaxy: () => (active && !sortie ? galaxyChartOf(active) : null), codex: () => (active && !sortie ? codexOf(active, systemsOf()) : null), voyage: { saved: !!kept, note: voyageNote, aside: asideSave, uncopied, seed: kept?.galaxy.seed, next: nextSeed },
  }), titled ? 'title' : 'pause', performance.now());

  const cover = new Cover<Jump>();
  const show = (text: string): void => { fade.textContent = text; fade.classList.add('on'); document.title = 'jumping'; };
  // the page has been dark since it began (time 0), which counts toward the cover's least time: the first picture is
  // not held back a further 250 ms after the shaders and the place are made
  cover.raise(0);
  show(titled ? 'ASTERION' : bodyName(game.flight.body));

  /** The figures are shown in free flight and hidden in a fight, until P says otherwise. */
  let nextReadout = 0;

  /** Everything on the page that follows the destination, the start, the fight and the title. */
  function refresh(): void {
    const fighting = !!game.dog;
    nextReadout = 0; retX = NaN; paused = null;
    // the title's address names no place: a reload shows the title with the remembered choice; so does another
    // system's (its voyage continues from the title)
    // (a Voyage is always resumed through Continue, also at HELIX: a reload must not open Free flight)
    const dest = addressDest(game.title, !!active, game.flight.body.dest);
    address('menu', dest ? null : '1');
    address('game', dest); address('start', dest ? game.start : null);
    address('fight', fighting ? '1' : null);
    menu.invalidate();
  }

  /** Keeps the address on what is flown, so that a reload comes back to it. */
  function address(name: string, value: string | null): void {
    const q = new URLSearchParams(location.search);
    if (value === null) q.delete(name); else q.set(name, value);
    history.replaceState(null, '', `?${q}`);
  }

  // ---- jumps and keys
  function jump(to: Jump): void {
    if (docking || launching) return;   // the glide into the station and the launch are not interrupted by the pause menu
    if (game.dog) { game.endFight(); refresh(); } // silent at once
    game.travel.reset();
    controls.neutral();
    cover.show(to, performance.now());
    // a HELIX destination asked for from another system (Free flight, a new voyage): HELIX is made under the cover
    const sys = wantSystem(to) !== game.system.id ? systemOf(wantSystem(to)) : game.system;
    const b = sys.bodies[typeof to.dest === 'number' ? to.dest : sys.index(to.dest)];
    show(`${bodyName(b)}\n${bodyStartLabel(b, to.start ?? b.starts[0])}`);
  }

  /** The map key in flight (in a menu, the menu has it): the flight stands as in a pause, the mouse is freed, and
   *  the map is up. Not in a fight. */
  let noMapUntil = 0;
  function openMap(galaxy = false, codex = false): void {
    if (controls.paused) return;
    if (game.dog) { noMapUntil = performance.now() + NO_MAP_MS; nextReadout = 0; return; }
    game.halt();
    if (document.pointerLockElement) document.exitPointerLock();
    sync(); // the pause is seen to here, so that it does not open the pause screen over the map
    if (codex) menu.openCodex(performance.now()); else if (galaxy) menu.openChart(performance.now()); else menu.openMap(performance.now());
  }

  /** F1: the help screen straight from flight (paused first, as the maps are). */
  function openHelp(): void {
    if (controls.paused) return;
    game.halt();
    if (document.pointerLockElement) document.exitPointerLock();
    sync();
    menu.openHelp(performance.now());
  }

  /** P14b: F on a hurt Voyage ship asks first; a second F within FIGHT_ASK_MS starts it. */
  let fightAskUntil = 0;
  const FIGHT_ASK_MS = 5000;
  function act(a: Action): void {
    if (dead && a !== 'readout') return;   // behind the DESTROYED screen only the readout key works
    if (game.title || ((cover.up || hyperBusy(hyper)) && a !== 'readout')) return; // one thing at a time
    if ((docking || active?.docked) && a !== 'readout' && a !== 'hud') return;   // docked: no fight, no map, no jump
    if (sortie && (a === 'dock' || a === 'chart' || a === 'codex' || a === 'fight' || a === 'place' || a === 'restart' || a === 'travel')) return;   // a sortie is one flight: no station, chart, codex, dogfight or restart
    if (a === 'fight' && !game.dog && active && !sortie) {
      const now = performance.now(), q = fightWarning(active.hull.hull, MODS.hullMax, active.hull.shield, SHIP.shieldMax, touch.on);
      if (q && now > fightAskUntil) { fightAskUntil = now + FIGHT_ASK_MS; game.scanned.announce(q); return; }
      fightAskUntil = 0;
    } else if (a !== 'readout' && a !== 'hud') fightAskUntil = 0;
    if (a === 'dock') { tryDock(); return; }
    if (a === 'map') { openMap(); return; }
    if (a === 'chart') { openMap(true); return; }
    if (a === 'codex') { openMap(false, true); return; }
    if (a === 'help') { openHelp(); return; }
    if (a === 'cancel') { abandon(); nextReadout = 0; return; }
    const to = game.jumpFor(a);
    if (to) { jump(to); return; }
    if (a === 'readout') {
      debugOn = !debugOn;
      remember({ debug: debugOn });
      menu.invalidate();
      paused = null;
    } else game.act(a, performance.now() / 1000);
    if (a === 'legend') remember({ legend: extras.legend ? 'on' : 'off' });
    if (a === 'fight') {
      game.dog?.audio?.unlock(); // a key or a button: browsers allow sound
      game.unlockSound();
      refresh();
    }
    nextReadout = 0;
  }

  // ---- the menu
  /** The menu is on screen while the flight is paused (the title always is) and no jump covers the picture. */
  const menuUp = (): boolean => controls.paused && !cover.up && !hyperCovers(hyper);
  let wasPaused = true;
  /** A flight that has just paused shows the pause screen from its start. */
  function sync(): void {
    if (controls.paused === wasPaused) return;
    wasPaused = controls.paused;
    if (wasPaused && menu.root === 'pause') menu.open('pause', performance.now());
    if (wasPaused && active && store) { settleFight(); counted(onPause); }
  }

  function run(command: Command): void {
    switch (command.type) {
      case 'seed': { const n = parseSeed(command.text); if (n) { nextSeed = n; menu.invalidate(); } break; }
      case 'resume': capture(); break;
      case 'pick': far = null; pick = { dest: command.dest, start: command.start }; remember(pick); break;
      case 'pickFar': far = { system: command.system, dest: command.dest, start: command.start }; break;
      case 'voyage': {
        // a new voyage starts at the home orbit; one continued where it was saved: at HELIX's home orbit, or in deep
        // space at the first body of another system (made ready under the cover as a jump's is), its fuel and fog
        // as saved
        const v = command.mode === 'new' ? newVoyage(nextSeed) : kept ?? newVoyage();
        if (command.mode === 'new') nextSeed = starterSeed();
        guide.save = v.guide; if (command.mode === 'new') guide.setOff(!guideOnNew); guideFlown = 0; guideBoosted = false; guideDeaths = 0; deathBy = -1;
        if (command.mode === 'new' && store) eraseVoyage(store);
        active = v; applyShip();
        charge = IDLE; crushSeen = 0;
        dead = false; dying = -1; game.hideShip = false; fought.on = false; seenFor = null; ambush = -1; menu.forget(); game.foes.reset(); game.approach.reset(); game.travel.reset(); game.salvage.reset(); game.traffic.reset(); shipScan.reset(); game.pickups.clear(); game.signals.reset(); game.hazards.dispose(); game.large.reset();
        voyageNote = null; docking = null; launching = null; repairedNow = false;
        pendingDock = v.docked;   // a new voyage, or one saved docked: opens docked at the station
        game.title = false;
        menu.open('pause', performance.now());
        refresh();
        const at = v.galaxy.st.current;
        if (at === HOME_SYSTEM) {
          jump({ dest: 'home', start: 'orbit', once: true });
          if (store) onArrive(v, store, performance.now());
        } else beginJump(at, false, true);
        if (!pendingDock) capture();
        break;
      }
      case 'sortiepick': {
        if (command.field === 'hull' && HULL_IDS.includes(command.value)) spick.hull = command.value;
        else if (command.field === 'diff') spick.hard = command.value === 'hard';
        else if (command.field === 'seed' && (command.value === 'random' || command.value === 'daily' || (command.value === 'typed' && spick.typed > 0))) { spick.seedMode = command.value; if (command.value === 'random') spick.rnd = randomSeed(); }
        break;
      }
      case 'sortieseed': { const n = parseSeed(command.text); if (n) { spick.typed = n; spick.seedMode = 'typed'; } break; }
      case 'sortie': {
        const S = sortie;
        if (command.op === 'start') { const daily = spick.seedMode === 'daily' ? dateKey() : ''; sortieBegin(sortieSeed(), spick.hard, spick.hull, daily); if (spick.seedMode === 'random') spick.rnd = randomSeed(); }
        else if (command.op === 'again' && S) sortieBegin(S.seed, S.hard, S.hull, S.daily);
        else if (command.op === 'next' && S) sortieBegin(randomSeed(), S.hard, S.hull, '');
        else if (command.op === 'abandon' && S && !S.ended) { S.run.fail(); sortieFinish(); }
        break;
      }
      case 'relaunch': {
        if (sortie) { run({ type: 'sortie', op: 'again' }); break; }
        // after a destruction (already saved as relaunched): HELIX's orbit; the flight starts again as a Voyage's does
        if (!active) break;
        dead = false; dying = -1; game.hideShip = false; fought.on = false; seenFor = null; charge = IDLE; ambush = -1; game.foes.reset(); game.salvage.reset(); game.traffic.reset(); shipScan.reset(); game.pickups.clear(); game.signals.reset(); game.large.reset();
        docking = null; launching = null; repairedNow = false; pendingDock = active.docked;   // docked at HELIX's station (voyage.ts onDestroyed)
        menu.open('pause', performance.now());
        refresh();
        // the home base (core level 2) is the relaunch point (voyage.ts onDestroyed): made ready as Continue's arrival is
        if (active.galaxy.st.current !== HOME_SYSTEM) beginJump(active.galaxy.st.current, false, true);
        else jump({ dest: 'home', start: 'orbit', once: true });
        if (!pendingDock) capture();
        break;
      }
      case 'undock': undock(); break;
      case 'sell': sellData(); break;
      case 'refuel': buyFuel(); break;
      case 'rearm': buyMissiles(); break;
      case 'module': buyModule(command.i); break;
      case 'hangar': hangarCommand(command.op, command.id); break;
      case 'home': homeCommand(command.op, command.arg); break;
      case 'hull': if (HULL_IDS.includes(command.id)) { freeHull = command.id; applyShip(); } menu.invalidate(); break;
      case 'trade': tradeGood(command.com, command.buy, command.qty); break;
      case 'job': jobCommand(command.op, command.key); break;
      case 'launch':
        active = null; applyShip(); charge = IDLE; dead = false; dying = -1; game.hideShip = false; ambush = -1; docking = null; launching = null; pendingDock = false; // Free flight: nothing is saved, no module applies
        game.title = false;
        menu.open('pause', performance.now());
        refresh();
        jump({ dest: command.dest, start: command.start, system: command.system, fight: command.fight, once: true });
        capture(); // within the key or click: flying as soon as the cover lifts
        break;
      case 'jump': jump({ dest: command.dest, start: command.start, system: command.system }); break;
      case 'course': game.setCourse(command.body); break;
      case 'name':
        // a name for a world scanned: kept in the voyage and saved; flights read it (applyNames)
        if (active && active.rename(command.system, command.key, command.name) && store) counted(onScan);
        break;
      case 'engage': {
        if (charge.kind === 'charging') break; // the chart said so; the old charge runs on
        // the chart has checked; check again against the Voyage as it stands, then charge (hyperspace at its end)
        if (!active || game.dog || docking || active.docked || hyperBusy(hyper)) break;
        const d = active.galaxy.dist(active.galaxy.st.current, command.system);
        if (chargeRefusal(DRIVE, active.fuel, d, command.reserve)) break;
        charge = startCharge(DRIVE, active.fuel, d, command.system, command.reserve);
        break;
      }

      case 'fight': act('fight'); break;
      case 'restart': act('restart'); break;
      case 'savequit': case 'title': {
        settleFight();
        const failed = !!active && !sortie && (!store || !counted(onLeave));
        if (sortie) { sortie = null; game.sortieRun = null; store = realStore; }   // the sortie is over; the voyage save is read again below
        active = null; applyShip(); charge = IDLE; dead = false; dying = -1; game.hideShip = false; fought.on = false; docking = null; launching = null; pendingDock = false;
        readSave();
        if (failed) voyageNote = 'The voyage could not be saved.';
        game.endFight(); game.foes.reset();
        game.title = true;
        refused = false;
        menu.open('title', performance.now());
        refresh();
        break;
      }
      case 'debug':
        debugOn = command.on;
        remember({ debug: debugOn });
        paused = null;
        break;
      case 'ui':
        uiChosen = command.level;
        remember({ ui: uiChosen });
        break;
      case 'audio':
        menu.invalidate();
        break;
      case 'hudTier':
        tier.v = command.tier; extras.visible = true;
        remember({ hudTier: command.tier });
        break;
      case 'radio':
        radioOn = game.radio.on = command.on; game.radio.reset();
        remember({ radio: command.on });
        break;
      case 'guide':
        if (command.on) guide.restart(); else guide.setOff(true);
        guideOnNew = command.on; remember({ guide: command.on });
        if (active) { guide.save = active.guide; saveNow(); }
        menu.invalidate();
        break;
      case 'hints':
        extras.showHints = command.on && !touch.on;
        if (command.on) extras.hints.reset();   // shown again: all of them, as for a new player
        remember({ hints: command.on, hintsUsed: extras.hints.usedCodes() });
        break;
      case 'options':
        options = command.options;
        remember({ options });
        for (const c of CHOICES) address(c.field, null); // an address's own switch would undo the change on a reload
        game.setOptions(options);
        game.dog?.audio?.unlock(); game.unlockSound();
        break;
      default: command satisfies never;
    }
    menu.invalidate();
  }

    // the menu is in the interface's grid (uiSize.ts), not the scene's
  const uiGridPx = { get rows() { return renderer.uiRows; }, get H() { return renderer.H; }, get cwPx() { return renderer.uiCwPx; },
    get chPx() { return renderer.uiChPx; }, get ox() { return renderer.uiOx; }, get oy() { return renderer.uiOy; } };
  const cellUnder = (e: MouseEvent) => {
    if (!touch.on) return cellAt(e.clientX, e.clientY, devicePixelRatio, uiGridPx);
    const r = canvas.getBoundingClientRect();   // inside the safe area, at the capped pixel ratio
    return cellAt(e.clientX - r.left, e.clientY - r.top, canvas.width / Math.max(1, r.width), uiGridPx);
  };
  const capture = bindInput({
    canvas, controls, buttons: true, act,
    note: {
      set textContent(text: string | null) {
        if (refused === !!text) return;
        refused = !!text;
        menu.invalidate();
      },
    },
    halt: () => game.halt(),
    keyed: code => {   // a key pressed in flight: its hint has done its work
      if (code === 'ShiftLeft' || code === 'ShiftRight') guideBoosted = true;
      if (!game.title && !controls.paused && !cover.up && extras.hints.use(code)) remember({ hintsUsed: extras.hints.usedCodes() });
    },
    clicked: () => { game.dog?.audio?.unlock(); game.unlockSound(); },
    lost,
    panel: {
      key(e, locked) {
        sync();
        if (!menuUp() || lost()) return false;
        const { taken, command } = menu.key(e.code, e.repeat, e.ctrlKey || e.metaKey || e.altKey, locked, performance.now(), e.key);
        if (options.sound) director.unlock(); if (taken && !e.repeat) director.ui(command ? 'confirm' : 'tick');   // P10
        if (command) run(command);
        return taken;
      },
      click(e) {
        sync();
        if (!menuUp()) return game.title; // under the first cover too, the title does not fly
        const { col, row } = cellUnder(e), { taken, command } = menu.click(col, row);
        if (options.sound) director.unlock(); if (taken) director.ui(command ? 'confirm' : 'tick');   // P10
        if (command) run(command);
        return taken;
      },
    },
  });
  // P12: the touch overlay (buttons, stick, menu button), and what it is told each frame
  const touchState = newTouchState();
  const touchUi = touch.on ? new TouchUi({
    controls, state: touchState, clicked: () => { game.dog?.audio?.unlock(); game.unlockSound(); if (options.sound) director.unlock(); },
    halt: () => game.halt(), wheel: dir => { if (menuUp()) menu.wheel(dir); },
    changed: () => { Object.assign(settings, qualitySettings(quality())); extras.showHints = false; },
  }) : null;
  function touchTell(): void {
    const t = touchState, dog = game.dog;
    const busy = cover.up || hyperBusy(hyper) || !!docking || !!launching;
    t.view = busy && !menuUp() ? 'none' : menuUp() ? 'screen' : 'flight';
    t.screen = menu.screen; t.typing = menu.typing !== null;
    t.fight = !!dog; t.sortie = !!sortie && !sortie.ended; t.voyage = !!active;
    t.canDock = !!active && !active.docked && !dead && !dog && game.station.canDock && !!game.station.def;
    t.charging = charge.kind === 'charging';
    t.travel = game.canTravel; t.travelOn = game.travel.on;
    t.approach = game.approachHud.model.state !== 'hidden' && !!game.station.def;
    t.hasMissiles = game.hud.input.missiles >= 0 || !!dog;
    t.guns = !dog;
  }
  // closing the page leaves the Voyage
  addEventListener('pagehide', () => { settleFight(); if (active && store) counted(onLeave); });
  canvas.addEventListener('mousemove', e => {
    if (!menuUp()) return;
    const { col, row } = cellUnder(e);
    menu.hover(col, row);
  });
  canvas.addEventListener('wheel', e => { if (menuUp() && e.deltaY) menu.wheel(e.deltaY < 0 ? -1 : 1); }, { passive: true });

  /** The place now flown is the one last chosen. */
  function rememberHere(): void {
    const dest = game.flight.body.dest;
    if (!dest) return;   // the title's choice is among HELIX's
    pick = { dest, start: game.start };
    remember(pick);
  }

  // ---- the loop
  let switches = 0;
  let prevNow = 0, paused: boolean | null = null, retX = NaN, retY = NaN;
  let since = 0, frames = 0, busy = 0, worst = 0;
  let figures = 'fps --   processor --';
  refresh();

  function readout(now: number): void {
    if (frames > 0 && now - since >= READOUT_MS) {
      figures = `fps ${(frames * 1000 / (now - since)).toFixed(0)}   processor ${(busy / frames).toFixed(2)} ms (worst ${worst.toFixed(2)})`;
      since = now; frames = 0; busy = 0; worst = 0;
    }
    const st = renderer.stats, s = game.session.ship, status = game.status(), dog = game.dog;
    if (warn.textContent !== status.warning) warn.textContent = status.warning;
    const over = !dog ? '' : !dog.alive ? (touch.on ? 'AGAIN: fight again    FIGHT: back to free flight' : 'B: fight again    F: back to free flight')
      : now < noMapUntil ? (touch.on ? 'No map, chart or codex in a dogfight (FIGHT ends it)' : 'No map, chart or codex in a dogfight (F ends it)') : '';
    if (hint.textContent !== over) hint.textContent = over;
    if (!debugOn) return;   // the figures are only made while they are shown
    const gpu = !renderer.hasTimer ? 'n/a' : st.gpuMs > 0 ? `${st.gpuMs.toFixed(2)} ms` : '--';
    if (dog) { info.textContent = dog.infoText(figures, `graphics ${gpu}`, controls.paused); return; }
    info.textContent =
      `${figures}   graphics ${gpu}\n` +
      `tiles ${st.tiles}   triangles ${st.tris}   pending builds ${st.pending}\n` +
      `altitude ${s.alt.toFixed(0)}   speed ${len(s.vel).toFixed(0)}   boost ${Math.max(0, s.boostE).toFixed(0)}\n` +
      `mode ${modeLabel(game.frame.stab)}   level ${s.level ? 'on' : 'off'}\n` +
      `cruise ${s.cruising ? 'ON' : 'off'}${controls.paused ? '   PAUSED' : ''}   P hides or shows this\n` +
      `${bodyName(game.flight.body)}, ${bodyStartLabel(game.flight.body, game.start)}\n` +
      'Tab map   M chart   N codex   T target   Q scan (hold)   F dogfight   H hud   Esc: menu' +
      (status.line ? '\n' + status.line : '') +
      (renderer.profile ? '\npasses ms: ' + renderer.passNames.map((n, i) => `${n} ${renderer.passMs[i].toFixed(2)}`).join('  ') : '');
  }

  function tick(now: number): void {
    if (lost()) { game.halt(); return; } // the loop stops here for good: no hum may be left running
    const t0 = performance.now();
    const seconds = prevNow ? (now - prevNow) / 1000 : 0;
    prevNow = now;
    if (!since) since = now;
    fit();
    const to = cover.take(performance.now());
    if (to) {
      if (wantSystem(to) !== game.system.id) {
        // another system (HELIX after another system, a visited system in Free flight): the one flown is let go under the cover
        const other = systemOf(wantSystem(to));
        renderer.setSystem(other, scratchRel, typeof to.dest === 'number' ? to.dest : other.index(to.dest));
        game = new Game(renderer, controls, options, to.dest, to.start, params, other, extras); game.radio.on = radioOn;
        switches = game.flight.switches;
      }
      game.jump(to.dest, to.start);
      if (to.fight) { game.startFight(); game.dog?.audio?.unlock(); }
      if (!to.once) rememberHere();
      refresh();
      if (pendingDock && active && !hyperBusy(hyper)) { pendingDock = false; placeDocked(); }
    }
    sync();
    if (touchUi) { touchTell(); touchUi.frame(now, seconds); }
    boomHold?.();
    const draw = hyperTick(seconds);
    dockTick(seconds);
    launchTick(seconds);
    if (!docking && !launching) game.stationGlow = active?.docked ? 1 : 0;
    game.holding = cover.up || hyperBusy(hyper) || !!docking || !!launching;
    game.stationClock = now / 1000;
    // the size: the one chosen, a step smaller (said on screen) where the screen cannot hold what is shown
    if (touch.on) {   // P13b: the phone's Text size sets the cell (flight and screens differ: a screen's rows are tapped)
      const k = menuUp() ? TEXT_K[touch.prefs.text].screen : TEXT_K[touch.prefs.text].flight;
      if (touchCell.k !== k) { touchCell.k = k; showUi(uiShown); }
    }
    // P15a: in flight a lighter HUD tier also draws the interface a size down (hudTier.ts); screens use the size chosen
    const cap = !menuUp() && tier.active ? TIER_LOOK[tier.v].cap : null, chosenNow = cap && UI_LEVELS.indexOf(cap) < UI_LEVELS.indexOf(uiChosen) ? cap : uiChosen;
    const wanted = touch.on ? 'normal' : levelFor(chosenNow, renderer.W, renderer.H, renderer.cwPx, menuUp() ? menu.need() : NEED_HUD);
    if (wanted !== uiShown) { showUi(wanted); if (wanted !== chosenNow) uiNoteUntil = now + 8000; }
    game.uiNote = !touch.on && wanted !== chosenNow && (menuUp() || now < uiNoteUntil) ? shrunkNote(chosenNow, wanted) : '';
    // P12b: while a name is typed on a phone the keypad covers the lower part of the picture: the panel sits in what is above it
    game.panel = menuUp() ? menu.picture(renderer.uiCols, touch.on && menu.typing !== null ? Math.max(8, renderer.uiRows - Math.ceil(KEYPAD_CSS_PX * renderer.uiRows / Math.max(1, innerHeight))) : renderer.uiRows) : null;
    { const sc = menu.screen; game.panelBack = game.panel && (sc === 'map' || sc === 'chart') ? (backSpec.seed === game.system.skySeed ? backSpec.back : (backSpec.back = { spec: nebulaSpec(game.system.skySeed), seed: game.system.skySeed }, backSpec.seed = game.system.skySeed, backSpec.back)) : undefined; }
    driveTick(seconds);
    ambushTick();
    killTick();
    { const ph = (menu.screen === 'hangar' || menu.screen === 'hullview') && active?.docked ? menu.hangarHull() : null; game.previewHull = ph ? hullIndex(ph) : -1; game.spin = (game.spin + seconds * 0.7) % (Math.PI * 2); }
    hullTick(seconds);
    guideTick(seconds);
    cardTick();
    scanTick(seconds);
    trafficTick(seconds);
    foeTick(seconds);
    applyNames();
    driveHud();
    { const fl = director.flags; fl.docked = !!active?.docked; fl.docking = !!docking; fl.launching = !!launching; fl.charging = charge.kind === 'charging'; fl.hyper = hyperBusy(hyper); fl.dead = dead; }   // P10: what the Game cannot see
    if (draw) { game.tick(seconds); richTick(); }
    // flown to another body: the address, the menu and the remembered choice follow (a fight has ended with it)
    if (game.flight.switches !== switches) {
      switches = game.flight.switches;
      rememberHere();
      refresh();
    }
    if (cover.lift(performance.now(), renderer.settled)) { fade.classList.remove('on'); document.title = 'ready'; }

    if (paused !== controls.paused) {
      paused = controls.paused;
      // paused, the menu is in the picture: nothing of the page may lie over it
      info.hidden = paused || !debugOn;
      warn.hidden = hint.hidden = reticle.hidden = paused;
      centre.hidden = paused || !!game.dog;
      retX = NaN;
      nextReadout = 0;
    }
    const r = RETICLE_SCREEN * Math.min(innerWidth, innerHeight), x = controls.mx * r, y = -controls.my * r;
    if (x !== retX || y !== retY) {
      retX = x; retY = y;
      // in the fight the steering mark goes when centred; steering by aim, the ○ in the picture replaces it
      const dog = game.dog;
      reticle.hidden = paused || (!!dog && (!!dog.steer || (x === 0 && y === 0)));
      reticle.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    if (now >= nextReadout) { nextReadout = now + READOUT_MS; readout(now); }
    requestAnimationFrame(loop);
    const took = performance.now() - t0; // the whole callback
    frames++; busy += took; worst = Math.max(worst, took);
    // the first frames after an arrival: the longest callback and the longest gap between frames
    const m = jumps.at(-1);
    if (m && m.frames < ARRIVAL_FRAMES && hyper.phase !== 'flash' && hyper.phase !== 'tunnel' && m === measuring) {
      if (m.frames > 0) m.arriveGapMs = Math.max(m.arriveGapMs, seconds * 1000);
      m.arriveWorstMs = Math.max(m.arriveWorstMs, took); m.frames++;
    }
  }
  const loop = guardedFrame(tick, fail);
  requestAnimationFrame(loop);
}

/** The 3D view cannot start: says why, and the ways on. */
function fail(e: unknown): void {
  const reason = e instanceof Error ? e.message : String(e);
  element('info').textContent = `The prototype could not start: ${reason}`; // what the checks look for
  element('info').hidden = true;
  element('fade').classList.remove('on');
  element('nostartText').textContent = noStartText(reason);
  element('nostart').hidden = false;
}

try {
  play();
} catch (e) {
  fail(e);
  throw e;
}
