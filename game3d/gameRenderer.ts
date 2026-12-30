/** The only place the joined game meets the renderer: what it uses of Renderer3, as agreed with the drawing's side
 *  (one renderer for the whole game: any destination at any time, the dogfight present in a frame or absent). */
import { Renderer3 } from './render';

export type GameRenderer = Pick<Renderer3,
  'render' | 'resize' | 'resetHistory' | 'settled' | 'cols' | 'rows' | 'stats' | 'hasTimer' | 'profile' | 'passNames' |
  'passMs' | 'warmSky' | 'setGrade' | 'gl' | 'debug' | 'rockDir' |
  // the grid in device pixels: where the mouse is among the cells (uiPanel.ts cellAt)
  'W' | 'H' | 'cwPx' | 'chPx' | 'ox' | 'oy' |
  // the interface's own grid (uiSize.ts): its cells, in device pixels, and the level
  'uiCols' | 'uiRows' | 'uiCwPx' | 'uiChPx' | 'uiOx' | 'uiOy' | 'setUi' | 'ui' |
  // switches destination: releases the old world's tiles and layers; `settled` is false until the new is drawn.
  // `rockDir` is set before.
  'setWorld' |
  // the star system the worlds belong to, once, before the first frame; a change of body in flight, without a cover;
  // and a body made ready for one off the main thread
  'setSystem' | 'changeWorld' | 'prepare' |
  // hyperspace (hyperspace.ts): the new system is whole behind the tunnel once its first body is prepared, the picture
  // settled and every world warm; what is held, for the memory checks over jumps
  'prepared' | 'warmed' | 'held'>;

export interface GameRendererOptions {
  sync: boolean; timers: number;
  /** Run once during construction, while the first shader programs compile. */
  meanwhile?: () => void;
}

export function makeGameRenderer(canvas: HTMLCanvasElement, options: GameRendererOptions): GameRenderer {
  return new Renderer3(canvas, { ...options, game: true });
}
