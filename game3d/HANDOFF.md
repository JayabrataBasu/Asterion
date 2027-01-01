# ASTERION 3D: hand-off

A 3D version of Asterion drawn entirely in ASCII cells over WebGL2: one star system after another, flown seamlessly from
orbit to valley floor, with stations, trade, scanning, discovery and combat. It lives in `game3d/` and imports pure
modules of the 2D game from `src/` (galaxy, ships, unlocks, contracts) without ever editing them. It is not part of the
GitHub Pages build: `vite build` only builds the 2D game's `index.html`.

## Run it
- `npm install`, then `npm run play` (opens `/game3d/play.html`, which forwards to `game.html?menu=1`: the title).
- `npm run dev` and open `http://localhost:5173/game3d/play.html` by hand; `npm run preview` serves a build (2D only).
- Tests: `npm test` (whole suite, 2D and 3D, about 2-3 min); type checks: `npm run typecheck` (2D) and
  `npx tsc --noEmit -p game3d/tsconfig.json` (3D). The local `suite.sh` (not in git) runs these three under a memory lock:
  `npx vitest run --maxWorkers=2 && npx tsc --noEmit && npx tsc --noEmit -p game3d/tsconfig.json`.
- Other pages: `game3d/index.html?scene=dogfight` (standalone dogfight), `?scene=gas|moon|ring|combat` (look and load
  tests), `game.html?profile=1` (graphics time per pass). Needs a WebGL2 browser with hardware acceleration.

## Controls
(Phone: see Mobile (P12) below.) Mouse steers (move the + away from centre). W/S thrust/brake, A/D roll, Z/C strafe left/right, R/G strafe up/down,
Shift boost, Y cruise, L level horizon, H HUD density (desktop: COMPACT, MINIMAL, hidden, FULL, COMPACT; phone: hide/show), P figures, 1 2 3 stability mode, Esc pause and free the mouse.
Space or left mouse fire (pulse fires as long as held; spread and beam lock when hot), U next weapon, O launch a missile.
T target (bodies; hostiles within 8 km first), I travel autopilot to the target (phone: GO TO, shown when a target is set), Q hold to scan (body, site, surface finds low over a world, a picked ship
or hostile), E dock, X hold to auto-approach a station, M galaxy chart (1-4 filters, N/P systems, R route, G go, Home),
Tab system map (+ - zoom, I J K L pan, C centre, 0 whole system, arrows, Enter set course), N codex, J cancel a jump
charge, [ ] radar range, V radar legend, F start/end a dogfight here, K next start place, B back to the start place.
In a fight: T or middle click next target, M sound, B twice restart.
F1 or ? help screen (in flight, pauses). Voyage only: a NEXT line and fading tips (the first-hour guide, `onboard.ts`; switch in Options or Controls).

## Modes
- **Voyage** (the game): starts docked at HELIX; saved; galaxy of generated systems, fuel, stations, economy, combat.
- **Free flight** (practice): any visited body, every weapon free, never writes the save.
- **Sortie** (title menu; P7b): a scored 8-stage run, every hull open, fixed loadout (modules 2, weapons 3, 6 missiles), normal or
  hard (x1.5 score, foes 1.4x hull, fewer pickups, no shield regen), seed random / daily (UTC date) / typed. It is a mode inside
  `gamePage.ts` (`sortie` live state, the `sortie*` blocks): `store` is null for the whole run so no Voyage save path writes, and
  `realStore` is kept. Only `stats.maxTier` (objectives cleared in the best run; opens the Needle) is written to the Voyage save
  (`sortieSave.shareTier`); everything else goes to `asterion3d.sortie.v1` (version 1, top 20, best per seed/daily, 8 achievements,
  `.bak.N` copies of an unreadable or newer file, a newer one is read-only). `sortie.ts` is the pure director (`planSortie`,
  `SortieRun`: telegraphed waves via `Foes.deploy`, six objectives, breathers, dreadnought finale, score/combo), `sortieHud.ts` the
  HUD cells. Blocked inside it: dock, chart, codex, dogfight, place, restart, scanning; fuel/cargo rows hidden.
- **Dogfight**: F anywhere (a fight against raiders where you are), or the standalone `?scene=dogfight` page.
  - P14b fair opening: no raider attacks for `DOG.graceFirst` (4 s) x `DOG_TIER.grace[tier]` (1.6/1.3/1.1/1 for danger tier 0..3), the
    first pair waits that long, each later pair `DOG.graceWave` (6 s) more (`dogAi.ts` spawn, `AI.graceFirst/graceWave`, 0 by default so the
    AI tests are unchanged; `dogFlying` and the `dogFight.ts` harness set them). A countdown line "RAIDERS INBOUND  CONTACT IN n"
    (`dogHud.ts paintGrace`, from `sim.openedAt`) shows meanwhile; a B restart gets the same grace. Enemy bolt damage x `DOG_TIER.damage`
    (= foeTable TIER_DMG 0.7..1). Tier = `foes.tier` of the system flown when the Voyage configured it, else 3 (Free flight and the
    standalone page: the designed fight, plus the grace). Fight rules, rates, aim and hit rules are unchanged. `fight(bot, seed, s, foes, tune, tier)`:
    tier null = the old opening (the older tests), a number = the live one (`dogOpening.test.ts`).
  - Hull carry-over: a fight starts with a whole hull and shield; at its end the Voyage keeps the worse (`afterFight`). F on a Voyage ship under
    60% hull or 25% shield first shows "HULL 20%: FIGHT ANYWAY? ..." (`fightAdvice.ts`, gamePage `act`); the same key/FIGHT button again within 5 s
    starts it. After the fight a news line gives kills, hull lost and before > after, and where repair is free when under 60%. The hull mends
    itself to 25% out of combat (existing `selfRepairLimit`); the station repairs the rest free. Free flight has no hull: no prompt, no summary.

## What is built
- M0 close-out: valley dogfight, ready time, tooling.  M1: character-style title, pause, options, controls panels.
- M2: the six-body HELIX system flown continuously; system map; ice, desert, lava worlds.
- M3: generated galaxy, chart, fuel and scoop, hyperspace jumps, the Voyage save.  M3b: HUD and radar redesign.
- M4: Voyage hull and death, scanning, codex and naming, 11 kinds of site, logs, wormholes, surface finds.
- M5: stations (three types), docking, ten modules, trade (hold 20), contracts and standing, pickups.
- M5b: faster travel, UI SIZE, radar legend and scale, Coriolis-style depot, ambient traffic, chart and map upgrades.
- M6: guns in Voyage (pulse, spread, beam, homing missiles, module levels), shootable belt rocks for ORE with a finite
  pool per system, living traffic that roams each system, eight hostile kinds plus faction patrols, standing-based
  hostility, station turrets, kill loot; the dogfight uses the Voyage bolt look (K1); K2 review, fixes and this file.

- P5 first hour: `onboard.ts` (the guide: steps derived from the Voyage, tips once, state in the save), `starter.ts` (a new voyage's seed has a
  tier 0-1 station in jump range; the first contract is offered at HELIX, jobs.ts `starterJob`), starter safety (`starterSafe`: no pack or ambush
  before the second station is docked at or 20 min), F1 help, killer and hint on the DESTROYED screen (`Foes.lastBy`), module prices by impact
  (`MODULE_BASE`, 25-60), NOW > NEXT and a FITS YOU mark. Not built: a wreck marker holding half the lost data (review P10).

## Mobile (P12)
The 3D game plays by touch only. `touch.on` (mobile.ts) is true on a coarse primary pointer or with `?touch=1` (`?touch=0` forces it off); when false none of it runs and the desktop is unchanged.
- Files: `mobile.ts` (pure: detection, prefs, stick maths, which buttons show, layout, drawer routing, `touchText`), `gyro.ts` (tilt maths and the sensor wrapper), `touchUi.ts` (the DOM overlay), wiring in `gamePage.ts`
  (`touchTell` fills a `TouchState` each frame, `touchUi.frame` steers), `gameInput.ts` (touch `capture` = `controls.resume()`, no pointer lock), `controls.ts` (`touchStick`).
- Every button sends the key the keyboard would, as a synthetic KeyboardEvent on the window, so screens, rules and hints are the desktop's. BACK sends Tab/M/N on the map/chart/codex (flies on), Esc elsewhere.
- Steering: tilt (default where the browser sends readings; iOS asks once from a tap) or the floating left stick. Tilt is the gravity vector from beta/gamma mapped by `screen.orientation.angle`, relative to a neutral set on enable, at each flight start and by the recentre button;
  smoothing 70 ms, dead zone 1.5 degrees, 22 degrees full at sensitivity 1, invert and sensitivity in Touch settings (drawer). Paused or in a menu it steers nothing. Thrust is automatic (BRAKE lets go); `GO` button when switched off.
- HUD on a phone (P13b): no UI SIZE levels; the interface cell is the scene's cell times the Text size (`TEXT_K` in mobile.ts: Small default 0.72 in flight / 1.0 on screens, Normal 1 / 1.25, Large 1.25 / 1.5), through `touchCell.k` in uiSize.ts (0 = the desktop's levels; set in gamePage.ts's tick, so a screen opening re-sizes the grid).
  The status block is no longer a box: icon + thin `═`/`─` bar of 8 cells per gauge (HULL, SHLD, FUEL, BOOST when not full, GUN when warm), a small speed number, faint (k 0.8) until a gauge is low (brighter, blinks, LOW/CRIT word) or hit (flash, HIT/HULL) - `FlightHud.paintLight`, about 14 x 6 cells, a fifth of the old area.
  The mini radar has a single-line hairline frame (`paintBox(..., thin)`), MINI is 18 cells wide. Both are painted at the top through `CellCanvas.shift`/`xshift` (the bottom corners are the thumbs'); approach panel bottom centre; the guide between block and radar (`HudExtras.touchX/W`); key hints off; footers and help rewritten (`touchText`, `TOUCH_HELP` in gameScreens.ts).
  Thumb buttons: thinner outline, more transparent, same hit areas.
- Picture (P13b): FULL by default = the desktop's picture at the device pixel ratio (cap 3 as a guard only), every effect as the desktop's. Touch settings GRAPHICS: FULL, AUTO (full until `FrameGuard` sees a median frame over 25 ms across 120+ flight frames, then BALANCED, with an on-screen note; session only), BALANCED (dpr 1.5, fewer effects), LOW (dpr 1). Old saved 'high' reads as FULL. TEXT SIZE is in the same sheet. Portrait shows a rotate cover and pauses. Prefs in `localStorage['asterion3d.touch']`.
- Also: chooser page taps (`chooser.ts`), `public/manifest.webmanifest` + icons (fullscreen, landscape; `vite build` unchanged otherwise).
- P12b: status block is HULL/SHLD/FUEL/SPD only (BOOST while not full, GUN when warm, a word when a bar is low); free lines (news, radio, guide) go in the band between block and radar, else under the block (`scanCard.below/roomW`, `HudExtras.touchBelow`); the scan card sits under the radar;
  hangar panel is narrow on a phone so the hull shows; Help from flight: BACK flies on; the motion prompt only on Apple touch browsers with no reading yet (`appleTouch`); `?steer=aim` takes the stick/tilt as aim travel at a rate (`Controls.stickX/Y`);
  all synthetic keys are let go on blur, hide, page hide and rotation (`TouchUi.releaseAll`); buttons keep 22 px from the edges; a typed name's panel sits above the keypad.
- Not built / known: no haptics but a 6 ms tap buzz where `navigator.vibrate` exists;
  the 2D game (`play2d.html`, src/) has no touch controls; real-device feel (tilt, thumbs, GPU cost) is untested; iOS Safari untested (permission flow written to the spec).
- P13b limits: Text Large in flight at 667 wide lets the Sortie banner meet the radar; the screen pad (arrows, OK, BACK, map/chart keys) still covers a corner of the map/chart text; frame cost was measured on a desktop GPU only (4x CPU throttle: 60 fps, graphics 9.5 ms at 2532x1170) - a phone GPU at 3x is untested.
- Test: `game3d/game.html?menu=1&hooks=1&touch=1` on a desktop (touch emulation in DevTools, device toolbar) or the CDP scripts in `artifacts/p12/`.

## Travel and the contract (P14a)
- `travel.ts` (pure, `Travel`): I (phone: GO TO / STOP, also in the menu drawer) flies the ship to the target (T, the system map's set course, a site, the station, or the contract's station which is set as the target once on arrival: `gamePage.ts guideTick` + `Game.pinStation`, one pin per offer, memory only). It turns, cruises (toggling cruise itself), slows with the ship's brake and stops `stop` short (a body: 1.5 radii, ringed: its ring's edge; a station: 5.2 km, where hold X takes over). The path bends round every body (`clearOf`: 2.2x keep-out = ring edge or moon orbit, plus 3 km), the star (60 km) and a station that is not the goal (8 km berth); within 8 km of the goal station no cruise and 140 speed. Any control (`Travel.manual`: keys, stick off centre, mouse travel; the phone's auto throttle is ignored), firing, a hostile within 9 km, a hit, a fight, a jump, docking or holding X ends it with a notice (`note`, shown as news, `touchText` on a phone). On a phone with auto throttle it holds the ship still at the goal until a control is used (state `hold`), else the throttle would fly it on. Sortie and dogfight: never. Free flight: same autopilot, no jobs. Status line (`TRAVEL > NAME  km  ETA`) is a warning line rebuilt twice a second. `game.ts assist()` runs it after the docking assist in the same beforeStep hook.
- Tests: `travel.test.ts` (real flight rules, every pair of HELIX bodies: arrives, never within 1.6 radii of another body, star clear, stops at the stop distance; control and alert hand back), `travelGame.test.ts` (in a Game: station goal, keep-out, safe speed, handback on key / hostile / shot, Free flight), `travelUi.test.ts` (guide lines, phone tips, chart, system map, GO button).
- Contract destination: the galaxy chart names an accepted contract's system instead of UNKNOWN SIGNAL (`ChartSystem.contract`, a green ▶ mark and a CONTRACT line; cells also for systems with no fix); the system map marks the contract's station with a green ◆ and a CONTRACT row (`Chart.station.job`, set from `Game.jobGoal`); the in-system target marker and edge arrow are the existing target ones. The guide's NEXT line follows the active job when flying (jump to X, target the station, I, hold X, dock; a hunt counts kills; a survey names the world) and shows the step's lesson when docked (`onboard.ts jobWords`).
- Phone: guide tips have touch wording (`TOUCH_TIPS`); a tip waits (clock stopped) while the toast, news, radio or a warning is up (`Guide.hold`), and the radio waits for the toast and news (`ScanDisplay.busy`).
- Not done: the system map's set course takes bodies only (the station is reached by T or the contract pin); no route round a jump (one system at a time); ETA is a guess (it jumps when cruise ends).

## Home base (P7c)
`homeBase.ts` (pure rules and the screens' words), `baseShape.ts` (three hull looks), wired in `gamePage.ts` (`homeCommand`, `findMaterial`, the `dockedView` fields `home`, `base`, `homeNote`), `gameScreens.ts` (screens `home` and `room`), `stationScreen.ts` (rows HOME BASE and VAULT), `stationLook.ts` (`BASE_LOOKS`, `lookOfDef`), `props.ts` (base meshes come last in `PROP_MESHES`).
- Claim (CLAIM_SCRAP 400, three stations docked at, not HELIX) at any station's HOME BASE row: a core level 1-3 and five rooms, each level 1-3 and never above the core. Rooms: HANGAR BAY (hull prices -10/20/30 % at the base, surplus cargo stowed when flying a smaller hold),
  VAULT (goods 40/80/160), WORKSHOP (fuel cell, missile pack; level 2/3 refits a module to level 2/3 from materials alone at the design's 10/20/40, crystals a fifth), TROPHY ROOM (4/8/14 shelves), COMMAND TABLE (galaxy progress, stations at level 2, the next system at level 3).
  Core level 2 makes the base the relaunch point (`onDestroyed`; the DESTROYED screen says so). Costs are `coreCost` and `roomCost`; the whole base is 4 400 scrap plus ore, volatiles, data and 20 crystals. One base per voyage; it cannot be moved or sold.
- The base station in flight: `StationDef.base` (core level, 0 = a plain station) is set each frame from the Voyage (`scanTick`); bronze outpost, teal ringed station, violet citadel with a turning crown; the flight label says HOME. Prices, type and jobs of that station are unchanged.
- Materials (design section 8): `Voyage.volatiles`, `crystals`, shared with ore in the MATERIALS BAY (`bayCap`: the Wren 40, +8 per hull plating level, other hulls twice their hold, at least 24); all three are lost on destruction (ore too, a change from M6), kept in the vaults.
  Every station has a free, unlimited VAULT row for the three (`Voyage.vaults`, by system). Sources built: crystals from the first scan of a pulsar, ion storm (2-3) or rogue planet (2) and from a dreadnought (3); volatiles from a comet scan (8) and the gas giant scoop (0.3 a second). Lava vents, ice rings and system richness pools for them are not built.
- Harness: `asterionHome()` (base, bay, vaults as text), `asterionMenu()` (screen and selected row), `asterionRowPx(id)` (client pixel of a panel row, for taps). Scripts and shots are in `artifacts/p7c/`.
- Modes: Voyage has everything. Free flight has no station, vault or base and never writes. Sortie keeps `store` null and its own throwaway Voyage (no base, materials 0, `findMaterial` returns at once). The standalone dogfight has no stations.

## Economy, price memory and goals (P15b)
- `market.ts` (pure): `marketMod(seed, system, good, epoch)` multiplies the 2D middle price (`economy.ts marketMid`, which `buyPrice`/`sellPrice` and so the trade screen read): a bias by station type (Depots make FOOD and FUEL CELLS cheap and lack MEDICINE and LUXURIES, Armories make ORE and PARTS cheap and lack FOOD and FUEL), a seeded swing of +-13 % per system and good, a wealth tilt for medicine and luxuries, and a slow drift (+-6 %, period 60-120 min of pilot clock). The drift epoch is `galaxy.st.tick` = floor(`Voyage.clock` / 300 s), set in `Voyage.stamp` and on load (the 2D galaxy tick is never called in the 3D game; `st.tick` is free). The buy/sell spread round the middle price is unchanged (6 % each way); what widened is the difference between systems. Buy-then-sell at one station still always loses.
- Market slip per unit is `TRADE_SLIP x 20 / hold` (`trade.ts run`, `buyGood/sellGood(..., slip)`): a whole hold of any hull moves the market as a Wren's 20 does, so a Mule's 80 units pay 4x (before, 80 units flattened the price and lost money).
- Market recovery: `priceMemory.recoverMarket`, run at each dock: supply and wealth of that system close 8 % of their gap to where the galaxy began for every 3 min of pilot clock since the last sighting (at most 40 steps). Repeating a route is not permanent: it decays in a few rounds, then comes back.
- Contracts: `DELIVER_VALUE_K` 1.1 -> 1.25 and `DELIVER_PER_LY` 5 -> 6 (a delivery's goods are bought at about their value, so the net was only about 15 scrap/min; now about 26). Starter contract pays about 165-190.
- Price memory: `priceMemory.ts`, `Voyage.prices` (system -> {clock, buy[6], sell[6]}); written by `Voyage.dock()` (`noteMarket`: recover, then remember) and after each committed trade or ore sale (`trade.ts`). Shown: trade list gets two yellow lines (`BEST KNOWN: BUY X HERE` / `SELL AT Y, n LY: ABOUT +N A FULL HOLD (SEEN 12M AGO)`, from `bestRoute`: remembered sell price in jump range less the buy price here over a whole hold, less fuel, only when it pays; or NONE YET), a good's screen gets `BEST SELL SEEN: NAME price (LY, age)`, the chart's side panel shows `BUY good price / SELL good price / PRICES SEEN age` for any system docked at (it used to show live prices of every visited system, a free oracle). Old chart test fixtures use `rememberPrices`.
- Goal ladder: `goals.ts` (12 goals: first module, trade 40 units, visit 5 systems, earn 1000, claim a home base (`400 SCRAP, 3 STATIONS DOCKED n/3`), second hull, 10 achievements, a dreadnought, a system 45 LY from HELIX, visit 15, base core level 3, own 4 hulls). Current goal = the first not met; all read monotone figures (stats, docks, owned, ach, base, visited) so nothing new is saved. `Guide.refresh` shows `GOAL n/12: ...` as its line once the first-hour steps are done and the 8 s "FIRST HOUR DONE" line has passed: in flight only with no active contract (a contract's job line has priority; out of fuel first), on the station screens always. It is the same NEXT line, so the HUD needs nothing; the Guide switch in Options turns the ladder off too. `gamePage guideTick` lays the station screen out again when the line changes (before, a station screen kept the line it had when docked).
- Tests: `market.test.ts`, `priceMemory.test.ts` (memory, age, best route, recovery, chart, save v15->16 round trip, corrupt and newer saves kept as `.bak.N`, damaged rows cleaned), `goals.test.ts` (ladder progression, guide priority), `economySim.test.ts` (contract and trade scrap a minute over seeds 1-8 and the price ladder), `tuneSim.test.ts` (bands widened). Balance model and the numbers: `economySim.ts` (leg = 120 s + 8 s per LY).
- Harness: `asterionGuide()` (the guide's line, step, lit). Session script and shots: `artifacts/p15b/`.
- Modes: Voyage has all of it. Free flight and the standalone dogfight have no station, trade, memory or guide and never write. Sortie has a throwaway Voyage (its docks write memory that is never saved) and no guide.
- Not done: no supply/demand events or news (the galaxy still never ticks), no per-station stock limits, prices are not tied to faction or standing beyond the existing buy discount; survey contracts (about 13 scrap/min) are still the weakest job; a hull slip goal does not say which hull to pick; the ladder has no reward.

## HUD tiers, banner lanes, menu cursor (P15a)
- **Tiers** (`hudTier.ts`, desktop only; the phone keeps its P13b light HUD): FULL (the old boxed block and big radar), COMPACT (default: the phone's slim
  bars, SMALL radar with a hairline frame, interface cell capped at Normal in flight), MINIMAL (hull always, other rows only when not fine, MINI radar, no key
  hints). `tier.v/tier.active` is the state; `lookNow()` gives the look (`TIER_LOOK`); `flightHud.ts lightHud()/sparseHud()`, `navHud.paint(.., mini, thin)`,
  `gamePage` caps the flight cell (`TIER_LOOK.cap`). Stored as `hudTier` in the options record (`gameOptions.ts`, address `hud3=`), never in the Voyage save.
  H steps it (`stepTier`, `extras.onTier` remembers); Options has "HUD density". Bounding boxes at 160x45 cells: FULL 23% of the screen, COMPACT 5%, MINIMAL 3%.
- **Banner lanes** (`bannerLanes.ts`): `Game.lanes` (`BannerLanes`) gives each of TOP, WARN, NEWS one claim at a time: priority Danger > Arrival > Objective >
  Tip, the first of equal priority stays, claims time out, sources renew each frame (`post`) with no allocation. TOP (row 3 from the top, `SLOT`/`topRow`):
  arrival card (DOM `#card`, placed by `cardTick`, hidden with `.held`), Sortie stage banner, WAVE INBOUND (danger), guide NEXT line with its tip (one claim).
  WARN: the warnings line above the block. NEWS (row 1): scan toast, news, radio, one line at a time (`ScanDisplay.lanes`). Sortie header moved one row down.
  A Sortie skips the arrival card (its own banner says it).
- **Menus** (`gameScreens.ts`): Free flight, Dogfight and the pause screen's fight start go through the `modeask` confirm (Launch first) on every input (keys, click,
  tap); the Sortie and New voyage already asked. A root opens on its primary action and a launched mode no longer leaves the cursor on itself; Options remembers
  its last row (`memo`); the first mouse-move over a newly opened screen only notes the pointer (browsers send one when a screen appears under a still pointer,
  which moved the cursor and started modes by accident). The F key in flight is unchanged (it has its own fight advice confirm).

## Not built / known gaps
- Capital ships beyond the single pirate dreadnought; faction wars (deferred); living galaxy (M8: no ticks, prices and
  supply never recover); more hulls (M7); a mobile base, base turrets and raids; online rooms (M11).
- Firefox untested; real speakers untested; damage and economy numbers untuned; hostile hulls are modest at ASCII
  resolution (they read as winged ships, not detailed ones), and far ones are drawn above true size (size floor).
- Allocation is not zero: older paths (cull, hypot, render, traffic poses) churn about 3 MB/s; the heap stays flat.
- Decided: no black market. The 2D game's third station type (x1.35, rare goods) was removed by the owner (2026-12-05);
  stations are Depots (x1.0) and Armories (x0.8, modules). RELICS (the design's PARTS) come from wrecks, derelicts,
  surface finds and dreadnoughts, are never bought or sold, and pay for module levels 4-5; SCRAP is the money.
- Six resources (progression design section 8: scrap, data, ore, volatiles, relics, crystals, plus fuel): scrap, data,
  ore and relics exist; volatiles and crystals now exist (P7c, see Home base) with a bay and station vaults; their richer sources are not built. Ore richness per system
  is finite and does not yet refill (the design's slow refill waits for the M8 galaxy tick).

## Architecture
- Pages: `game.html` + `gamePage.ts` (the joined game: modes, saves, wiring), `index.html` + `main.ts`/`page.ts` (scenes).
- Flight and camera: `flight.ts`, `flying.ts`, `systemFlight.ts`, `camera.ts`, `controls.ts`, `gameInput.ts`, `game.ts`.
- Worlds and drawing: `render.ts`, `gameRenderer.ts`, `planet.ts`, `terrain/`, `tiles.ts`, `farLayer.ts`, `sky*`,
  `ring*.ts`, `gas.ts`, `moon*.ts`, shaders in `*Shaders.ts`; cells via `dogCells.ts`.
- Galaxy and travel: `system.ts`, `chart*.ts`, `hyperdrive.ts`, `hyperspace.ts`, `mapView.ts`, `systemMap.ts`.
- Discovery: `scan.ts`, `sites.ts`, `largeSites.ts`, `hazards.ts`, `surfaceSignals.ts`, `codex.ts`, `salvage.ts`.
- Stations and economy: `stations.ts`, `station*.ts`, `economy.ts`, `trade.ts`, `modules.ts`, `jobs.ts`, `pickups.ts`.
- Weapons: `weapon.ts`, `weaponTable.ts`, `missile.ts`, `shatter.ts`, `richness.ts`, `weaponDraw.ts`, `boltLook.ts`.
- Hostiles: `foeTable.ts` (kinds, packs, loot), `foes.ts` (sim), `foeShapes.ts`, `foeDraw.ts`; sizing in `props.ts`.
- Traffic: `traffic.ts`, `trafficRoam*.ts`, `trafficPass.ts`, `trafficLife.ts`, `trafficSize.ts`, `trafficDraw.ts`.
  P2: `npcPath.ts` (smooth ways: lines, arcs, clothoids), `npcPose.ts` (what each kind can do, `LIMITS`; eased speeds; the pose at a clock),
  `trafficStation.ts` (the station's roster and the slot's timetable), `trafficRoamPlan.ts` (the rest), `npcSteer.ts` (reactions, shared with
  `foes.ts`). A ship's way is a pure function of the clock; only its sidestep (`Traffic.aside`) has state, and it need not be saved.
  P2b: `trafficPlace.ts` says how many ships belong where the pilot is (`DENSITY` by place; low over a world none but a rare lander).
  `npcFleet.test.ts` flies every kind for an hour of the clock; `foesBands.test.ts` holds the hostiles' shots and damage to `BANDS` (foeTable.ts).
- Dogfight: `dog*.ts`. HUD and menus: `flightHud.ts`, `navHud.ts`, `hudExtras.ts`, `uiPanel.ts`, `gameScreens.ts`.

## Save format
`localStorage['asterion3d.voyage.v1']`, JSON, version 16 (`voyage.ts` SAVE_VERSION; migrations 1 to 16 one step at a time; 13 adds `guide`, 14 the hulls owned and achievements, 15 the base, vaults and materials: `base`, `vaults`, `vol`, `crys`, 16 `prices`, the price memory; `galaxy.tick` now follows the pilot clock).
Options in `asterion3d.game`. Rule: a save that cannot be read (corrupt or from a newer game) is copied to
`asterion3d.voyage.v1.bak.N` and never overwritten without that copy; an older version is copied before the first write.
Free flight never writes. The 2D game's save is never touched.

## Budgets
60 fps; processor 6 ms and graphics 8 ms p95 at 1920x1080 (Iris Xe class); ready under 2 s; no per-frame allocation in
new code (fixed pools, scratch at module level); deterministic from seeds; no new dependencies or downloaded art.

## Test hooks
`game.html?menu=1&hooks=1` puts the harness's `window.asterion*` functions on the page (figures, teleports, stock and
standing setters, spawns). Sortie: `asterionSortieStart(seed,hard,hull)`, `asterionSortie()` (state string), `asterionSortieSkip/Kill`, `asterionGoal` (teleporting goal-chaser), `asterionBot(on)` (a pilot on the real stick; hold Space for the gun). Without `hooks=1` none exist. `?profile=1` adds graphics timing.

## Owner's standing rules
No AI attribution in commits, docs or PRs. Reports, plans and screenshots live in the local, git-ignored `artifacts/`,
never in git. Never edit `src/`. Never push or merge without the owner. Commit prefix `game3d: ` (`docs: ` for docs).

## Next, in order
1. M6 I5 review and final check: closed by K2.
2. **M7 Ships and Sortie**: 7 hulls flying differently, hangar, achievements plus scrap to unlock Voyage hulls
   (decided), Sortie as a run inside the same game, death rules.
3. **M7b Home base**: built as P7c in a fixed form (claimed at a station, not a mobile base that jumps with you); turrets and raids wait for M8.
4. **M8 Living galaxy and story**: galaxy ticks (supply recovery, events, news), factions, acts, finale (wake-or-sleep
   choice still open); M8b living worlds (storms, volcanoes); M8c faction wars deferred.
5. **M9 Shell**: sound and music, rebinding, gamepad, accessibility, tutorial, HUD colour pass (per faction and state).
6. M10 release (owner decides whether the 3D game is published on the Pages site), then **M11 online rooms**
   (peer to peer with a free signalling service, invite codes, 4-8 players).

The full plans are in `artifacts/docs/specs/` (the master blueprint `2026-12-01-asterion-3d-blueprint.md` with its
decision log, and `2026-12-03-asterion-progression-design.md`), which are local and NOT in git. Key decisions kept
there: Voyage is the game and Free flight practice; death relaunches at HELIX losing unsold data and cargo but keeping
scrap, modules and discoveries; docking repairs are free; hulls by achievement plus scrap; salvage parts are RELICS;
hazards apply in dogfights with moderate effect; capital ships and wars are later pieces; online rooms come last.
