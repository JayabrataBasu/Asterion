/** A lost graphics context (a graphics reset, or sleep) is not restored: the page says so and its loop stops. */
export const LOST_TEXT = 'The graphics context was lost (a graphics reset or sleep can do this).\nReload the page to continue.';

/** Watches `canvas`, and calls `show` with the message if its context is lost. The result tells whether it was. The
 *  event's default is left alone, which means the browser does not restore the context. */
export function watchContext(canvas: EventTarget, show: (text: string) => void): () => boolean {
  let lost = false;
  canvas.addEventListener('webglcontextlost', () => { lost = true; show(LOST_TEXT); });
  return () => lost;
}

/** A tile worker that fails (its script did not load, or it threw) leaves the ground rough for good: say so. */
export const TERRAIN_TEXT = 'The detailed ground could not be built.\nCheck that the game\'s server is running, then reload the page.';
const TERRAIN_FAILED = 'terrainfailed';

/** Called by a renderer, on its canvas, when a tile worker fails. */
export function terrainFailed(canvas: EventTarget): void {
  canvas.dispatchEvent(new Event(TERRAIN_FAILED));
}

export function watchTerrain(canvas: EventTarget, show: (text: string) => void): void {
  canvas.addEventListener(TERRAIN_FAILED, () => show(TERRAIN_TEXT));
}

/** A frame callback that reports a throw from any frame (`fail`), then lets it go on to the console: a loop that
 *  asks for its next frame through this never stops without a word. */
export function guardedFrame(frame: (now: number) => void, fail: (e: unknown) => void): (now: number) => void {
  return now => { try { frame(now); } catch (e) { fail(e); throw e; } };
}

/** Where the game cannot start at all: why, and the ways on (game.html shows it with its links). */
export function noStartText(reason: string): string {
  return `ASTERION could not start its 3D view.\n\nReason: ${reason}\n\n` +
    'It needs a current Firefox or Chromium-based browser with WebGL2 and hardware acceleration switched on. ' +
    'Check those in the browser\'s settings, close other tabs that use the graphics card, and try again.\n\n' +
    'The flat ASCII game needs less and may still run.';
}
