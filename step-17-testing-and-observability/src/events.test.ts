import { describe, expect, it } from "vitest";

import {
  EVENT_ORDER_CREATED,
  EVENT_SALES_THRESHOLD,
  eventCursor,
  eventCustomerName,
  isEventName,
  isEventQueueMessage,
  monthFromDate,
  occurrenceFromOutbox,
  orderCreatedEventId,
  parseEventCursor,
  thresholdEventId,
  type OutboxRow,
} from "./events.js";

describe("event ids are unique and stable", () => {
  it("uses the same order.created id for the same company and order", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const orderId = "22222222-2222-4222-8222-222222222222";
    expect(orderCreatedEventId(orgId, orderId)).toBe(`order:${orgId}:${orderId}`);
    expect(orderCreatedEventId(orgId, orderId)).toBe(orderCreatedEventId(orgId, orderId));
    expect(orderCreatedEventId(orgId, orderId)).not.toBe(
      orderCreatedEventId("33333333-3333-4333-8333-333333333333", orderId),
    );
  });

  it("uses one sales.threshold_reached id per company, month and threshold", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    expect(thresholdEventId(orgId, "2026-12", 50_000)).toBe(`threshold:${orgId}:2026-12:50000`);
    expect(thresholdEventId(orgId, "2026-12", 50_000)).toBe(thresholdEventId(orgId, "2026-12", 50_000));
    expect(thresholdEventId(orgId, "2026-12", 50_000)).not.toBe(
      thresholdEventId(orgId, "2026-12", 60_000),
    );
  });
});

describe("event payloads stay small and treat names as data", () => {
  it("caps customer names and never leaves them empty", () => {
    expect(eventCustomerName("  Ayesha Khan  ")).toBe("Ayesha Khan");
    expect(eventCustomerName("")).toBe("Customer");
    expect(eventCustomerName("x".repeat(200)).length).toBe(80);
  });

  it("maps an outbox row to an occurrence with a cursor", () => {
    const created = "2026-12-11T10:00:00.000Z";
    const row: OutboxRow = {
      org_id: "11111111-1111-4111-8111-111111111111",
      event_id: "order:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222",
      name: EVENT_ORDER_CREATED,
      payload: { orderId: "22222222-2222-4222-8222-222222222222", total: 12.5, customerName: "Ayesha" },
      envelope: { orgId: "11111111-1111-4111-8111-111111111111", userId: "u1", requestId: "r1" },
      created_at: created,
      published_at: null,
    };
    const occurrence = occurrenceFromOutbox(row);
    expect(occurrence.eventId).toBe(row.event_id);
    expect(occurrence.name).toBe(EVENT_ORDER_CREATED);
    expect(occurrence.cursor).toBe(eventCursor(created, row.event_id));
    expect(occurrence.data).toEqual(row.payload);
  });

  it("parses the poll cursor and names the two events", () => {
    expect(parseEventCursor(null)).toBeNull();
    expect(parseEventCursor("not-a-cursor")).toBeNull();
    expect(parseEventCursor("2026-12-11T10:00:00.000Z|abc")).toEqual({
      createdAt: "2026-12-11T10:00:00.000Z",
      eventId: "abc",
    });
    expect(isEventName(EVENT_ORDER_CREATED)).toBe(true);
    expect(isEventName(EVENT_SALES_THRESHOLD)).toBe(true);
    expect(isEventName("tools/list")).toBe(false);
    expect(monthFromDate("2026-12-11")).toBe("2026-12");
  });

  it("accepts only queue messages that carry the tenant envelope", () => {
    expect(
      isEventQueueMessage({
        eventId: "order:org:1",
        envelope: { orgId: "org", userId: "u", requestId: "r" },
      }),
    ).toBe(true);
    expect(isEventQueueMessage({ eventId: "x" })).toBe(false);
    expect(isEventQueueMessage({ importId: "x", rows: [] })).toBe(false);
  });
});
