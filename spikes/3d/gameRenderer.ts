/** The only place the joined game meets the renderer: what it uses of Renderer3, as agreed with the drawing's side
 *  (one renderer for the whole game: any destination at any time, the dogfight present in a frame or absent). */
import { Renderer3 } from './render';
import type { World } from './world';

export type GameRenderer = Pick<Renderer3,
  'render' | 'resize' | 'resetHistory' | 'settled' | 'cols' | 'rows' | 'stats' | 'hasTimer' | 'profile' | 'passNames' |
  'passMs' | 'gl' | 'debug' | 'rockDir'> & {
    /** Switches destination: releases the old world's tiles and layers; `settled` is false until the new is drawn.
     *  `rockDir` is set before. */
    setWorld(world: World): void;
  };

export interface GameRendererOptions { sync: boolean; timers: number; game: true }

export function makeGameRenderer(canvas: HTMLCanvasElement, options: Omit<GameRendererOptions, 'game'>): GameRenderer {
  // `game` and setWorld come with the drawing's side; until its commit is merged the type is asserted here
  const Make = Renderer3 as unknown as new (c: HTMLCanvasElement, o: GameRendererOptions) => GameRenderer;
  const renderer = new Make(canvas, { ...options, game: true });
  if (typeof renderer.setWorld !== 'function') throw new Error('this renderer cannot switch destinations yet');
  return renderer;
}
