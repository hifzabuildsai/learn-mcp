/**
 * Enforces ARCHITECTURE.md rules that a search can check.
 *
 * This check CANNOT catch:
 * - A tool that opens a transaction through an indirect helper besides src/db.ts
 * - Dynamic import of "pg" built from a variable
 * - A KV key assembled from parts that are not the string `org:` in source
 * - Runtime tenant leaks in SQL that omit org_id (covered by tests, not this grep)
 * - A rule change slipped in with the code it governs (review must split those)
 *
 * Fails (non-zero) if src/ is missing, a search cannot run, or a rule is crossed.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const widgets = join(root, "widgets");

const failures = [];

function fail(rule, file, line, detail) {
  failures.push(`${rule}: ${file}${line ? `:${line}` : ""} — ${detail}`);
}

if (!existsSync(src)) {
  console.error("ARCHITECTURE: src/ is missing.");
  process.exit(1);
}

function walk(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(path);
  }
  return out;
}

const srcFiles = walk(src);
const widgetFiles = walk(widgets);
if (srcFiles.length === 0) {
  console.error("ARCHITECTURE: src/ has no source files (search failed).");
  process.exit(1);
}

const rel = (file) => relative(root, file).replaceAll("\\", "/");

for (const file of [...srcFiles, ...widgetFiles]) {
  const text = readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  const fileRel = rel(file);

  lines.forEach((line, index) => {
    const n = index + 1;
    const isTypeOnly = /^\s*import\s+type\s/.test(line);
    const isTest = fileRel.endsWith(".test.ts");
    const importsPg = /from\s+["']pg["']/.test(line) && !isTypeOnly;
    if (importsPg && fileRel !== "src/db.ts" && !isTest) {
      fail(
        "only src/db.ts may import the database driver",
        fileRel,
        n,
        line.trim(),
      );
    }

    if (/set_config\s*\(/.test(line) && fileRel !== "src/db.ts" && !isTest) {
      fail(
        "only src/db.ts may call set_config",
        fileRel,
        n,
        line.trim(),
      );
    }

    if (fileRel === "src/index.ts" && /orgId|userId|org_id|user_id|organizationId/.test(line) && /inputSchema/.test(text)) {
      // checked in a dedicated pass below
    }
  });
}

const indexPath = join(src, "index.ts");
if (!existsSync(indexPath)) {
  fail("tools live in src/index.ts", "src/index.ts", 0, "file missing");
} else {
  const index = readFileSync(indexPath, "utf8");
  if (/from\s+["']pg["']/.test(index) && !/import\s+type\s+.*from\s+["']pg["']/.test(index)) {
    const line = index.split(/\r?\n/).findIndex((row) => /from\s+["']pg["']/.test(row) && !/import\s+type/.test(row));
    fail("tools never import the database driver", "src/index.ts", line + 1, "import of pg");
  }
  const schemaBlocks = index.split("inputSchema:");
  schemaBlocks.slice(1).forEach((block, i) => {
    const end = block.search(/outputSchema:|annotations:|_meta:/);
    const head = block.slice(0, end === -1 ? 400 : end);
    if (/\borgId\b|\buserId\b|\borg_id\b|\buser_id\b|\borganizationId\b/.test(head)) {
      fail("no tool input schema has orgId or userId", "src/index.ts", 0, `inputSchema #${i + 1} names a tenant id`);
    }
  });
}

for (const file of srcFiles) {
  const fileRel = rel(file);
  if (fileRel === "src/tenant.ts" || fileRel.endsWith(".test.ts")) continue;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    if (fileRel === "src/index.ts" && /limiter\.limit/.test(line)) return;
    if (/["'`]org:\$\{/.test(line) && !/tenantKey|tenantObjectName/.test(line)) {
      fail(
        "KV keys and Durable Object names are built only by tenant helpers",
        fileRel,
        index + 1,
        line.trim(),
      );
    }
  });
}

if (failures.length > 0) {
  console.error("Architecture check failed:\n");
  for (const item of failures) console.error(`  ${item}`);
  process.exit(1);
}

console.log("Architecture check passed.");
