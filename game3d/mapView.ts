/** The system map's view and figures (blueprint A6, M5b F6): zoom and pan state and its keys, a scale bar that rounds to a
 *  nice length, distances in compact figures and travel times at cruise and at flying speed. Pure: no DOM, no graphics.
 *  Travel numbers are F1's (artifacts/m5b/f1-report.md): the cruise tops out at 20 000 u/s, a body hop of about 370k
 *  takes 30 s, so `CRUISE_RAMP` + distance / `CRUISE_AVG`; flying is the Wren's top speed x the travel pace (206 u/s),
 *  boosting 1.61 x that. */
import { WREN } from '../src/sim/ships';
import { TRAVEL_PACE } from './shipMods';

export const CRUISE_RAMP = 4, CRUISE_AVG = 14_000;
export const FLY_SPEED = WREN.maxSpeed * TRAVEL_PACE;
export const BOOST_SPEED = FLY_SPEED * 1.61;

/** Seconds to cover `d` units in a cruise (drop-out and ramps counted in). */
export const cruiseEta = (d: number): number => (d > 0 ? CRUISE_RAMP + d / CRUISE_AVG : 0);
/** Seconds to cover `d` units flying at the top speed. */
export const flyEta = (d: number): number => (d > 0 ? d / FLY_SPEED : 0);

/** Seconds as "12s", "1m05", "3m" (no more than "99m+"). */
export function fmtTime(s: number): string {
  if (!(s >= 0)) return '-';
  s = Math.round(s);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60), r = s % 60;
  return m >= 99 ? '99m+' : r === 0 ? `${m}m` : `${m}m${String(r).padStart(2, '0')}`;
}
/** Units in compact figures: "850", "1.4k", "370k", "1.2M". */
export function fmtDist(d: number): string {
  d = Math.max(0, Math.round(d));
  if (d < 1000) return String(d);
  if (d < 10_000) return `${(d / 1000).toFixed(1)}k`;
  if (d < 1_000_000) return `${Math.round(d / 1000)}k`;
  return `${(d / 1_000_000).toFixed(1)}M`;
}

/** A scale bar for `unitsPerCol`: the largest of 1, 2, 5 x 10^n units that is at most `maxCols` columns long. */
export function niceScale(unitsPerCol: number, maxCols: number): { units: number; cols: number } {
  if (!(unitsPerCol > 0) || maxCols < 1) return { units: 0, cols: 0 };
  const top = unitsPerCol * maxCols;
  const p = Math.pow(10, Math.floor(Math.log10(top)));
  for (const k of [5, 2, 1, 0.5]) if (k * p <= top) return { units: k * p, cols: Math.max(1, Math.round(k * p / unitsPerCol)) };
  return { units: p / 2, cols: 1 };
}

// ------------------------------------------------------------------ view

export interface MapView { readonly zoom: number; /** The centre of the view, system units. */ readonly fx: number; readonly fz: number }
export const VIEW0: MapView = Object.freeze({ zoom: 0, fx: 0, fz: 0 });
export const ZOOM_MAX = 8, ZOOM_STEP = 1.5;
/** How much larger the map is drawn at a zoom step: 1 at 0 (the whole system). */
export const zoomK = (zoom: number): number => Math.pow(ZOOM_STEP, zoom);
/** The columns a pan key moves the view. */
export const PAN_COLS = 8;

export type MapAct =
  | { readonly t: 'zoom'; readonly dir: 1 | -1 }
  | { readonly t: 'pan'; readonly dx: -1 | 0 | 1; readonly dz: -1 | 0 | 1 }
  | { readonly t: 'focus' } | { readonly t: 'reset' };

/** The map's own keys (KeyboardEvent.code): + and - (also = and the number pad's) zoom, I J K L pan (up, left, down,
 *  right), C centres on the selected body, 0 shows the whole system. Arrows, WASD, Enter and Esc are the panels'. */
export function mapKeyOf(code: string): MapAct | null {
  switch (code) {
    case 'Equal': case 'NumpadAdd': return { t: 'zoom', dir: 1 };
    case 'Minus': case 'NumpadSubtract': return { t: 'zoom', dir: -1 };
    case 'KeyI': return { t: 'pan', dx: 0, dz: -1 };
    case 'KeyK': return { t: 'pan', dx: 0, dz: 1 };
    case 'KeyJ': return { t: 'pan', dx: -1, dz: 0 };
    case 'KeyL': return { t: 'pan', dx: 1, dz: 0 };
    case 'KeyC': return { t: 'focus' };
    case 'Digit0': case 'Numpad0': return { t: 'reset' };
    default: return null;
  }
}

/** The view after a key. `colUnits`: system units a column spans now; `sel`: the selected body's place. Zooming in from the
 *  whole system centres on the selected body; zooming out to it shows the whole system again. */
export function stepView(v: MapView, act: MapAct, colUnits: number, sel: { readonly x: number; readonly z: number } | null): MapView {
  switch (act.t) {
    case 'zoom': {
      const zoom = Math.max(0, Math.min(ZOOM_MAX, v.zoom + act.dir));
      if (zoom === v.zoom) return v;
      if (zoom === 0) return VIEW0;
      return v.zoom === 0 && sel ? { zoom, fx: sel.x, fz: sel.z } : { ...v, zoom };
    }
    case 'pan': {
      if (v.zoom === 0) return v;
      const step = PAN_COLS * Math.max(0, colUnits);
      return { ...v, fx: v.fx + act.dx * step, fz: v.fz + act.dz * step };
    }
    case 'focus': return v.zoom > 0 && sel ? { ...v, fx: sel.x, fz: sel.z } : v;
    case 'reset': return VIEW0;
  }
}
