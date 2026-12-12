# Observability (step 17)

Where to look when a client says a tool “did nothing” or felt slow. Logs, traces and metrics live on this Worker in the Cloudflare dashboard. MCP logging notifications are not used (the 2026-07-28 spec deprecated them).

## Logs

**Workers & Pages → `learn-mcp-step-17` → Logs** (Workers Logs).

Each `tools/call` writes one JSON line:

```json
{ "audit": { "tool": "list_orders", "userId": "…", "orgId": "…", "durationMs": 42, "result": "ok" } }
```

On failure `result` is `error` and `errorType` is `jsonrpc:<code>` or `tool_error`. Never arguments, tokens, emails, names or SQL.

Filter on `audit.tool`, `audit.orgId`, `audit.result`, `audit.errorType`. Invocation logs (the request wrapper) are on because `observability.logs.invocation_logs` is true in `wrangler.jsonc`.

A Durable Object alarm that clears a stale draft logs `actor: "service:user-state-alarm"` — that job has no person behind it.

## Traces

**Workers & Pages → `learn-mcp-step-17` → Traces**.

Cloudflare already records fetch, KV, D1 and Durable Object spans. Custom spans we add:

| Span | When |
| --- | --- |
| `neon.query` | `forTenant` (Hyperdrive + `set_config` + the tool’s SQL) |
| `queue.send` | `ORDER_IMPORTS.sendBatch` and `EVENTS.sendBatch` |
| `workflow.start` | `SALES_REPORT.create` |

A `create_order` trace should show `neon.query` (order + outbox) then `queue.send` (events). A `bulk_import_orders` trace should show `neon.query` then `queue.send`; the consumer is a **separate** trace. To join them later, the queue message already carries `requestId` on the tenant envelope — pass trace context with that id if a consumer span looks unlinked.

`observability.traces.enabled` is true. Sampling is the dashboard default until you change it.

## Metrics

**Workers & Pages → `learn-mcp-step-17` → Metrics**.

Requests, errors, CPU time, and subrequests. A spike in errors with `audit.result=error` in Logs is the first place to look; CPU time climbing on `generate_sales_report` is expected (the Workflow continues after the tool returns).

## If a report “said done but nothing was saved”

1. Logs: the `approve_report` or `generate_sales_report` line — `result` and `durationMs`.
2. Traces: `workflow.start` and the Workflow’s own run in **Workers → Workflows → `learn-mcp-step-17-sales-report`**.
3. Neon: `sales.reports` for that `org_id` (never query without the tenant).

## Secrets

`BETTER_AUTH_SECRET`, `ELICITATION_HMAC_SECRET`, connector passwords and access tokens must not appear in these views. If they do, rotate them and fix the log line.
