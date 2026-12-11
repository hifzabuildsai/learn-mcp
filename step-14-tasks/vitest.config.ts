import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "md-as-string",
      load(id) {
        if (!id.endsWith(".md")) return;
        const text = readFileSync(id.split("?")[0] ?? id, "utf8");
        return `export default ${JSON.stringify(text)};`;
      },
    },
  ],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    env: {
      EMBEDDER: "test",
    },
  },
});
