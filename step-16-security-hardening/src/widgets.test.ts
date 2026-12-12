import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { ORDER_FORM_URI, ORDERS_TABLE_URI, SALES_CHART_URI, TASK_STATUS_URI } from "./ui.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const widgetFiles = readdirSync(join(root, "widgets"), { recursive: true })
  .map((name) => String(name).replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".tsx") || name.endsWith(".css") || name.endsWith(".ts"));
const widgetSrc = widgetFiles
  .map((name) => readFileSync(join(root, "widgets", name), "utf8"))
  .join("\n");

describe("MCP Apps widgets are registered and linked", () => {
  it("registers self-contained ui:// resources for the four screens", () => {
    expect(ORDERS_TABLE_URI).toBe("ui://widgets/orders-table.html");
    expect(SALES_CHART_URI).toBe("ui://widgets/sales-chart.html");
    expect(ORDER_FORM_URI).toBe("ui://widgets/order-form.html");
    expect(TASK_STATUS_URI).toBe("ui://widgets/task-status.html");
    expect(indexSrc).toMatch(/registerAppResource/);
    expect(indexSrc).toMatch(/RESOURCE_MIME_TYPE/);
    expect(indexSrc).toMatch(/ORDERS_TABLE_HTML/);
    expect(indexSrc).toMatch(/SALES_CHART_HTML/);
    expect(indexSrc).toMatch(/ORDER_FORM_HTML/);
    expect(indexSrc).toMatch(/TASK_STATUS_HTML/);
  });

  it("points list_orders, get_sales_summary and the order form at those resources", () => {
    expect(indexSrc).toMatch(/resourceUri: ORDERS_TABLE_URI/);
    expect(indexSrc).toMatch(/resourceUri: SALES_CHART_URI/);
    expect(indexSrc).toMatch(/resourceUri: ORDER_FORM_URI/);
    expect(indexSrc).toMatch(/resourceUri: TASK_STATUS_URI/);
    expect(indexSrc).toMatch(/show_order_form/);
    expect(indexSrc).toMatch(/generate_sales_report/);
  });

  it("keeps a text summary behind every screen", () => {
    expect(indexSrc).toMatch(/Showing \$\{orders\.length\} order/);
    expect(indexSrc).toMatch(/Summary by \$\{groupBy\}/);
    expect(indexSrc).toMatch(/Order form for this company/);
  });
});

describe("widgets stay portable and tenant-scoped", () => {
  it("uses only the standard ext-apps App, not a client-specific API", () => {
    expect(widgetSrc).toMatch(/@modelcontextprotocol\/ext-apps/);
    expect(widgetSrc).not.toMatch(/window\.openai/);
    expect(widgetSrc).not.toMatch(/claude\.ai/);
  });

  it("renders untrusted fields as React text, never innerHTML", () => {
    expect(widgetSrc).not.toMatch(/innerHTML/);
    expect(widgetSrc).toMatch(/createRoot/);
  });

  it("loads more data and submits orders through the host as the signed-in user", () => {
    expect(widgetSrc).toMatch(/callServerTool/);
    expect(widgetSrc).toMatch(/list_orders/);
    expect(widgetSrc).toMatch(/create_order/);
    expect(widgetSrc).not.toMatch(/\borg_id\b/);
  });

  it("follows the host theme instead of a hard-coded white background", () => {
    const css = readFileSync(join(root, "widgets", "shared", "theme.css"), "utf8");
    expect(css).toMatch(/data-theme="dark"/);
    expect(css).toMatch(/--color-background-primary/);
  });
});
