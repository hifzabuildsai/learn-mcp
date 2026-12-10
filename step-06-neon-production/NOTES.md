# Step 06 notes

**Live MCP URL:** https://learn-mcp-step-06.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-06-neon-production/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-06`** branch, role **`neondb_owner`**, **connection pooling off** (`sslmode=require`). Scripts only; the Worker never sees this.
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — same host as the owner URL, user **`stockroom_connector`**, that password. Wrangler uses this for the `HYPERDRIVE` binding during `npm run dev`. Never put it in `wrangler.jsonc`.

This step needs its **own** D1 (`AUTH` / `learn-mcp-step-06-auth`) and its **own** Hyperdrive config. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-06-auth
```

Paste the uuid into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-06-auth --local
npm run migrate
```

`npm run migrate` applies `db/migrations` as the owner (including `CREATE ROLE stockroom_connector WITH LOGIN NOBYPASSRLS`) and then `ALTER ROLE … LOGIN PASSWORD` only. After that, create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-06 --connection-string="postgresql://stockroom_connector:PASSWORD@HOST/neondb?sslmode=require" --caching-disabled
```

Paste the returned id into the `HYPERDRIVE` binding in `wrangler.jsonc`. Then:

```bash
npm run typecheck
npm test
npm run dev
```

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`. After the first sign-in, copy demo sales into your company (seed also calls `set_config`, because FORCE RLS applies to the owner too):

```bash
npm run seed -- <organization-id>
```

The org id is `organization.id` in D1 — the same value as `org_id` on the access token.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Sales tools need a signed-in session, so smoke-test `list_orders` (page with `nextCursor`), `get_sales_summary`, and `create_order` in **Claude** and **ChatGPT** against the live URL. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through the Hyperdrive binding.

```bash
npx wrangler d1 migrations apply learn-mcp-step-06-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-06.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-06`** branch (`npm run migrate` with `OWNER_DATABASE_URL` pointing at that branch), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-06`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, and if the company has no sales rows yet, run `npm run seed -- <org_id>` against the same Neon branch (owner URL, not Hyperdrive).

## Hyperdrive, connector role, RLS, and `forTenant`

**Hyperdrive** sits in front of Neon and pools connections for many short Worker requests. Each tool still opens a cheap `pg.Client` with `env.HYPERDRIVE.connectionString` and closes it; the real Postgres sessions live in Hyperdrive. Query caching is **off** (`--caching-disabled`): the cache keys on query text, not on `app.tenant_id`, so `SELECT … LIMIT 20` from company A must not be served to company B.

**Least-privilege role.** Migrations and seed use `neondb_owner` (`OWNER_DATABASE_URL`). The Worker uses `stockroom_connector`, created in SQL (`CREATE ROLE … LOGIN NOBYPASSRLS`), not in the Neon console (console roles join `neon_superuser` and get `BYPASSRLS`, which skips every policy). The connector can `SELECT/INSERT/UPDATE/DELETE` on `sales` and `SELECT` on `staging`; it cannot change the schema. `TRUNCATE` is revoked because RLS does not apply to it. The password is set in `migrate.mjs` with `ALTER ROLE … LOGIN PASSWORD` only — naming `SUPERUSER` / `NOBYPASSRLS` on `ALTER ROLE` needs a superuser, and `neondb_owner` is not one.

**Row-level security.** Every business table (`sales.*` and the staging walk) has `ENABLE` + `FORCE ROW LEVEL SECURITY` and one policy `tenant_isolation` **FOR ALL**:

`USING (org_id::text = current_setting('app.tenant_id', true))`  
`WITH CHECK` the same.

`USING` hides other companies on read/update/delete. `WITH CHECK` refuses writing a row for another company. `current_setting(..., true)` returns null when unset, so a query with no company set matches nothing (fail closed). `FORCE` makes that true even for the table owner. Missing vs other-company rows both return **`Not found.`**

**`forTenant`.** The company comes from the verified token (`requireTenant()`), never from a tool argument. The helper `BEGIN`s, runs `SELECT set_config('app.tenant_id', $1, true)`, runs the tool body, then `COMMIT`s (or `ROLLBACK`s). The `true` is transaction-local, so a pooled connection cannot leak the last tenant. `create_order` inserts the header and lines in that same transaction and copies `products.list_price` into `order_items.unit_price`. Seed does the same `set_config` around its read of the demo org and its write of the target org.

**Which check catches which planted bug (lesson 19.12):**

1. Policy `WITH CHECK (true)` — data matrix write probe (`rls.integration.test.ts`): insert as company B with A’s `org_id` must fail.
2. Query outside `forTenant` — matrix “own company sees own rows” plus the grep that `index.ts` never builds a `Client`.
3. Tool query with no `org_id` in `WHERE` — the matrix stays green because RLS still hides the other company’s rows. Only `queries-have-org-id.test.ts` fails. That is the bug a data matrix cannot catch.

## Reflection

- **Learned:** The database has to enforce the company, not just the tool: Hyperdrive pools without caching query text across tenants, a SQL-created connector with `NOBYPASSRLS` cannot skip policies, and `forTenant` sets `app.tenant_id` for one transaction so a pooled connection cannot leak the last org.
- **Hard / problem solved:** `npm run migrate` died with “permission denied to alter role” because `ALTER ROLE … NOSUPERUSER` / `NOBYPASSRLS` needs a superuser and `neondb_owner` is not one. Creating the role with `LOGIN NOBYPASSRLS` only, then setting `LOGIN` + password, was the fix — not copying a console role, which would have gotten `BYPASSRLS`.
- **Next self-directed learning:** Re-read the data matrix vs the `org_id` grep until I can explain in my own words why a missing `WHERE org_id` still looks “isolated”, then start step 07 with one tenant context per request and dedicated databases as a tier, not a `switch-company` tool.
