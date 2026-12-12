import { describe, expect, it } from "vitest";

import { chunkRows, IMPORT_BATCH_SIZE, MAX_CSV_CHARS, parseOrderCsv } from "./csv.js";

const header = "customer_email,product_name,quantity,ordered_at";

describe("parseOrderCsv", () => {
  it("accepts the required header and numbered data rows", () => {
    const parsed = parseOrderCsv(
      `${header}\nayesha@example.com,Barcode scanner,2,2026-01-15\nbilal@example.com,Inventory labels,10,2026-01-16`,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.rowNumber).toBe(1);
    expect(parsed.rows[1]?.product_name).toBe("Inventory labels");
  });

  it("rejects a wrong header", () => {
    const parsed = parseOrderCsv("company,product,qty\nacme,scanner,1");
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toMatch(/header must be exactly/);
  });

  it("rejects a file over the size limit and mentions uploads", () => {
    const parsed = parseOrderCsv("x".repeat(MAX_CSV_CHARS + 1));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toMatch(/too large/);
    expect(parsed.error).toMatch(/file uploads/);
  });

  it("splits rows into batches of 50", () => {
    const rows = Array.from({ length: 120 }, (_, i) => i);
    const batches = chunkRows(rows, IMPORT_BATCH_SIZE);
    expect(batches).toHaveLength(3);
    expect(batches[0]).toHaveLength(50);
    expect(batches[2]).toHaveLength(20);
  });
});
