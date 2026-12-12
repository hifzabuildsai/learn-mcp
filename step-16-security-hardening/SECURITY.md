# Stockroom sales assistant — threat model (step 16)

This is the questionnaire a retailer's security team would get: what we protect, who might attack it, how, and the test that proves each control. The server is the last place we control. The model, the widget and the client are not.

## Assets

- Tenant sales data in Neon (orders, customers, products, policies, reports, event outbox, audit rows), isolated by `org_id` and forced RLS.
- Sign-in data in D1 (users, members, organizations). Membership is re-read on every `/mcp` call.
- Per-user Durable Object state (drafts, write-rate counters, event subscriptions, webhook secrets).
- Access tokens issued for **this** `/mcp` resource only.
- Secrets: `BETTER_AUTH_SECRET`, `ELICITATION_HMAC_SECRET`, connector DB password, Workers AI token. Never in git, logs or tool results.
- Background work: import queues, sales-report Workflow/Tasks, event delivery.

## Attackers and entry points

| Attacker | Entry |
| --- | --- |
| Signed-in user of company A | `/mcp` tools, resources, widgets, skills, Tasks, Events |
| Stolen token issued for another app | `Authorization: Bearer` on `/mcp` |
| Outsider-written text (CSV name, customer name, policy passage, event payload) | Tool results and widgets the model reads |
| Removed or demoted member | Queue consumer, Workflow publish, Tasks `input_required` |
| Another company's user with a guessed id | Tool arguments, Durable Object names, KV keys, outbox event ids |
| Client holding a confirmation `requestState` | Retry of a destructive tool |
| Unauthenticated internet | `/mcp`, OAuth, CIMD fetch |

## Token checks vs `requireScopes`

Better Auth verifies the JWT signature. **`assertAccessToken`** then refuses the call unless `iss` is this server, `aud` is this `/mcp` resource, and `exp` is present and in the future.

SDK v2 **`requireScopes`** (attached as `scopeChallenge` on `registerTool` tools) checks that `AuthInfo.scopes` contains `stockroom.read` or `stockroom.write`. MCP Apps widget tools (`registerAppTool`) cannot take `scopeChallenge`, so those handlers call **`allowTool`** against the same JWT scopes. `requireScopes` / `allowTool` do **not** re-read D1. A demotion after the token was issued is enforced by **`isAdmin` / `mayApproveReport` / `decideImportAction`**, which query membership on the request (and again before a background write).

Tokens issued here carry `stockroom.read stockroom.write`. They are never passed on to another origin (Workers AI binding, Hyperdrive connector role, CIMD fetch with `redirect: "manual"`).

## Destructive tools and sealed `requestState`

These tools do not run on the first call:

| Tool | User must type | Why |
| --- | --- | --- |
| `clear_draft` | `CLEAR` | Deletes the draft |
| `remove_member` | the member's email | Irreversible loss of access |
| `add_policy_document` | the document title | Replaces stored policy |
| `approve_report` | the run id | Starts publish |
| `bulk_import_orders` | `IMPORT` | Mass writes |

`createRequestStateCodec` (SDK v2) HMAC-SHA256-seals `requestState` with `ELICITATION_HMAC_SECRET` (Wrangler secret, ≥32 bytes, TTL 5 minutes). **Our `bind` function** concatenates `orgId`, `userId`, tool name and a SHA-256 of the tool arguments (confirmation fields stripped), joined by NUL. The codec stores an HMAC tag of that string, not the raw bind. A retry is refused if the token is missing, tampered (`mac`/`malformed`), expired, bound to another company/user/tool/arguments, or the typed word does not match.

Clients with elicitation get a form-mode `input_required`. Clients without it get a two-call fallback: first response includes `confirmation_token`; the second call must send that token plus the typed word. Forms never ask for passwords, tokens or payment details.

## Rate limits and audit

- Per-user write budget: 20 writes / rolling minute in `UserState` (step 11).
- Cloudflare Rate Limiting binding `MCP_RATE_LIMIT`: 60 `/mcp` calls / minute keyed by `org:<orgId>:user:<userId>`.
- `sales.audit_events`: company, user, actor, tool, result (`ok` / `error` / `input_required` / `denied`), duration. No arguments, tokens, emails or names. Stale-draft alarms log as `service:user-state-alarm`.

## Secret rotation

| Secret | Where | Rotate |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | Wrangler secret / `.dev.vars` | `wrangler secret put BETTER_AUTH_SECRET` — existing sessions fail; users sign in again |
| `ELICITATION_HMAC_SECRET` | Wrangler secret / `.dev.vars` | Same command — pending confirmations fail closed (users confirm again) |
| `CONNECTOR_PASSWORD` | Neon role + Hyperdrive | Change the role, recreate Hyperdrive, update local connection strings |
| Workers AI token | `.dev.vars` / dashboard | Issue a new token; do not reuse `CLOUDFLARE_API_TOKEN` |

A secret that reached git is compromised even after the commit is deleted: rotate it.

## Risks, fixes, tests

| # | Risk | Fix | Test |
| --- | --- | --- | --- |
| 1 | Token issued for another audience is accepted | `assertAccessToken` requires `aud` = this `/mcp` | `src/token.test.ts` |
| 2 | Token with no / expired `exp`, or wrong `iss` | Same helper | `src/token.test.ts` |
| 3 | User token forwarded to another service | No `Authorization` on AI/CIMD/Hyperdrive fetches | `test/tenancy/security.test.ts` |
| 4 | Read token calls a write / admin tool | `requireScopes` + `allowTool` + live D1 role | `src/scopes.test.ts`, admin 403s in `index.ts` |
| 5 | Confirmation replayed by another company | Bind includes `orgId` + `userId` | `src/confirm.test.ts` |
| 6 | Confirmation reused after args change | Bind includes args hash | `src/confirm.test.ts` |
| 7 | Tampered or expired `requestState` | Codec MAC + TTL | `src/confirm.test.ts` |
| 8 | Guessed order / report / event id from another company | `forTenant` + RLS; same `Not found.` | `test/tenancy/cross-tenant.test.ts`, events/tasks tests |
| 9 | Injected instruction in a CSV / customer name causes a write | Names stored as data; tools never dispatch on content; results marked untrusted | `src/injection.test.ts` |
| 10 | Oversized / malformed input | Tight Zod schemas (CSV 80k, limits, uuids, enums) | existing `csv.test.ts`, tool schemas |
| 11 | Secrets in logs or tool results | Audit omits payloads; no secrets in source | `src/secrets.test.ts` |
| 12 | Removed member's import still writes | `decideImportAction` refuses | `src/import-authority.test.ts`, `test/tenancy/security.test.ts` |
| 13 | Demoted admin's approval still publishes | `decidePublishAction` re-checks role | `src/report-authority.test.ts` |
| 14 | Starter removed during Tasks `input_required` | Task cancelled, not continued | `src/report-authority.test.ts`, `test/tenancy/tasks.test.ts` |
| 15 | Widget XSS / client-only auth | React text, host tool calls, no `innerHTML` | `src/widgets.test.ts` |
| 16 | Shared cache leaks another company | `cacheScope: "private"` on tenant-specific skills | `test/tenancy/skills-isolation.test.ts` |
| 17 | Scheduled draft cleanup running as a person | DO alarm uses `service:user-state-alarm` | `src/user-state.ts` + this file |

Hiding a tool is not a control. Every write is checked on the server.
