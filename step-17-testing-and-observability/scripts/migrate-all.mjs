import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadDevVars } from "./load-dev-vars.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const migrateJs = join(root, "scripts", "migrate.mjs");

function run(label, url) {
  if (!url) {
    console.error(`${label} connection string is missing.`);
    process.exit(1);
  }
  const result = spawnSync(process.execPath, [migrateJs], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      TARGET_DATABASE_URL: url,
      MIGRATE_LABEL: label,
    },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (!process.env.OWNER_DATABASE_URL) {
  console.error("OWNER_DATABASE_URL is missing (shared-tier Neon branch).");
  process.exit(1);
}

run("shared", process.env.OWNER_DATABASE_URL);

if (process.env.ENTERPRISE_OWNER_DATABASE_URL) {
  run("enterprise", process.env.ENTERPRISE_OWNER_DATABASE_URL);
} else {
  console.log("ENTERPRISE_OWNER_DATABASE_URL unset — skipped dedicated database. Set it after you create the enterprise Neon database.");
}
