import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "./demo-org.js";
import { normalizedSql } from "./sales-questions.js";

function databaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const path = join(dirname(fileURLToPath(import.meta.url)), "..", ".dev.vars");
  if (!existsSync(path)) return undefined;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (line.startsWith("DATABASE_URL=")) return line.slice("DATABASE_URL=".length).trim();
  }
  return undefined;
}

const url = databaseUrl();
const describeDb = url ? describe : describe.skip;

describeDb("sales queries against Neon (skipped without DATABASE_URL)", () => {
  const { Client } = pg;
  let client: InstanceType<typeof Client>;

  beforeAll(async () => {
    client = new Client({ connectionString: url });
    client.on("error", (error) => console.error(error));
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it("keeps Ayesha in one city in 3NF while the spreadsheet has two", async () => {
    const cities = await client.query(
      "SELECT city FROM sales.customers WHERE org_id = $1 AND email = $2",
      [DEMO_ORG_ID, "ayesha@example.com"],
    );
    expect(cities.rows).toHaveLength(1);
    expect(cities.rows[0]?.city).toBe("Karachi");

    const flat = await client.query(
      "SELECT DISTINCT customer_city FROM staging.flat_sales WHERE org_id = $1 AND customer_email = $2",
      [DEMO_ORG_ID, "ayesha@example.com"],
    );
    expect(flat.rows.map((row) => row.customer_city).sort()).toEqual(["Karachi", "Lahore"]);
  });

  it("scopes monthly_revenue to the bound company", async () => {
    const own = await client.query(normalizedSql("monthly_revenue"), [DEMO_ORG_ID]);
    const other = await client.query(normalizedSql("monthly_revenue"), [
      "99999999-9999-4999-8999-999999999999",
    ]);
    expect(own.rows.length).toBeGreaterThan(0);
    expect(other.rows).toHaveLength(0);
  });

  it("keeps the sale price of 11900 on the scanner line while list_price stays 12500", async () => {
    const catalog = await client.query(
      "SELECT list_price FROM sales.products WHERE org_id = $1 AND name = $2",
      [DEMO_ORG_ID, "Barcode scanner"],
    );
    expect(Number(catalog.rows[0]?.list_price)).toBe(12500);
    const sale = await client.query(
      `SELECT i.unit_price
       FROM sales.order_items i
       JOIN sales.orders o ON o.org_id = i.org_id AND o.order_id = i.order_id
       JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
       WHERE i.org_id = $1 AND o.order_ref = $2 AND p.name = $3`,
      [DEMO_ORG_ID, "ORD-2025-012", "Barcode scanner"],
    );
    expect(Number(sale.rows[0]?.unit_price)).toBe(11900);
  });
});
