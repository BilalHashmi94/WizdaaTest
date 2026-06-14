import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { resolve } from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./test/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json-summary", "html"],
      // Reconciliation logic is the riskiest code — enforce a high threshold there.
      thresholds: {
        "lib/state/**": {
          lines: 80,
          functions: 80,
        },
      },
    },
    include: ["test/**/*.test.ts", "test/**/*.test.tsx", "**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules", ".next", "storybook-static"],
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "."),
    },
  },
});
