import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "blake3-wasm/browser.js": fileURLToPath(new URL("./src/blake3-disabled.ts", import.meta.url)),
    },
    dedupe: ["@siglum/filesystem"],
  },
  build: { target: "esnext" },
  define: { global: "globalThis" },
  server: {
    allowedHosts: ["styx"],
  },
  preview: {
    allowedHosts: [".trycloudflare.com"],
  },
});
