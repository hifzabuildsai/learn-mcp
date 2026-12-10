# Step 08 notes

**Live MCP URL:** https://learn-mcp-step-08.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-08-semantic-search-pgvector/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-08`** branch (created from **`step-07`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`; Wrangler would use that for deploys)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-08-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-08-settings`), and Hyperdrive config. The **`AI`** binding is already in `wrangler.jsonc` (no extra create command). There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-08-auth
npx wrangler kv namespace create learn-mcp-step-08-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-08-auth --local
npm run migrate
```

`npm run migrate` applies the numbered Neon migrations to **every** tenant database in `.dev.vars`, including **0008** (`CREATE EXTENSION vector`, `policy_documents`, `policy_passages`, product `description_embedding`). Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-08 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. Then:

```bash
npm run typecheck
npm test
$env:EMBEDDER="test"; npm run embed
$env:EMBEDDER="test"; npm run eval:retrieval
npm run seed -- <organization-id>
npm run dev
```

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`. Unset `EMBEDDER` and set the Workers AI token when you want the measured `bge-m3` run, then `npm run embed` and `npm run eval:retrieval` again.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Search tools need a signed-in session, so smoke-test `search_sales_policy` (a discount-cap question should cite a document and line; an off-topic question should abstain), `find_products`, and an admin `add_policy_document` in **Claude** and **ChatGPT** against the live URL. Confirm a second company never sees the first company’s passages. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-08-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-08.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-08`** branch with `npm run migrate`, embed passages (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-08`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, seed that org if it has no sales rows yet, and ask a policy question that should cite or abstain.

## Search, abstain, and pgvector

**pgvector** is a Postgres extension (`CREATE EXTENSION vector`) on the same Neon branch as the sales tables. Passages and product descriptions store a **`vector(1024)`** embedding from Workers AI **`@cf/baai/bge-m3`** (or the deterministic test embedder when `EMBEDDER=test`). Forced RLS still applies: `org_id` must match `app.tenant_id`, and search SQL always filters `org_id = $1` inside `forTenant`. There is no separate vector database.

**`search_sales_policy`** embeds the question with the **same model** as the stored passages, then finds the three nearest rows with cosine distance (`embedding <=> $query`). Similarity is `1 - distance`. Each hit cites **document, line, and content**.

If **no** hit reaches **`POLICY_SIMILARITY_THRESHOLD` (0.32)**, the tool returns **`abstained: true`**, an empty list, and a message telling the model to say the policies do not cover the question — not the nearest wrong rule. Demo company discount cap is 15%; the other sample company is 8%. Off-topic questions (for example chess in Antarctica) abstain.

`find_products` does the same nearest-neighbour search on `products.description_embedding`. `add_policy_document` (admin) splits numbered `1. …` rules, embeds them, and replaces that title in one transaction.

## Reflection

- **Learned:** Search lives in the same Neon tables and the same RLS as sales — pgvector is an add-on, not a second database — and the model that embeds the question has to be the same one that embedded the passages, or the ranking is noise.
- **Hard / problem solved:** Closest neighbour is not always a real answer. I set the abstain threshold at 0.32 so a miss returns “we don’t cover this” instead of citing a nearby rule, and the 12-question set (with the test embedder) is what proved the cutoff rather than guessing it.
- **Next self-directed learning:** Re-run the evals on live bge-m3 (not the test embedder), write down found-in-top-three vs abstentions, and decide whether a later step’s hybrid search would actually move those numbers.
