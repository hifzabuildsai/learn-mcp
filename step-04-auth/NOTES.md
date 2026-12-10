# Step 04 notes

**Live MCP URL:** https://learn-mcp-step-04.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-04-auth/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored): set `BETTER_AUTH_SECRET` to a long random value (`openssl rand -base64 32`) and `BETTER_AUTH_URL=http://127.0.0.1:8787`.

This step needs its **own** KV namespace (`NOTES`) and D1 database (`AUTH` / `learn-mcp-step-04-auth`), not step 03’s. If `wrangler.jsonc` still has placeholders:

```bash
npx wrangler kv namespace create learn-mcp-step-04-notes
npx wrangler kv namespace create learn-mcp-step-04-notes --preview
npx wrangler d1 create learn-mcp-step-04-auth
```

Paste the ids into `wrangler.jsonc`, then apply Better Auth’s schema:

```bash
npx wrangler d1 migrations apply learn-mcp-step-04-auth --local
```

Then:

```bash
npm run typecheck
npm test
npm run dev
```

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`. Auth HTTP lives under `/api/auth` and `/.well-known/`.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Full tool checks (notes + `list_company_members`) need a signed-in session, so smoke-test those in **Claude** and **ChatGPT** against the live URL. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev` (local fetches can hit a bot-check 403).

## Deploy

Put the production secret and public Worker URL on the account (not in git):

```bash
npx wrangler d1 migrations apply learn-mcp-step-04-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-04.stockroom-hifza.workers.dev` (no trailing slash). Then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-04`**. Connect Claude/ChatGPT to **`/mcp`** on that host and complete sign-in + consent so the client is redirected back with an authorization code.

## Better Auth, D1, organizations, and per-user notes

**Better Auth** is the OAuth authorization server inside this Worker (`mcp()` from `@better-auth/mcp`, plus `cimd()` for Client ID Metadata Documents and `jwt()` for access tokens). Claude and ChatGPT register as clients, send the user to `/sign-in`, then `/consent`, then back to the host. `requireMcpAuth` wraps `/mcp` so tools only run with a verified token.

**D1** (`AUTH`) stores only auth data: users, sessions, OAuth clients, and organization membership. It is not the notes store.

The **organization plugin** puts every user in a company (a tenant) with a role (`owner` / `admin` / `member`). A first sign-in creates a personal company. The **company id** in tools comes from the token (`org_id`), never from a tool argument. The **role** is re-read from the `member` table on every request so a demotion takes effect on the next call.

**Notes** stay in Workers KV, but every key is scoped:

`org:<orgId>:user:<userId>:note:<noteId>`

List/get/create/delete only walk that prefix, so one user cannot read another user’s notes even if they guess the UUID. `list_company_members` is admin/owner-only and returns a 403-style error for members.

## Reflection

- **Learned:** Identity for every tool has to come from the verified OAuth token (user + `org_id`), with the role looked up in D1 on each request, and KV keys prefixed `org:…:user:…:note:…` so tenancy is in the key itself, not in a tool argument the model could invent.
- **Hard / problem solved:** The OAuth custom pages kept dropping the signed query (`sig` / `ba_param`). Rebuilding it with `URLSearchParams` broke the signature, and treating a missing consent `url` as `new URL(undefined)` sent the browser to `/undefined`. Passing the original query through unchanged and only redirecting when the response has a real URL closed the loop back to Claude/ChatGPT.
- **Next self-directed learning:** Walk one token from consent to a `create_note` call and write down which claim is `org_id` vs which row in D1 is the role, then start step 05 with that tenant id on Neon instead of KV.
