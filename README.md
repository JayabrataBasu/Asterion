# Asterion

An ASCII space shooter that runs in your browser. Fly, fight, collect scrap, upgrade at stations.

**Play:** https://jayabratabasu.github.io/Asterion/

## Controls

| Key | Action |
| --- | --- |
| W / A / D | Thrust / turn |
| S | Brake |
| Z / C | Strafe |
| Space | Fire |
| Shift | Boost |
| F | Dodge |
| X | Missile (needs the module) |
| Q (hold) | Scan a nearby body or signal |
| Y | Cruise (time-compressed travel, no hostiles near) |
| N | Galaxy chart and jump (Tab: sector map) |
| E | Dock at a station (upgrades, survey data, fuel, trade) |
| R / G | Climb / dive (vertical experiment, off by default) |
| K | Skip a news item |
| P / Esc | Pause |

Keys can be rebound in the menu. Pick and unlock ships in the **Hangar**. Needs a browser with WebGL2.

## Run locally

```
npm install
npm run dev
```

Build: `npm run build` (output in `dist/`). Tests: `npm test` (Node 22+). Screenshots: `npm run golden` / `npm run golden:update` / `npm run shots` (uses an installed Chrome, Edge or Chromium).

## 3D game

A 3D version drawn in ASCII cells lives in `game3d/` (not part of the published page). Run it with `npm run play`.
What it is, its controls, state and next steps: `game3d/HANDOFF.md`.

### Play the 3D game on a phone
Open `game3d/play.html` in a phone browser (Chrome or Safari) and turn the phone to landscape; no keyboard is needed. Tap once to start (sound begins at the first tap).
Hold the phone and tilt to steer (on iPhone tap "Enable motion steering" once; with no sensor, or if you refuse, a thumb stick takes over). Right thumb: FIRE, MSL, BOOST, TGT, and DOCK / AUTO / FIGHT / STOP JUMP when they apply.
Left thumb: BRAKE, roll, CRUISE. The three-line button (top right) opens the map, chart, codex, help, pause and Touch settings (sensitivity, left-handed, graphics); the dots button opens strafe, scan and more.
Try it on a desktop with `game3d/game.html?menu=1&touch=1` and the browser's touch emulation. Add to Home Screen gives a fullscreen landscape app.

Docs: `DESIGN.md` (decisions), `TUNING.md` (every ship stat and its safe range), `CHANGELOG.md`, `docs/VERTICALITY.md` (experiment report).
