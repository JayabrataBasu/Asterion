/** A lost graphics context (a graphics reset, or sleep) is not restored: the page says so and its loop stops. */
export const LOST_TEXT = 'The graphics context was lost (a graphics reset or sleep can do this).\nReload the page to continue.';

/** Watches `canvas`, and calls `show` with the message if its context is lost. The result tells whether it was. The
 *  event's default is left alone, which means the browser does not restore the context. */
export function watchContext(canvas: EventTarget, show: (text: string) => void): () => boolean {
  let lost = false;
  canvas.addEventListener('webglcontextlost', () => { lost = true; show(LOST_TEXT); });
  return () => lost;
}

/** Where the game cannot start at all: why, and the ways on (game.html shows it with its links). */
export function noStartText(reason: string): string {
  return `ASTERION could not start its 3D view.\n\nReason: ${reason}\n\n` +
    'It needs a current Firefox or Chromium-based browser with WebGL2 and hardware acceleration switched on. ' +
    'Check those in the browser\'s settings, close other tabs that use the graphics card, and try again.\n\n' +
    'The flat ASCII game needs less and may still run.';
}
