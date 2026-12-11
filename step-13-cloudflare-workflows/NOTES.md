# Step 13 notes

**Live MCP URL:** https://learn-mcp-step-13.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-13-cloudflare-workflows/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-13`** branch (created from **`step-12`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-13-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-13-settings`), Hyperdrive config, and **own** Workflow name (`learn-mcp-step-13-sales-report`). The **`AI`** and **`USER_STATE`** bindings stay in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-13-auth
npx wrangler kv namespace create learn-mcp-step-13-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-13-auth --local
npm run migrate
```

`npm run migrate` applies **0013** (`sales.reports` / `sales.report_pages`). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-13 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. The Workflow is bound in `wrangler.jsonc` (`SALES_REPORT` / `GenerateSalesReport`); Cloudflare creates `learn-mcp-step-13-sales-report` on the first `wrangler dev` or `wrangler deploy`. There is no extra CLI for that.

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

Inspector can call `start_sales_report`, `get_report_status` and `approve_report` once you have a token. Prove the report in **Claude** and **ChatGPT**: start it, poll until it waits, then approve as an admin.

Smoke-test:

- `start_sales_report` with a year (for example `2026`) should return a **run ID** immediately
- Poll `get_report_status` until status is `awaiting_approval`; the summary should be short (months / top products), not raw order pages
- Sign in as an **admin** and call `approve_report`; poll again until `published` is true
- Confirm company A cannot see company B’s run ID (`Not found.`)
- A member must not be able to approve; if an admin is demoted after sending approval, publish should **refuse** rather than write

Draft tools, bulk import, widgets and skills from earlier steps still apply. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-13-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-13.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-13`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-13`** and the `GenerateSalesReport` Workflow with it. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, start a report and approve it. In the Cloudflare dashboard: **Workers & Pages → `learn-mcp-step-13` → Workflows**, or:

```bash
npx wrangler workflows instances describe learn-mcp-step-13-sales-report latest
```

## Sales report Workflow and tools

The `/mcp` handler stays **stateless**. A year-end report takes minutes, has ordered stages, and waits for a person, so it is a **Workflow** in the same Worker: named steps whose results are saved, so a crash or redeploy resumes instead of restarting. Independent CSV rows still belong on a queue (step 12); this is one job.

**`start_sales_report`.** Takes a calendar year. Company comes from the token, never from a tool argument. It inserts `sales.reports` for this company (`org_id` from `tenant.orgId`; `started_by` from `tenant.userId`, stored as **text**), starts `GenerateSalesReport` with that UUID as the instance id, and passes the step 7 **tenant envelope** as params. It returns the run ID immediately.

**Named steps.** `record-run` (insert is a no-op if the tool already wrote the row), `page-orders` (a year of Neon orders in pages of 100; pages keyed by org + run + page number; the step returns counts, not raw rows), `compute-summaries` (totals by month, product and customer, upserted as small JSON), `save-report` (status `awaiting_approval`), a one-second `step.sleep`, then `step.waitForEvent` type `approval` for up to seven days. While it waits, the instance uses **no CPU**. Step names are fixed strings: a name that changes never matches the saved result, so the step would run again.

**`get_report_status`.** Reads only this company’s report through `forTenant`. Another company’s run ID is `Not found.` Returns the current step, Workflow status, any error, and the short summary when it is ready — not the raw pages.

**`approve_report`.** Admins and owners only. After it checks the row belongs to this company, it sends `{ type: "approval", payload: { approverUserId } }` to **that** instance. Sending the event is not the publish write.

**Publish.** The last step re-reads D1: the starter must still be a member, and the approver must still be an admin. If either right is gone, the report is **refused** and not published. A demotion between approval and publish is the test that matters.

## Reflection

- **Learned:** A tool call should still answer in seconds. One multi-stage job belongs in a Workflow in the same Worker: `start_sales_report` returns a run ID, and `get_report_status` is how the model checks later. Finished steps are saved, so a redeploy does not start the year again. `waitForEvent` pauses with no CPU until an admin approves.
- **Hard / problem solved:** Sending `approve_report` is not the same as publishing. The publish step had to re-check D1, because an admin can be demoted after the event is sent. `waitForEvent` also returns a wrapper (`payload`), not the approval object itself, and step names have to stay fixed or a retry reruns work that already finished. Raw order pages stay in Neon; the step only returns counts.
- **Next self-directed learning:** In step 14, put the MCP Tasks extension on this same Workflow so the client has a standard way to track the run, instead of only our status tool.
