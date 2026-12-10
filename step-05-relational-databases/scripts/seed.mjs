import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { loadDevVars } from "./load-dev-vars.mjs";

const { Client } = pg;
const DEMO_ORG_ID = "11111111-1111-4111-8111-111111111111";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const url = process.env.DATABASE_URL;
const targetOrg = process.env.SEED_ORG_ID ?? process.argv[2];
if (!url) {
  console.error("DATABASE_URL is missing.");
  process.exit(1);
}
if (!targetOrg) {
  console.error("Pass your company id: npm run seed -- <org_id>");
  console.error("Find it in D1 (organization.id) after you sign in once.");
  process.exit(1);
}

const client = new Client({ connectionString: url });
client.on("error", (error) => console.error("pg client error", error));
await client.connect();

try {
  const existing = await client.query("SELECT 1 FROM sales.customers WHERE org_id = $1 LIMIT 1", [
    targetOrg,
  ]);
  if (existing.rowCount) {
    console.log(`Company ${targetOrg} already has sales rows. Nothing to copy.`);
    process.exit(0);
  }

  await client.query("BEGIN");
  const catMap = new Map();
  const customerMap = new Map();
  const productMap = new Map();
  const orderMap = new Map();

  const categories = await client.query("SELECT * FROM sales.categories WHERE org_id = $1", [
    DEMO_ORG_ID,
  ]);
  for (const row of categories.rows) {
    const id = randomUUID();
    catMap.set(row.category_id, id);
    await client.query("INSERT INTO sales.categories (org_id, category_id, name) VALUES ($1, $2, $3)", [
      targetOrg,
      id,
      row.name,
    ]);
  }

  const customers = await client.query("SELECT * FROM sales.customers WHERE org_id = $1", [DEMO_ORG_ID]);
  for (const row of customers.rows) {
    const id = randomUUID();
    customerMap.set(row.customer_id, id);
    await client.query(
      "INSERT INTO sales.customers (org_id, customer_id, name, email, city) VALUES ($1, $2, $3, $4, $5)",
      [targetOrg, id, row.name, row.email, row.city],
    );
  }

  const products = await client.query("SELECT * FROM sales.products WHERE org_id = $1", [DEMO_ORG_ID]);
  for (const row of products.rows) {
    const id = randomUUID();
    productMap.set(row.product_id, id);
    await client.query(
      "INSERT INTO sales.products (org_id, product_id, category_id, name, list_price) VALUES ($1, $2, $3, $4, $5)",
      [targetOrg, id, catMap.get(row.category_id), row.name, row.list_price],
    );
  }

  const orders = await client.query("SELECT * FROM sales.orders WHERE org_id = $1", [DEMO_ORG_ID]);
  for (const row of orders.rows) {
    const id = randomUUID();
    orderMap.set(row.order_id, id);
    await client.query(
      "INSERT INTO sales.orders (org_id, order_id, order_ref, customer_id, ordered_at) VALUES ($1, $2, $3, $4, $5)",
      [targetOrg, id, row.order_ref, customerMap.get(row.customer_id), row.ordered_at],
    );
  }

  const items = await client.query("SELECT * FROM sales.order_items WHERE org_id = $1", [DEMO_ORG_ID]);
  for (const row of items.rows) {
    await client.query(
      "INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4, $5)",
      [
        targetOrg,
        orderMap.get(row.order_id),
        productMap.get(row.product_id),
        row.quantity,
        row.unit_price,
      ],
    );
  }

  await client.query(
    "INSERT INTO staging.flat_sales SELECT $1, order_ref, order_date, customer_name, customer_email, customer_city, products, category, unit_price, quantity FROM staging.flat_sales WHERE org_id = $2",
    [targetOrg, DEMO_ORG_ID],
  );

  await client.query("COMMIT");
  console.log(`Copied demo sales into company ${targetOrg} (${orders.rowCount} orders).`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
