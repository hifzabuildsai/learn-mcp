# Tenancy decision record (step 07)

Stockroom’s sales assistant is one Worker that serves many companies. This file records how their data, settings and sign-in stay apart.

## Comparison of isolation models

| | Shared schema + RLS (pool) | Schema per tenant (bridge) | Database / Neon project per tenant (silo) |
| --- | --- | --- | --- |
| **Isolation** | Policies filter every query to `app.tenant_id`. A missing `WHERE` still hides other companies. A `BYPASSRLS` role, `TRUNCATE`, or a non-`security_invoker` view can still leak (step 06). | Stronger catalog split; still one cluster, one set of roles. | Strongest: other companies’ rows are not on the same database. |
| **Cost** | One Neon branch, one Hyperdrive config. Fits hundreds of small distributors. | One database, many schemas. Catalog and `search_path` grow with every customer. | A Hyperdrive config and compute per company. Fine for one retailer; expensive for everyone. |
| **Migrations** | Run once. | Run once per schema (800 customers → 800 applies). | Run once per database. A script (`npm run migrate`) must hit every database or they drift. |
| **Noisy neighbours** | One heavy import can slow the shared branch. Mitigate with per-company limits; move the offender to dedicated. | Same cluster, same risk. | Isolated compute and connections. |
| **Backups / compliance** | One backup for all; restore is all-or-nothing. | Restore one schema is awkward. | Backup, region and retention can match one contract. |
| **When it fits** | Default for shared-plan distributors. | Rarely: a few tenants that need named schemas but not a whole database. | Enterprise tier that insists on its own database and sign-in. |

## Decision

- **Shared schema with row-level security** for most companies (`tier = shared`). They use the `HYPERDRIVE` binding, `set_config('app.tenant_id', $1, true)` per transaction, and the step 06 policies.
- **Dedicated Neon database** for the enterprise tier (`tier = enterprise`). They use `HYPERDRIVE_ENTERPRISE`. The same numbered migrations run on both (`npm run migrate`). Tools never branch on tier; `forTenant` asks the router.

A schema-per-tenant model is not used: Stockroom’s many small distributors would make every migration an N-times job, and RLS on shared tables already gives a second guard behind the tool SQL.

## Where the tenant context is set

`resolveTenant` runs once per `/mcp` request, after `requireMcpAuth`:

1. `orgId` and `userId` come from the verified token (`org_id`, `sub`). Never from tool input.
2. Membership and role are re-read from D1 `member`. A removed member gets 403 on the next call even if the JWT is still valid.
3. `tier` comes from D1 `tenant_directory` (default `shared`).

`runWithTenant` stores `{ orgId, userId, role, tier }` on `AsyncLocalStorage`. Every tool, and later every resource or prompt, calls `requireTenant()`.

| Surface | How it gets the company |
| --- | --- |
| Sales tools (`list_orders`, `create_order`, …) | `forTenant` → router → Hyperdrive → `set_config` |
| Company settings | Neon `sales.company_settings` under RLS; KV cache key `tenantKey(ctx, "settings")` |
| `list_my_companies` / invites / members | D1, scoped to `tenant.userId` / `tenant.orgId` |
| KV | `org:<orgId>:…` via `tenantKey` |
| Durable Objects (step 11) | `tenantObjectName(tenant)` → `org:<orgId>:user:<userId>`, then `USER_STATE.idFromName`. Never from tool input. |
| Queues (step 12) | `TenantEnvelope` `{ orgId, userId, requestId }` on every message; `queue()` re-checks D1 membership before a write |
| Workflows (step 13) | Same envelope on Workflow params; status and approve tools read `sales.reports` through `forTenant`; publish re-checks D1 |
| Logs | Company id only, never row payloads |

No tool accepts `org_id` or `user_id`. To work in another company the user **reconnects** and picks it at consent.

## Invitations (no email)

Better Auth’s organization plugin expects a browser session, not the connector’s OAuth token. `invite_member` / `remove_member` write the `invitation` and `member` tables through D1 after an admin-role check in the tool.

The Worker **sends no email**. Accepting an invitation is allowed only when:

- the invitee is signed in on this server (`/invitations`)
- that account’s **verified email matches** the invitation email
- the invitation is still `pending` and unexpired

They then reconnect the MCP server and pick the new company at consent.

## Optional: per-company SSO

Step 4’s sign-in is email/password on this Worker, with a personal company created on first sign-up. Per-company SSO (Better Auth `@better-auth/sso`) is different: the **organization** owns an OIDC provider. Staff who sign in through that IdP land in **that** organization as `member`, instead of inventing a personal company from their email domain.

If someone belongs to two companies, SSO still does not switch the token. They pick a company at consent (or use the IdP that is linked to one organization). Linking a provider is an admin/ops action on that organization, not a tool argument.

This step documents the design; wiring a live IdP needs that company’s client id/secret and is left as an ops task.

## Promoting a company to enterprise

After the company exists in D1:

```sql
INSERT OR REPLACE INTO tenant_directory (organizationId, tier, databaseBinding, createdAt)
VALUES ('ORG_ID', 'enterprise', 'HYPERDRIVE_ENTERPRISE', datetime('now'));
```

Then `npm run seed` against `ENTERPRISE_OWNER_DATABASE_URL` so sales rows live on the dedicated database. Tools keep calling `forTenant`; only the router changes.

## Cross-tenant tests

`test/tenancy/` (and `src/tenant.test.ts`) cover:

| Attempt | Expected | Check |
| --- | --- | --- |
| Tool input names `org_id` / `user_id` | Suite fails if a tool grows that field | `test/tenancy/cross-tenant.test.ts` |
| KV key without the company | Two companies must not share `settings` | `tenantKey` unit tests |
| Guessed order id / other company’s customer | Same `Not found.` | step 06 RLS matrix, still run |
| Query with `WHERE org_id` removed | RLS still hides other companies on the shared database | `queries-have-org-id.test.ts` + RLS matrix |
| Token for a company after removal | `resolveTenant` returns 403 | fake D1 in `src/tenant.test.ts` |
| Demoted admin calling `update_company_settings` | 403 from `isAdmin` | unit + tool gate |
| Shared vs enterprise Hyperdrive | Router returns `HYPERDRIVE` vs `HYPERDRIVE_ENTERPRISE` | `hyperdriveBindingName` |
| Switch-company tool | Must not exist | grep `index.ts` |

Live two-database probes run when `OWNER_DATABASE_URL` and `ENTERPRISE_OWNER_DATABASE_URL` are set in `.dev.vars`. Until then those cases skip.

**Widgets (step 09).** Orders table, sales chart and order form show only the signed-in company's data. They never take a company id. Every click that loads or writes data goes through the host as a normal tool call, so `resolveTenant` and `forTenant` run again.

**Skills (step 10).** `monthly-sales-review` is shared and holds no company data. `company-playbook` is built from this company's Neon row and listed, gotten and read only under the signed-in tenant. Lists and file reads use `cacheScope: "private"`. The playbook URI does not include a company id, so there is nothing to guess.

**Durable Objects (step 11).** `UserState` is one object per signed-in user, named `org:<orgId>:user:<userId>` from the token. Two companies that happen to reuse a user id never share a draft or a rate-limit counter. Drafts live in the object's storage (not Worker memory); `submit_draft` writes the business order to Neon. The `/mcp` handler stays stateless.

**Queues (step 12).** `bulk_import_orders` puts CSV batches on `learn-mcp-step-17-order-imports`, each message wrapped in the tenant envelope from the token. The same Worker's `queue()` handler re-reads membership in D1 before inserting. A removal mid-import marks the job `refused` and does not write remaining rows. Retried messages are keyed by import id + row number. The CSV has no company column; imported text is data.

**Workflows (step 13).** `start_sales_report` and `generate_sales_report` create a `GenerateSalesReport` instance with the tenant envelope as params (company from the token, never from a tool argument). `get_report_status` and `approve_report` load `sales.reports` through `forTenant`, so another company's run ID is `Not found.` `approve_report` is admin/owner only. The publish step re-reads the starter's membership and the approver's role in D1 immediately before writing; a demotion or removal refuses the report instead of publishing.

**Tasks (step 14).** Each MCP task ID is the Workflow instance ID (and the `sales.reports.report_id`). `tasks/get`, `tasks/update` and `tasks/cancel` load that row through `forTenant`, so another company's task ID is the same JSON-RPC invalid-params error as a missing ID. Cancel is the starter or a company admin, and it calls `instance.terminate()`. `tasks/update` for the size-confirm elicitation must come from the same user who started the task; if that user is no longer a member, the task is cancelled instead of continuing.

**Events (step 15).** `order.created` and `sales.threshold_reached` are written to `sales.event_outbox` in the same Neon transaction as the order (RLS on `org_id`). After COMMIT the Worker enqueues those event IDs on `learn-mcp-step-17-events` with the tenant envelope. Delivery lists current D1 members of that company only, re-checks membership, and looks up each user's webhook in their `UserState` object (`org:<orgId>:user:<userId>`). A removed member's subscriptions are dropped. Poll and `list_recent_events` read the outbox through `forTenant`, so another company's events never appear. Event IDs are stable (`order:<orgId>:<orderId>`, `threshold:<orgId>:<month>:<threshold>`); the outbox primary key and each object's seen-id list ignore duplicates. Webhook URLs are checked here (https, public host, no redirects).

**Security (step 16).** Access tokens are checked for issuer, audience (this `/mcp` resource) and expiry. Scopes (`stockroom.read` / `stockroom.write`) are on the token and enforced with SDK `requireScopes`; admin tools still re-read the D1 role. Destructive tools (`clear_draft`, `remove_member`, `add_policy_document`, `approve_report`, `bulk_import_orders`) pause for a sealed confirmation bound to company, user, tool and arguments. Queue and Workflow handlers still re-check membership before a write. Audit rows live in `sales.audit_events` under the same RLS; they never store secrets or personal data.

**Tests and architecture (step 17).** Cross-tenant tests run in CI on every push. Workers-runtime tests use D1, KV and Durable Objects as two companies. `ARCHITECTURE.md` says only `src/db.ts` imports `pg` or calls `set_config`, and no tool schema takes a company id.

**Results (this workspace):** Static checks confirm no `switch_company` tool, no `org_id`/`user_id` tool inputs, tenant-scoped KV keys, and Hyperdrive chosen only in the router.
