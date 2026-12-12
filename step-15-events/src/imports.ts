import type { Client } from "pg";

import type { CsvOrderRow } from "./csv.js";
import type { TenantEnvelope } from "./tenant.js";

export const ORDER_IMPORTS_QUEUE = "learn-mcp-step-15-order-imports";
export const ORDER_IMPORTS_DLQ = "learn-mcp-step-15-order-imports-dlq";

export type ImportStatus = "queued" | "running" | "finished" | "refused";

export type ImportRecord = {
  org_id: string;
  import_id: string;
  started_by: string;
  status: ImportStatus;
  row_count: number;
  done_count: number;
  failed_count: number;
  refused_reason: string | null;
};

export type ImportBatchMessage = {
  envelope: TenantEnvelope;
  importId: string;
  rows: CsvOrderRow[];
};

export const INSERT_IMPORT_SQL = `
  INSERT INTO sales.imports (
    org_id, import_id, started_by, status, row_count, done_count, failed_count
  )
  VALUES ($1, $2, $3, 'queued', $4, 0, 0)
`;
// $1 org_id (uuid from tenant.orgId)  $3 started_by (text, D1 member.userId)

export const SELECT_LATEST_IMPORT_SQL = `
  SELECT
    org_id::text AS org_id,
    import_id::text AS import_id,
    started_by::text AS started_by,
    status,
    row_count::int AS row_count,
    done_count::int AS done_count,
    failed_count::int AS failed_count,
    refused_reason
  FROM sales.imports
  WHERE org_id = $1
  ORDER BY created_at DESC
  LIMIT 1
`;

export const SELECT_IMPORT_SQL = `
  SELECT
    org_id::text AS org_id,
    import_id::text AS import_id,
    started_by::text AS started_by,
    status,
    row_count::int AS row_count,
    done_count::int AS done_count,
    failed_count::int AS failed_count,
    refused_reason
  FROM sales.imports
  WHERE org_id = $1 AND import_id = $2
`;

export const LIST_IMPORT_FAILURES_SQL = `
  SELECT row_number::int AS row_number, reason
  FROM sales.import_rows
  WHERE org_id = $1 AND import_id = $2 AND status = 'failed'
  ORDER BY row_number
  LIMIT $3
`;

export const SELECT_IMPORT_ROW_SQL = `
  SELECT status
  FROM sales.import_rows
  WHERE org_id = $1 AND import_id = $2 AND row_number = $3
`;

export const INSERT_IMPORT_ROW_DONE_SQL = `
  INSERT INTO sales.import_rows (org_id, import_id, row_number, status, order_id)
  VALUES ($1, $2, $3, 'done', $4)
  ON CONFLICT (org_id, import_id, row_number) DO NOTHING
`;

export const INSERT_IMPORT_ROW_FAILED_SQL = `
  INSERT INTO sales.import_rows (org_id, import_id, row_number, status, reason)
  VALUES ($1, $2, $3, 'failed', $4)
  ON CONFLICT (org_id, import_id, row_number) DO NOTHING
`;

export const BUMP_IMPORT_COUNTS_SQL = `
  UPDATE sales.imports
  SET
    done_count = done_count + $1,
    failed_count = failed_count + $2,
    status = CASE
      WHEN status = 'refused' THEN 'refused'
      WHEN done_count + failed_count + $1 + $2 >= row_count THEN 'finished'
      ELSE 'running'
    END
  WHERE org_id = $3 AND import_id = $4
`;

export const REFUSE_IMPORT_SQL = `
  UPDATE sales.imports
  SET status = 'refused', refused_reason = $3
  WHERE org_id = $1 AND import_id = $2 AND status <> 'finished'
`;

export const SELECT_CUSTOMER_BY_EMAIL_SQL = `
  SELECT customer_id::text AS customer_id, name
  FROM sales.customers
  WHERE org_id = $1 AND lower(email) = lower($2)
`;

export const SELECT_PRODUCT_BY_NAME_SQL = `
  SELECT product_id::text AS product_id, name, list_price
  FROM sales.products
  WHERE org_id = $1 AND lower(name) = lower($2)
`;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateImportRow(row: CsvOrderRow): string | null {
  if (!EMAIL.test(row.customer_email)) return "customer_email is not a valid email.";
  if (!row.product_name.trim()) return "product_name is empty.";
  if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 10_000) {
    return "quantity must be a whole number from 1 to 10000.";
  }
  if (!DATE.test(row.ordered_at)) return "ordered_at must be YYYY-MM-DD.";
  return null;
}

export async function loadImport(
  client: Client,
  orgId: string,
  importId: string,
): Promise<ImportRecord | null> {
  const result = await client.query(SELECT_IMPORT_SQL, [orgId, importId]);
  if (result.rowCount === 0) return null;
  const row = result.rows[0];
  return {
    org_id: String(row?.org_id),
    import_id: String(row?.import_id),
    started_by: String(row?.started_by),
    status: row?.status as ImportStatus,
    row_count: Number(row?.row_count),
    done_count: Number(row?.done_count),
    failed_count: Number(row?.failed_count),
    refused_reason: row?.refused_reason == null ? null : String(row.refused_reason),
  };
}

export function summarizeFailures(
  failures: { row_number: number; reason: string }[],
  failedCount: number,
): { sample: { row_number: number; reason: string }[]; more: number } {
  const sample = failures.slice(0, 10);
  return { sample, more: Math.max(0, failedCount - sample.length) };
}
