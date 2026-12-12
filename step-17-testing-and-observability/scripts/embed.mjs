/**
 * Load numbered policy rules for both sample companies and embed them.
 * Uses the test embedder when EMBEDDER=test.
 * Otherwise calls Workers AI with WORKERS_AI_API_TOKEN (never CLOUDFLARE_API_TOKEN —
 * Wrangler would pick that up for deploys).
 */
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { loadDevVars } from "./load-dev-vars.mjs";
import { embedText } from "../src/embeddings.ts";
import { POLICY_BUNDLES } from "../src/policies.ts";
import { splitRules } from "../src/retrieval.ts";

const { Client } = pg;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const url = process.env.TARGET_DATABASE_URL ?? process.env.OWNER_DATABASE_URL;
if (!url) {
  console.error("OWNER_DATABASE_URL is missing.");
  process.exit(1);
}

async function workersAi(text) {
  const token = process.env.WORKERS_AI_API_TOKEN;
  const accountId = process.env.WORKERS_AI_ACCOUNT_ID;
  if (!token || !accountId) {
    throw new Error(
      "Set WORKERS_AI_API_TOKEN and WORKERS_AI_ACCOUNT_ID in .dev.vars (not CLOUDFLARE_API_TOKEN), or EMBEDDER=test.",
    );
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
  if (!res.ok) {
    throw new Error(`Workers AI ${res.status}: ${JSON.stringify(body)}`);
  }
  return body.result ?? body;
}

function vectorLiteral(values) {
  return `[${values.join(",")}]`;
}

async function embed(text) {
  if (process.env.EMBEDDER === "test") return embedText(text);
  const result = await workersAi(text);
  return embedText(text, { run: async () => result });
}

const client = new Client({ connectionString: url });
client.on("error", (error) => console.error(error));
await client.connect();

try {
  for (const bundle of POLICY_BUNDLES) {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [bundle.orgId]);
    for (const doc of bundle.documents) {
      const existing = await client.query(
        "SELECT document_id FROM sales.policy_documents WHERE org_id = $1 AND title = $2",
        [bundle.orgId, doc.title],
      );
      if (existing.rowCount) {
        await client.query("DELETE FROM sales.policy_documents WHERE org_id = $1 AND document_id = $2", [
          bundle.orgId,
          existing.rows[0].document_id,
        ]);
      }
      const documentId = randomUUID();
      await client.query(
        "INSERT INTO sales.policy_documents (org_id, document_id, title) VALUES ($1, $2, $3)",
        [bundle.orgId, documentId, doc.title],
      );
      const rules = splitRules(doc.body);
      if (rules.length === 0) throw new Error(`No numbered rules in ${doc.title} for ${bundle.label}`);
      for (const rule of rules) {
        const vector = await embed(rule.content);
        await client.query(
          `INSERT INTO sales.policy_passages
             (org_id, passage_id, document_id, line, content, embedding)
           VALUES ($1, $2, $3, $4, $5, $6::vector)`,
          [bundle.orgId, randomUUID(), documentId, rule.line, rule.content, vectorLiteral(vector)],
        );
      }
      console.log(`${bundle.label}: ${doc.title} (${rules.length} rules)`);
    }

    const products = await client.query(
      "SELECT product_id, name, description FROM sales.products WHERE org_id = $1",
      [bundle.orgId],
    );
    for (const row of products.rows) {
      if (!row.description) continue;
      const vector = await embed(String(row.description));
      await client.query(
        "UPDATE sales.products SET description_embedding = $3::vector WHERE org_id = $1 AND product_id = $2",
        [bundle.orgId, row.product_id, vectorLiteral(vector)],
      );
    }
    await client.query("COMMIT");
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
