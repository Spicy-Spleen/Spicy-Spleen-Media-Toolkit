import { defineConfig } from "vitest/config";

// Unit tests (recipe arguments, engine helpers). No encoding happens in tests.
export default defineConfig({
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"], environment: "node" },
});
