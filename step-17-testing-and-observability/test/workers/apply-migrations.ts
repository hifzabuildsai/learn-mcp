import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

type D1Migration = { name: string; queries: string[] };

// Setup runs outside per-file isolation. applyD1Migrations skips already-applied rows.
await applyD1Migrations(
  env.AUTH,
  (env as typeof env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS,
);
