/** The salvage and story sites' staging (D6), painted as character cells into the page's cell canvas (as hazardDraw.ts):
 *  the distress beacon (a wreck and a pulsing light with a ring that swells), the derelict (a large broken hull of long
 *  lines, with a bridge, a fin and a torn stern), the nomad fleet's ships (small lit hulls with a trail), the cargo caches
 *  (small amber crates). Painted only for sites in range (salvage.ts `live`), from the same cell budget as the hazards';
 *  nothing is made per frame. */
import { Poi } from '../src/sim/galaxy';
import { CRISP, type CellCanvas, Pri, type Projector, Role, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import type { Hazards } from './hazards';
import { axes } from './hazards';
import { type Vec3, v3 } from './math';
import { MAX_PICKUPS, PickKind, type Pickups } from './pickups';
import { CONVOY_SHIPS, HULL_LEN, type Salvage, hullAxes } from './salvage';
import { vanishesWhenDone } from './sites';

const BEACON: Rgb = [2.4, 0.7, 0.45], WRECK: Rgb = [0.75, 0.8, 0.95], HULL: Rgb = [0.85, 1.0, 1.3], LIGHT: Rgb = [1.9, 1.5, 0.6];
const P_SCRAP: Rgb = [2.0, 1.6, 0.35], P_REPAIR: Rgb = [0.5, 2.0, 0.8], P_AMMO: Rgb = [0.6, 1.1, 2.4], P_ORE: Rgb = [2.3, 1.0, 0.45];
const SHIP: Rgb = [0.6, 1.5, 0.85], TRAIL: Rgb = [0.4, 0.9, 0.7], CRATE: Rgb = [1.9, 1.35, 0.5];
/** Half-widths of the derelict's hull at nine stations from bow to stern, as a share of its length; the stern is torn. */
const PROFILE = [0, 0.05, 0.085, 0.1, 0.1, 0.085, 0.07, 0.11, 0.04];
const STATIONS = PROFILE.length;
const at = { x: 0, y: 0, depth: 0 };

export class SitePainter extends HazardPainter {
  private readonly q = v3(); private readonly e3 = v3(); private readonly f = v3(); private readonly g = v3();

  /** Paints the hazards, then the salvage sites in range, at the Voyage clock `t`. */
  paintAll(canvas: CellCanvas, proj: Projector, hz: Hazards, sv: Salvage, t: number): void {
    this.paint(canvas, proj, hz, t);
    const sites = sv.sites;
    for (let i = 0; i < sites.count; i++) {
      if (!sv.live[i]) continue;
      const s = sites.list[i];
      if (vanishesWhenDone(s.kind) && s.state === 'resolved') continue;
      const dim = s.state === 'resolved' ? 0.5 : 1;
      switch (s.kind) {
        case Poi.Beacon: this.beacon(sv, i, t, dim); break;
        case Poi.Derelict: this.derelict(sv, i, t, dim); break;
        case Poi.Nomads: this.nomads(sv, i, dim); break;
      }
    }
    for (let n = 0; n < sv.caches.length; n++) if (sv.liveCache[n]) this.crate(sv.cacheRel[n], t, n);
  }

  /** The pickups in range: scrap a gold diamond, repair a green plus, ammunition a blue triangle (M6), ore a copper diamond outline; the last five seconds
   *  of a life blink. One cell each; nothing is made per frame. */
  paintPickups(pk: Pickups, t: number): void {
    if (pk.count <= 0) return;
    for (let i = 0; i < MAX_PICKUPS; i++) {
      if (pk.life[i] <= 0) continue;
      const k = pk.kind[i], fade = pk.life[i] < 5 && Math.sin(t * 14) < 0 ? 0.3 : 1;
      this.q.x = pk.x[i]; this.q.y = pk.y[i]; this.q.z = pk.z[i];
      if (!this.p.project(this.q, at)) continue;
      const rgb = k === PickKind.Repair ? P_REPAIR : k === PickKind.Ammo ? P_AMMO : k === PickKind.Ore ? P_ORE : P_SCRAP, x = at.x, y = at.y, d = at.depth;
      this.put(x, y, k === PickKind.Repair ? '+' : k === PickKind.Ammo ? '▲' : k === PickKind.Ore ? '◇' : '◆', rgb, 2.6 * fade, d, Pri.Hull, Role.Flare, CRISP);
      this.put(x - 1, y, '[', rgb, 1.0 * fade, d, Pri.Hull, Role.Flare, CRISP);   // a bracket round it: findable from afar
      this.put(x + 1, y, ']', rgb, 1.0 * fade, d, Pri.Hull, Role.Flare, CRISP);
    }
  }

  private beacon(sv: Salvage, i: number, t: number, dim: number): void {
    const r = sv.sites.rel[i], seed = sv.sites.list[i].seed, a = this.a;
    // the wreck: a torn hull of two short lines and a lump
    hullAxes(seed, this.e1, this.e2);
    for (let s = -1; s <= 1; s += 2) {
      this.line(r.x - this.e1.x * 260 * s, r.y - this.e1.y * 260 * s, r.z - this.e1.z * 260 * s, r.x + this.e2.x * 120 * s, r.y + this.e2.y * 120 * s, r.z + this.e2.z * 120 * s,
        '▒', '·', WRECK, 0.8 * dim, 0.5 * dim, Pri.Trail, Role.Smoke, CRISP, false);
    }
    a.x = r.x; a.y = r.y; a.z = r.z;
    this.blob(a, 160, 3, '▓', '▒', WRECK, 0.6 * dim, Pri.Trail, Role.Smoke, CRISP);
    if (dim < 1) return;
    // the light: a pulse every 1.6 s, and a ring that swells and fades with it
    const ph = (t % 1.6) / 1.6, pulse = ph < 0.25 ? 1 - ph * 2 : 0.5 * (1 - (ph - 0.25) / 0.75);
    if (this.p.project(r, at)) this.put(at.x, at.y - 1, '!', BEACON, 1.0 + 1.8 * pulse, at.depth, Pri.Hull, Role.Flare, CRISP);
    axes(seed, 11, this.e1, this.e2);
    const R = 150 + 2400 * ph, k = 1.4 * (1 - ph), N = 18;
    for (let j = 0; j < N; j++) {
      const th = j / N * 6.2832, c = Math.cos(th) * R, s = Math.sin(th) * R;
      a.x = r.x + this.e1.x * c + this.e2.x * s; a.y = r.y + this.e1.y * c + this.e2.y * s; a.z = r.z + this.e1.z * c + this.e2.z * s;
      if (this.p.project(a, at)) this.put(at.x, at.y, 'o', BEACON, k, at.depth, Pri.Trail, Role.Flare, CRISP);
    }
  }

  private derelict(sv: Salvage, i: number, t: number, dim: number): void {
    const r = sv.sites.rel[i], seed = sv.sites.list[i].seed, e1 = this.e1, e2 = this.e2, e3 = this.e3;
    hullAxes(seed, e1, e2);
    e3.x = e1.y * e2.z - e1.z * e2.y; e3.y = e1.z * e2.x - e1.x * e2.z; e3.z = e1.x * e2.y - e1.y * e2.x;
    const half = HULL_LEN / 2, a = this.a, p = this.b, q = this.f, w = this.g;
    // the outline: a station's port and starboard points; the stern's two last stations are not joined (torn)
    for (let s = 0; s < STATIONS; s++) {
      const u = half - HULL_LEN * s / (STATIONS - 1), width = PROFILE[s] * HULL_LEN;
      for (let side = -1; side <= 1; side += 2) {
        const x = r.x + e1.x * u + e2.x * width * side, y = r.y + e1.y * u + e2.y * width * side, z = r.z + e1.z * u + e2.z * width * side;
        if (side < 0) { p.x = x; p.y = y; p.z = z; } else { q.x = x; q.y = y; q.z = z; }
      }
      if (s > 0 && s !== STATIONS - 2) {
        // from the last station on to this one, each side
        const pu = half - HULL_LEN * (s - 1) / (STATIONS - 1), pw = PROFILE[s - 1] * HULL_LEN;
        for (let side = -1; side <= 1; side += 2) {
          this.line(r.x + e1.x * pu + e2.x * pw * side, r.y + e1.y * pu + e2.y * pw * side, r.z + e1.z * pu + e2.z * pw * side,
            side < 0 ? p.x : q.x, side < 0 ? p.y : q.y, side < 0 ? p.z : q.z, '▒', '░', HULL, 1.0 * dim, 0.8 * dim, Pri.Trail, Role.Smoke, CRISP, false);
        }
      }
      // ribs across at the middle stations
      if (s === 2 || s === 4 || s === 6) this.line(p.x, p.y, p.z, q.x, q.y, q.z, '░', '·', HULL, 0.6 * dim, 0.6 * dim, Pri.Trail, Role.Smoke, CRISP, false);
    }
    // the spine, and a fin standing off the top at the bridge
    this.line(r.x + e1.x * half, r.y + e1.y * half, r.z + e1.z * half, r.x - e1.x * half * 0.55, r.y - e1.y * half * 0.55, r.z - e1.z * half * 0.55,
      '█', '▓', HULL, 1.1 * dim, 0.8 * dim, Pri.Trail, Role.Smoke, CRISP, true);
    w.x = r.x + e1.x * half * 0.35; w.y = r.y + e1.y * half * 0.35; w.z = r.z + e1.z * half * 0.35;
    this.line(w.x, w.y, w.z, w.x + e3.x * 380, w.y + e3.y * 380, w.z + e3.z * 380, '▐', '|', HULL, 1.0 * dim, 0.9 * dim, Pri.Trail, Role.Smoke, CRISP, false);
    // the bridge, a few lit windows (some dark), and a torn engine drifting off the stern
    a.x = r.x + e1.x * half * 0.7; a.y = r.y + e1.y * half * 0.7; a.z = r.z + e1.z * half * 0.7;
    this.blob(a, 130, 3, '▓', '▒', HULL, 1.0 * dim, Pri.Trail, Role.Smoke, CRISP);
    for (let k = 0; k < 5; k++) {
      const lit = Math.sin(t * 0.7 + k * 3.1 + seed * 40) > -0.2;
      a.x = r.x + e1.x * half * (0.55 - k * 0.2) + e2.x * PROFILE[2 + (k % 3)] * HULL_LEN * 0.9; a.y = r.y + e1.y * half * (0.55 - k * 0.2) + e2.y * PROFILE[2 + (k % 3)] * HULL_LEN * 0.9;
      a.z = r.z + e1.z * half * (0.55 - k * 0.2) + e2.z * PROFILE[2 + (k % 3)] * HULL_LEN * 0.9;
      if (lit && this.p.project(a, at)) this.put(at.x, at.y, '▪', LIGHT, 1.0 * dim, at.depth, Pri.Hull, Role.Flare, CRISP);
    }
    a.x = r.x - e1.x * (half + 500) + e2.x * 300; a.y = r.y - e1.y * (half + 500) + e2.y * 300; a.z = r.z - e1.z * (half + 500) + e2.z * 300;
    this.blob(a, 170, 3, '▓', '▒', HULL, 0.7 * dim, Pri.Trail, Role.Smoke, CRISP);
  }

  private nomads(sv: Salvage, i: number, dim: number): void {
    const ships = sv.ships[i];
    if (!ships) return;
    for (let k = 0; k < CONVOY_SHIPS; k++) {
      const s: Vec3 = ships[k], prev: Vec3 = ships[k === 0 ? 1 : k - 1], a = this.a;
      // each ship is a short hull along the convoy's heading, with its drive light and a trail behind
      let dx = k === 0 ? s.x - prev.x : prev.x - s.x, dy = k === 0 ? s.y - prev.y : prev.y - s.y, dz = k === 0 ? s.z - prev.z : prev.z - s.z;
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= l; dy /= l; dz /= l;
      this.line(s.x - dx * 70, s.y - dy * 70, s.z - dz * 70, s.x + dx * 70, s.y + dy * 70, s.z + dz * 70, '█', '▓', SHIP, 1.2 * dim, 1.0 * dim, Pri.Hull, Role.Smoke, CRISP, true);
      a.x = s.x; a.y = s.y; a.z = s.z;
      this.blob(a, 60, 2.5, '▓', '▒', SHIP, 1.0 * dim, Pri.Hull, Role.Smoke, CRISP);
      this.line(s.x - dx * 80, s.y - dy * 80, s.z - dz * 80, s.x - dx * 700, s.y - dy * 700, s.z - dz * 700, '·', ' ', TRAIL, 0.9 * dim, 0.1, Pri.Trail, Role.Trail, CRISP, false);
    }
  }

  private crate(rel: Vec3, t: number, n: number): void {
    const k = 0.8 + 0.5 * Math.sin(t * 2.2 + n * 1.9);
    this.blob(rel, 55, 2, '▪', '·', CRATE, k, Pri.Hull, Role.Flare, CRISP);
    // from afar a blob is a dot: a mark keeps it findable
    if (this.p.project(rel, at)) this.put(at.x, at.y, '■', CRATE, k * 1.1, at.depth, Pri.Hull, Role.Flare, CRISP);
  }
}
