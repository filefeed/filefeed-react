import { defineConfig } from "vitest/config";
import { stylesPlugin } from "./scripts/styles-plugin.mjs";

export default defineConfig({
  plugins: [stylesPlugin()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
  },
});
