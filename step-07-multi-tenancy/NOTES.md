# Step 07 notes

**Live MCP URL:** https://learn-mcp-step-07.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-07-multi-tenancy/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-07`** branch, role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database (or sibling branch), same owner role, pooling off.
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user

This step needs its **own** D1 (`learn-mcp-step-07-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-07-settings`), and Hyperdrive config(s). There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-07-auth
npx wrangler kv namespace create learn-mcp-step-07-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-07-auth --local
npm run migrate
```

`npm run migrate` applies the numbered Neon migrations to **every** tenant database in `.dev.vars` (shared, and enterprise when `ENTERPRISE_OWNER_DATABASE_URL` is set). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-07 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
npx wrangler hyperdrive create learn-mcp-step-07-enterprise --connection-string="postgresql://stockroom_connector:PASSWORD@ENTERPRISE_HOST/enterprise?sslmode=require" --caching-disabled
```

Paste the ids into `HYPERDRIVE` and `HYPERDRIVE_ENTERPRISE`. Then:

```bash
npm run typecheck
npm test
npm run dev
```

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`, invitations are `/invitations`. After the first sign-in, copy demo sales into your company:

```bash
npm run seed -- <organization-id>
```

The org id is `organization.id` in D1 — the same value as `org_id` on the access token. Promote a company to enterprise in D1 (`tenant_directory`), then seed that org with `TARGET_DATABASE_URL` pointing at the dedicated owner URL. See `TENANCY.md`.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Sales and company tools need a signed-in session, so smoke-test `list_my_companies`, `list_orders`, `get_company_settings`, and an admin `update_company_settings` in **Claude** and **ChatGPT** against the live URL. Confirm a member is refused on admin tools, and that asking for another company’s order by id returns the same **Not found.** ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-07-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-07.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-07`** branch (and the dedicated database) with `npm run migrate`, then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-07`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, and seed that org if it has no sales rows yet. To work in another company, **reconnect** and pick it at consent — there is no switch-company tool.

## Tenant module, router, and company tools

**Tenant module.** `resolveTenant` runs once per `/mcp` request after the OAuth token is verified. `orgId` and `userId` come from the token (`org_id`, `sub`), never from a tool argument. Membership and role are re-read from D1 on every call, so a removed member or a demoted admin loses access on the next request even if the JWT is still valid. `tier` (`shared` | `enterprise`) comes from `tenant_directory`. That `{ orgId, userId, role, tier }` is stored on `AsyncLocalStorage` and read with `requireTenant()`.

Helpers for later steps: `tenantKey(ctx, "settings")` → `org:<orgId>:settings`; `tenantObjectName(ctx)` → `org:<orgId>:user:<userId>`; `TenantEnvelope` `{ orgId, userId, requestId }` for queues, Workflows, tasks and events (re-check membership before a write).

**Router.** `hyperdriveFor` is the only place that picks a database. Shared companies use `HYPERDRIVE` (RLS on the shared branch). Enterprise companies use `HYPERDRIVE_ENTERPRISE` (their own Neon database, same migrations). Tools only call `forTenant`; they never branch on tier.

**Company tools.** `list_my_companies` lists memberships and tells the user to reconnect to switch. `get_company_settings` / `update_company_settings` (admin) store currency, fiscal month and sales threshold in Neon under RLS and cache them in KV under the tenant key (cache cleared on update). `invite_member` / `remove_member` (admin) write D1; the server sends no email — the invitee signs in and accepts at `/invitations` only if their verified email matches. Full comparison and test map: `TENANCY.md`.

## Reflection

- **Learned:** One request has one tenant context from the verified token (company, user, role, tier), membership is checked again on every call, and tools never take an `org_id` — to work in another company you reconnect and pick it at consent.
- **Hard / problem solved:** Shared vs dedicated looked like an `if (tier)` in every tool until the router hid it behind `forTenant`. Settings in KV also had to start with `org:<orgId>:`, otherwise the second company would have seen the first company’s cache.
- **Next self-directed learning:** Walk one envelope (`orgId`, `userId`, `requestId`) and write down where step 08’s search must still re-check the company, then add pgvector passages under the same RLS instead of a separate vector database.
