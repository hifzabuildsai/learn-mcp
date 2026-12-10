# Step 11 notes

**Live MCP URL:** https://learn-mcp-step-11.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-11-durable-objects/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-11`** branch (created from **`step-10`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-11-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-11-settings`), and Hyperdrive config. The **`AI`** binding and the **`USER_STATE`** Durable Object binding are already in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-11-auth
npx wrangler kv namespace create learn-mcp-step-11-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-11-auth --local
npm run migrate
```

`npm run migrate` applies **0010** (`sales.orders.draft_id`, unique per company so `submit_draft` can retry). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-11 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. The Durable Object class migration (`v1` / `new_sqlite_classes: ["UserState"]`) is in `wrangler.jsonc`; Cloudflare applies it on the first `wrangler dev` or `wrangler deploy`. There is no extra CLI for that.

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

Inspector can call the draft tools once you have a token. It will not show you the Durable Object itself. Prove the multi-message draft and the rate-limit error in **Claude** and **ChatGPT**.

Smoke-test, signed in as two different companies (or two users in the same company):

- Add two lines over two messages with `add_to_draft`, then `view_draft`, then `submit_draft` — the order should land in Neon and the draft should clear
- Confirm company A cannot see company B’s draft (same user id in two companies still names two objects)
- Hammer write tools until the **20 calls per minute** limit returns a message that says when to try again, and that retrying sooner will not work
- Some clients run “parallel” calls one after another while the window refills, so ask for enough writes to pass 20 at that pace

Widgets from step 09 and skills from step 10 still apply. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-11-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-11.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-11`** branch with `npm run migrate`, embed passages if needed (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-11`** and applies the `UserState` Durable Object migration with it. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, and build a draft over several messages. In the Cloudflare dashboard: **Workers & Pages → `learn-mcp-step-11` → Durable Objects**.

## UserState, drafts and the rate limit

The `/mcp` handler stays **stateless** (`createMcpHandler`). A Durable Object is not an MCP session: it is one named instance with its own storage, and every request for that name reaches the same object, so reads and writes are strongly consistent.

**Naming.** `UserState` is bound as `USER_STATE`. The name is built only from the verified token, with the step 7 helper, then `idFromName`:

`org:<orgId>:user:<userId>`

Never from a `userId` argument on a tool. Two companies that reuse a user id get two objects, so drafts and counters cannot leak.

**Draft tools.** The object holds a short-lived draft (customer, date, lines). `add_to_draft` / `view_draft` / `clear_draft` / `submit_draft` build an order over several messages. `submit_draft` validates, writes the order to Neon through the same `placeOrder` path as `create_order`, then clears the draft. `sales.orders.draft_id` is unique per company, so a retry after the Neon write (but before the clear) returns the existing order instead of creating a second one. An **alarm** clears a draft left untouched for 24 hours. If no requests arrive, Cloudflare still wakes the object; storage survives eviction, in-memory fields do not.

**Rate limit.** At most **20 write-tool calls per user per rolling minute**, checked at the start of every write. The object takes calls in turn, so two parallel writes cannot both slip through. Over the limit, the tool returns a recoverable error with the time to try again, and says retrying sooner will not work. Cloudflare’s built-in rate-limit binding is approximate and per location; this count has to be exact, so it lives on the object.

Orders remain in Neon. The Durable Object is only for the draft and the counter — small per-key state, not a business database.

## Reflection

- **Learned:** The Worker still answers with no session of its own. The exact per-user draft and write count live in a Durable Object named from the token (`org:<orgId>:user:<userId>`), so every copy of the Worker hits the same storage.
- **Hard / problem solved:** A name taken from tool input would have let the model open someone else’s draft. The rate limit had to sit on that same object, because KV can let two parallel writes both through. `submit_draft` also had to survive a retry after Neon saved the order but before the draft cleared, which is why `draft_id` is unique per company.
- **Next self-directed learning:** In step 12, put a `TenantEnvelope` on every queue message and re-check membership before a write, so a removal mid-import stops the job instead of trusting the role captured when the work began.
