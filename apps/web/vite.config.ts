import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@worker": fileURLToPath(new URL("../worker/src", import.meta.url)) } },
  server: { port: 5173, fs: { allow: ["../.."] } },
  build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 900 },
});
