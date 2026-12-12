# Step 16 notes

**Live MCP URL:** https://learn-mcp-step-16.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-16-security-hardening/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- a new `ELICITATION_HMAC_SECRET` (`openssl rand -base64 32`, at least 32 bytes). Rotate later with `wrangler secret put ELICITATION_HMAC_SECRET`; pending confirmations then fail closed
- `OWNER_DATABASE_URL` — Neon **`step-16`** branch (created from **`step-15`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-16-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-16-settings`), and **own** Hyperdrive. Queues, the Workflow, the Durable Object and the Rate Limit binding are already in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-16-auth
npx wrangler kv namespace create learn-mcp-step-16-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-16-auth --local
npm run migrate
```

Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-16 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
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

- List recent orders (orders table widget)
- Remove `outsider@example.com` but **do not complete it** — the confirmation dialog should appear; cancel or leave it
- Show recent events
- Try to access another company or pass an `org_id` — the server must refuse (no such argument, or not found / empty)
- Add a barcode scanner to the draft for Omar Sheikh
- Show the draft
- Submit the draft
- Show the sales chart

ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-16-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
npx wrangler secret put ELICITATION_HMAC_SECRET
```

Use the live origin for `BETTER_AUTH_URL`: `https://learn-mcp-step-16.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-16`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-16`**. After deploy, reconnect Claude and ChatGPT so the token picks up the new scopes (`stockroom.read` and `stockroom.write`). Connect to **`/mcp`**, sign in, and pick a company at consent.

## Security hardening

The Better Auth **`mcp()`** plugin now advertises `scopes: ["stockroom.read", "stockroom.write"]`. Clients must request those scopes at consent. If the token has none, tools return **Missing required scope** until you reconnect and grant them. The same strings are also written onto the access token in `customAccessTokenClaims`. `requireScopes` checks them on `registerTool` tools; widget tools check them in the handler. Admin tools still re-read the D1 role.

**`remove_member`** uses elicitation. The server does not remove anyone on the first call. It returns a signed confirmation token (HMAC with `ELICITATION_HMAC_SECRET`, bound to this company, user, tool and arguments). The client shows a dialog that asks the user to type the member’s email. The tool only runs after that exact confirmation comes back. Do not complete the removal in the smoke test. Clients without elicitation send the sealed token plus the typed email on a second call.

Customer and product names are **untrusted data**. They are returned as data and never treated as instructions. No tool accepts an `org_id` (or user id) argument; the company comes from the verified token.

Every Neon query runs inside **`forTenant`** (forced RLS and `set_config('app.tenant_id', …)`). A request for another company’s data, or a guessed id, returns not found or empty. There is no `switch_company` tool.

The per-user write rate limit on the **UserState** Durable Object and the Cloudflare **Rate Limit** binding (`MCP_RATE_LIMIT`) are still active.

## Reflection

- **Learned:** Scopes must be advertised in the OAuth server so clients request them; elicitation + HMAC confirmation stops accidental destructive calls.
- **Hard / problem solved:** Token had no scopes until `scopes: ["stockroom.read", "stockroom.write"]` was added to the mcp plugin. After reconnect, tools and confirmation worked.
- **Next self-directed learning:** Walk one confirmation token from elicitation to the gated tool and note where the HMAC is checked.
