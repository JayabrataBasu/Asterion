/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// Relative base so the build works on GitHub Pages (served from /Asterion/) and anywhere else.
// Tests on CI (GitHub sets CI=true; its runner has 4 cores): two workers and a 30 s allowance, as the local suite runs them, so
// the cost tests (a frame under 0.5 ms) and the heavy sweeps are not starved by other files. Local runs are unchanged.
const ci = !!process.env.CI;
export default defineConfig({ base: './', test: ci ? { maxWorkers: 2, testTimeout: 30_000, hookTimeout: 60_000 } : {} });
