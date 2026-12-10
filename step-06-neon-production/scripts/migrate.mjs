import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { loadDevVars } from "./load-dev-vars.mjs";

const { Client } = pg;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const url = process.env.OWNER_DATABASE_URL;
if (!url) {
  console.error(
    "OWNER_DATABASE_URL is missing. Copy .dev.vars.example to .dev.vars and paste the neondb_owner connection string for the step-06 branch. The Worker never uses this URL.",
  );
  process.exit(1);
}

const connectorPassword = process.env.CONNECTOR_PASSWORD;
if (!connectorPassword) {
  console.error("CONNECTOR_PASSWORD is missing. Generate one and put it in .dev.vars before migrating.");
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

  // Password stays in .dev.vars / Hyperdrive, never in the committed SQL.
  // LOGIN + PASSWORD only: NOBYPASSRLS / SUPERUSER on ALTER ROLE need a superuser,
  // and neondb_owner is not one. CREATE ROLE already set NOBYPASSRLS.
  await client.query(
    `ALTER ROLE stockroom_connector WITH LOGIN PASSWORD ${pg.escapeLiteral(connectorPassword)}`,
  );
  console.log("stockroom_connector password applied.");
} finally {
  await client.end();
}
