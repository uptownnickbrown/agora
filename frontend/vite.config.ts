import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The API the dev server proxies to. Point it at another backend with
//   AGORA_API=http://localhost:8010 npm run dev
// (the default is the docker-compose / local uvicorn port).
const API = process.env.AGORA_API || "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Libraries change rarely: keep them out of the app chunk so a deploy only re-downloads the game.
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(id)) return "vendor-motion";
          if (/node_modules\/(react|react-dom|scheduler|zustand|use-sync-external-store)\//.test(id)) return "vendor-react";
          return "vendor";
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: API,
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
