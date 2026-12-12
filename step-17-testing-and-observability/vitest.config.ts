import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const root = dirname(fileURLToPath(import.meta.url));

// This machine's Application Control policy blocks the nested plugin copy of
// workerd.exe (spawn UNKNOWN). Wrangler's copy is already allowed and is the
// same major. Linux CI uses the plugin's own binary.
if (process.platform === "win32") {
  const wranglerWorkerd = join(root, "node_modules/@cloudflare/workerd-windows-64/bin/workerd.exe");
  if (existsSync(wranglerWorkerd)) {
    process.env.MINIFLARE_WORKERD_PATH ??= wranglerWorkerd;
  }
}

// Miniflare requires a local Hyperdrive connection string even when tests
// never query Neon (KV / D1 / Durable Objects / unauthenticated /mcp).
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??=
  "postgresql://test:test@127.0.0.1:5432/neondb";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE ??=
  "postgresql://test:test@127.0.0.1:5432/neondb";

const mdAsString = {
  name: "md-as-string",
  load(id: string) {
    if (!id.endsWith(".md")) return;
    const text = readFileSync(id.split("?")[0] ?? id, "utf8");
    return `export default ${JSON.stringify(text)};`;
  },
};

export default defineConfig({
  test: {
    env: { EMBEDDER: "test" },
    projects: [
      {
        plugins: [mdAsString],
        test: {
          name: "node",
          environment: "node",
          include: ["src/**/*.test.ts", "test/tenancy/**/*.test.ts", "test/retrieval/**/*.test.ts"],
        },
      },
      {
        plugins: [
          mdAsString,
          cloudflareTest(async () => {
            const migrations = await readD1Migrations(join(root, "migrations"));
            return {
              wrangler: { configPath: "./wrangler.jsonc" },
              remoteBindings: false,
              miniflare: {
                // workerd in this plugin maxes out before wrangler's 2026-12-12.
                compatibilityDate: "2026-11-26",
                bindings: {
                  BETTER_AUTH_SECRET: "test-better-auth-secret-32-bytes-min",
                  BETTER_AUTH_URL: "http://127.0.0.1:8787",
                  ELICITATION_HMAC_SECRET: "c".repeat(32),
                  TEST_MIGRATIONS: migrations,
                },
              },
            };
          }),
        ],
        test: {
          name: "workers",
          include: ["test/workers/**/*.test.ts"],
          setupFiles: ["./test/workers/apply-migrations.ts"],
        },
      },
    ],
  },
});
