import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

import { createAuth } from "./auth.js";
import { NOT_FOUND, asNumber, forTenant } from "./db.js";
import { rawOAuthQueryFromRequestUrl } from "./oauth-query.js";
import {
  INSERT_ORDER_ITEM_SQL,
  INSERT_ORDER_SQL,
  LIST_ORDERS_SQL,
  SELECT_CUSTOMER_SQL,
  SELECT_PRODUCT_SQL,
  SUMMARY_BY_CUSTOMER_SQL,
  SUMMARY_BY_MONTH_SQL,
  SUMMARY_BY_PRODUCT_SQL,
  decodeCursor,
  encodeCursor,
} from "./orders.js";
import { consentHtml, signInHtml } from "./pages.js";
import {
  BUSINESS_QUESTION_HELP,
  BusinessQuestionSchema,
  DESCRIBE_KEYS_SQL,
  DESCRIBE_SCHEMA_SQL,
  anomalyNotes,
  flatSql,
  normalizedSql,
  type BusinessQuestion,
} from "./sales-questions.js";
import { isAdmin, requireTenant, resolveTenant, runWithTenant } from "./tenant.js";

const uuidSchema = z.string().uuid();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const listCompanyMembersOutputSchema = z.object({
  members: z.array(
    z.object({
      userId: z.string(),
      email: z.string().nullable(),
      name: z.string().nullable(),
      role: z.string(),
    }),
  ),
});

const schemaColumnSchema = z.object({
  schema: z.string(),
  table: z.string(),
  column: z.string(),
  type: z.string(),
  nullable: z.boolean(),
  primaryKey: z.boolean(),
});

const schemaKeySchema = z.object({
  schema: z.string(),
  table: z.string(),
  type: z.string(),
  name: z.string(),
  column: z.string(),
  references: z.string().nullable(),
});

const describeSchemaOutputSchema = z.object({
  columns: z.array(schemaColumnSchema),
  keys: z.array(schemaKeySchema),
});

const answerOutputSchema = z.object({
  question: BusinessQuestionSchema,
  rows: z.array(z.record(z.string(), z.unknown())),
});

const compareOutputSchema = z.object({
  question: BusinessQuestionSchema,
  flatRows: z.array(z.record(z.string(), z.unknown())),
  normalizedRows: z.array(z.record(z.string(), z.unknown())),
  anomalies: z.array(z.string()),
});

const orderRowSchema = z.object({
  order_id: z.string(),
  order_ref: z.string(),
  ordered_at: z.string(),
  customer_id: z.string(),
  customer: z.string(),
  total: z.number(),
  line_count: z.number().int(),
});

const listOrdersOutputSchema = z.object({
  orders: z.array(orderRowSchema),
  nextCursor: z.string().nullable(),
  returned: z.number().int(),
});

const getSalesSummaryOutputSchema = z.object({
  groupBy: z.enum(["month", "product", "customer"]),
  rows: z.array(z.record(z.string(), z.unknown())),
});

const createOrderLineSchema = z.object({
  product_id: uuidSchema.describe("Product id from describe_schema / list tools, this company only"),
  quantity: z.number().int().min(1).max(10_000),
});

const createOrderOutputSchema = z.object({
  order_id: z.string().uuid(),
  order_ref: z.string(),
  ordered_at: z.string(),
  customer_id: z.string().uuid(),
  lines: z.array(
    z.object({
      product_id: z.string().uuid(),
      quantity: z.number().int(),
      unit_price: z.number(),
    }),
  ),
  total: z.number(),
});

function forbidden(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

function recoverable(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

function jsonRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) && key !== "order_ref") {
        out[key] = asNumber(value);
      } else {
        out[key] = value;
      }
    }
    return out;
  });
}

function questionList(): string {
  return (Object.keys(BUSINESS_QUESTION_HELP) as BusinessQuestion[])
    .map((key) => `${key}: ${BUSINESS_QUESTION_HELP[key]}`)
    .join("; ");
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-06",
    version: "0.0.1",
  });

  server.registerTool(
    "describe_schema",
    {
      title: "Describe sales schema",
      description:
        "Explain Stockroom's sales database: tables, columns and keys in the normalized sales schema and the leftover staging.flat_sales spreadsheet. Use this when the user asks how the data is designed. Read-only. Does not take a company id.",
      inputSchema: z.object({}),
      outputSchema: describeSchemaOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      return forTenant(async (client) => {
        const columnsRes = await client.query(DESCRIBE_SCHEMA_SQL);
        const keysRes = await client.query(DESCRIBE_KEYS_SQL);
        const columns = columnsRes.rows.map((row) => ({
          schema: String(row.table_schema),
          table: String(row.table_name),
          column: String(row.column_name),
          type: String(row.data_type),
          nullable: row.is_nullable === "YES",
          primaryKey: Boolean(row.is_primary_key),
        }));
        const keys = keysRes.rows.map((row) => ({
          schema: String(row.table_schema),
          table: String(row.table_name),
          type: String(row.constraint_type),
          name: String(row.constraint_name),
          column: String(row.column_name),
          references:
            row.references_table != null
              ? `${row.references_schema}.${row.references_table}.${row.references_column}`
              : null,
        }));
        return {
          content: [
            {
              type: "text" as const,
              text: `Normalized sales tables: customers, categories, products, orders, order_items (each keyed with org_id, RLS forced). ${columns.length} columns, ${keys.length} key parts.`,
            },
          ],
          structuredContent: { columns, keys },
        };
      });
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a named sales question",
      description: `Answer one named Stockroom sales question with a fixed SQL query scoped to the signed-in user's company. Never send SQL. Questions: ${questionList()}.`,
      inputSchema: z.object({
        question: BusinessQuestionSchema.describe("Named question; the server picks the SQL"),
      }),
      outputSchema: answerOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const tenant = requireTenant();
      return forTenant(async (client) => {
        const result = await client.query(normalizedSql(question), [tenant.orgId]);
        const rows = jsonRows(result.rows as Record<string, unknown>[]);
        return {
          content: [
            {
              type: "text" as const,
              text:
                rows.length === 0
                  ? `No sales rows for this company yet. After sign-in, run npm run seed -- ${tenant.orgId}`
                  : `Question ${question}: ${rows.length} row(s).`,
            },
          ],
          structuredContent: { question, rows },
        };
      });
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare spreadsheet vs 3NF",
      description:
        "Run the same named question against staging.flat_sales and the normalized sales tables, then explain the anomalies. Read-only. Company comes from the token.",
      inputSchema: z.object({
        question: BusinessQuestionSchema.describe("Named question to run on both designs"),
      }),
      outputSchema: compareOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const tenant = requireTenant();
      return forTenant(async (client) => {
        const [flatRes, normRes] = await Promise.all([
          client.query(flatSql(question), [tenant.orgId]),
          client.query(normalizedSql(question), [tenant.orgId]),
        ]);
        const flatRows = jsonRows(flatRes.rows as Record<string, unknown>[]);
        const normalizedRows = jsonRows(normRes.rows as Record<string, unknown>[]);
        const anomalies = anomalyNotes(question);
        return {
          content: [
            {
              type: "text" as const,
              text: [
                `Flat spreadsheet: ${flatRows.length} row(s). Normalized 3NF: ${normalizedRows.length} row(s).`,
                ...anomalies,
              ].join(" "),
            },
          ],
          structuredContent: { question, flatRows, normalizedRows, anomalies },
        };
      });
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "Page through this company's orders (newest first). Optional filters: date range, customer_id, product_id. Pass nextCursor from the previous page to continue. Returns a short page, not the whole table. Company comes from the token, never as an argument.",
      inputSchema: z.object({
        from: dateSchema.optional().describe("Inclusive start date YYYY-MM-DD"),
        to: dateSchema.optional().describe("Inclusive end date YYYY-MM-DD"),
        customer_id: uuidSchema.optional().describe("Filter to one customer in this company"),
        product_id: uuidSchema.optional().describe("Filter to orders that include this product"),
        cursor: z.string().min(8).max(200).optional().describe("Opaque nextCursor from the previous page"),
        limit: z.number().int().min(1).max(50).default(20).describe("Page size"),
      }),
      outputSchema: listOrdersOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ from, to, customer_id, product_id, cursor, limit }) => {
      const tenant = requireTenant();
      let cursorDate: string | null = null;
      let cursorId: string | null = null;
      if (cursor) {
        const decoded = decodeCursor(cursor);
        if (!decoded) return recoverable("Invalid cursor. Call list_orders without a cursor to start again.");
        cursorDate = decoded.orderedAt;
        cursorId = decoded.orderId;
      }
      return forTenant(async (client) => {
        const result = await client.query(LIST_ORDERS_SQL, [
          tenant.orgId,
          from ?? null,
          to ?? null,
          customer_id ?? null,
          product_id ?? null,
          cursorDate,
          cursorId,
          limit + 1,
        ]);
        const raw = jsonRows(result.rows as Record<string, unknown>[]);
        const hasMore = raw.length > limit;
        const page = hasMore ? raw.slice(0, limit) : raw;
        const last = page[page.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeCursor(String(last.ordered_at), String(last.order_id))
            : null;
        const orders = page.map((row) => ({
          order_id: String(row.order_id),
          order_ref: String(row.order_ref),
          ordered_at: String(row.ordered_at),
          customer_id: String(row.customer_id),
          customer: String(row.customer),
          total: asNumber(row.total),
          line_count: asNumber(row.line_count),
        }));
        return {
          content: [
            {
              type: "text" as const,
              text:
                orders.length === 0
                  ? "No orders match those filters for this company."
                  : `Showing ${orders.length} order(s)${nextCursor ? "; pass nextCursor for the next page" : ""}.`,
            },
          ],
          structuredContent: { orders, nextCursor, returned: orders.length },
        };
      });
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Sales summary",
      description:
        "Totals for this company grouped by month, product or customer. Optional from/to dates. Use this instead of dumping every order. Company comes from the token.",
      inputSchema: z.object({
        groupBy: z.enum(["month", "product", "customer"]).describe("How to group the totals"),
        from: dateSchema.optional().describe("Inclusive start date YYYY-MM-DD"),
        to: dateSchema.optional().describe("Inclusive end date YYYY-MM-DD"),
      }),
      outputSchema: getSalesSummaryOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ groupBy, from, to }) => {
      const tenant = requireTenant();
      const sql =
        groupBy === "month"
          ? SUMMARY_BY_MONTH_SQL
          : groupBy === "product"
            ? SUMMARY_BY_PRODUCT_SQL
            : SUMMARY_BY_CUSTOMER_SQL;
      return forTenant(async (client) => {
        const result = await client.query(sql, [tenant.orgId, from ?? null, to ?? null]);
        const rows = jsonRows(result.rows as Record<string, unknown>[]);
        return {
          content: [
            {
              type: "text" as const,
              text:
                rows.length === 0
                  ? "No sales in that range for this company."
                  : `Summary by ${groupBy}: ${rows.length} row(s).`,
            },
          ],
          structuredContent: { groupBy, rows },
        };
      });
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create order",
      description:
        "Record a new order for this company: one customer and one or more lines. Inserts the header and lines in one transaction and copies each product's current list_price into unit_price. Does not take a company id. Same Not found error if the customer or product is missing or belongs to another company.",
      inputSchema: z.object({
        customer_id: uuidSchema.describe("Customer in this company"),
        ordered_at: dateSchema.optional().describe("Order date YYYY-MM-DD; defaults to today UTC"),
        items: z
          .array(createOrderLineSchema)
          .min(1)
          .max(50)
          .describe("Order lines; product_id must belong to this company"),
      }),
      outputSchema: createOrderOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ customer_id, ordered_at, items }) => {
      const tenant = requireTenant();
      const orderedAt = ordered_at ?? todayUtc();
      const productIds = items.map((item) => item.product_id);
      if (new Set(productIds).size !== productIds.length) {
        return recoverable("Each product_id may appear only once per order. Combine quantities instead.");
      }

      return forTenant(async (client) => {
        const customer = await client.query(SELECT_CUSTOMER_SQL, [tenant.orgId, customer_id]);
        if (customer.rowCount === 0) return recoverable(NOT_FOUND);

        const lines: { product_id: string; quantity: number; unit_price: number }[] = [];
        for (const item of items) {
          const product = await client.query(SELECT_PRODUCT_SQL, [tenant.orgId, item.product_id]);
          if (product.rowCount === 0) return recoverable(NOT_FOUND);
          lines.push({
            product_id: item.product_id,
            quantity: item.quantity,
            unit_price: asNumber(product.rows[0]?.list_price),
          });
        }

        const orderId = crypto.randomUUID();
        const orderRef = `ORD-${orderedAt.slice(0, 4)}-${orderId.slice(0, 8)}`;
        await client.query(INSERT_ORDER_SQL, [
          tenant.orgId,
          orderId,
          orderRef,
          customer_id,
          orderedAt,
        ]);
        for (const line of lines) {
          await client.query(INSERT_ORDER_ITEM_SQL, [
            tenant.orgId,
            orderId,
            line.product_id,
            line.quantity,
            line.unit_price,
          ]);
        }

        const total = lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0);
        return {
          content: [
            {
              type: "text" as const,
              text: `Created ${orderRef} for ${String(customer.rows[0]?.name)} (${lines.length} line(s), total ${total}).`,
            },
          ],
          structuredContent: {
            order_id: orderId,
            order_ref: orderRef,
            ordered_at: orderedAt,
            customer_id,
            lines,
            total,
          },
        };
      });
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List people in the signed-in user's company (email, name, role). Admin or owner only. Members receive a 403-style error. Does not take a company id.",
      inputSchema: z.object({}),
      outputSchema: listCompanyMembersOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      const tenant = requireTenant();
      if (!isAdmin(tenant)) {
        return forbidden(
          "Forbidden (403): list_company_members is for company admins. Ask an admin, or use list_orders for your company's sales.",
        );
      }

      const result = await env.AUTH.prepare(
        `SELECT m.userId as userId, m.role as role, u.email as email, u.name as name
         FROM member m
         JOIN user u ON u.id = m.userId
         WHERE m.organizationId = ?
         ORDER BY m.role, u.email`,
      )
        .bind(tenant.orgId)
        .all<{ userId: string; role: string; email: string | null; name: string | null }>();

      const members = result.results ?? [];
      return {
        content: [{ type: "text", text: `Company has ${members.length} member(s).` }],
        structuredContent: { members },
      };
    },
  );

  return server;
}

const mcpHandler = createMcpHandler(createServer, { route: "/mcp", legacy: "reject" });

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function jsonError(status: number, message: string, wwwAuthenticate?: string): Response {
  const headers = new Headers({ "content-type": "application/json" });
  if (wwwAuthenticate) headers.set("WWW-Authenticate", wwwAuthenticate);
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

export default {
  async fetch(request: Request, workerEnv: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const auth = createAuth({
      AUTH: workerEnv.AUTH,
      BETTER_AUTH_SECRET: workerEnv.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: workerEnv.BETTER_AUTH_URL,
    });
    const resource = new URL("/mcp", workerEnv.BETTER_AUTH_URL.replace(/\/$/, "")).href;

    if (url.pathname.startsWith("/.well-known/") || url.pathname.startsWith("/api/auth")) {
      return auth.handler(request);
    }

    if (url.pathname === "/sign-in") {
      return html(signInHtml(rawOAuthQueryFromRequestUrl(request.url)));
    }

    if (url.pathname === "/consent") {
      const oauthQuery = rawOAuthQueryFromRequestUrl(request.url);
      const query = new URLSearchParams(oauthQuery);
      return html(
        consentHtml(query.get("client_id") ?? "", query.get("scope") ?? "", oauthQuery),
      );
    }

    if (url.pathname === "/mcp") {
      const protectedHandler = requireMcpAuth(
        auth,
        async (mcpRequest, claims) => {
          const tenantOrError = await resolveTenant(workerEnv.AUTH, {
            sub: claims.sub,
            org_id: (claims as { org_id?: unknown }).org_id,
          });
          if ("error" in tenantOrError) {
            return jsonError(tenantOrError.status, tenantOrError.error);
          }
          return runWithTenant(tenantOrError, () => mcpHandler(mcpRequest, workerEnv, ctx));
        },
        { resource },
      );
      return protectedHandler(request);
    }

    return new Response("Not found", { status: 404 });
  },
};
