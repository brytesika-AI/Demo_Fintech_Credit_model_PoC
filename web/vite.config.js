import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: [".."] } }, // shared/explain.js lives at the repo root
  build: { outDir: "dist", chunkSizeWarningLimit: 900 },
});
