import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname, "src/admin"),
  base: "/admin/",
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@admin": resolve(__dirname, "src/admin"),
      "@shared": resolve(__dirname, "src/shared"),
    },
  },
  build: {
    outDir: resolve(__dirname, "dist/admin"),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
    rollupOptions: {
      output: {
        // Split the long-lived vendor code so admin updates only re-download
        // the app chunk, not React + Kumo again.
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          kumo: ["@cloudflare/kumo"],
          // Kept as its own chunk: measured identical initial bytes either way,
          // but a separate file caches independently across app deploys.
          icons: ["@phosphor-icons/react"],
        },
      },
    },
  },
});
