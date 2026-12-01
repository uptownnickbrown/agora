import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The API the dev server proxies to. Point it at another backend with
//   AGORA_API=http://localhost:8010 npm run dev
// (the default is the docker-compose / local uvicorn port).
const API = process.env.AGORA_API || "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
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
