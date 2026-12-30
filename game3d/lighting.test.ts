import { describe, expect, it } from 'vitest';
import { FS_SHIP, SPEC_K, SPEC_POW } from './shaders';
import { FS_DOG_SHIP } from './dogShaders';

describe('P8 hull specular', () => {
  it('is in the shared hull shader, so the player, traffic, hostiles, stations and the dogfight all have it', () => {
    expect(FS_SHIP).toContain(`pow(nh, ${SPEC_POW.toFixed(1)})`);
    expect(FS_DOG_SHIP).toContain('pow(nh,');
  });
  it('keeps a highlight that can reach the lit-plate glyph, but not blow out', () => {
    expect(SPEC_K).toBeGreaterThan(0.5);
    expect(SPEC_K).toBeLessThan(2);
  });
});
