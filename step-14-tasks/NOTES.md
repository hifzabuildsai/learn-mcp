# Step 14 notes

**Live MCP URL:** https://learn-mcp-step-14.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## What this step adds

The step 13 sales-report **Workflow** is now also an MCP **Task**. Clients that support the Tasks extension (`io.modelcontextprotocol/tasks`) call `generate_sales_report` and get a task handle (the Workflow instance ID) immediately, then poll `tasks/get` for progress and the finished report. Cancelling the task terminates the Workflow run. A report that covers more than one calendar year moves to `input_required` with an elicitation form; the answer comes back through `tasks/update`.

Clients without Tasks keep the step 13 fallback: `start_sales_report` (year) → poll `get_report_status` → an admin calls `approve_report` before publish. The **TaskStatus** widget shows progress, then the short summary, inside the chat.

## Run locally

From this folder (`step-14-tasks/`):

```bash
copy .dev.vars.example .dev.vars
# fill secrets
npm install
npx wrangler d1 migrations apply learn-mcp-step-14-auth --local
npm run migrate
npm run dev
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-14`** branch (created from **`step-13`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-14-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-14-settings`), Hyperdrive config, **own** queue names, and **own** Workflow name (`learn-mcp-step-14-sales-report`). The **`AI`** and **`USER_STATE`** bindings stay in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-14-auth
npx wrangler kv namespace create learn-mcp-step-14-settings
npx wrangler queues create learn-mcp-step-14-order-imports
npx wrangler queues create learn-mcp-step-14-order-imports-dlq
```

Paste the ids into `wrangler.jsonc`, then apply D1 and Neon (`npm run migrate` applies **0014**: `through_year` and `cancelled`). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-14 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. The Workflow is bound in `wrangler.jsonc` (`SALES_REPORT` / `GenerateSalesReport`); Cloudflare creates `learn-mcp-step-14-sales-report` on the first `wrangler dev` or `wrangler deploy`.

Then:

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

Prove the report in **Claude** and **ChatGPT**. Tasks (`io.modelcontextprotocol/tasks`) is generally available in Claude and Claude Code for Pro, Max and Ultra, and still rolling out elsewhere — check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix). If a client does not support Tasks yet, the rest of the server still works there via `start_sales_report` / `get_report_status`.

Smoke-test:

- Tasks client: `generate_sales_report` with a year should return a **task handle** (`resultType: "task"`, `taskId` = Workflow instance ID). Poll `tasks/get` until a terminal status; the completed result is the report summary, not raw order pages
- `through_year` later than `year` should move the task to `input_required` with a size-confirm form; `tasks/update` continues or cancels
- `tasks/cancel` should mark the report `cancelled` and **terminate** the Workflow run
- Another company’s task ID on `tasks/get` or cancel is the same as a missing ID (`Task not found`)
- Fallback client: `start_sales_report` → poll `get_report_status` → admin `approve_report`
- Confirm company A cannot see company B’s run ID (`Not found.`)
- If the starter is removed while the task waits in `input_required`, the task is **cancelled** instead of continuing

Draft tools, bulk import, widgets and skills from earlier steps still apply. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-14-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-14.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-14`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-14`** and the `GenerateSalesReport` Workflow with it. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, start a report as a task (or with the fallback tools) and approve it. In the Cloudflare dashboard: **Workers & Pages → `learn-mcp-step-14` → Workflows**, or:

```bash
npx wrangler workflows instances describe learn-mcp-step-14-sales-report latest
```

## Tasks on the sales-report Workflow

The `/mcp` handler stays **stateless**. Tasks is how the client tracks long work; the Workflow still runs the job. The task ID is the Workflow instance ID (and `sales.reports.report_id`), so any copy of the Worker can answer `tasks/get`.

**`generate_sales_report`.** Takes `year` and optional `through_year`. Company comes from the token. It creates the Workflow, then: if this request advertised the Tasks extension, returns `CreateTaskResult` (`resultType: "task"`); otherwise returns a run ID like `start_sales_report`. SDK v2 has no Tasks runtime, so `tasks/get`, `tasks/update`, `tasks/cancel`, and the Tasks-shaped `generate_sales_report` result are handled at the JSON-RPC layer in `src/tasks.ts`.

**Status mapping.** Workflow `running` / `awaiting_approval` → task `working` (progress from named steps). Multi-year wait (`wait-for-size-confirm`) → `input_required`. Published, refused, or a tool-level failure → `completed` (refused/failed carry `isError: true`). Workflow `errored` → task `failed`. `terminated` / row `cancelled` → `cancelled`.

**`tasks/get` / cancel.** Load the report through `forTenant`. Another company’s ID looks like a missing task. Cancel is the starter or a company admin, and it calls `instance.terminate()`.

**`tasks/update`.** Only the user who started the task may answer the size-confirm form, and they must still be a member. If they were removed while it waited, the task is cancelled instead of continuing. Manager publish approval is still **`approve_report`**, not Tasks `input_required`.

**Fallback.** `start_sales_report` and `get_report_status` stay for clients without the extension. **TaskStatus** is registered on `generate_sales_report` and `get_report_status`; Refresh calls `get_report_status`.

## Reflection

- **Learned:** Tasks is the standard way a host tracks long work; the Workflow is still the engine. `generate_sales_report` returns a handle (the instance ID) and `tasks/get` reads the same `sales.reports` row any Worker copy can see. Clients without the extension keep `start_sales_report` / `get_report_status`.
- **Hard / problem solved:** The SDK has no Tasks runtime and stamps `resultType: "complete"` on tool results, so the task methods and `CreateTaskResult` had to be served at the `/mcp` JSON-RPC layer. A foreign task ID must look like a missing one. Cancelling has to `terminate()` the Workflow, not only change the row. If the starter is removed during `input_required`, the task must cancel instead of paging orders.
- **Next self-directed learning:** In step 15, add the Events extension so the server can notify the client when a report (or other long work) changes, instead of relying only on polling.
