# Step 09 notes

**Live MCP URL:** https://learn-mcp-step-09.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-09-generative-ui-mcp-apps/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored):

- a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `BETTER_AUTH_URL=http://127.0.0.1:8787`
- `OWNER_DATABASE_URL` — Neon **`step-09`** branch (created from **`step-08`**), role **`neondb_owner`**, **connection pooling off**. Scripts only; the Worker never sees this.
- `ENTERPRISE_OWNER_DATABASE_URL` — dedicated enterprise database if you still use that tier
- `CONNECTOR_PASSWORD` — another `openssl rand -base64 32`
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — shared host, user **`stockroom_connector`**
- `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE` — dedicated host, same connector user (only if you created that Hyperdrive)
- `WORKERS_AI_API_TOKEN` and `WORKERS_AI_ACCOUNT_ID` — for a live `bge-m3` embed (not `CLOUDFLARE_API_TOKEN`)
- `EMBEDDER=test` — keep this for unit tests and CI so embeddings stay off the network

This step needs its **own** D1 (`learn-mcp-step-09-auth`), **own** KV (`SETTINGS` / `learn-mcp-step-09-settings`), and Hyperdrive config. The **`AI`** binding is already in `wrangler.jsonc`. There is no `DATABASE_URL` on the Worker.

```bash
npx wrangler d1 create learn-mcp-step-09-auth
npx wrangler kv namespace create learn-mcp-step-09-settings
```

Paste the ids into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-09-auth --local
npm run migrate
```

Create Hyperdrive with the **connector** string, pooling off, caching off:

```bash
npx wrangler hyperdrive create learn-mcp-step-09 --connection-string="postgresql://stockroom_connector:PASSWORD@SHARED_HOST/neondb?sslmode=require" --caching-disabled
```

Paste the id into `HYPERDRIVE`. Then:

```bash
npm run typecheck
npm test
$env:EMBEDDER="test"; npm run embed
npm run seed -- <organization-id>
npm run dev
```

`npm run dev` (and `npm run deploy`) run **`build:widgets`** first, so the React screens are bundled into self-contained HTML before Wrangler starts. Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp`.

Without a token you should get **401** plus a `WWW-Authenticate` header that points at protected-resource metadata. That is the intended start of OAuth, not a broken server.

Inspector does **not** render MCP Apps iframes. You should still see the tool’s **text summary** (and structured data). The actual table, chart and form need **Claude** and **ChatGPT** against the live URL.

Smoke-test:

- “Show this company’s recent orders” → **OrdersTable**
- “Chart this month’s sales by product” → **SalesChart**
- “I want to place a new order on screen” → **OrderForm**

Confirm a second company never sees the first company’s rows, and that **Next page** / **Create order** in the widget still go through the host as the signed-in user. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git). Do **not** put `DATABASE_URL` on the Worker — production traffic goes through Hyperdrive.

```bash
npx wrangler d1 migrations apply learn-mcp-step-09-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-09.stockroom-hifza.workers.dev` (no trailing slash). Apply Neon migrations to the **`step-09`** branch with `npm run migrate`, embed passages if this branch is new (`npm run embed`), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-09`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, pick a company at consent, seed that org if it has no sales rows yet, and ask for orders, a sales chart, or an order form.

## MCP Apps widgets

MCP Apps is the open standard for a screen inside the chat. The server registers a self-contained React HTML file as a **`ui://` resource** (`text/html;profile=mcp-app`). A tool points at that resource with **`_meta.ui.resourceUri`**. The host fetches the HTML, renders it in a sandboxed iframe, and pipes the tool result in. Standard `@modelcontextprotocol/ext-apps` only — no Claude-only or ChatGPT-only APIs.

Every tool still returns a **short text summary plus structured data**, so a client without widgets is not empty.

| Widget | Linked tool(s) | What it does |
| --- | --- | --- |
| **OrdersTable** | `list_orders` | Table of this company’s orders. **Next page** calls `list_orders` again through the host. |
| **SalesChart** | `get_sales_summary` | Bar chart of totals by month, product or customer, with a text label on every bar. |
| **OrderForm** | `show_order_form` (open the form) and `create_order` (submit) | Dropdowns of this company’s customers and products. Submit uses `app.callServerTool({ name: "create_order" })`, so tenant checks run again. |

The model picks the screen from the **tool descriptions**. Widgets never take a company id; they show only the signed-in company’s data.

## Reflection

- **Learned:** A widget is not a website — it is a `ui://` resource plus a tool pointer. The host draws the iframe, and a click is still a normal tool call as the signed-in user, with the same tenant checks.
- **Hard / problem solved:** Inspector only shows the text fallback, so I treated that as expected and proved the table, chart and form in Claude and ChatGPT. Bundling React into one HTML file per widget (no CDN) was what stopped a blank iframe.
- **Next self-directed learning:** Watch how Claude vs ChatGPT theme the same widget, then in step 10 put a shared skill plus per-company skills behind the same tenant boundary instead of growing the chat UI.
