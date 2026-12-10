import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    env: {
      EMBEDDER: "test",
    },
    // No Cloudflare login / Workers AI from unit tests (book: remoteBindings: false).
  },
});
