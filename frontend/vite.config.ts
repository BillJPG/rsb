import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const api = "http://localhost:8091";

// Dev proxy: the React dev server forwards API calls to the FastAPI backend on :8080.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/chat": api,
      "/graph": api,
      "/threads": api,
      "/providers": api,
      "/health": api,
      "/feedback": api,
    },
  },
});
