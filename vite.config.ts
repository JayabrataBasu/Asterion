/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Relative base so the build works on GitHub Pages (served from /Asterion/) and anywhere else.
// Tests on CI (GitHub sets CI=true; its runner has 4 cores): two workers and a 30 s allowance, as the local suite runs them, so
// the cost tests (a frame under 0.5 ms) and the heavy sweeps are not starved by other files. Local runs are unchanged.
const ci = !!process.env.CI;
// The 2D game is the root page. The 3D game's pages are built beside it, so the Pages site serves them at game3d/play.html.
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const pages = { main: here('./index.html'), play2d: here('./play2d.html'), play3d: here('./game3d/play.html'), game3d: here('./game3d/game.html'), spike3d: here('./game3d/index.html') };
export default defineConfig({ base: './', build: { rolldownOptions: { input: pages } }, test: ci ? { maxWorkers: 2, testTimeout: 30_000, hookTimeout: 60_000 } : {} });
