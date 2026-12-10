import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { loadDevVars } from "./load-dev-vars.mjs";

const { Client } = pg;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is missing. Copy .dev.vars.example to .dev.vars and paste your Neon connection string.");
  process.exit(1);
}

const dir = join(root, "db", "migrations");
const files = readdirSync(dir)
  .filter((name) => name.endsWith(".sql"))
  .sort();

const client = new Client({ connectionString: url });
client.on("error", (error) => console.error("pg client error", error));
await client.connect();

try {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  for (const file of files) {
    const already = await client.query("SELECT 1 FROM schema_migrations WHERE id = $1", [file]);
    if (already.rowCount) {
      console.log(`skip ${file}`);
      continue;
    }
    const sql = readFileSync(join(dir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}
