# Step 03 notes

**Live MCP URL:** https://learn-mcp-step-03.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT.

## Run locally

From this folder (`step-03-resources-and-prompts/`):

```bash
npm install
npm run typecheck
npm run dev
```

`wrangler.jsonc` binds **`NOTES`** to a **step-03-only** KV namespace (not step 02’s). If you still have placeholders:

```bash
npx wrangler kv namespace create learn-mcp-step-03-notes
npx wrangler kv namespace create learn-mcp-step-03-notes --preview
```

Paste `id` and `preview_id` into `wrangler.jsonc`, then run `npm run dev` again.

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**, e.g. `http://127.0.0.1:8787/mcp`.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp` (or the URL Wrangler shows).

**Tools (same as step 02):** `list_notes`, `get_note`, `create_note`, `delete_note` — create a note, list, read, delete.

**Resources:** Run **resources/list** — each note appears as `note://{uuid}` with its title. Pick one URI and **resources/read** to load title + body as plain text.

**Prompts:** Run **prompts/list**, then **prompts/get** for `summarize_notes` (optional `tag` argument).

**List-changed (optional):** With a `subscriptions/listen` stream open in the Inspector, call `create_note` or `delete_note` in another tab/client; subscribed clients should receive `notifications/resources/list_changed`.

Production smoke tests: use the live URL at the top of this file.

## Deploy

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-03`** on your `*.workers.dev` subdomain. Notes and resource listings read from this step’s production `NOTES` KV namespace.

## `note://` resource template

Notes are still in KV, but each note is also exposed as a **resource** at **`note://{id}`** through one **resource template** (`note://{id}`):

- **`resources/list`** — the template’s `list` callback walks KV and returns one entry per note (URI, title, mime type).
- **`resources/read`** — returns the note’s title and body as `text/plain` for that URI.

The **host or user** chooses which `note://` URIs to attach to the chat; the model does not pull resources on its own the way it calls tools. When notes are created or deleted, the server calls **`handler.notify.resourcesChanged()`** so clients listening on **`subscriptions/listen`** can refresh the catalog.

The four **tools** remain for model-driven actions (list, fetch, create, delete).

## `summarize_notes` prompt

**`summarize_notes`** is a **prompt** (user-picked), with an optional **`tag`** / topic argument. It expands into a user message that instructs the model to gather notes via **`list_notes`**, **`get_note`**, and **`resources/read`** on `note://{id}`, then write a short manager-style summary. The server does not run the summary itself—it only supplies the template.

Prompts are still in the MCP spec but rarely used in production; reusable procedures are usually **skills over MCP** (step 10), which the model loads when needed instead of the user picking a slash command.

## Reflection

- **Learned:** MCP has three primitives with different owners—the **model** picks tools, the **user/host** attaches **resources**, and the **user** runs **prompts**—so the same note data can be exposed as KV-backed tools *and* attachable `note://` URIs.
- **Hard / problem solved:** Resource list-change notifications only reach clients on the same module-level handler instance, so I kept `createMcpHandler` at module scope and called `notify.resourcesChanged()` after create/delete instead of rebuilding the handler per request.
- **Next self-directed learning:** Attach a `note://` resource in Claude and run `summarize_notes` in ChatGPT, note what each client shows, then write the step README’s tool vs resource vs prompt table in this file.