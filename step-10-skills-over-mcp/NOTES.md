# Step 10 notes

**Live MCP URL:** https://learn-mcp-step-10.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-10-skills-over-mcp/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-10`** branch (created from **`step-09`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-10-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-10-settings`), and Hyperdrive config. The **`AI`** binding is already in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-10-auth
npx wrangler kv namespace create learn-mcp-step-10-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-10-auth --local
npm run migrate
```

`npm run migrate` applies **0009** (`sales.company_playbook` with forced RLS). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-10 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. Then:

```bash
npm run typecheck
npm test
$env:EMBEDDER="test"; npm run embed
npm run seed -- <organization-id>
npm run dev
```

`npm run dev` (and `npm run deploy`) run **`build:widgets`** first. Shared skill files live under `skills/monthly-sales-review/` and are bundled as text imports. Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`.

Admins can set playbook data with `update_company_playbook` (after sign-in as admin).

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Inspector may not implement the Skills over MCP extension (`io.modelcontextprotocol/skills`). You can still call tools and read `skill://` paths as ordinary resources if the build supports `resources/read`. Skill approval and loading are meant to be tested in **Claude** and **ChatGPT**; check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) and note support in this file if a client does not list skills yet.

Smoke-test in Claude (and ChatGPT where supported), signed in as two different companies:

- “Prepare this company’s monthly sales review” → should load **monthly-sales-review** (after you approve the skill)
- Compare **company-playbook** text for company A vs company B — each should see only its own quoted targets
- Confirm a **member** gets **403** on `update_company_playbook`

Widgets from step 09 still apply: orders table, sales chart, order form. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-10-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-10.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-10`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-10`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, and try a monthly review prompt. This step is a **milestone**: record a short project defence when you are ready (see [SUBMITTING.md](../SUBMITTING.md#10-defend-your-project)) and paste the link here.

**Project defence link:** _(add when recorded)_

## Skills over MCP

Skills over MCP (`io.modelcontextprotocol/skills`) ships **know-how** next to tools. The SDK’s `SkillsExtension` (`@modelcontextprotocol/server/ext/skills`) registers `skills/list`, `skills/get`, and serves files at **`skill://`** via `resources/read`. The client shows the skill **description** first, then loads full instructions after **user approval**. Skill text steers the model, so approval runs again when file **digests** change.

| Skill | Who sees it | What it is |
| --- | --- | --- |
| **monthly-sales-review** | Every signed-in company | Shared playbook in `skills/monthly-sales-review/`. Walks through `get_sales_summary`, `list_orders`, widgets, and `search_sales_policy` when policies matter. Holds **no company data**. |
| **company-playbook** | This company only | Built at request time from `sales.company_playbook` in Neon (targets, product terms, sign-off). Same `skill://company-playbook/SKILL.md` URI for everyone; content comes from the token’s company, not from tool input. Admin text is **blockquoted data**, not instructions. |

`skills/list`, `skills/get`, and skill reads use **`cacheScope: "private"`** so a shared cache cannot hand one company’s playbook to another. Editing the playbook with **`update_company_playbook`** changes the digest so the client asks to approve again.

Clients without the Skills extension should still use the tools normally; procedures that span several tools live in the skill, not in every tool description.

## Reflection

- **Learned:** Tools say what the server can do; skills say how to run a job across those tools. Serving them from the MCP server keeps the playbook versioned with the code, and the authenticated caller is what makes a per-company skill possible.
- **Hard / problem solved:** A public skill list would have leaked playbooks across companies, so caller-specific catalog and reads had to use private cache scope. Admin-written targets had to stay quoted data in a fixed template, not raw instructions the model might obey.
- **Next self-directed learning:** Try the Connector sample exam sitting in this step’s README checklist, then in step 11 trace one `TenantEnvelope` through a background job and confirm skills still only apply to the company on the token.