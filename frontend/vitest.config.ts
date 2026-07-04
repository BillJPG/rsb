import { defineConfig } from "vitest/config";

// Separate from vite.config.ts (mirrors the Bigbrain V1 rig) to avoid type conflicts between
// vitest/config's bundled vite copy and the @vitejs/plugin-react plugin used for the app build.
export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/setupTests.ts"],
  },
});
