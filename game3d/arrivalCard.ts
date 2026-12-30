/** P6: the card shown for a few seconds on arriving in a system: its name, star class and danger tier. Pure text; the page
 *  shows it in #card (game.html) with a CSS fade, so nothing is made per frame. */
export const DANGER_WORD = ['SAFE', 'RAIDED', 'PIRATE', 'LAWLESS'] as const;
/** Seconds the card stays (the last 40% fades). */
export const CARD_S = 4.5;
/** The three lines: spaced name, star class, danger. */
export function cardLines(name: string, starName: string, tier: number, nebula: string): [string, string, string] {
  const t = Math.max(0, Math.min(3, Math.floor(tier)));
  return [name.toUpperCase().split('').join(' '), `${starName.toUpperCase()}  ·  ${nebula.toUpperCase()} NEBULA`, `DANGER  ${'▮'.repeat(t + 1)}${'▯'.repeat(3 - t)}  ${DANGER_WORD[t]}`];
}
/** Opacity of the card `t` seconds after arrival: quick in, hold, fade. */
export function cardAlpha(t: number): number {
  if (t < 0 || t >= CARD_S) return 0;
  return Math.min(1, t / 0.3) * (t < CARD_S * 0.6 ? 1 : 1 - (t - CARD_S * 0.6) / (CARD_S * 0.4));
}
