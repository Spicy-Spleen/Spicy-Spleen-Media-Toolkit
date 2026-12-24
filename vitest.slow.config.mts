import { defineConfig } from "vitest/config";

// Slow checks that run real FFmpeg encodes (not part of `npm test`).
// Run: npm run build && set SPS_TEST_DIR=...&& set SPS_FFMPEG_BIN=...&& set SPS_SURROUND_MKV=...&& npx vitest run --config vitest.slow.config.mts
export default defineConfig({
  test: { include: ["test/**/*.slow.ts"], environment: "node", testTimeout: 30 * 60 * 1000, hookTimeout: 30 * 60 * 1000 },
});
