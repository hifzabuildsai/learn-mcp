# Step 05 notes

**Live MCP URL:** https://learn-mcp-step-05.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## Run locally

From this folder (`step-05-relational-databases/`):

```bash
npm install
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (git-ignored): a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`), `BETTER_AUTH_URL=http://127.0.0.1:8787`, and `DATABASE_URL` for the Neon **`step-05-dev`** (or `step-05`) branch, with `sslmode=require`.

This step needs its **own** D1 database (`AUTH` / `learn-mcp-step-05-auth`), not step 04’s, and **no KV** — sales live in Neon. If `wrangler.jsonc` still has a placeholder `database_id`:

```bash
npx wrangler d1 create learn-mcp-step-05-auth
```

Paste the uuid into `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply learn-mcp-step-05-auth --local
npm run migrate
npm run typecheck
npm test
npm run dev
```

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**. Sign-in is `/sign-in`, consent is `/consent`. After the first sign-in, copy demo sales into your company:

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

Sales tools need a signed-in session, so smoke-test `describe_schema`, `answer_business_question` and `compare_designs` in **Claude** and **ChatGPT** against the live URL. ChatGPT’s Client ID Metadata Document is easier to fetch from the **deployed** Worker than from `wrangler dev`.

## Deploy

Put production secrets on the account (not in git):

```bash
npx wrangler d1 migrations apply learn-mcp-step-05-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
npx wrangler secret put DATABASE_URL
```

Use the live origin for `BETTER_AUTH_URL`, e.g. `https://learn-mcp-step-05.stockroom-hifza.workers.dev` (no trailing slash). `DATABASE_URL` is the Neon **`step-05`** branch connection string. Apply migrations to that branch (`npm run migrate` with that URL), then:

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-05`**. Connect Claude/ChatGPT to **`/mcp`**, sign in, and if the company has no sales rows yet, run `npm run seed -- <org_id>` against the same Neon branch.

## 3NF sales schema on Neon (org_id from the token)

KV notes from steps 2–4 are gone. Neon holds **sales**, not notes. Auth still lives in D1. The company on every query comes from the **verified token** (`org_id`), never from a tool argument. Each named question is **fixed SQL** with `WHERE org_id = $1`.

Walkthrough of the migrations:

- **Spreadsheet (`staging.flat_sales`):** one row per order line, but customer name/email/city and product/category/price are copied onto every line. One row even stores `Thermal receipt roll, Inventory labels` in a single cell. Ayesha is Karachi on some rows and Lahore on others (update anomaly).
- **1NF (`staging.sales_1nf`):** one value per cell. That combo row becomes two rows. Customer details still repeat.
- **2NF (`staging.nf2_*`):** product name/category/list price live on `nf2_products`; customer fields stay on the order. Quantity and sale `unit_price` stay on the line.
- **3NF (`sales.*`):** customer city moves to `customers` (Ayesha once, Karachi). Category moves to `categories`. Every primary and foreign key includes `org_id`, so a row cannot point at another company’s row.

**Copy kept on purpose:** `order_items.unit_price` is the price **at sale**. ORD-2025-012 sold a scanner at `11900` while `products.list_price` stays `12500`.

```mermaid
erDiagram
  categories ||--o{ products : contains
  customers ||--o{ orders : places
  products ||--o{ order_items : sold_as
  orders ||--o{ order_items : has
  categories {
    uuid org_id PK
    uuid category_id PK
    text name
  }
  customers {
    uuid org_id PK
    uuid customer_id PK
    text name
    text email
    text city
  }
  products {
    uuid org_id PK
    uuid product_id PK
    uuid category_id FK
    text name
    numeric list_price
  }
  orders {
    uuid org_id PK
    uuid order_id PK
    uuid customer_id FK
    text order_ref
    date ordered_at
  }
  order_items {
    uuid org_id PK
    uuid order_id PK
    uuid product_id PK
    int quantity
    numeric unit_price
  }
```

Read-only tools: `describe_schema`, `answer_business_question` (ten named questions), `compare_designs` (spreadsheet vs 3NF). `list_company_members` is still admin-only on D1.

## Reflection

- **Learned:** Business data belongs in Postgres with 3NF so each fact lives once, while `org_id` on every key (and `$1` in every tool query) keeps companies apart — the model never writes SQL and never chooses the tenant.
- **Hard / problem solved:** I expected to “move notes to Neon”, but this step replaces notes with a sales spreadsheet and a real migration path (flat → 1NF → 2NF → 3NF). Wiring a new D1, a Neon branch, `DATABASE_URL`, and `npm run seed` after sign-in was the gap between a passing typecheck and Claude actually seeing my company’s rows.
- **Next self-directed learning:** Run `compare_designs` for `best_customers` in Claude and write the two-city Ayesha result in my own words, then read how step 06 will put this `pg` client behind Hyperdrive and row-level security so the database, not just the tool, enforces the tenant.
