import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const queueSrc = readFileSync(join(root, "src", "queue.ts"), "utf8");
const consumerSrc = readFileSync(join(root, "src", "import-consumer.ts"), "utf8");
const importsSrc = readFileSync(join(root, "src", "imports.ts"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");

describe("queue names are this step's own resources", () => {
  it("binds learn-mcp-step-16-order-imports and its dead-letter queue", () => {
    expect(wrangler).toMatch(/learn-mcp-step-16-order-imports"/);
    expect(wrangler).toMatch(/learn-mcp-step-16-order-imports-dlq/);
    expect(wrangler).toMatch(/"binding": "ORDER_IMPORTS"/);
    expect(wrangler).toMatch(/"max_retries": 3/);
  });

  it("binds learn-mcp-step-16-events and its dead-letter queue", () => {
    expect(wrangler).toMatch(/learn-mcp-step-16-events"/);
    expect(wrangler).toMatch(/learn-mcp-step-16-events-dlq/);
    expect(wrangler).toMatch(/"binding": "EVENTS"/);
  });
});

describe("messages carry the tenant envelope and re-check membership", () => {
  it("sends tenantEnvelope from the verified token, not a CSV company column", () => {
    expect(indexSrc).toMatch(/tenantEnvelope\(\{ orgId: tenant\.orgId, userId: tenant\.userId \}\)/);
    expect(indexSrc).toMatch(/INSERT_IMPORT_SQL, \[tenant\.orgId, importId, tenant\.userId/);
    expect(indexSrc).toMatch(/env\.ORDER_IMPORTS\.sendBatch/);
    expect(indexSrc).not.toMatch(/csv.*orgId|company column/i);
    const bulkBlock = indexSrc.match(/"bulk_import_orders"[\s\S]*?"get_import_status"/)?.[0] ?? "";
    expect(bulkBlock).toMatch(/tenant\.orgId/);
    expect(bulkBlock).toMatch(/tenant\.userId/);
    expect(bulkBlock).not.toMatch(/claims\./);
  });

  it("re-checks membership in D1 before writing", () => {
    expect(queueSrc).toMatch(/resolveTenant\(/);
    expect(consumerSrc).toMatch(/decideImportAction/);
    expect(consumerSrc).toMatch(/REFUSE_IMPORT_SQL/);
  });

  it("keys rows by import id and row number so a retry is a no-op", () => {
    expect(consumerSrc).toMatch(/SELECT_IMPORT_ROW_SQL/);
    expect(importsSrc).toMatch(/ON CONFLICT \(org_id, import_id, row_number\) DO NOTHING/);
  });

  it("consumes the dead-letter queue so an import still finishes", () => {
    expect(queueSrc).toMatch(/ORDER_IMPORTS_DLQ/);
    expect(consumerSrc).toMatch(/deadLetter/);
    expect(consumerSrc).toMatch(/dead-letter queue/);
  });
});

describe("the same Worker produces and consumes", () => {
  it("exports a queue handler next to fetch", () => {
    expect(indexSrc).toMatch(/async queue\(/);
    expect(indexSrc).toMatch(/handleQueueBatch/);
  });
});
