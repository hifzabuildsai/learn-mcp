import type { Client } from "pg";

import {
  INSERT_ORDER_ITEM_SQL,
  INSERT_ORDER_SQL,
  SELECT_CUSTOMER_SQL,
  SELECT_ORDER_BY_DRAFT_SQL,
  SELECT_ORDER_BY_IMPORT_ROW_SQL,
  SELECT_ORDER_HEADER_SQL,
  SELECT_ORDER_LINES_SQL,
  SELECT_PRODUCT_SQL,
} from "./orders.js";

export type PlaceOrderLineInput = { product_id: string; quantity: number };

export type PlacedOrder = {
  order_id: string;
  order_ref: string;
  ordered_at: string;
  customer_id: string;
  customer_name: string;
  lines: { product_id: string; quantity: number; unit_price: number }[];
  total: number;
  reused: boolean;
};

export type PlaceOrderError = { error: string };

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "23505"
  );
}

async function loadPlacedOrder(
  client: Client,
  orgId: string,
  orderId: string,
): Promise<PlacedOrder | PlaceOrderError> {
  const header = await client.query(SELECT_ORDER_HEADER_SQL, [orgId, orderId]);
  if (header.rowCount === 0) return { error: "Not found." };
  const items = await client.query(SELECT_ORDER_LINES_SQL, [orgId, orderId]);
  const lines = items.rows.map((row) => ({
    product_id: String(row.product_id),
    quantity: asNumber(row.quantity),
    unit_price: asNumber(row.unit_price),
  }));
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0);
  const row = header.rows[0];
  return {
    order_id: String(row?.order_id),
    order_ref: String(row?.order_ref),
    ordered_at: String(row?.ordered_at),
    customer_id: String(row?.customer_id),
    customer_name: String(row?.customer_name),
    lines,
    total,
    reused: true,
  };
}

/**
 * Insert an order (and lines) for this company. When `draftId` is set, a retry
 * that hits the unique (org_id, draft_id) index returns the existing order
 * instead of creating a second one.
 */
export async function placeOrder(
  client: Client,
  orgId: string,
  input: {
    customer_id: string;
    ordered_at: string;
    items: PlaceOrderLineInput[];
    draftId?: string;
    importId?: string;
    importRow?: number;
  },
): Promise<PlacedOrder | PlaceOrderError> {
  const productIds = input.items.map((item) => item.product_id);
  if (new Set(productIds).size !== productIds.length) {
    return { error: "Each product_id may appear only once per order. Combine quantities instead." };
  }

  if (input.draftId) {
    const existing = await client.query(SELECT_ORDER_BY_DRAFT_SQL, [orgId, input.draftId]);
    if ((existing.rowCount ?? 0) > 0) {
      return loadPlacedOrder(client, orgId, String(existing.rows[0]?.order_id));
    }
  }
  if (input.importId != null && input.importRow != null) {
    const existing = await client.query(SELECT_ORDER_BY_IMPORT_ROW_SQL, [
      orgId,
      input.importId,
      input.importRow,
    ]);
    if ((existing.rowCount ?? 0) > 0) {
      return loadPlacedOrder(client, orgId, String(existing.rows[0]?.order_id));
    }
  }

  const customer = await client.query(SELECT_CUSTOMER_SQL, [orgId, input.customer_id]);
  if (customer.rowCount === 0) return { error: "Not found." };

  const lines: PlacedOrder["lines"] = [];
  for (const item of input.items) {
    const product = await client.query(SELECT_PRODUCT_SQL, [orgId, item.product_id]);
    if (product.rowCount === 0) return { error: "Not found." };
    lines.push({
      product_id: item.product_id,
      quantity: item.quantity,
      unit_price: asNumber(product.rows[0]?.list_price),
    });
  }

  const orderId = crypto.randomUUID();
  const orderRef = `ORD-${input.ordered_at.slice(0, 4)}-${orderId.slice(0, 8)}`;

  try {
    await client.query(INSERT_ORDER_SQL, [
      orgId,
      orderId,
      orderRef,
      input.customer_id,
      input.ordered_at,
      input.draftId ?? null,
      input.importId ?? null,
      input.importRow ?? null,
    ]);
  } catch (error) {
    if (input.draftId && isUniqueViolation(error)) {
      const existing = await client.query(SELECT_ORDER_BY_DRAFT_SQL, [orgId, input.draftId]);
      if ((existing.rowCount ?? 0) > 0) {
        return loadPlacedOrder(client, orgId, String(existing.rows[0]?.order_id));
      }
    }
    if (input.importId != null && input.importRow != null && isUniqueViolation(error)) {
      const existing = await client.query(SELECT_ORDER_BY_IMPORT_ROW_SQL, [
        orgId,
        input.importId,
        input.importRow,
      ]);
      if ((existing.rowCount ?? 0) > 0) {
        return loadPlacedOrder(client, orgId, String(existing.rows[0]?.order_id));
      }
    }
    throw error;
  }

  for (const line of lines) {
    await client.query(INSERT_ORDER_ITEM_SQL, [
      orgId,
      orderId,
      line.product_id,
      line.quantity,
      line.unit_price,
    ]);
  }

  const total = lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0);
  return {
    order_id: orderId,
    order_ref: orderRef,
    ordered_at: input.ordered_at,
    customer_id: input.customer_id,
    customer_name: String(customer.rows[0]?.name),
    lines,
    total,
    reused: false,
  };
}
