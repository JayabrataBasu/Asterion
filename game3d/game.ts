/** The joined game without a browser: the flight through the star system, the camera, the target, and the dogfight
 *  when one is on. Jumps, starts, restarts and options all go through here; gamePage.ts binds it to the page. */
import { type NebulaSpec } from './nebula';
import { holo } from './holo';
import { ChaseCamera, swayCamera } from './camera';
import type { Action, Controls } from './controls';
import { Approach, manualInput } from './approach';
import { STATION_STOP, Travel, type TravelWorld, clearOf, newTravelWorld } from './travel';
import type { Input, ShipState } from './flight';
import { MODS, type Mods, PACE, SHIP, TRAVEL_PACE, setShip } from './shipMods';
import { HULL_IDS, hullIndex, hullModel } from './hullMeshes';
import { parseSwish, type DogParams } from './dogConfig';
import { CRISP, CellCanvas, DARK, NEVER_HIDDEN, Pri, Projector, Role, SOLID } from './dogCells';
import { DogFlight } from './dogFlying';
import { FLAGS as TAG_FLAGS, FlightHud, fromShip, motion as uiMotion } from './flightHud';
import { type HintMode, HudExtras } from './hudExtras';
import { easeFlare, newFlare, newSwish, resetSwish, stepSwish } from './flare';
import { type DestId, type Destination, type StartId, parseStartId } from './gameDest';
import { makeGround } from './gameGround';
import type { GameRenderer } from './gameRenderer';
import { arrivalPose } from './hyperspace';
import { type Arc, MINI, NavHud, heightOf, newNavView } from './navHud';
import { touch, touchText } from './mobile';
import { TIER_LABEL, lookNow, stepTier, tier } from './hudTier';
import { BannerLanes } from './bannerLanes';
import { Scanner } from './scan';
import { Signals } from './surfaceSignals';
import { Large } from './largeSites';
import { PickKind, Pickups } from './pickups';
import { HOSTILE_SITE, Shatter } from './shatter';
import { GUN, Weapon, inSafeZone } from './weapon';
import { PRIMARY_NAMES, SPREAD_GUN, loadoutOfWeap, withHull } from './weaponTable';
import { WeaponSound } from './weaponSound';
import { director } from './audioDirector';
import { WeaponPainter, paintLock, paintMarker } from './weaponDraw';
import { noseOf } from './dogMath';
import { Salvage, isSalvageKind, placeCaches } from './salvage';
import { Hazards } from './hazards';
import { Poi } from '../src/sim/galaxy';
import { SITE_GLYPH, Sites, keepOut, siteTint } from './sites';
import { type Pose, Station, poseQ, stationOf } from './stations';
import { StationPainter } from './stationDraw';
import { ROLES, TRAFFIC_CAP, Traffic } from './traffic';
import { TrafficPainter } from './trafficDraw';
import { Radio } from './trafficRadio';
import { FOE_CAP, Foes } from './foes';
import { FoeHud, FoePainter } from './foeDraw';
import { SortieHud } from './sortieHud';
import type { SortieRun } from './sortie';
import { TARGET_FIRST, dangerState, nextHostile } from './foeTable';
import { Props, sizeFoes, sizeTraffic } from './props';
import { ApproachHud, forTarget, putDist, readApproach } from './approachHud';
import { lookOfDef } from './stationLook';
import { ScanDisplay } from './scanCard';
import { ORBIT_RADII, orbitOf } from './moon';
import { type Vec3, cross, len, qAxisAngle, qFromBasis, qIdentity, qMul, qRotate, sub, v3 } from './math';
import { FOV_Y, type Frame3 } from './render';
import type { FlightSession } from './session';
import { type SceneStatus, sceneStatus } from './status';
import { type LocalSystem, makeSystem, parseBodyStart } from './system';
import { SystemFlight } from './systemFlight';
import { type Chart, chartOf } from './systemMap';
import { LabelBoxes, tagRank } from './labelBoxes';
import { type Clear, newTarget, nextTarget, paintTarget, reached, setTarget, settleTarget } from './target';
import { type Painted, STYLE, paintPanel } from './uiPanel';

/** The gun's sound, one for the page: a jump makes a new Game, which keeps hearing it. */
let gunSound: WeaponSound | null = null;
/** The primary weapon last chosen (a jump makes a new Game, which keeps it when it is still open). */
let keepSel = 0;
const TAN_Y = Math.tan(FOV_Y / 2);
const siteAt = { x: 0, y: 0, depth: 0 };
/** Ships get a bracket within TAG_RANGE and a name within NAME_RANGE (units); the tags' greys. */
const TAG_RANGE = 15_000, NAME_RANGE = 4_000, TAG_GREY: [number, number, number] = [0.62, 0.68, 0.78], TAG_DIM: [number, number, number] = [0.5, 0.56, 0.68];

export class Game {
  /** The flight among the system's bodies: one for the whole game. */
  readonly flight: SystemFlight;
  readonly camera = new ChaseCamera();
  /** Harness only (M6 J1): the ships' cell painting (lights, trails) left out, so a screenshot diff measures the hulls alone. */
  trafficLightsOff = false;
  dog: DogFlight | null = null;
  /** True while a jump covers the picture: the flight stands still. */
  holding = false;
  /** A menu panel or the system map to paint over the picture (gameScreens.ts), laid out for the renderer's grid;
   *  null without. */
  panel: Painted | null = null;
  /** P6b: set by the page while the system map or the galaxy chart is up: the system's nebula behind it (panelNebula.ts). */
  panelBack: { spec: NebulaSpec; seed: number } | undefined;
  /** True behind the title screen: the flight stands and the view sways round the ship. */
  title = false;
  /** The body headed for in free flight (T, or the system map). */
  readonly target = newTarget();
  /** The cells at the bottom left the page's figures cover: the target's marker keeps out of them. */
  readonly clear: Clear = { cols: 0, rows: 0 };
  /** The status block at the bottom left in every flight (flightHud.ts); the page sets its fuel figures. */
  readonly hud = new FlightHud();
  /** The page sets it in a Voyage: the flight then has a hull and shield, whose figures the page puts into `hud.input`
   *  (Free flight has neither; a fight puts its own). */
  showHull = false;
  /** The navigation cluster at the bottom right (navHud.ts), in every flight; small in a fight. */
  readonly nav: NavHud;
  /** The scan in progress (scan.ts) and what a finished one shows (scanCard.ts): the page runs them in a Voyage only. */
  readonly scan: Scanner;
  readonly scanned = new ScanDisplay();
  /** P15a: the banner lanes: the toast, news and radio (NEWS), the guide, the Sortie's banner (TOP) and the warnings (WARN) take turns. */
  readonly lanes = new BannerLanes();
  /** The system's sites (sites.ts): the page enables them in a Voyage of this system; off, nothing of them shows. */
  readonly sites: Sites;
  /** The hazard sites' effects and staging (hazards.ts, hazardDraw.ts), live in a Voyage of this system; let go with the Game.
   *  `hazardClock`: the Voyage's clock, which the page sets each frame (the sky is a function of it). */
  readonly hazards: Hazards;
  /** The salvage and story sites (salvage.ts, siteDraw.ts): beacon, derelict, nomad fleet, cargo caches; live like the hazards. */
  readonly salvage: Salvage;
  /** Pickups of a Voyage flight (pickups.ts): spawned by the sites and the fights' kills, drawn with the sites' staging. */
  readonly pickups = new Pickups();
  /** The large sites (largeSites.ts, largeDraw.ts): the wormhole's swirl and its eye, the megastructure's arc, the rogue
   *  planet's cue; live like the hazards. */
  readonly large: Large;
  /** The surface signals and wrecks of the active land world (surfaceSignals.ts, signalDraw.ts): off in Free flight; the
   *  page enters a world's signals on arrival and runs the low-pass scan. */
  readonly signals: Signals;
  private readonly hazardPaint = new WeaponPainter();
  /** The ship's gun, its bolts and effects (weapon.ts) and what they do to the rocks (shatter.ts). Voyage and Free flight; the
   *  fight has its own. The gun's sound is one for the page (`unlockSound` on a click). */
  readonly weapon = new Weapon();
  readonly shatter = new Shatter();
  /** The weapon's name shown for a moment after U, and the weapon levels the loadout was made from. */
  private freeLoaded = false; private readonly gunNose = v3(); private weap: Readonly<Mods['weap']> | null = null;
  private readonly aim = v3(); private readonly noseV = v3();
  /** The system's station (stations.ts): the page enables it with the sites; off, nothing of it shows or acts. Painted
   *  on its own cell budget (stationDraw.ts), also behind a panel (docked). `stationClock`: seconds, the page's. */
  readonly station: Station;
  private readonly stationPaint = new StationPainter();
  stationClock = 0;
  /** The ambient ships (traffic.ts, trafficDraw.ts): the page enables and steps them in a Voyage's own system; off, nothing
   *  of them exists (Free flight, a fight, another system's tunnel). T picks them after the station. */
  readonly traffic = new Traffic();
  private readonly trafficPaint = new TrafficPainter();
  /** Ship radio lines (trafficRadio.ts); the page sets `on` from the option. */
  readonly radio = new Radio();
  /** The hostiles and allies of a Voyage's own system (foes.ts): the page configures, enables and steps them; the gun strikes
   *  them through `weapon.hostile`; T picks them after the ambient ships (hostiles first when near). */
  readonly foes = new Foes();
  private readonly foePaint = new FoePainter();
  /** Their brackets, the hit marks and the kill feed (foeDraw.ts). */
  readonly foeHud = new FoeHud();
  /** P7b: the Sortie flown (set by the page; null: none) and the HUD that paints it. */
  /** Test harness only (?hooks=1): a pilot that sets the stick, as a hand would (gamePage.ts asterionBot). */
  bot: ((ship: ShipState, input: Input) => void) | null = null;
  sortieRun: SortieRun | null = null; private readonly sortieHud = new SortieHud();
  /** The first foe's index among the points T picks from. */
  get foeIndex(): number { return this.stationIndex + 1 + TRAFFIC_CAP; }
  /** The station's and the ships' meshes this frame (props.ts). */
  private readonly props = new Props();
  /** Cells the ships took in the last frame (the harness reads it). */
  get trafficCells(): number { return this.traffic.enabled ? this.trafficPaint.taken : 0; }
  /** The bay's lights, 0..1 (the page: the docking glide raises it, docked full, the launch lets it go), and whether the
   *  lane runs outward (the launch). */
  stationGlow = 0; stationLaunch = false;
  /** The approach panel (approachHud.ts) near the station in a Voyage. */
  readonly approachHud = new ApproachHud();
  /** Cells the station took in the last frame (the harness reads it). */
  get stationCells(): number { return this.stationPaint.taken; }
  hazardClock = 0;
  /** Cells the hazards took in the last frame (the harness reads it). */
  get hazardCells(): number { return this.hazardPaint.taken; }
  /** Every body's centre, then every site's, from the active body: what T picks among (the same vectors as
   *  `flight.rel` and `sites.rel`). */
  private readonly points: Vec3[];
  /** A rogue planet is targeted as its body, not again as its site. The station is the last point. */
  private readonly usable = (i: number): boolean => i < this.system.bodies.length ||
    (this.sites.shown(i - this.system.bodies.length) && this.sites.list[i - this.system.bodies.length].kind !== Poi.Rogue) ||
    (i === this.stationIndex && this.station.shown) ||
    (i > this.stationIndex && this.traffic.isShown(i - this.stationIndex - 1)) ||
    (i >= this.foeIndex && i < this.foeIndex + FOE_CAP && this.foes.enabled && this.foes.live[i - this.foeIndex] === 1);
  /** The station's index among the points T picks from (after the bodies and the sites). */
  get stationIndex(): number { return this.system.bodies.length + this.sites.count; }
  /** The key hints, the warnings and H, the HUD's switch (hudExtras.ts): the page's, kept across systems. */
  readonly extras: HudExtras;
  frame!: Frame3;
  private swayed = 0;
  private readonly viewPos = v3();
  private readonly viewQ = qIdentity();
  /** The panel's and the marker's cells in free flight; in a fight the panel goes over the instruments'
   *  (dogFlying.ts). */
  private readonly cells = new CellCanvas();
  /** The interface's cells (panels, status block, radar, hints, scan card): the renderer's UI SIZE grid. */
  private readonly uiCells = new CellCanvas();
  /** Said under a menu panel when the size chosen did not fit and a smaller one is shown (gamePage.ts). */
  uiNote = '';
  private readonly proj = new Projector();
  /** Each body's name as the marker writes it. */
  private readonly names: string[];
  /** The pilot's names for the bodies (''/absent: none), which the marker and the system map use instead of the catalogue's. */
  private given: readonly string[] = [];
  /** The changes of body the renderer has been told of, and where the active one then was in the system. */
  private switched = 0;
  private readonly origin = v3();
  /** The star's centre in the active body's coordinates (the radar's star). */
  private readonly sun = v3();
  private readonly moved = v3();
  private readonly flare = newFlare();
  private readonly swish = newSwish();
  private ship!: NonNullable<Frame3['ship']>;
  private drawnTime = 0;

  /** `system`: absent, a new one; a caller may pass one whose first destination it has built beforehand. */
  constructor(private readonly renderer: GameRenderer, private readonly controls: Controls, private options: DogParams,
    dest: DestId | number, start?: string | null, private readonly params = new URLSearchParams(),
    readonly system: LocalSystem = makeSystem(), extras = new HudExtras()) {
    controls.gameKeys = true; controls.gunKeys = true;
    this.extras = extras; extras.lanes = this.lanes; this.scanned.lanes = this.lanes; this.sortieHud.lanes = this.lanes;
    extras.input = this.hud.input;
    this.names = system.bodies.map(b => `${b.name} ${b.label}`);
    this.sites = new Sites(system);
    this.hazards = new Hazards(this.sites);
    for (const k of [Poi.Beacon, Poi.Derelict, Poi.Nomads]) if (isSalvageKind(k)) this.sites.manual.add(k);
    this.salvage = new Salvage(this.sites, placeCaches(system, this.sites.list));
    this.sites.manual.add(Poi.Mega);   // reached along its arc (largeSites.ts), not at its centre
    this.large = new Large(this.sites, i => this.sites.radius[i]);
    this.signals = new Signals(system);
    this.names.push(...this.sites.names);
    this.station = new Station(stationOf(system));
    this.names.push(this.station.name || 'STATION');
    for (let k = 0; k < TRAFFIC_CAP; k++) this.names.push('');   // the ambient ships' names, written in place as they come
    for (let k = 0; k < FOE_CAP; k++) this.names.push('');       // and the foes'
    this.flight = new SystemFlight(system, dest, startOf(system, dest, start), {
      beforeStep: (ship, input) => {
        this.flies();
        PACE.k = this.dog ? 1 : TRAVEL_PACE;   // the dogfight keeps its own tuning (shipMods.ts PACE)
        if (this.dog) this.dog.beforeStep(ship, input); else { this.assist(ship, input); this.bot?.(ship, input); }
      },
      afterStep: (ship, input, dt) => { if (this.dog) this.dog.afterStep(ship, input, dt); else this.station.afterStep(ship); },
      // no snap: the picture goes on through a change of body
      onSwitch: () => this.leaveFight(),
      camera: this.camera,
    });
    this.tworld = { ...newTravelWorld(0), rel: this.flight.rel, clear: system.bodies.map(clearOf), sun: this.sun, station: this.station.rel };
    this.nav = new NavHud(newNavView(this.names, system.bodies.map(b => b.radius), system.name, system.starName, this.flight.rel));
    this.nav.view.sites = this.sites;
    this.nav.view.signals = this.signals;
    this.nav.view.station = this.station;
    this.nav.view.neutral = this.traffic.neutrals;
    this.nav.view.traffic = this.traffic;
    this.nav.view.foes = this.foes;
    this.foes.weapon = this.weapon; this.foes.traffic = this.traffic; this.weapon.hostile = this.foes;
    this.nav.view.labels = system.bodies.map(b => b.label);
    this.nav.view.sun = this.sun;
    this.points = [...this.flight.rel, ...this.sites.rel, this.station.rel, ...this.traffic.rel, ...this.foes.rel];
    this.sites.look(this.flight.origin); this.salvage.look(this.flight.origin); this.station.look(this.flight.origin);
    this.scan = new Scanner(system, undefined, undefined, this.sites);
    renderer.setSystem(system, this.flight.rel, this.flight.active);
    this.arrive();
    // every body's land built off the main thread, however the flight goes: the nearest first
    const away = this.flight.rel.map(len);
    for (const i of away.map((_, i) => i).sort((a, b) => away[a] - away[b])) void renderer.prepare(i);
  }

  /** The active body as a destination: what it is made of. */
  get dest(): Destination { return this.system.destination(this.flight.active); }
  get start(): StartId { return this.flight.start; }
  get session(): FlightSession { return this.flight.session; }

  /** Goes to a destination's start (its first, unless one of its own is named). A running fight ends. Within the
   *  active destination the flight only moves. */
  jump(dest: DestId | number, start?: string | null): void {
    const to = startOf(this.system, dest, start), i = typeof dest === 'number' ? dest : this.system.index(dest);
    this.endFight();
    if (i === this.flight.active) { this.flight.start = to; this.restartFlight(); return; }
    this.controls.neutral();
    this.flight.jump(i, to, this.controls);
    this.arrive();
  }

  /** The destination's next start place. */
  nextStart(): StartId {
    const starts = this.flight.body.starts;
    return starts[(starts.indexOf(this.start) + 1) % starts.length];
  }

  /** Starts a dogfight where the ship is. */
  startFight(): void {
    if (this.dog) return;
    const { world, focus } = this.dest, ship = this.session.ship;
    world.moon?.hold();
    this.controls.neutral();
    this.dog = new DogFlight(world.planet, this.options, this.controls, focus, makeGround(world), this.foes.configured ? this.foes.tier : 3);
    this.dog.hudBlock = this.hud;
    this.dog.navBlock = this.nav;
    this.dog.extras = this.extras;
    this.dog.engage(ship);
    this.session.moved();
    this.camera.configure(this.dog.camOffset, this.dog.camLag);
    this.snap();
  }

  /** Back to free flight from where the ship is: no enemies, no instruments, silent. */
  endFight(): void {
    if (!this.dog) return;
    this.leaveFight();
    this.snap();
  }

  /** The fight's end without starting the picture again: also what a change of body does, before anything moves. */
  private leaveFight(): void {
    const dog = this.dog;
    if (!dog) return;
    dog.close();
    this.dog = null;
    this.flight.world.moon?.release();
    this.controls.neutral();
    this.camera.configure();
    this.frame.dog = undefined; this.frame.overlay = undefined;
    this.frame.ship = this.ship;
  }

  /** Harness only (M5c G2): leave the player's ship out of the picture (shots of what is in front of it). */
  hideShip = false;
  /** The hull the player flies (hullMeshes.ts / ships.ts id; the page sets it; a fight draws and flies the Wren). */
  hullId = 'wren';
  private shipSet = ''; private weapShip = '';
  /** Makes the live ship (shipMods.ts SHIP) the hull flown, or the Wren in a fight; only when it changes. */
  private flies(): void {
    const id = this.dog ? 'wren' : this.hullId;
    if (id !== this.shipSet) { setShip(id); this.shipSet = id; }
  }
  /** The hangar's preview (P7a): the hull shown (-1: none), turning about its up axis `spin` radians. The ship drawn is then a copy
   *  of the docked one with that hull and turn; nothing moves. */
  previewHull = -1; spin = 0;
  private readonly previewShip: NonNullable<Frame3['ship']> = { pos: v3(), q: qIdentity() };
  private readonly previewQ = qIdentity(); private readonly turnQ = qIdentity(); private readonly pvCam = qIdentity(); private readonly pvTurn = qIdentity(); private readonly pvPitch = qIdentity();
  private readonly pvAt = v3();
  private static readonly UP = v3(0, 1, 0); private static readonly RIGHT = v3(1, 0, 0); private static readonly AHEAD = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } };

  toggleFight(): void { if (this.dog) this.endFight(); else this.startFight(); }

  /** Takes new options: remembered for the next fight, and put into a running one as far as that goes. */
  setOptions(options: DogParams): void {
    this.options = options;
    if (!this.dog) return;
    this.dog.setParams(options);
    this.camera.configure(this.dog.camOffset, this.dog.camLag);
    this.snap(); // seen at once, paused too
  }

  /** A key or button. `now`: the page's clock in seconds. Jumps are not made here: the page covers them first
   *  (jumpFor). */
  act(a: Action, now: number): void {
    const ship = this.session.ship;
    switch (a) {
      case 'level': ship.level = !ship.level; break;
      case 'restart':
        if (!this.dog) this.restartFlight();
        else if (this.dog.act(a, ship, now)) { this.session.moved(); this.snap(); }
        break;
      case 'mode0': this.frame.stab = 0; break;
      case 'mode1': this.frame.stab = 1; break;
      case 'mode2': this.frame.stab = 2; break;
      case 'target':
        if (this.dog) this.dog.act(a, ship, now);
        else if (!this.controls.paused) {
          const { rel, active, body } = this.flight;
          // hostiles near: T goes through them first, nearest first
          const fs = this.foes, cur = this.target.index - this.foeIndex;
          if (fs.enabled && fs.hostiles > 0 && fs.nearest <= TARGET_FIRST) {
            const h = nextHostile(fs.dist, cur >= 0 && cur < FOE_CAP ? cur : -1);
            if (h >= 0) { this.target.index = this.foeIndex + h; this.target.first = this.target.index; break; }
          }
          nextTarget(this.target, this.sites.enabled ? this.points : rel, ship.pos, ship.q, reached(body.radius, ship.pos) ? active : -1, this.usable);
          if (this.target.index >= 0 && this.target.index < rel.length) void this.renderer.prepare(this.target.index);
        }
        break;
      case 'mute': this.dog?.audio?.mute(); break;
      case 'hud': {
        const x = this.extras;
        if (!tier.active) { x.visible = !x.visible; break; }   // the phone: the HUD on or off
        const st = stepTier(tier.v, !x.visible);   // desktop: COMPACT, MINIMAL, hidden, FULL, COMPACT (hudTier.ts)
        tier.v = st.tier; x.visible = !st.hidden; x.onTier?.(st.tier);
        this.scanned.announce(st.hidden ? 'HUD HIDDEN (H)' : `HUD ${TIER_LABEL[st.tier]} (H)`);
        break;
      }
      case 'fight': this.toggleFight(); break;
      // the page's own: the readout, the next start (jumpFor) and the map
      case 'travel': if (!this.dog && !this.title && !this.controls.paused) { const m = this.engageTravel(); if (m) this.scanned.announce(touch.on ? touchText(m) : m); } break;
      case 'readout': case 'place': case 'map': case 'chart': case 'codex': case 'help': case 'cancel': case 'dock': break;
      // the radar's range: a step closer in or farther out (the keys [ and ]); its legend is the page's (remembered)
      case 'radarIn': this.nav.zoomBy(-1); break;
      case 'radarOut': this.nav.zoomBy(1); break;
      case 'legend': this.extras.legend = !this.extras.legend; break;
      // the weapons (M6 I3): U the next open primary, O a missile (the weapon takes it on its next step)
      case 'weapon': if (!this.dog && !this.title && !this.controls.paused && this.weapon.cycle()) { keepSel = this.weapon.sel; this.scanned.announce(`WEAPON: ${PRIMARY_NAMES[this.weapon.sel]}`); } break;
      case 'missile': if (!this.dog && !this.title && !this.controls.paused) this.weapon.wantMissile = true; break;
      default: a satisfies never;
    }
  }

  /** Where a key jumps to; null for any other key. */
  jumpFor(a: Action): { dest: DestId | number; start: StartId } | null {
    return a === 'place' ? { dest: this.flight.body.dest ?? this.flight.active, start: this.nextStart() } : null;
  }

  /** Arrived by hyperspace (hyperspace.ts): the ship in deep space off the active body, nose to the star, slow, that
   *  body the target; cruise can be switched on at once. */
  arriveDeep(): void {
    this.endFight();
    const ship = this.session.ship, a = arrivalPose(this.flight.body.radius, this.flight.system.sun);
    Object.assign(ship.pos, a.pos); Object.assign(ship.prevPos, a.pos);
    const back = v3(-a.fwd.x, -a.fwd.y, -a.fwd.z), right = cross(v3(), a.up, back);
    Object.assign(ship.q, qFromBasis(right, a.up, back)); Object.assign(ship.prevQ, ship.q);
    ship.vel.x = ship.vel.y = ship.vel.z = 0;
    ship.cruising = false;
    ship.alt = len(a.pos) - this.flight.body.radius;
    this.target.index = this.target.first = -1;
    setTarget(this.target, this.flight.active, -1);
    this.session.moved();
    this.snap();
  }

  /** Thrown out of a wormhole (largeSites.ts wormArrival): after arriveDeep, the ship put at `pos` (system coordinates),
   *  nose along `fwd`, still. The flight takes the nearest body as its active one on its next step. */
  arriveAt(pos: Readonly<Vec3>, fwd: Readonly<Vec3>, up: Readonly<Vec3>): void {
    const ship = this.session.ship, o = this.flight.origin;
    ship.pos.x = pos.x - o.x; ship.pos.y = pos.y - o.y; ship.pos.z = pos.z - o.z;
    Object.assign(ship.prevPos, ship.pos);
    const back = v3(-fwd.x, -fwd.y, -fwd.z), right = cross(v3(), up, back);
    Object.assign(ship.q, qFromBasis(right, up, back)); Object.assign(ship.prevQ, ship.q);
    ship.vel.x = ship.vel.y = ship.vel.z = 0;
    ship.cruising = false;
    ship.alt = len(ship.pos) - this.flight.body.radius;
    this.large.reset();
    this.session.moved();
    this.snap();
  }

  /** The docking approach assist (approach.ts): X held near the station. Its state line is in the warnings. */
  readonly approach = new Approach();
  private assisting = false;
  /** The travel autopilot (travel.ts): I with a target set. Its line is in the warnings, its notices in the news. */
  readonly travel = new Travel();
  private readonly tworld: TravelWorld;
  private travelHits = 0;
  /** The contract's goal in this Voyage (the page sets it, in memory only): the system and the words for the map; null: none. */
  jobGoal: { system: number; text: string } | null = null;
  /** Each flight step outside a fight, before the ship moves: the assist reads the controls and may fly the ship. */
  private assist(ship: ShipState, input: Input): void {
    const motion = this.controls.takeMotion(), st = this.station, tr = this.travel;
    const manual = manualInput(input, motion.x, motion.y);
    let flew = st.shown && !!st.def && this.approach.step(this.controls.approaching, manual, ship, st.rel, st.def.axis, input);
    if (!st.shown) this.approach.reset();
    if (tr.on) {
      if (this.controls.approaching) tr.cancel('APPROACH TAKES OVER');
      else if (!flew) flew = this.flyTravel(ship, input, motion.x, motion.y);
    }
    if (this.assisting && !flew) this.controls.neutral();   // the reticle it flew by is centred again
    this.assisting = flew;
  }

  /** The goal of travel to point `i` written into the travel world: false where it cannot be flown to (a ship, a site not shown). */
  private goal(i: number): boolean {
    const w = this.tworld, n = this.system.bodies.length, p = this.points[i];
    if (!p || i >= this.foeIndex || i > this.stationIndex || !this.usable(i)) return false;
    w.to.x = p.x; w.to.y = p.y; w.to.z = p.z;
    w.body = -1; w.isStation = false;
    if (i < n) {
      const b = this.system.bodies[i];
      w.body = i; w.stop = Math.max(b.radius * 1.5, b.ring ? keepOut(b) * 1.05 : 0) + 1500;
    } else if (i === this.stationIndex) { w.isStation = true; w.stop = STATION_STOP; }
    else w.stop = Math.max(3500, this.sites.radius[i - n] * 1.3 + 1500);
    return true;
  }

  private flyTravel(ship: ShipState, input: Input, mx: number, my: number): boolean {
    const w = this.tworld, tr = this.travel, st = this.station, fs = this.foes;
    if (!this.goal(tr.target)) { tr.cancel('THE TARGET IS GONE'); return false; }
    w.stationShown = st.shown;
    const o = this.flight.origin; w.sun.x = -o.x; w.sun.y = -o.y; w.sun.z = -o.z;
    const hit = this.session.ship.hits !== this.travelHits; this.travelHits = this.session.ship.hits;
    const threat = hit ? 'HIT' : fs.enabled && fs.hostiles > 0 && fs.nearest < 9_000 ? 'HOSTILE NEARBY' : '';
    const stick = this.controls.stickX !== 0 || this.controls.stickY !== 0;
    const manual = Travel.manual(input, mx, my, stick, touch.on && touch.prefs.autoThrust);
    return tr.step(w, ship, input, 1 / 60, manual, threat);
  }

  /** I: starts the autopilot for the target, or stops it. Returns the notice for the pilot ('' none). */
  engageTravel(): string {
    const tr = this.travel;
    if (tr.on) { tr.cancel('STOPPED'); return ''; }
    if (this.dog || this.title || this.sortieRun) return '';
    const i = this.target.index;
    if (i < 0) return 'TRAVEL: PICK A TARGET FIRST (T, OR THE SYSTEM MAP)';
    if (!this.goal(i)) return 'TRAVEL: THAT TARGET CANNOT BE FLOWN TO';
    const ship = this.session.ship, w = this.tworld;
    if (Math.hypot(w.to.x - ship.pos.x, w.to.y - ship.pos.y, w.to.z - ship.pos.z) < w.stop + 400) return 'TRAVEL: YOU ARE ALREADY THERE';
    if (this.foes.enabled && this.foes.hostiles > 0 && this.foes.nearest < 9_000) return 'TRAVEL: HOSTILES NEAR, THE AUTOPILOT WILL NOT ENGAGE';
    this.travelHits = ship.hits;
    tr.engage(i, this.names[i] || 'TARGET', touch.on && touch.prefs.autoThrust);
    return `TRAVEL TO ${tr.name}: ANY CONTROL TAKES OVER`;
  }

  /** Whether the GO button has something to do: a target the autopilot can fly to is set, or it is flying. */
  get canTravel(): boolean { const i = this.target.index; return this.travel.on || (i >= 0 && i <= this.stationIndex && !this.dog && !this.sortieRun && this.usable(i)); }

  /** The contract's station becomes the target (once per offer, on arrival: the page says which; the arrival's own target gives way). */
  pinStation(): boolean {
    if (!this.station.shown || this.dog) return false;
    this.target.index = this.target.first = this.stationIndex;
    return true;
  }

  /** The ship put at a pose by the station (stations.ts: docked, launched, the docking glide), nose along its `fwd` at
   *  its speed, out of cruise. `snap`: the picture starts again there (not for each frame of a glide). */
  placeShip(p: Pose, snap = true): void {
    const ship = this.session.ship;
    Object.assign(ship.pos, p.pos); Object.assign(ship.prevPos, p.pos);
    poseQ(p, ship.q); Object.assign(ship.prevQ, ship.q);
    ship.vel.x = p.fwd.x * p.speed; ship.vel.y = p.fwd.y * p.speed; ship.vel.z = p.fwd.z * p.speed;
    ship.cruising = false;
    ship.alt = len(ship.pos) - this.flight.body.radius;
    this.session.moved();
    if (snap) this.snap();
  }

  /** What the system map shows now. */
  chart(): Chart {
    const c = chartOf(this.flight, this.target.index, this.given, this.sites, this.station.shown ? this.station : null, this.traffic);
    return this.jobGoal && c.station && this.jobGoal.system === this.system.id ? { ...c, station: { ...c.station, job: this.jobGoal.text } } : c;
  }

  /** The pilot's names for the bodies, by index ('' for none; an empty list: none at all). The radar's readout and the
   *  target marker read the names array, which is changed in place. */
  setGiven(given: readonly string[]): void {
    this.given = given;
    this.system.bodies.forEach((b, i) => { this.names[i] = given[i] || `${b.name} ${b.label}`; });
  }

  /** Sets the course from the system map, paused as the flight then is: the target T uses. False for a body already
   *  reached. */
  setCourse(i: number): boolean {
    const { active, body } = this.flight;
    if (!setTarget(this.target, i, reached(body.radius, this.session.ship.pos) ? active : -1)) return false;
    void this.renderer.prepare(i);
    return true;
  }

  /** One frame, `seconds` after the last, for a picture of the renderer's size. */
  tick(seconds: number): void {
    const { camera, frame, renderer, flight } = this, session = flight.session;
    if (!this.holding && !this.title) session.advance(seconds, this.controls);
    // after the steps: the body may have changed, and a fight ended with it
    if (flight.switches !== this.switched) this.changed();
    const dog = this.dog, { planet, moon, ring } = flight.world;
    settleTarget(this.target, flight.active, reached(flight.body.radius, session.ship.pos));
    // the sites from the active body; a site target that is no longer shown (Free flight, another system) is dropped
    this.sites.look(flight.origin); this.salvage.look(flight.origin); this.station.look(flight.origin);
    this.station.update(session.ship.pos, session.ship.vel, session.ship.cruising, !!this.dog);
    this.traffic.look(flight.origin);
    this.foes.look(flight.origin);
    const tn = this.traffic.name, base = this.stationIndex + 1, fb = this.foeIndex, fn = this.foes.name;
    for (let k = 0; k < TRAFFIC_CAP; k++) if (this.names[base + k] !== tn[k]) this.names[base + k] = tn[k];
    for (let k = 0; k < FOE_CAP; k++) if (this.names[fb + k] !== fn[k]) this.names[fb + k] = fn[k];
    const n = this.system.bodies.length, ti = this.target.index - n;
    if (this.target.index >= fb) { if (!this.usable(this.target.index)) this.target.index = this.target.first = -1; }
    else if (ti >= 0 && !(ti < this.sites.count ? this.sites.shown(ti) : ti === this.sites.count ? this.station.shown : this.traffic.isShown(ti - this.sites.count - 1))) this.target.index = this.target.first = -1;
    const passed = session.time - this.drawnTime;
    camera.update(session.pos, session.q, planet, passed, moon?.body, ring);
    easeFlare(this.flare, session.ship.burn, passed);
    stepSwish(this.swish, session.q, passed);
    this.drawnTime = frame.time = session.time;
    if (this.title) {
      this.swayed += seconds;
      swayCamera(this.viewPos, this.viewQ, camera.pos, camera.q, session.pos, this.swayed);
      frame.camPos = this.viewPos; frame.camQ = this.viewQ;
    } else {
      this.swayed = 0;
      frame.camPos = camera.pos; frame.camQ = camera.q;
    }
    this.navigate(seconds);
    this.gun(seconds);
    const { extras } = this, covered = !!this.panel, hudOn = extras.visible && !covered;
    this.lanes.update(seconds);
    extras.update(seconds);
    this.scanned.update(seconds);
    if (extras.guide) extras.guide.hold = touch.on && (this.scanned.busy || extras.warn.list.length > 0);
    if (this.dog && this.travel.on) this.travel.cancel('FIGHT');
    if (this.travel.note) { this.scanned.announce(touch.on ? touchText(this.travel.note) : this.travel.note); this.travel.note = ''; }
    if (!dog && !covered && !this.title) {
      const line = this.radio.step(seconds, this.stationClock, this.traffic, this.session.ship.pos);
      if (line) this.scanned.radio(line);
    }
    if (dog) {
      dog.hudOn = hudOn; dog.covered = covered;
      // after the camera: the cells are painted for this frame's grid and view
      this.uiCells.begin(renderer.uiCols, renderer.uiRows);
      dog.frame(frame, session.ship, session.alpha, camera.pos, camera.q, renderer.cols, renderer.rows, this.uiCells);
      frame.ui = this.uiCells;
      frame.ship = dog.alive ? this.ship : null;
      dog.sound(this.holding ? 0 : seconds);
    } else { frame.overlay = undefined; frame.ui = undefined; }
    // the marker: in free flight, with nothing over the picture
    const marked = !dog && !this.title && !this.holding && !this.panel && this.target.index >= 0;
    const shown = !this.title && !this.holding;   // the status block: under the menu, over the world
    if (!dog) {
      const i = this.hud.input;
      if (!this.showHull) { i.hullMax = 0; i.shieldMax = 0; }   // free flight has neither; a Voyage's page has set them
      fromShip(i, session.ship);
      i.danger = this.foes.enabled && dangerState(this.foes.hostiles, this.foes.nearest) === 'danger';
    }
    if (!dog && (shown || (this.station.shown && !this.title))) {
      this.cells.begin(renderer.cols, renderer.rows);
      frame.overlay = this.cells;
    }
    const ui = this.uiCells;
    if (!dog && (this.panel || shown)) { ui.begin(renderer.uiCols, renderer.uiRows); frame.ui = ui; }
    if (!dog && !this.title && !this.holding && !this.panel && this.sites.enabled) { this.hazardMarks(); this.siteMarks(); }
    else if (!dog && !this.title && !this.holding && !this.panel && frame.overlay && (this.weapon.count > 0 || this.weapon.sparks > 0 || this.weapon.flashT > 0)) {
      this.proj.set(camera.pos, camera.q, renderer.cols, renderer.rows, TAN_Y);   // Free flight: no sites, but the gun's bolts
      this.hazardPaint.paintWeaponAlone(this.cells, this.proj, this.weapon, this.shatter);
    }
    if (!dog && !this.title && !this.holding && !this.panel && (this.weapon.markT > 0 || this.weapon.lock.state > 0) && frame.ui) {   // the hit marker on the crosshair, the missile lock's bracket
      const a = this.aim, n = noseOf(this.noseV, session.ship.q), p = session.ship.pos;
      a.x = p.x + n.x * 900; a.y = p.y + n.y * 900; a.z = p.z + n.z * 900;
      this.proj.set(camera.pos, camera.q, renderer.uiCols, renderer.uiRows, TAN_Y);
      paintMarker(frame.ui as CellCanvas, this.proj, this.weapon, a);
      paintLock(frame.ui as CellCanvas, this.proj, this.weapon);
    }
    // the station: also behind a panel (docked) and through the docking glide
    if (!dog && !this.title && this.station.shown && frame.overlay) this.stationMarks();
    // the ambient ships, also behind a panel (docked)
    if (!dog && !this.title) sizeTraffic(this.traffic, camera.pos, camera.q, renderer.rows, TAN_Y, this.stationClock);
    if (!dog && !this.title) sizeFoes(this.foes, camera.pos, camera.q, renderer.rows, TAN_Y, this.stationClock);
    if (!dog && !this.title && this.traffic.enabled && frame.overlay) this.trafficMarks();
    // the hostiles' bolts, mines, debris and lights
    if (!dog && !this.title && this.foes.enabled && frame.overlay) {
      this.proj.set(camera.pos, camera.q, renderer.cols, renderer.rows, TAN_Y);
      this.foePaint.paintFoes(this.cells, this.proj, this.foes, this.stationClock);
    }
    // the station and the ships as meshes (props.ts), drawn with the ships
    const props = this.props;
    props.clear();
    if (!dog && !this.title) {
      if (this.station.shown) props.addStation(this.station, frame.camPos, renderer.rows, TAN_Y, this.stationClock, this.stationGlow);
      props.addTraffic(this.traffic, this.stationClock);
      props.addFoes(this.foes, frame.camPos, renderer.rows, TAN_Y, this.stationClock);
    }
    frame.props = props.n > 0 ? props : undefined;
    this.ship.hull = dog ? 0 : hullIndex(this.hullId);
    if (!dog) {
      if (this.previewHull >= 0 && !this.hideShip) {
        // the hangar: the view turned round to the open sky, the hull turning in front of it, to the right of the panel
        const p = this.previewShip, sh = this.ship, h = hullModel(HULL_IDS[this.previewHull] ?? 'wren'), W = renderer.W, H = Math.max(1, renderer.H);
        qMul(this.pvCam, frame.camQ, qAxisAngle(this.turnQ, Game.UP, Math.PI)); frame.camQ = this.pvCam;
        const D = h.radius / (0.5 * TAN_Y), half = D * TAN_Y;
        qRotate(this.pvAt, this.pvCam, Game.AHEAD.set(half * (W / H) * 0.3, half * 0.02, -D));
        p.pos.x = frame.camPos.x + this.pvAt.x; p.pos.y = frame.camPos.y + this.pvAt.y; p.pos.z = frame.camPos.z + this.pvAt.z;
        p.flare = sh.flare; p.swish = sh.swish; p.hull = this.previewHull;
        qMul(this.previewQ, this.pvCam, qMul(this.pvTurn, qAxisAngle(this.pvPitch, Game.RIGHT, -0.62), qAxisAngle(this.turnQ, Game.UP, this.spin))); p.q = this.previewQ;
        frame.ship = p;
      } else frame.ship = this.hideShip ? null : this.ship;
    }
    { const b = this.approachHud.box, c = this.clear; c.bx = b.x; c.by = b.y; c.bw = b.w; c.bh = b.h; }   // the last frame's panel: the marker keeps off it
    holo.t = this.stationClock; holo.calm = uiMotion.calm;   // P6b
    this.labels.reset();   // P6b: label priority: the target, the foes, the station, then the ships
    if (marked) this.mark();
    if (!dog && shown && hudOn) {
      if (touch.on) {   // P12: the status block at the top left, the radar small at the top right (the bottom corners are the thumbs')
        this.hud.update();
        ui.shift = Math.max(0, ui.rows - this.hud.rows);
        this.hud.paint(ui);
        ui.shift = Math.max(0, ui.rows - heightOf(MINI));
        ui.xshift = -8;   // clear of the menu button
        this.nav.paint(ui, true, 0, true);
        ui.xshift = 0; ui.shift = 0;
        this.clear.cols = 0; this.clear.rows = 0; this.clear.rcols = 0; this.clear.rrows = 0;
        extras.touchX = this.hud.cols + 2; extras.touchW = Math.max(0, ui.cols - this.hud.cols - this.nav.cols - 14);
        extras.touchBelow = this.hud.rows;
        this.scanned.below = extras.touchBelow; this.scanned.dropY = heightOf(MINI) + 1; this.scanned.dropX = 8; this.scanned.bandX = extras.touchX; this.scanned.bandW = extras.touchW >= 40 ? extras.touchW : 0;
        this.scanned.roomW = ui.cols - this.nav.cols - 11;   // where a free line must end: left of the radar and the menu button
      } else {
        const look = lookNow();
        this.hud.paint(ui); this.clear.cols = this.hud.cols + 1; this.clear.rows = this.hud.rows + 1;
        this.nav.paint(ui, look.radar === 'small', this.hud.cols, look.radar === 'mini', look.thin); this.clear.rcols = this.nav.cols + 1; this.clear.rrows = this.nav.rows + 1;
      }
    } else if (!dog) { this.clear.cols = 0; this.clear.rows = 0; this.clear.rcols = 0; this.clear.rrows = 0; }
    if (!dog && shown) extras.paint(ui, this.mode(), touch.on && extras.visible ? Math.max(0, ui.rows - this.hud.rows - 1) : this.hud.rows, covered, touch.on ? undefined : { cols: this.nav.cols + 1, rows: this.nav.rows + 1 }, this.approachHud.box);
    // the approach panel near the station, and the station's name tag from afar
    const st = this.station, ap = this.approachHud;
    if (!dog && st.shown && st.def) readApproach(ap.input, session.ship.pos, session.ship.vel, session.ship.q, st);
    ap.model.update(ap.input, !dog && !this.title && !this.holding && !covered && hudOn && st.shown && forTarget(this.target.index, this.stationIndex), st.canDock, session.ship.cruising);
    if (!dog && shown && hudOn) ap.paint(ui, st, this.approach.state, touch.on ? 0 : this.hud.cols, this.hud.rows, touch.on ? 0 : this.nav.cols, touch.on ? 0 : this.nav.rows);
    { const hi = this.hud.input, fh = this.foeHud, w = this.weapon, shipv = session.ship.vel;
      fh.update(this.holding || this.controls.paused ? 0 : seconds, this.foes, hi.shieldMax > 0 ? hi.shield : -1, hi.hullMax > 0 ? hi.hull : -1, hi.hullMax);
      fh.shipVel.x = shipv.x; fh.shipVel.y = shipv.y; fh.shipVel.z = shipv.z;
      fh.leadSpeed = w.sel === 0 ? GUN.speed : w.sel === 1 ? SPREAD_GUN.speed : 0;
      fh.lockState = w.lock.state; fh.lockProgress = w.lock.progress; fh.lockSlot = w.lock.state > 0 && w.lock.site === HOSTILE_SITE ? this.foes.slotOf(w.lock.rock) : -1;
      gunSound?.fight(fh, !this.holding && !this.controls.paused && this.options.sound, this.hitPan());
      director.feed(this, seconds, this.controls.paused || !this.options.sound); }   // P10: effects, engine, music
    if (!dog && shown && hudOn && !this.holding && this.foes.enabled) {
      this.proj.set(camera.pos, camera.q, renderer.uiCols, renderer.uiRows, TAN_Y);
      const c = this.clear;
      this.foeHud.labels = this.labels; this.foeHud.paint(ui, this.proj, this.foes, session.ship.pos, this.target.index - this.foeIndex, c.cols, c.rows, c.rcols ?? 0, c.rrows ?? 0, this.stationClock);
    }
    if (this.sortieRun && !dog && shown && hudOn && !this.holding) {
      this.proj.set(camera.pos, camera.q, renderer.uiCols, renderer.uiRows, TAN_Y);
      this.sortieHud.centre = touch.on && extras.touchW >= 24 ? extras.touchX + (extras.touchW >> 1) : 0;
      this.sortieHud.paint(ui, this.proj, this.sortieRun, this.foes, this.flight.origin, session.ship.pos, renderer.uiCols, renderer.uiRows);
    }
    this.tagW = 0;
    if (!dog && shown && hudOn && st.shown && !this.holding && this.target.index !== this.stationIndex) this.stationTag();
    if (!dog && shown && hudOn && !this.holding && this.traffic.enabled) this.trafficTags();
    if (!dog && shown && hudOn) this.scanned.paint(ui, touch.on ? this.scanned.dropY : this.nav.rows);
    if (this.panel) paintPanel(frame.ui!, this.panel, this.panelBack);
    if (this.uiNote && frame.ui) paintNote(frame.ui, this.uiNote, !!this.panel);
    renderer.render(frame);
  }

  /** The gun for this frame (M6 I1): the trigger, the heat, the bolts and what they hit. Voyage and Free flight; a fight has its own
   *  guns, the title, a menu, a jump and a docking glide have none. Firing ends a cruise and the docking assist. Refused inside
   *  a station's range, with a line on the warnings. */
  private gun(seconds: number): void {
    const w = this.weapon, sh = this.shatter, ship = this.session.ship, i = this.hud.input;
    if (this.dog) { if (w.count > 0 || w.sparks > 0) { w.clear(); sh.clear(); } i.gunOn = false; return; }
    const armed = !this.title && !this.holding && !this.panel && !this.controls.paused;
    const dt = armed ? Math.min(seconds, 0.1) : 0, safe = this.station.shown && inSafeZone(this.station.distance);
    // the module levels (a Voyage's own, or the plain Wren's free full loadout in Free flight); Free flight keeps its own magazine
    this.flies();
    if (this.weap !== MODS.weap || this.weapShip !== this.shipSet) {
      const first = this.weap === null;
      this.weap = MODS.weap; this.weapShip = this.shipSet; w.setLoadout(withHull(loadoutOfWeap(MODS.weap), SHIP));
      if (first && w.loadout.has[keepSel]) { w.sel = keepSel; w.setLoadout(w.loadout); }
    }
    w.free = i.fuelMax <= 0 && !this.sortieRun;   // a sortie has no fuel, but its magazine is real
    if (!w.free) this.freeLoaded = false;
    if (w.free && !this.freeLoaded) { this.freeLoaded = true; w.ammo = w.loadout.missile.cap; }
    const nose = noseOf(this.gunNose, ship.q);
    sh.seek(dt, w, this.hazards, ship.pos.x, ship.pos.y, ship.pos.z, nose.x, nose.y, nose.z, armed && !safe);
    const shots = w.step(dt, this.session.pos, this.session.q, ship.vel, this.controls.fire, armed, safe);   // from the ship as drawn. Firing moves neither the ship nor the view (L1: no recoil)
    if (shots > 0) { ship.cruising = false; this.approach.cancel(); this.travel.cancel('FIRING'); }
    sh.step(dt, w, this.hazards);
    for (let d = 0; d < sh.dropN; d++) {
      if (sh.dropOre[d] > 0) this.pickups.spawn(PickKind.Ore, sh.dropX[d], sh.dropY[d], sh.dropZ[d], sh.dropOre[d]);
      if (sh.dropScrap[d] > 0) this.pickups.spawn(PickKind.Scrap, sh.dropX[d], sh.dropY[d], sh.dropZ[d], sh.dropScrap[d]);
    }
    sh.takeDrops();
    gunSound?.hear(w, armed && this.options.sound);
    i.gunOn = !this.title; i.heat = w.gun.heat; i.heatLocked = w.gun.locked;
    i.weapon = w.sel; i.missiles = w.loadout.missiles ? w.ammo : -1; i.lock = w.lock.state;
    if (w.warning && armed) { i.alert = w.warning; i.alertLevel = 'low'; }
  }

  /** From a click or key: browsers allow the gun's sound from here on. */
  unlockSound(): void {
    if (!this.options.sound) return;
    gunSound ??= new WeaponSound();
    gunSound.unlock();
    director.unlock();
  }

  /** The pan of a hit on the pilot: toward the shooter, from the camera's right (audioSpace.ts). */
  private hitPan(): number { const h = this.foes.hitFrom, q = this.frame.camQ; return Math.max(-1, Math.min(1, ((1 - 2 * (q.y * q.y + q.z * q.z)) * h.x + 2 * (q.x * q.y + q.w * q.z) * h.y + 2 * (q.x * q.z - q.w * q.y) * h.z) * 0.9)); }

  /** The mode the key hints are for. */
  mode(): HintMode { return this.dog ? 'fight' : this.hud.input.fuelMax > 0 ? 'voyage' : 'free'; }

  /** What the navigation cluster reads this frame. */
  private navigate(seconds: number): void {
    const v = this.nav.view, ship = this.session.ship;
    v.active = this.flight.active; v.target = this.target.index;
    v.pos = ship.pos; v.q = ship.q; v.vel = ship.vel; v.legend = this.extras.legend;
    this.nav.update(seconds);
  }

  /** The active world's moon, its orbit and its ring, for the radar: made at each change of world, not per frame. */
  private navWorld(): void {
    const { planet, moon, ring } = this.flight.world, v = this.nav.view, o = this.flight.origin;
    this.sun.x = -o.x; this.sun.y = -o.y; this.sun.z = -o.z;   // the star stands at the system's origin
    v.moon = moon ? moon.body : null;
    if (moon) { const o = orbitOf(planet); v.orbit = { center: planet.center, e1: o.start, e2: o.quarter, radius: ORBIT_RADII * planet.radius } satisfies Arc; } else v.orbit = null;
    v.ring = ring ? { center: ring.center, e1: ring.e1, e2: ring.e2, radius: (ring.inner + ring.outer) / 2 } : null;
  }

  /** The hazard sites' staging (the pulsar's beam, the storm's cloud, the comet, the belt's rocks) in this frame's cells. */
  private hazardMarks(): void {
    const { proj, camera, renderer } = this;
    proj.set(camera.pos, camera.q, renderer.cols, renderer.rows, TAN_Y);
    this.hazardPaint.paintAll(this.cells, proj, this.hazards, this.salvage, this.hazardClock);
    this.hazardPaint.paintPickups(this.pickups, this.hazardClock);
    this.hazardPaint.paintLarge(this.large, this.hazardClock);
    this.hazardPaint.paintSignals(this.signals, this.hazardClock);
    this.hazardPaint.paintWeapon(this.weapon, this.shatter);
  }

  /** The sites' markers in the world (the staging of each kind is drawn apart, D5-D8): each kind's glyph, lit, where the
   *  site is, hidden by what stands before it; dimmer once scanned and once resolved, faint for a quiet signal. */
  private siteMarks(): void {
    const { proj, camera, renderer, sites } = this;
    proj.set(camera.pos, camera.q, renderer.cols, renderer.rows, TAN_Y);
    for (let i = 0; i < sites.count; i++) {
      if (!sites.shown(i) || !proj.project(sites.rel[i], siteAt)) continue;
      const s = sites.list[i], k = (s.state === 'resolved' ? 0.4 : s.state === 'scanned' ? 0.7 : 1) * (s.kind === 10 ? 0.6 : 1);
      this.cells.put(siteAt.x, siteAt.y, SITE_GLYPH[s.kind] ?? '?', Pri.Blast, Role.Flare, siteTint(s.kind, s.seed), k, siteAt.depth, CRISP);
    }
  }

  /** The station in this frame's cells: its cells near, its glyph from far (not behind a panel). */
  private stationMarks(): void {
    const { proj, camera, renderer, station } = this;
    proj.set(camera.pos, camera.q, renderer.cols, renderer.rows, TAN_Y);
    this.stationPaint.paintStation(this.cells, proj, station, this.stationClock, this.sun, this.stationGlow, this.stationLaunch);
    if (!this.panel && station.distance > 30_000 && proj.project(station.rel, siteAt)) {
      const look = lookOfDef(station.def ?? { type: 0, base: 0 });
      this.cells.put(siteAt.x, siteAt.y, look.glyph, Pri.Blast, Role.Flare, look.tag, 1, siteAt.depth, CRISP);
    }
  }

  /** The ambient ships in this frame's cells. */
  private trafficMarks(): void {
    const { proj, camera, renderer } = this;
    if (this.trafficLightsOff) return;
    proj.set(camera.pos, camera.q, renderer.cols, renderer.rows, TAN_Y);
    this.trafficPaint.paintTraffic(this.cells, proj, this.traffic, this.stationClock);
  }

  /** The station's name tag in the interface grid, under it while it is ahead and not the target (the target marker says
   *  it then): its glyph, name and distance in its type's colour. Allocates nothing. */
  /** Where this frame's station tag was painted (row, first column, width; 0 wide: none), so a ship's tag keeps clear of it (B10). */
  private tagX = 0; private tagY = -9; private tagW = 0;
  private stationTag(): void {
    const { proj, camera, renderer, station } = this, ui = this.uiCells;
    if (station.distance < 6_000 || station.distance > 2_000_000) return;
    proj.set(camera.pos, camera.q, renderer.uiCols, renderer.uiRows, TAN_Y);
    if (!proj.project(station.rel, siteAt)) return;
    const look = lookOfDef(station.def ?? { type: 0, base: 0 }), name = (station.def?.base ? 'HOME ' : '') + station.name, y = Math.floor(siteAt.y) - 2, cols = renderer.uiCols;
    const w = name.length + 9, x0 = Math.floor(siteAt.x) - (name.length >> 1) - 2;
    if (x0 < 1 || x0 + w >= cols - 1 || y < 1 || y >= renderer.uiRows - 2) return;
    if (x0 < this.clear.cols && y < this.clear.rows) return;
    if (x0 + w > cols - (this.clear.rcols ?? 0) && y < (this.clear.rrows ?? 0)) return;
    const b = this.approachHud.box;
    if (b.w > 0 && x0 < b.x + b.w && x0 + w > b.x && y >= b.y - 1 && y < b.y + b.h) return;   // not over the approach panel
    if (!this.labels.take(x0 - 1, x0 + w, y, y)) return;   // P6b: the target's and the foes' marks come first
    this.tagX = x0; this.tagY = y; this.tagW = w;
    ui.put(x0, y, look.glyph, Pri.Hud, Role.Hud, look.tag, 1.2, 0, TAG_FLAGS);
    for (let i = 0; i < name.length; i++) if (name[i] !== ' ') ui.put(x0 + 2 + i, y, name[i], Pri.Hud, Role.Hud, look.tag, 0.95, 0, TAG_FLAGS);
    putDist(ui, x0 + 3 + name.length, y, station.distance, look.edge, 0.8);
  }

  /** The ambient ships near enough to spot, in the interface grid: a grey bracket pair round each within TAG_RANGE (not the target:
   *  its own marker says it), and a thin name and role under it within NAME_RANGE. Keeps off the HUD's blocks. Allocates nothing. */
  private readonly labels = new LabelBoxes(); private readonly tagShown = new Uint8Array(TRAFFIC_CAP); private readonly tagNow = new Uint8Array(TRAFFIC_CAP);
  private readonly tagOrder = new Uint8Array(TRAFFIC_CAP); private readonly tagD = new Float64Array(TRAFFIC_CAP);
  private tagFree(x0: number, x1: number, y0: number, y1: number): boolean { return this.labels.take(x0, x1, y0, y1); }
  private trafficTags(): void {
    const { proj, camera, renderer, traffic, clear } = this, ui = this.uiCells, cols = renderer.uiCols, rows = renderer.uiRows, ti = this.target.index - this.stationIndex - 1;
    proj.set(camera.pos, camera.q, cols, rows, TAN_Y);
    const cam = camera.pos, ab = this.approachHud.box;
    // the nearest first: it is the one that keeps its mark where two would fall on each other
    const ord = this.tagOrder, far = this.tagD; let m = 0; this.tagNow.fill(0);
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!traffic.isShown(k) || k === ti || traffic.fade[k] < 0.3) continue;
      const c = traffic.rel[k], dx = c.x - cam.x, dy = c.y - cam.y, dz = c.z - cam.z, d = dx * dx + dy * dy + dz * dz; far[k] = tagRank(d, this.tagShown[k] === 1);
      let q = m++; while (q > 0 && far[ord[q - 1]] > far[k]) { ord[q] = ord[q - 1]; q--; } ord[q] = k;
    }
    for (let i = 0; i < m; i++) {
      const k = ord[i];
      const c = traffic.rel[k], dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
      if (dist > TAG_RANGE || !proj.project(c, siteAt)) continue;
      const role = traffic.role[k], L = traffic.len[k] * traffic.boost[k];
      const half = Math.max(2, Math.min(14, Math.round(L * rows / (Math.max(dist, 1) * 2 * TAN_Y) * 0.9))), x = Math.floor(siteAt.x), y = Math.floor(siteAt.y);
      if (x - half < 1 || x + half >= cols - 1 || y < 3 || y >= rows - 3) continue;
      if (x - half < clear.cols && y < clear.rows) continue;
      if (x + half > cols - (clear.rcols ?? 0) && y < (clear.rrows ?? 0)) continue;
      if (ab.w > 0 && x - half < ab.x + ab.w && x + half > ab.x && y >= ab.y - 2 && y < ab.y + ab.h) continue;
      if (!this.tagFree(x - half, x + half, y, y)) continue;
      this.tagNow[k] = 1;
      const near = dist < NAME_RANGE, k0 = near ? 0.8 : 0.5;
      ui.put(x - half, y, '[', Pri.Hud, Role.Hud, TAG_GREY, k0, 0, TAG_FLAGS); ui.put(x + half, y, ']', Pri.Hud, Role.Hud, TAG_GREY, k0, 0, TAG_FLAGS);
      if (!near) continue;
      const def = traffic.def(k), name = def ? def.name : '', word = ROLES[role].name, w = name.length + 1 + word.length, x0 = x - (w >> 1), ty = y - 1 - Math.round(half / 3);
      if (x0 < 1 || x0 + w >= cols - 1 || ty < 1) continue;
      if (this.tagW > 0 && Math.abs(ty - this.tagY) <= 1 && x0 < this.tagX + this.tagW + 1 && x0 + w > this.tagX - 1) continue;   // not over the station's name (B10)
      if (!this.tagFree(x0 - 1, x0 + w, ty, ty)) continue;
      for (let i = 0; i < name.length; i++) ui.put(x0 + i, ty, name[i], Pri.Hud, Role.Hud, TAG_GREY, 0.85, 0, TAG_FLAGS);
      for (let i = 0; i < word.length; i++) ui.put(x0 + name.length + 1 + i, ty, word[i], Pri.Hud, Role.Hud, TAG_DIM, 0.7, 0, TAG_FLAGS);
    }
    this.tagShown.set(this.tagNow);   // P6b: a tag shown keeps its place against a rival of nearly equal distance
  }

  /** The target's marker into this frame's cells. */
  private mark(): void {
    const { proj, camera, renderer } = this, i = this.target.index, n = this.system.bodies.length;
    const centre = this.points[i], radius = i < n ? this.system.bodies[i].radius : 0, at = this.session.ship.pos;
    // from the ship to the datum, as the altitude is read
    const away = Math.hypot(centre.x - at.x, centre.y - at.y, centre.z - at.z) - radius;
    proj.set(camera.pos, camera.q, renderer.uiCols, renderer.uiRows, TAN_Y);   // the marker's text is the interface's
    paintTarget(this.uiCells, proj, centre, radius, this.names[i], Math.max(0, Math.round(away)), this.clear, this.labels);
  }

  /** The flight has changed its active body (or several, since the last frame): the renderer goes over to the new
   *  one's world without a cover. Its land was built ahead, so nothing here is slow. */
  private changed(): void {
    const { flight, renderer, frame } = this;
    this.switched = flight.switches;
    this.pickups.bankAll(); this.pickups.idle();   // the coordinates change with the body: what is out is credited
    renderer.rockDir = this.dest.focus;
    this.navWorld();
    renderer.changeWorld(flight.world, flight.active, sub(this.moved, this.origin, flight.origin));
    Object.assign(this.origin, flight.origin);
    frame.planet = flight.world.planet;
  }

  /** Pause and silence now, for when no more frames will come to do it. */
  halt(): void { if (this.dog) this.dog.halt(); else this.controls.pause(); }

  /** The active body's readout line and warning. */
  status(): SceneStatus { return sceneStatus(this.flight.world, this.session.ship, this.session.time); }

  /** The flight is back at the start place, the boost full. */
  private restartFlight(): void {
    this.session.restart(this.controls);
    this.session.ship.boostE = MODS.boostCap;
    this.snap();
  }

  /** The flight is at a destination it did not fly to (the first, or a jump): the renderer takes its world, and the
   *  picture starts anew. */
  private arrive(): void {
    const { world, focus } = this.dest, renderer = this.renderer;
    renderer.rockDir = focus;
    renderer.setWorld(world, this.flight.active);
    this.navWorld();
    this.controls.neutral();
    Object.assign(this.origin, this.flight.origin);
    this.ship = {
      pos: this.session.pos, q: this.session.q, flare: this.flare,
      swish: parseSwish(this.params) ? this.swish : undefined,
    };
    this.frame = {
      camPos: this.camera.pos, camQ: this.camera.q, ship: this.ship, planet: world.planet, time: this.session.time,
      stab: this.frame?.stab ?? stabOf(this.params), fx: this.weapon,
    };
    this.snap();
  }

  /** The picture starts again where the ship now is. */
  private snap(): void {
    const { planet, moon, ring } = this.flight.world, s = this.session;
    this.camera.snap(s.pos, s.q, planet, moon?.body, ring);
    resetSwish(this.swish);
    this.drawnTime = s.time;
    this.renderer.resetHistory();
  }
}

/** A start of the body `dest` names (a HELIX destination or a body's index); anything else: its first. */
function startOf(system: LocalSystem, dest: DestId | number, start?: string | null): StartId {
  return typeof dest === 'number' ? parseBodyStart(system.bodies[dest], start) : parseStartId(dest, start);
}

function stabOf(params: URLSearchParams): 0 | 1 | 2 {
  const v = params.get('stab');
  return v === '0' ? 0 : v === '1' ? 1 : 2;
}

/** The cover over a jump: it stands for `lead` ms before the jump is made (so that its message is on screen while
 *  the new place is built), and lifts once the picture is whole, or after `most` ms. */
export class Cover<T> {
  static readonly lead = 150;
  static readonly least = 250;
  static readonly most = 8000;
  private pending: T | null = null;
  private since = 0;
  up = false;

  show(to: T, now: number): void { this.pending = to; this.since = now; this.up = true; }

  /** Up with no jump to make: while the first picture is built. */
  raise(now: number): void { this.pending = null; this.since = now; this.up = true; }

  /** Each frame: the jump to make now, if one is due. */
  take(now: number): T | null {
    if (this.pending === null || now - this.since < Cover.lead) return null;
    const to = this.pending;
    this.pending = null; this.since = now;
    return to;
  }

  /** After the frame is drawn: true the one time the cover lifts. `settled`: the renderer's. */
  lift(now: number, settled: boolean): boolean {
    if (!this.up || this.pending !== null) return false;
    const stood = now - this.since;
    if (!(settled && stood >= Cover.least) && stood < Cover.most) return false;
    this.up = false;
    return true;
  }
}

/** One line: the size asked for did not fit. At the bottom edge under a menu panel; in flight, under the hints and toasts. */
export function paintNote(c: CellCanvas, text: string, menu: boolean): void {
  const t = text.slice(0, Math.max(0, c.cols - 2)), x0 = (c.cols - t.length) >> 1, flags = NEVER_HIDDEN | CRISP | DARK | SOLID;
  const y = menu ? 0 : Math.max(0, c.rows - 4);
  c.text(x0, y, t, Pri.Panel, Role.Panel, STYLE.sel, 1, flags);
  for (let j = -1; j <= t.length; j++) c.gap(x0 + j, y, Pri.Panel, Role.Panel, flags);
}
