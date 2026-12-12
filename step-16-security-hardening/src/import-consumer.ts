import type { Client } from "pg";

import { decideImportAction } from "./import-authority.js";
import {
  BUMP_IMPORT_COUNTS_SQL,
  INSERT_IMPORT_ROW_DONE_SQL,
  INSERT_IMPORT_ROW_FAILED_SQL,
  REFUSE_IMPORT_SQL,
  SELECT_CUSTOMER_BY_EMAIL_SQL,
  SELECT_IMPORT_ROW_SQL,
  SELECT_PRODUCT_BY_NAME_SQL,
  loadImport,
  validateImportRow,
  type ImportBatchMessage,
} from "./imports.js";
import { recordOrderEvents } from "./events.js";
import { placeOrder } from "./place-order.js";
import type { Tenant } from "./tenant.js";

const DLQ_REASON = "Gave up after retries (dead-letter queue).";

async function markFailed(
  client: Client,
  orgId: string,
  importId: string,
  rowNumber: number,
  reason: string,
): Promise<boolean> {
  const result = await client.query(INSERT_IMPORT_ROW_FAILED_SQL, [orgId, importId, rowNumber, reason]);
  return (result.rowCount ?? 0) > 0;
}

async function failMessageRows(
  client: Client,
  orgId: string,
  importId: string,
  rows: ImportBatchMessage["rows"],
  reason: string,
): Promise<number> {
  let failed = 0;
  for (const row of rows) {
    if (await markFailed(client, orgId, importId, row.rowNumber, reason)) failed += 1;
  }
  if (failed > 0) {
    await client.query(BUMP_IMPORT_COUNTS_SQL, [0, failed, orgId, importId]);
  }
  return failed;
}

/**
 * Process one queue message. Validation failures are recorded and acknowledged.
 * Transient database errors should be thrown by the caller so the message retries.
 */
export async function processImportMessage(
  message: ImportBatchMessage,
  args: {
    membership: Tenant | null;
    deadLetter: boolean;
    client: Client;
  },
): Promise<string[]> {
  const { envelope, importId, rows } = message;
  const orgId = envelope.orgId;
  const eventIds: string[] = [];
  const record = await loadImport(args.client, orgId, importId);

  if (args.deadLetter) {
    await failMessageRows(args.client, orgId, importId, rows, DLQ_REASON);
    return eventIds;
  }

  const decision = decideImportAction({
    envelope,
    membership: args.membership,
    importOrgId: record?.org_id ?? null,
  });

  if (decision.action === "refuse") {
    await args.client.query(REFUSE_IMPORT_SQL, [orgId, importId, decision.reason]);
    await failMessageRows(args.client, orgId, importId, rows, decision.reason);
    return eventIds;
  }

  if (record?.status === "refused") {
    await failMessageRows(
      args.client,
      orgId,
      importId,
      rows,
      record.refused_reason ?? "Import was refused.",
    );
    return eventIds;
  }

  let done = 0;
  let failed = 0;
  for (const row of rows) {
    const existing = await args.client.query(SELECT_IMPORT_ROW_SQL, [orgId, importId, row.rowNumber]);
    if ((existing.rowCount ?? 0) > 0) continue;

    const invalid = validateImportRow(row);
    if (invalid) {
      if (await markFailed(args.client, orgId, importId, row.rowNumber, invalid)) failed += 1;
      continue;
    }

    const customer = await args.client.query(SELECT_CUSTOMER_BY_EMAIL_SQL, [orgId, row.customer_email]);
    if (customer.rowCount === 0) {
      if (
        await markFailed(
          args.client,
          orgId,
          importId,
          row.rowNumber,
          "Unknown customer email for this company.",
        )
      ) {
        failed += 1;
      }
      continue;
    }

    const product = await args.client.query(SELECT_PRODUCT_BY_NAME_SQL, [orgId, row.product_name]);
    if (product.rowCount === 0) {
      if (
        await markFailed(
          args.client,
          orgId,
          importId,
          row.rowNumber,
          "Unknown product name for this company.",
        )
      ) {
        failed += 1;
      }
      continue;
    }

    const placed = await placeOrder(args.client, orgId, {
      customer_id: String(customer.rows[0]?.customer_id),
      ordered_at: row.ordered_at,
      items: [
        {
          product_id: String(product.rows[0]?.product_id),
          quantity: row.quantity,
        },
      ],
      importId,
      importRow: row.rowNumber,
    });
    if ("error" in placed) {
      if (await markFailed(args.client, orgId, importId, row.rowNumber, placed.error)) failed += 1;
      continue;
    }

    const recorded = await args.client.query(INSERT_IMPORT_ROW_DONE_SQL, [
      orgId,
      importId,
      row.rowNumber,
      placed.order_id,
    ]);
    if ((recorded.rowCount ?? 0) > 0) done += 1;
    const recordedEvents = await recordOrderEvents(args.client, {
      orgId,
      envelope,
      placed,
    });
    eventIds.push(...recordedEvents);
  }

  if (done > 0 || failed > 0) {
    await args.client.query(BUMP_IMPORT_COUNTS_SQL, [done, failed, orgId, importId]);
  }
  return eventIds;
}

export function isTransientImportError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String((error as { code: unknown }).code) : "";
  return (
    code === "57P01" ||
    code === "57P02" ||
    code === "57P03" ||
    code === "08000" ||
    code === "08006" ||
    code === "40001" ||
    /timeout|ECONNRESET|connection/i.test(String(error))
  );
}
