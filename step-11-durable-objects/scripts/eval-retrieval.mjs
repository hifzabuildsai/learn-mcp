import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { loadDevVars } from "./load-dev-vars.mjs";
import { embedText } from "../src/embeddings.ts";
import { POLICY_SIMILARITY_THRESHOLD, SEARCH_POLICY_SQL, decidePolicyHits } from "../src/retrieval.ts";

const { Client } = pg;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const url = process.env.TARGET_DATABASE_URL ?? process.env.OWNER_DATABASE_URL;
if (!url) {
  console.error("OWNER_DATABASE_URL is missing. Skipping live retrieval eval.");
  process.exit(process.env.CI ? 1 : 0);
}

const spec = JSON.parse(readFileSync(join(root, "evals", "retrieval.json"), "utf8"));
const minHitRate = Number(process.env.RETRIEVAL_MIN_HIT_RATE ?? 0.8);
const minAbstainRate = Number(process.env.RETRIEVAL_MIN_ABSTAIN_RATE ?? 1);

async function workersAi(text) {
  const token = process.env.WORKERS_AI_API_TOKEN;
  const accountId = process.env.WORKERS_AI_ACCOUNT_ID;
  if (!token || !accountId) {
    throw new Error("WORKERS_AI_API_TOKEN / WORKERS_AI_ACCOUNT_ID missing (or set EMBEDDER=test).");
  }
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: [text] }),
    },
  );
  const body = await res.json();
  if (!res.ok) throw new Error(`Workers AI ${res.status}: ${JSON.stringify(body)}`);
  return body.result ?? body;
}

async function embed(text) {
  if (process.env.EMBEDDER === "test") return embedText(text);
  return embedText(text, { run: async () => workersAi(text) });
}

function vectorLiteral(values) {
  return `[${values.join(",")}]`;
}

const client = new Client({ connectionString: url });
await client.connect();

let hits = 0;
let hitTotal = 0;
let abstains = 0;
let abstainTotal = 0;
const failures = [];

try {
  for (const company of spec.companies) {
    for (const item of company.questions) {
      const vector = await embed(item.question);
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [company.orgId]);
      const result = await client.query(SEARCH_POLICY_SQL, [company.orgId, vectorLiteral(vector)]);
      await client.query("COMMIT");
      const rows = result.rows.map((row) => ({
        document: String(row.document),
        line: Number(row.line),
        content: String(row.content),
        similarity: Number(row.similarity),
      }));
      const decision = decidePolicyHits(rows);
      if (item.expect === "abstain") {
        abstainTotal += 1;
        if (decision.abstained) abstains += 1;
        else failures.push(`${item.id}: expected abstain, got ${JSON.stringify(decision.passages)}`);
      } else {
        hitTotal += 1;
        const found = decision.passages.some(
          (p) => p.document === item.expect.document && p.line === item.expect.line,
        );
        if (found) hits += 1;
        else failures.push(`${item.id}: expected ${item.expect.document}:${item.expect.line}, got ${JSON.stringify(decision)}`);
      }
    }
  }
} finally {
  await client.end();
}

const hitRate = hitTotal ? hits / hitTotal : 1;
const abstainRate = abstainTotal ? abstains / abstainTotal : 1;

console.log(`threshold=${POLICY_SIMILARITY_THRESHOLD} embedder=${process.env.EMBEDDER ?? "bge-m3"}`);
console.log(`found-in-top-three: ${hits}/${hitTotal} (${(hitRate * 100).toFixed(0)}%)`);
console.log(`correct abstentions: ${abstains}/${abstainTotal} (${(abstainRate * 100).toFixed(0)}%)`);
if (failures.length) {
  console.log("failures:");
  for (const line of failures) console.log(`  ${line}`);
}

if (hitRate < minHitRate || abstainRate < minAbstainRate) {
  console.error(
    `Retrieval dropped below gate (hit >= ${minHitRate}, abstain >= ${minAbstainRate}).`,
  );
  process.exit(1);
}
