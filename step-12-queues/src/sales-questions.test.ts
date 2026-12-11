import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "./demo-org.js";
import {
  BUSINESS_QUESTION_HELP,
  BusinessQuestionSchema,
  flatSql,
  normalizedSql,
} from "./sales-questions.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("fixed SQL is tenant-scoped and never model-written", () => {
  const questions = BusinessQuestionSchema.options;

  it("covers ten named questions", () => {
    expect(questions).toHaveLength(10);
    expect(Object.keys(BUSINESS_QUESTION_HELP)).toHaveLength(10);
  });

  it("binds org_id as $1 on every normalized and flat query", () => {
    for (const question of questions) {
      const norm = normalizedSql(question);
      const flat = flatSql(question);
      expect(norm).toMatch(/\$1/);
      expect(flat).toMatch(/\$1/);
      expect(norm).toMatch(/org_id = \$1/);
      expect(flat).toMatch(/org_id = \$1/);
      expect(norm).not.toMatch(/\$\{/);
      expect(flat).not.toMatch(/\$\{/);
    }
  });
});

describe("migrations encode 3NF and the company in every key", () => {
  const sql = readdirSync(join(root, "db", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(root, "db", "migrations", name), "utf8"))
    .join("\n");

  it("loads a messy spreadsheet then 1NF, 2NF and 3NF tables", () => {
    expect(sql).toMatch(/staging\.flat_sales/);
    expect(sql).toMatch(/staging\.sales_1nf/);
    expect(sql).toMatch(/staging\.nf2_orders/);
    expect(sql).toMatch(/CREATE TABLE sales\.customers/);
    expect(sql).toMatch(/CREATE TABLE sales\.categories/);
    expect(sql).toMatch(/CREATE TABLE sales\.products/);
    expect(sql).toMatch(/CREATE TABLE sales\.orders/);
    expect(sql).toMatch(/CREATE TABLE sales\.order_items/);
  });

  it("puts org_id in primary and foreign keys", () => {
    expect(sql).toMatch(/PRIMARY KEY \(org_id, customer_id\)/);
    expect(sql).toMatch(/PRIMARY KEY \(org_id, order_id, product_id\)/);
    expect(sql).toMatch(/FOREIGN KEY \(org_id, customer_id\) REFERENCES sales\.customers \(org_id, customer_id\)/);
    expect(sql).toMatch(/FOREIGN KEY \(org_id, product_id\) REFERENCES sales\.products \(org_id, product_id\)/);
  });

  it("keeps unit_price on order_items and refuses bad quantities", () => {
    expect(sql).toMatch(/unit_price numeric\(12, 2\) NOT NULL/);
    expect(sql).toMatch(/CHECK \(quantity > 0\)/);
    expect(sql).toMatch(/CHECK \(list_price > 0\)/);
  });

  it("seeds the demo company only", () => {
    expect(sql).toContain(DEMO_ORG_ID);
  });

  it("includes a 1NF-breaking repeating group in the spreadsheet", () => {
    expect(sql).toMatch(/Thermal receipt roll, Inventory labels/);
  });

  it("stores per-company settings under RLS", () => {
    expect(sql).toMatch(/CREATE TABLE sales\.company_settings/);
    expect(sql).toMatch(/CREATE TABLE sales\.company_playbook/);
  });

  it("enables pgvector and stores 1024-d policy passages under forced RLS", () => {
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS vector/);
    expect(sql).toMatch(/CREATE TABLE sales\.policy_passages/);
    expect(sql).toMatch(/embedding vector\(1024\)/);
  });

  it("creates the connector in SQL with NOBYPASSRLS", () => {
    expect(sql).toMatch(/CREATE ROLE stockroom_connector/);
    expect(sql).toMatch(/NOBYPASSRLS/);
  });

  it("forces RLS with USING and WITH CHECK on the company setting", () => {
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/WITH CHECK \(org_id::text = current_setting\(''?app\.tenant_id''?, true\)\)/);
    expect(sql).not.toMatch(/WITH CHECK\s*\(\s*true\s*\)/i);
  });

  it("revokes TRUNCATE from the connector", () => {
    expect(sql).toMatch(/REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales FROM stockroom_connector/);
  });
});
