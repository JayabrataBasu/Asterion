/** The dogfight's rendering without a browser: on a stub context that writes down every call. */
import { describe, expect, it, vi } from 'vitest';
import { glStub, hashText, stubCanvas } from './glStub';

vi.mock('../../src/gfx/atlas', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/gfx/atlas')>();
  return {
    ...real,
    buildAtlas: (cw: number, ch: number) => ({
      canvas: {} as HTMLCanvasElement, cw, ch, density: new Float32Array(256).map((_, i) => i / 255), sig: new Uint8Array(4 * 8 * 256),
    }),
  };
});

const { Renderer3 } = await import('./render');
const { makePlanet } = await import('./planet');
const { newFlare } = await import('./flare');
const { v3 } = await import('./math');
type Frame3 = import('./render').Frame3;

const planet = makePlanet(1);
/** A camera well out from the planet, looking at it, and a ship ahead of it. */
function frames(): Frame3[] {
  const camPos = v3(0, 0, planet.radius * 2.2), camQ = { x: 0, y: 0, z: 0, w: 1 };
  const ship = { pos: v3(0, -10, planet.radius * 2.2 - 40), q: { x: 0, y: 0, z: 0, w: 1 }, flare: { ...newFlare(), level: 0.8 } };
  return [
    { camPos, camQ, ship, planet, time: 1, stab: 2 },
    { camPos, camQ, ship: null, planet, time: 1 + 1 / 60, stab: 2 },
    { camPos, camQ, ship: { ...ship, flare: undefined }, planet, time: 1 + 2 / 60, stab: 0 },
  ];
}

/** Construction and resize as a hash; the frames and a read-back in full. */
function record(opts: Record<string, unknown>): { setup: string; frames: string } {
  const s = glStub();
  const r = new Renderer3(stubCanvas(s), { sync: true, ...opts });
  r.resize(320, 200, 1);
  const setup = `${s.log.length} calls #${hashText(s.log.join('\n'))}`;
  s.log.length = 0;
  for (const f of frames()) r.render(f);
  r.readGlyphs(new Uint8Array(r.cols * r.rows));
  return { setup, frames: s.log.join('\n') };
}

describe('renderer call sequence', () => {
  it('a renderer without dog or overlay, and frames without swish, make the same calls as before T7', async () => {
    const { setup, frames: log } = record({});
    await expect(`setup ${setup}\n${log}\n`).toMatchFileSnapshot('./__snapshots__/render-calls.txt');
  });
});
