import { describe, expect, it } from "vitest";

import { decodeCursor, encodeCursor } from "./orders.js";

describe("list_orders cursor", () => {
  it("round-trips an ordered_at + order_id pair", () => {
    const orderId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const cursor = encodeCursor("2025-03-14", orderId);
    expect(decodeCursor(cursor)).toEqual({ orderedAt: "2025-03-14", orderId });
  });

  it("rejects a tampered or truncated cursor", () => {
    expect(decodeCursor("not-a-cursor")).toBeNull();
    expect(decodeCursor(encodeCursor("14-03-2025", "nope"))).toBeNull();
  });
});
