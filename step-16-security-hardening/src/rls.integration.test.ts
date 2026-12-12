import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "./demo-org.js";
import { LIST_ORDERS_SQL, SELECT_CUSTOMER_SQL } from "./orders.js";
import { normalizedSql } from "./sales-questions.js";

const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const MISSING_ID = "00000000-0000-4000-8000-000000000000";

const BUSINESS_TABLES = [
  "sales.categories",
  "sales.customers",
  "sales.products",
  "sales.orders",
  "sales.order_items",
  "sales.company_settings",
  "sales.company_playbook",
  "sales.policy_documents",
  "sales.policy_passages",
  "sales.reports",
  "sales.report_pages",
  "sales.event_outbox",
  "sales.audit_events",
  "staging.flat_sales",
  "staging.sales_1nf",
  "staging.nf2_products",
  "staging.nf2_orders",
  "staging.nf2_order_items",
] as const;

function readDevVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const path = join(dirname(fileURLToPath(import.meta.url)), "..", ".dev.vars");
  if (!existsSync(path)) return undefined;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (line.startsWith(`${name}=`)) return line.slice(name.length + 1).trim();
  }
  return undefined;
}

const ownerUrl = readDevVar("OWNER_DATABASE_URL");
const connectorUrl = readDevVar("CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE");
const describeOwner = ownerUrl ? describe : describe.skip;

async function asTenant<T>(
  client: InstanceType<typeof pg.Client>,
  orgId: string,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

describeOwner("row-level security against Neon (skipped without OWNER_DATABASE_URL)", () => {
  const { Client } = pg;
  let owner: InstanceType<typeof Client>;

  beforeAll(async () => {
    owner = new Client({ connectionString: ownerUrl });
    owner.on("error", (error) => console.error(error));
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
  });

  it("stockroom_connector has rolbypassrls = false", async () => {
    const result = await owner.query<{ rolname: string; rolbypassrls: boolean }>(
      "SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname = 'stockroom_connector'",
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.rolbypassrls).toBe(false);
  });

  it("FORCE ROW LEVEL SECURITY is on every business table", async () => {
    const result = await owner.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE (n.nspname = 'sales' AND c.relname IN ('categories','customers','products','orders','order_items','company_settings','company_playbook','policy_documents','policy_passages','reports','report_pages','event_outbox','audit_events'))
          OR (n.nspname = 'staging' AND c.relname IN ('flat_sales','sales_1nf','nf2_products','nf2_orders','nf2_order_items'))`,
    );
    expect(result.rows.length).toBe(BUSINESS_TABLES.length);
    for (const row of result.rows) {
      expect(row.relrowsecurity, row.relname).toBe(true);
      expect(row.relforcerowsecurity, row.relname).toBe(true);
    }
  });

  it("fails closed: no tenant setting means no rows, even for the table owner", async () => {
    const result = await owner.query("SELECT count(*)::int AS n FROM sales.customers");
    expect(result.rows[0]?.n).toBe(0);
  });

  it("own company still sees its own demo rows", async () => {
    const n = await asTenant(owner, DEMO_ORG_ID, async () => {
      const result = await owner.query("SELECT count(*)::int AS n FROM sales.customers WHERE org_id = $1", [
        DEMO_ORG_ID,
      ]);
      return Number(result.rows[0]?.n);
    });
    expect(n).toBeGreaterThan(0);
  });

  it("data matrix: another company sees zero rows on every business table", async () => {
    await asTenant(owner, OTHER_ORG, async () => {
      for (const table of BUSINESS_TABLES) {
        const result = await owner.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect(result.rows[0]?.n, table).toBe(0);
      }
    });
  });

  it("WITH CHECK refuses an insert that stamps another company's org_id", async () => {
    await expect(
      asTenant(owner, OTHER_ORG, async () => {
        await owner.query(
          "INSERT INTO sales.categories (org_id, category_id, name) VALUES ($1, $2, $3)",
          [DEMO_ORG_ID, crypto.randomUUID(), "should-be-blocked"],
        );
      }),
    ).rejects.toThrow();
  });

  it("returns the same empty result for a missing id and another company's id", async () => {
    const demoCustomer = await asTenant(owner, DEMO_ORG_ID, async () => {
      const result = await owner.query(
        "SELECT customer_id::text AS customer_id FROM sales.customers WHERE org_id = $1 LIMIT 1",
        [DEMO_ORG_ID],
      );
      return String(result.rows[0]?.customer_id);
    });

    const asOther = await asTenant(owner, OTHER_ORG, async () => {
      const otherCompany = await owner.query(SELECT_CUSTOMER_SQL, [OTHER_ORG, demoCustomer]);
      const missing = await owner.query(SELECT_CUSTOMER_SQL, [OTHER_ORG, MISSING_ID]);
      return { otherCompany: otherCompany.rowCount, missing: missing.rowCount };
    });
    expect(asOther.otherCompany).toBe(0);
    expect(asOther.missing).toBe(0);
  });

  it("keeps Ayesha in one city in 3NF while the spreadsheet has two", async () => {
    await asTenant(owner, DEMO_ORG_ID, async () => {
      const cities = await owner.query(
        "SELECT city FROM sales.customers WHERE org_id = $1 AND email = $2",
        [DEMO_ORG_ID, "ayesha@example.com"],
      );
      expect(cities.rows).toHaveLength(1);
      expect(cities.rows[0]?.city).toBe("Karachi");

      const flat = await owner.query(
        "SELECT DISTINCT customer_city FROM staging.flat_sales WHERE org_id = $1 AND customer_email = $2",
        [DEMO_ORG_ID, "ayesha@example.com"],
      );
      expect(flat.rows.map((row) => row.customer_city).sort()).toEqual(["Karachi", "Lahore"]);
    });
  });

  it("scopes monthly_revenue and list_orders to the bound company", async () => {
    await asTenant(owner, DEMO_ORG_ID, async () => {
      const own = await owner.query(normalizedSql("monthly_revenue"), [DEMO_ORG_ID]);
      expect(own.rows.length).toBeGreaterThan(0);
      const orders = await owner.query(LIST_ORDERS_SQL, [
        DEMO_ORG_ID,
        null,
        null,
        null,
        null,
        null,
        null,
        5,
      ]);
      expect(orders.rows.length).toBeGreaterThan(0);
    });
    await asTenant(owner, OTHER_ORG, async () => {
      const other = await owner.query(normalizedSql("monthly_revenue"), [OTHER_ORG]);
      expect(other.rows).toHaveLength(0);
    });
  });

  it("keeps the sale price of 11900 on the scanner line while list_price stays 12500", async () => {
    await asTenant(owner, DEMO_ORG_ID, async () => {
      const catalog = await owner.query(
        "SELECT list_price FROM sales.products WHERE org_id = $1 AND name = $2",
        [DEMO_ORG_ID, "Barcode scanner"],
      );
      expect(Number(catalog.rows[0]?.list_price)).toBe(12500);
      const sale = await owner.query(
        `SELECT i.unit_price
         FROM sales.order_items i
         JOIN sales.orders o ON o.org_id = i.org_id AND o.order_id = o.order_id
         JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
         WHERE i.org_id = $1 AND o.order_ref = $2 AND p.name = $3`,
        [DEMO_ORG_ID, "ORD-2025-012", "Barcode scanner"],
      );
      expect(Number(sale.rows[0]?.unit_price)).toBe(11900);
    });
  });
});

const describeConnector = ownerUrl && connectorUrl ? describe : describe.skip;

describeConnector("connector role through the Hyperdrive local string", () => {
  const { Client } = pg;
  let connector: InstanceType<typeof Client>;

  beforeAll(async () => {
    connector = new Client({ connectionString: connectorUrl });
    connector.on("error", (error) => console.error(error));
    await connector.connect();
  });

  afterAll(async () => {
    await connector.end();
  });

  it("can read demo rows only after set_config", async () => {
    const hidden = await connector.query("SELECT count(*)::int AS n FROM sales.orders");
    expect(hidden.rows[0]?.n).toBe(0);

    const visible = await asTenant(connector, DEMO_ORG_ID, async () => {
      const result = await connector.query("SELECT count(*)::int AS n FROM sales.orders WHERE org_id = $1", [
        DEMO_ORG_ID,
      ]);
      return Number(result.rows[0]?.n);
    });
    expect(visible).toBeGreaterThan(0);
  });

  it("cannot CREATE TABLE (least privilege)", async () => {
    await expect(connector.query("CREATE TABLE sales.should_not_exist (id int)")).rejects.toThrow();
  });
});
