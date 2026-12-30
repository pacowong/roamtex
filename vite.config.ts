import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: {
    allowedHosts: ["styx"],
  },
  preview: {
    allowedHosts: [".trycloudflare.com"],
  },
});
