import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

import { createAuth } from "./auth.js";
import { asNumber, withSalesDb } from "./db.js";
import { rawOAuthQueryFromRequestUrl } from "./oauth-query.js";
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

function forbidden(message: string) {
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

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-05",
    version: "0.0.1",
  });

  server.registerTool(
    "describe_schema",
    {
      title: "Describe sales schema",
      description:
        "Explain Stockroom's sales database: tables, columns and keys in the normalized sales schema and the leftover staging.flat_sales spreadsheet. Use this when the user asks how the data is designed or what 1NF/2NF/3NF changed. Read-only. Does not take a company id.",
      inputSchema: z.object({}),
      outputSchema: describeSchemaOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      requireTenant();
      return withSalesDb(env.DATABASE_URL, async (client) => {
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
        const structuredContent = { columns, keys };
        return {
          content: [
            {
              type: "text",
              text: `Normalized sales tables: customers, categories, products, orders, order_items (each keyed with org_id). staging.flat_sales is the original spreadsheet kept for compare_designs. ${columns.length} columns, ${keys.length} key parts.`,
            },
          ],
          structuredContent,
        };
      });
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a named sales question",
      description: `Answer one named Stockroom sales question with a fixed SQL query scoped to the signed-in user's company. Never send SQL. Questions: ${questionList()}. Use this for totals, rankings and "who bought the most".`,
      inputSchema: z.object({
        question: BusinessQuestionSchema.describe("Named question; the server picks the SQL"),
      }),
      outputSchema: answerOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const tenant = requireTenant();
      return withSalesDb(env.DATABASE_URL, async (client) => {
        const result = await client.query(normalizedSql(question), [tenant.orgId]);
        const rows = jsonRows(result.rows as Record<string, unknown>[]);
        const structuredContent = { question, rows };
        return {
          content: [
            {
              type: "text",
              text:
                rows.length === 0
                  ? `No sales rows for this company yet. After sign-in, run npm run seed -- ${tenant.orgId}`
                  : `Question ${question}: ${rows.length} row(s).`,
            },
          ],
          structuredContent,
        };
      });
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare spreadsheet vs 3NF",
      description:
        "Run the same named question against staging.flat_sales (the messy spreadsheet) and the normalized sales tables, then explain the anomalies (two cities for one customer, several products in one cell, skipped non-numeric prices). Use this when the user asks why the old spreadsheet lied. Read-only. Company comes from the token.",
      inputSchema: z.object({
        question: BusinessQuestionSchema.describe("Named question to run on both designs"),
      }),
      outputSchema: compareOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const tenant = requireTenant();
      return withSalesDb(env.DATABASE_URL, async (client) => {
        const [flatRes, normRes] = await Promise.all([
          client.query(flatSql(question), [tenant.orgId]),
          client.query(normalizedSql(question), [tenant.orgId]),
        ]);
        const flatRows = jsonRows(flatRes.rows as Record<string, unknown>[]);
        const normalizedRows = jsonRows(normRes.rows as Record<string, unknown>[]);
        const anomalies = anomalyNotes(question);
        const structuredContent = { question, flatRows, normalizedRows, anomalies };
        return {
          content: [
            {
              type: "text",
              text: [
                `Flat spreadsheet: ${flatRows.length} row(s). Normalized 3NF: ${normalizedRows.length} row(s).`,
                ...anomalies,
              ].join(" "),
            },
          ],
          structuredContent,
        };
      });
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List people in the signed-in user's company (email, name, role). Admin or owner only. Members receive a 403-style error. Does not take a company id — the company comes from the token.",
      inputSchema: z.object({}),
      outputSchema: listCompanyMembersOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      const tenant = requireTenant();
      if (!isAdmin(tenant)) {
        return forbidden(
          "Forbidden (403): list_company_members is for company admins. Ask an admin, or use answer_business_question for your company's sales.",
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
