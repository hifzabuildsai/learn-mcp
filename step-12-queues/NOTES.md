# Step 12 notes

**Live MCP URL:** https://learn-mcp-step-12.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-12-queues/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-12`** branch (created from **`step-11`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-12-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-12-settings`), Hyperdrive config, and **own queues**. A shared queue name would let a later step take this step’s messages. The **`AI`** and **`USER_STATE`** bindings stay in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-12-auth
npx wrangler kv namespace create learn-mcp-step-12-settings
npx wrangler queues create learn-mcp-step-12-order-imports
npx wrangler queues create learn-mcp-step-12-order-imports-dlq
```

Paste the D1 and KV ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-12-auth --local
npm run migrate
```

`npm run migrate` applies **0011** (`sales.imports` / `sales.import_rows`) and **0012** (`started_by` as **text**, because Better Auth user ids are not UUIDs). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-12 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. Then:

```bash
npm run typecheck
npm test
$env:EMBEDDER="test"; npm run embed
npm run seed -- <organization-id>
npm run dev
```

`npm run dev` (and `npm run deploy`) run **`build:widgets`** first. Local `wrangler dev` simulates the queues. Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`.

CSV header the tool expects:

```text
customer_email,product_name,quantity,ordered_at
ayesha@example.com,Barcode scanner,2,2026-01-15
```

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Inspector can call `bulk_import_orders` and `get_import_status` once you have a token. Prove the import in **Claude** and **ChatGPT**, including a few bad rows.

Smoke-test:

- Import a short CSV with at least one unknown email or bad date — the tool should return an **import ID** immediately
- Poll `get_import_status` until `finished` is true; good rows should land in Neon, failed rows should list a reason
- Confirm company A cannot see company B’s import
- If you remove the user mid-import, remaining batches should be **refused**, not written

Draft tools, widgets and skills from earlier steps still apply. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-12-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-12.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-12`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-12`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, import a CSV and poll status. In the Cloudflare dashboard: **Workers & Pages → Queues** → `learn-mcp-step-12-order-imports` and `learn-mcp-step-12-order-imports-dlq`.

## Bulk import, the queue consumer and status

The `/mcp` handler stays **stateless**. A CSV of years of orders does not fit in one tool call, so the tool answers at once and the same Worker consumes the work later.

**`bulk_import_orders`.** Takes CSV **text** (it still goes through the model, so it is capped at 80,000 characters / 2,000 rows). Header must be `customer_email,product_name,quantity,ordered_at`. Company does **not** come from the file. The tool inserts a row in `sales.imports` for the signed-in company (`org_id` from `tenant.orgId`, a UUID; `started_by` from `tenant.userId` on the D1 member row, which is a Better Auth id and is stored as **text**), splits rows into batches of 50, and puts each batch on `learn-mcp-step-12-order-imports` wrapped in the step 7 **tenant envelope**. It returns the import ID immediately.

When clients support MCP file uploads, this tool should stop taking the file through the model and instead return a pre-signed R2 URL under `org:<orgId>:`. Until then the size limit stays.

**Queue consumer.** The same Worker’s `queue()` handler reads company and user from the **envelope**, re-checks D1 membership before any write, and inserts through `forTenant` (RLS). A removal mid-import marks the job `refused` and does not write remaining rows. Valid rows are keyed by **import ID + row number**, so a retried or double-delivered message does not create a second order. Bad rows are recorded and acknowledged (they will never succeed). Transient database errors retry; after three failures the message goes to the **dead-letter queue**, whose consumer marks those rows failed so the import can still finish.

**`get_import_status`.** Reads only this company’s import: rows done, rows failed with reasons (first 10 plus a count), refused reason, and whether it is finished. Imported text is **data**, not instructions.

## Reflection

- **Learned:** A tool call should answer in seconds. Independent rows belong on a queue in the same Worker: the tool returns an import ID, and `get_import_status` is how the model checks later. Delivery is at least once, so every write needs a key (import ID + row number).
- **Hard / problem solved:** Putting a Better Auth user id into a UUID `started_by` column failed with `invalid input syntax for type uuid`. Company ids from D1 are UUIDs; user ids are not, so `started_by` had to be text and both ids had to come from the verified membership row, not a raw session claim. The consumer also had to re-check membership before writing, so a removal mid-import stops instead of trusting the role captured when the CSV was queued.
- **Next self-directed learning:** In step 13, use a Workflow for one job with ordered steps and waits, and keep Queues for the independent row batches.
