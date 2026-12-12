# Step 17 notes

**Live MCP URL:** https://learn-mcp-step-17.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-17-testing-and-observability/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- a new `ELICITATION_HMAC_SECRET` (`openssl rand -base64 32`, at least 32 bytes). Rotate later with `wrangler secret put ELICITATION_HMAC_SECRET`; pending confirmations then fail closed
- `OWNER_DATABASE_URL` — Neon **`step-17`** branch (created from **`step-16`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-17-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-17-settings`), and **own** Hyperdrive. Queues, the Workflow, the Durable Object and the Rate Limit binding are already in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-17-auth
npx wrangler kv namespace create learn-mcp-step-17-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-17-auth --local
npm run migrate
```

Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-17 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. Then:

```bash
npm run typecheck
npm test
$env:EMBEDDER="test"; npm run embed
npm run seed -- <organization-id>
npm run dev
```

`npm run dev` (and `npm run deploy`) run **`build:widgets`** first. Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Prove the same flows in **Claude** and **ChatGPT**:

- Show my recent orders (orders table widget)
- What's our discount rule for a new customer? (policy search, or abstain if nothing is close enough)
- Chart this month's sales (sales chart widget)
- Create a sales report for last month
- What's the status of that report?

ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-17-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
npx wrangler secret put ELICITATION_HMAC_SECRET
```

Use the live origin for `BETTER_AUTH_URL`: `https://learn-mcp-step-17.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-17`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-17`**. After deploy, reconnect Claude and ChatGPT so the token picks up the new scopes (`stockroom.read` and `stockroom.write`). Connect to **`/mcp`**, sign in, and pick a company at consent.

## Testing and observability

`npm test` runs unit tests (tenant helpers, confirmation HMAC, write rate limit, structured log shape) and integration tests (Workers bindings plus the existing tenancy suite). Cross-tenant isolation is proven by the existing RLS suite (`src/rls.integration.test.ts` and `test/tenancy/`), not by trusting a tool argument. Architecture boundaries live in `ARCHITECTURE.md` and are enforced by `scripts/check-architecture.sh` (`npm run check:architecture`), which fails if a tool imports `pg` or builds a KV key itself. There is no `src/architecture.test.ts`.

Observability uses Workers Tracing (`observability.traces.enabled` in `wrangler.jsonc`). Custom spans wrap Neon (`neon.query`), queue sends (`queue.send`) and Workflow starts (`workflow.start`) through `withSpan` in `src/tracing.ts`. That helper calls **`tracing.enterSpan` on the `tracing` module** (`import { tracing } from "cloudflare:workers"`), not a destructured `enterSpan`, so the runtime does not throw **Illegal invocation**. Traces appear in the Cloudflare dashboard under **Observability → Traces** for Worker `learn-mcp-step-17`, and in `npx wrangler tail`. Structured tool logs are one JSON line per `tools/call` (`tool`, `userId`, `orgId`, `durationMs`, `result`, `errorType` on failure). Never arguments, tokens, emails or SQL. Where to look is in `OBSERVABILITY.md`.

`npx wrangler tail` shows request logs and any Hyperdrive socket-closed errors. Those errors are non-fatal if the tool still returns data.

Behavioural evals are optional. `evals/prompts.json` has 30 sales-manager and staff prompts. `npm run evals` is choice-only: it reads `tools/list` from the staging `/mcp` URL and asks the model which tool it would call. It does not run write tools. It needs `ANTHROPIC_API_KEY`, `EVAL_MCP_URL` and `EVAL_ACCESS_TOKEN` in `.dev.vars`. Fill `evals/results.md` after a real run; do not guess scores. There is no `evals/results/` folder.

CI is `.github/workflows/ci.yml`. On every push (and pull request) it runs `npm run typecheck`, `npm test`, and `scripts/check-architecture.sh` from this step folder.

## Reflection

- **Learned:** Workers-runtime tests plus an architecture grep keep tenant boundaries when agents write most of the code; choice-only evals check tool choice without running writes.
- **Hard / problem solved:** `tracing.enterSpan` must be called on the `tracing` module (not destructured) or the runtime throws Illegal invocation; the architecture check is a script, not a test file.
- **Next self-directed learning:** Follow one `create_order` trace from `neon.query` to `queue.send` in Observability → Traces and match it to a `wrangler tail` line.
