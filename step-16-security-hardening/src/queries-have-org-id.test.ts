import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  INSERT_ORDER_ITEM_SQL,
  INSERT_ORDER_SQL,
  LIST_CUSTOMERS_SQL,
  LIST_ORDERS_SQL,
  LIST_PRODUCTS_SQL,
  SELECT_CUSTOMER_SQL,
  SELECT_ORDER_BY_DRAFT_SQL,
  SELECT_ORDER_BY_IMPORT_ROW_SQL,
  SELECT_ORDER_HEADER_SQL,
  SELECT_ORDER_LINES_SQL,
  SELECT_PRODUCT_SQL,
  SUMMARY_BY_CUSTOMER_SQL,
  SUMMARY_BY_MONTH_SQL,
  SUMMARY_BY_PRODUCT_SQL,
} from "./orders.js";
import { SELECT_PLAYBOOK_SQL, UPSERT_PLAYBOOK_SQL } from "./playbook.js";
import {
  INSERT_IMPORT_SQL,
  LIST_IMPORT_FAILURES_SQL,
  SELECT_CUSTOMER_BY_EMAIL_SQL,
  SELECT_IMPORT_SQL,
  SELECT_LATEST_IMPORT_SQL,
  SELECT_PRODUCT_BY_NAME_SQL,
} from "./imports.js";
import {
  AWAIT_REPORT_APPROVAL_SQL,
  FAIL_REPORT_SQL,
  CANCEL_REPORT_SQL,
  INSERT_REPORT_PAGE_SQL,
  INSERT_REPORT_SQL,
  LIST_ORDERS_PAGE_SQL,
  PUBLISH_REPORT_SQL,
  REFUSE_REPORT_SQL,
  SAVE_REPORT_SUMMARY_SQL,
  SELECT_MAX_PAGE_SQL,
  SELECT_REPORT_SQL,
  UPDATE_REPORT_PAGES_SQL,
  UPDATE_REPORT_STEP_SQL,
} from "./reports.js";
import { SEARCH_POLICY_SQL, SEARCH_PRODUCTS_SQL } from "./retrieval.js";
import { BusinessQuestionSchema, flatSql, normalizedSql } from "./sales-questions.js";
import {
  INSERT_OUTBOX_SQL,
  LIST_RECENT_EVENTS_SQL,
  LIST_UNPUBLISHED_SQL,
  MARK_OUTBOX_PUBLISHED_SQL,
  MONTH_REVENUE_SQL,
  POLL_EVENTS_SQL,
  SELECT_OUTBOX_SQL,
} from "./events.js";
import { INSERT_AUDIT_SQL } from "./audit.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const TOOL_SQL = [
  LIST_ORDERS_SQL,
  LIST_CUSTOMERS_SQL,
  LIST_PRODUCTS_SQL,
  SUMMARY_BY_MONTH_SQL,
  SUMMARY_BY_PRODUCT_SQL,
  SUMMARY_BY_CUSTOMER_SQL,
  SELECT_CUSTOMER_SQL,
  SELECT_PRODUCT_SQL,
  INSERT_ORDER_SQL,
  INSERT_ORDER_ITEM_SQL,
  SELECT_ORDER_BY_DRAFT_SQL,
  SELECT_ORDER_BY_IMPORT_ROW_SQL,
  SELECT_ORDER_HEADER_SQL,
  SELECT_ORDER_LINES_SQL,
  INSERT_IMPORT_SQL,
  SELECT_IMPORT_SQL,
  SELECT_LATEST_IMPORT_SQL,
  LIST_IMPORT_FAILURES_SQL,
  SELECT_CUSTOMER_BY_EMAIL_SQL,
  SELECT_PRODUCT_BY_NAME_SQL,
  INSERT_REPORT_SQL,
  SELECT_REPORT_SQL,
  UPDATE_REPORT_STEP_SQL,
  SELECT_MAX_PAGE_SQL,
  LIST_ORDERS_PAGE_SQL,
  INSERT_REPORT_PAGE_SQL,
  UPDATE_REPORT_PAGES_SQL,
  SAVE_REPORT_SUMMARY_SQL,
  AWAIT_REPORT_APPROVAL_SQL,
  PUBLISH_REPORT_SQL,
  REFUSE_REPORT_SQL,
  FAIL_REPORT_SQL,
  CANCEL_REPORT_SQL,
  SEARCH_POLICY_SQL,
  SEARCH_PRODUCTS_SQL,
  SELECT_PLAYBOOK_SQL,
  UPSERT_PLAYBOOK_SQL,
  INSERT_OUTBOX_SQL,
  SELECT_OUTBOX_SQL,
  MARK_OUTBOX_PUBLISHED_SQL,
  LIST_UNPUBLISHED_SQL,
  LIST_RECENT_EVENTS_SQL,
  POLL_EVENTS_SQL,
  MONTH_REVENUE_SQL,
  INSERT_AUDIT_SQL,
];

describe("every business query names org_id (the check the data matrix cannot replace)", () => {
  it("keeps org_id in list, summary, get and insert SQL", () => {
    for (const sql of TOOL_SQL) {
      expect(sql).toMatch(/org_id/);
    }
  });

  it("binds org_id as $1 on list_orders and summaries", () => {
    expect(LIST_ORDERS_SQL).toMatch(/o\.org_id = \$1/);
    expect(SUMMARY_BY_MONTH_SQL).toMatch(/o\.org_id = \$1/);
    expect(SUMMARY_BY_PRODUCT_SQL).toMatch(/i\.org_id = \$1/);
    expect(SUMMARY_BY_CUSTOMER_SQL).toMatch(/o\.org_id = \$1/);
    expect(SELECT_CUSTOMER_SQL).toMatch(/org_id = \$1/);
    expect(SELECT_PRODUCT_SQL).toMatch(/org_id = \$1/);
    expect(LIST_CUSTOMERS_SQL).toMatch(/org_id = \$1/);
    expect(LIST_PRODUCTS_SQL).toMatch(/org_id = \$1/);
  });

  it("keeps org_id on every named business question", () => {
    for (const question of BusinessQuestionSchema.options) {
      expect(normalizedSql(question)).toMatch(/org_id = \$1/);
      expect(flatSql(question)).toMatch(/org_id = \$1/);
    }
  });
});

describe("tools only query Neon inside forTenant", () => {
  const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
  const dbSrc = readFileSync(join(root, "src", "db.ts"), "utf8");

  it("opens pg only through the tenant router + Hyperdrive in db.ts", () => {
    expect(dbSrc).toMatch(/hyperdriveFor\(env, tenant\)/);
    expect(dbSrc).toMatch(/SELECT set_config\('app\.tenant_id', \$1, true\)/);
  });

  it("never constructs a Client in the tool file", () => {
    expect(indexSrc).not.toMatch(/new Client/);
    expect(indexSrc).not.toMatch(/withHyperdriveClient/);
    expect(indexSrc).toMatch(/forTenant\(/);
  });
});

describe("Hyperdrive config does not store the password", () => {
  const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");

  it("binds HYPERDRIVE and HYPERDRIVE_ENTERPRISE by id only", () => {
    expect(wrangler).toMatch(/"binding": "HYPERDRIVE"/);
    expect(wrangler).toMatch(/"binding": "HYPERDRIVE_ENTERPRISE"/);
    expect(wrangler).not.toMatch(/localConnectionString/);
    expect(wrangler).not.toMatch(/DATABASE_URL/);
  });
});
