import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Builds the window's interface (React) into dist/renderer.
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [react()],
  build: { outDir: "../../dist/renderer", emptyOutDir: true },
});
