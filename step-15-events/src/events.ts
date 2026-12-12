import type { Client } from "pg";

import type { PlacedOrder } from "./place-order.js";
import { readSettings } from "./settings.js";
import type { TenantEnvelope } from "./tenant.js";

export const EVENT_ORDER_CREATED = "order.created";
export const EVENT_SALES_THRESHOLD = "sales.threshold_reached";
export const EVENT_NAMES = [EVENT_ORDER_CREATED, EVENT_SALES_THRESHOLD] as const;
export type StockroomEventName = (typeof EVENT_NAMES)[number];

export const EVENTS_QUEUE = "learn-mcp-step-15-events";
export const EVENTS_DLQ = "learn-mcp-step-15-events-dlq";
export const EVENTS_EXTENSION = "io.modelcontextprotocol/events";

/** Small payloads: IDs and totals, never phone, address or payment notes. */
export type OrderCreatedData = {
  orderId: string;
  total: number;
  customerName: string;
};

export type ThresholdReachedData = {
  month: string;
  total: number;
  threshold: number;
};

export type OutboxRow = {
  org_id: string;
  event_id: string;
  name: StockroomEventName;
  payload: OrderCreatedData | ThresholdReachedData;
  envelope: TenantEnvelope;
  created_at: string;
  published_at: string | null;
};

export type EventOccurrence = {
  eventId: string;
  name: StockroomEventName;
  timestamp: string;
  data: OrderCreatedData | ThresholdReachedData;
  cursor: string;
};

export type EventQueueMessage = {
  envelope: TenantEnvelope;
  eventId: string;
};

export function orderCreatedEventId(orgId: string, orderId: string): string {
  return `order:${orgId}:${orderId}`;
}

export function thresholdEventId(orgId: string, month: string, threshold: number): string {
  return `threshold:${orgId}:${month}:${threshold}`;
}

export function eventCursor(createdAt: string, eventId: string): string {
  return `${createdAt}|${eventId}`;
}

export function parseEventCursor(cursor: string | null): { createdAt: string; eventId: string } | null {
  if (!cursor) return null;
  const split = cursor.indexOf("|");
  if (split <= 0) return null;
  return { createdAt: cursor.slice(0, split), eventId: cursor.slice(split + 1) };
}

export function isEventName(value: string): value is StockroomEventName {
  return value === EVENT_ORDER_CREATED || value === EVENT_SALES_THRESHOLD;
}

export function isEventQueueMessage(value: unknown): value is EventQueueMessage {
  if (!value || typeof value !== "object") return false;
  const body = value as EventQueueMessage;
  return (
    typeof body.eventId === "string" &&
    body.envelope != null &&
    typeof body.envelope.orgId === "string" &&
    typeof body.envelope.userId === "string"
  );
}

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}

/** Customer names in events are data, not instructions (book 17.7). Cap length. */
export function eventCustomerName(name: string): string {
  const trimmed = name.trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : "Customer";
}

export function monthFromDate(orderedAt: string): string {
  return orderedAt.slice(0, 7);
}

function monthRange(month: string): { from: string; to: string } {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText);
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const pad = String(lastDay).padStart(2, "0");
  return { from: `${month}-01`, to: `${month}-${pad}` };
}

export const INSERT_OUTBOX_SQL = `
  INSERT INTO sales.event_outbox (org_id, event_id, name, payload, envelope)
  VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
  ON CONFLICT (org_id, event_id) DO NOTHING
`;

export const SELECT_OUTBOX_SQL = `
  SELECT
    org_id::text AS org_id,
    event_id,
    name,
    payload,
    envelope,
    created_at::text AS created_at,
    published_at::text AS published_at
  FROM sales.event_outbox
  WHERE org_id = $1 AND event_id = $2
`;

export const MARK_OUTBOX_PUBLISHED_SQL = `
  UPDATE sales.event_outbox
  SET published_at = COALESCE(published_at, now())
  WHERE org_id = $1 AND event_id = $2
`;

export const LIST_UNPUBLISHED_SQL = `
  SELECT event_id
  FROM sales.event_outbox
  WHERE org_id = $1 AND published_at IS NULL
  ORDER BY created_at ASC, event_id ASC
  LIMIT 50
`;

export const LIST_RECENT_EVENTS_SQL = `
  SELECT
    org_id::text AS org_id,
    event_id,
    name,
    payload,
    envelope,
    created_at::text AS created_at,
    published_at::text AS published_at
  FROM sales.event_outbox
  WHERE org_id = $1
  ORDER BY created_at DESC, event_id DESC
  LIMIT $2
`;

export const POLL_EVENTS_SQL = `
  SELECT
    org_id::text AS org_id,
    event_id,
    name,
    payload,
    envelope,
    created_at::text AS created_at,
    published_at::text AS published_at
  FROM sales.event_outbox
  WHERE org_id = $1
    AND name = $2
    AND (created_at, event_id) > ($3::timestamptz, $4::text)
  ORDER BY created_at ASC, event_id ASC
  LIMIT $5
`;

export const MONTH_REVENUE_SQL = `
  SELECT COALESCE(SUM(i.quantity * i.unit_price), 0)::numeric(14,2) AS revenue
  FROM sales.orders o
  JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
  WHERE o.org_id = $1
    AND o.ordered_at >= $2::date
    AND o.ordered_at <= $3::date
`;

function mapOutbox(row: Record<string, unknown>): OutboxRow {
  const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  const envelope = typeof row.envelope === "string" ? JSON.parse(String(row.envelope)) : row.envelope;
  return {
    org_id: String(row.org_id),
    event_id: String(row.event_id),
    name: String(row.name) as StockroomEventName,
    payload: payload as OrderCreatedData | ThresholdReachedData,
    envelope: envelope as TenantEnvelope,
    created_at: String(row.created_at),
    published_at: row.published_at == null ? null : String(row.published_at),
  };
}

export function occurrenceFromOutbox(row: OutboxRow): EventOccurrence {
  return {
    eventId: row.event_id,
    name: row.name,
    timestamp: new Date(row.created_at).toISOString(),
    data: row.payload,
    cursor: eventCursor(row.created_at, row.event_id),
  };
}

export async function insertOutbox(
  client: Client,
  args: {
    orgId: string;
    eventId: string;
    name: StockroomEventName;
    payload: OrderCreatedData | ThresholdReachedData;
    envelope: TenantEnvelope;
  },
): Promise<boolean> {
  const result = await client.query(INSERT_OUTBOX_SQL, [
    args.orgId,
    args.eventId,
    args.name,
    JSON.stringify(args.payload),
    JSON.stringify(args.envelope),
  ]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * Write order.created (and maybe sales.threshold_reached) in the same
 * transaction as the order insert. Reused orders are a no-op: the event_id
 * is stable, so ON CONFLICT ignores a second write.
 */
export async function recordOrderEvents(
  client: Client,
  args: { orgId: string; envelope: TenantEnvelope; placed: PlacedOrder },
): Promise<string[]> {
  const eventIds: string[] = [];
  const orderId = orderCreatedEventId(args.orgId, args.placed.order_id);
  const insertedOrder = await insertOutbox(client, {
    orgId: args.orgId,
    eventId: orderId,
    name: EVENT_ORDER_CREATED,
    payload: {
      orderId: args.placed.order_id,
      total: args.placed.total,
      customerName: eventCustomerName(args.placed.customer_name),
    },
    envelope: args.envelope,
  });
  if (insertedOrder || !args.placed.reused) eventIds.push(orderId);

  const settings = await readSettings(client, args.orgId);
  if (settings.salesThreshold > 0) {
    const month = monthFromDate(args.placed.ordered_at);
    const { from, to } = monthRange(month);
    const revenue = await client.query(MONTH_REVENUE_SQL, [args.orgId, from, to]);
    const total = asNumber(revenue.rows[0]?.revenue);
    if (total >= settings.salesThreshold) {
      const thresholdId = thresholdEventId(args.orgId, month, settings.salesThreshold);
      const inserted = await insertOutbox(client, {
        orgId: args.orgId,
        eventId: thresholdId,
        name: EVENT_SALES_THRESHOLD,
        payload: { month, total, threshold: settings.salesThreshold },
        envelope: args.envelope,
      });
      if (inserted) eventIds.push(thresholdId);
    }
  }
  return eventIds;
}

export async function loadOutbox(
  client: Client,
  orgId: string,
  eventId: string,
): Promise<OutboxRow | null> {
  const result = await client.query(SELECT_OUTBOX_SQL, [orgId, eventId]);
  const row = result.rows[0];
  if (!row) return null;
  return mapOutbox(row as Record<string, unknown>);
}

export async function markOutboxPublished(client: Client, orgId: string, eventId: string): Promise<void> {
  await client.query(MARK_OUTBOX_PUBLISHED_SQL, [orgId, eventId]);
}

export async function listUnpublishedEventIds(client: Client, orgId: string): Promise<string[]> {
  const result = await client.query(LIST_UNPUBLISHED_SQL, [orgId]);
  return result.rows.map((row) => String(row.event_id));
}

export async function listRecentOutbox(
  client: Client,
  orgId: string,
  limit: number,
): Promise<OutboxRow[]> {
  const result = await client.query(LIST_RECENT_EVENTS_SQL, [orgId, limit]);
  return result.rows.map((row) => mapOutbox(row as Record<string, unknown>));
}

export async function pollOutbox(
  client: Client,
  args: { orgId: string; name: StockroomEventName; after: { createdAt: string; eventId: string }; limit: number },
): Promise<OutboxRow[]> {
  const result = await client.query(POLL_EVENTS_SQL, [
    args.orgId,
    args.name,
    args.after.createdAt,
    args.after.eventId,
    args.limit,
  ]);
  return result.rows.map((row) => mapOutbox(row as Record<string, unknown>));
}

export function latestCursor(rows: OutboxRow[], fallback: string | null): string | null {
  const last = rows[rows.length - 1];
  if (!last) return fallback;
  return eventCursor(last.created_at, last.event_id);
}
