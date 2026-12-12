# Architecture (step 17)

When coding agents write most of the changes, nobody reads every line. These boundaries are the control. Change a rule in its own commit, never in the same change as the code it governs. `scripts/check-architecture.sh` (and `npm run check:architecture`) fails CI if a searchable rule is crossed.

## Modules

| Module | May | Must not |
| --- | --- | --- |
| `src/tenant.ts` | Resolve the company from the verified token, re-read D1 membership, build KV keys (`tenantKey`) and Durable Object names (`tenantObjectName`), hold the request tenant on AsyncLocalStorage | Import `pg`, open a Neon transaction, or read tool arguments for a company id |
| `src/db.ts` | Import the `pg` driver, open a Hyperdrive client, `BEGIN` / `COMMIT` / `ROLLBACK`, call `set_config('app.tenant_id', …)` | Accept an `orgId` from callers other than `requireTenant()`, keep a Client in module memory |
| `src/router.ts` | Pick `HYPERDRIVE` or `HYPERDRIVE_ENTERPRISE` from the tenant tier | Parse a connection string from env or tool input |
| `src/index.ts` (tools) | Call `forTenant`, `requireTenant`, tenant helpers, and Durable Object stubs | Import `pg`, call `set_config`, build a KV key or Durable Object name itself, take `orgId` / `userId` on a tool schema |
| `src/user-state.ts` | Read and write per-user Durable Object storage | Name the object from tool input |
| `widgets/` | Render tool results as React text | Call Neon, D1, or KV; trust `innerHTML`; do auth in the iframe |
| `scripts/` | Run owner-role migrations and seed with `OWNER_DATABASE_URL` | Ship in the Worker |

## Rules the check enforces

1. **Only `src/db.ts` imports the database driver** (`import { Client } from "pg"`). Domain files may `import type { Client }`. Tools, widgets and `src/index.ts` never import `pg`.
2. **Only `src/db.ts` opens a transaction or calls `set_config`.** Tools call `forTenant` and never talk to Neon themselves.
3. **KV keys and Durable Object names are built only by `tenantKey` / `tenantObjectName` in `src/tenant.ts`.** Source outside that file must not assemble `org:${…}` keys by hand.
4. **No tool `inputSchema` includes `orgId`, `userId`, `org_id`, `user_id` or `organizationId`.** The company comes from the token.
5. **`src/` must exist.** A missing folder or a failed search is a failed check, not a pass.

## Rules tests cover (the search cannot)

- Row-level security and `org_id` on every business query (`queries-have-org-id`, `rls.integration`, cross-tenant suite).
- Stale authority in queues, workflows and tasks (membership re-checked before a write).
- Confirmation `requestState` bound to company, user, tool and arguments.
- Secrets never appearing in logs or tool results.

## What the check cannot catch

See the comment at the top of `scripts/check-architecture.sh`: dynamic imports, keys built without the `org:` literal, SQL that forgets `org_id`, and a rule rewritten in the same commit as a crossing.
