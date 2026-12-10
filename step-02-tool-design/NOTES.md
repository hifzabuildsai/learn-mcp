# Step 02 notes

**Live MCP URL:** https://learn-mcp-step-02.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT.

## Run locally

From this folder (`step-02-tool-design/`):

```bash
npm install
npm run typecheck
npm run dev
```

`wrangler.jsonc` must bind the **`NOTES`** KV namespace (`id` for deploy, `preview_id` for local dev). If those are missing, create them once:

```bash
npx wrangler kv namespace create learn-mcp-step-02-notes
npx wrangler kv namespace create learn-mcp-step-02-notes --preview
```

Paste the returned ids into `wrangler.jsonc`, then run `npm run dev` again.

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`**, e.g. `http://127.0.0.1:8787/mcp`.

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector):

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to `http://127.0.0.1:8787/mcp` (or the URL Wrangler shows).
4. List tools — expect `list_notes`, `get_note`, `create_note`, `delete_note`.
5. Suggested flow:
   - `create_note` with a title and body
   - `list_notes` to see the id
   - `get_note` with that id
   - `delete_note` with the same id
6. Try `get_note` with a bad id and confirm the error suggests `list_notes`.

For production smoke tests, use the live URL at the top of this file.

## Deploy

```bash
npm run deploy
```

Wrangler publishes **`learn-mcp-step-02`** on your `*.workers.dev` subdomain. Notes persist in the production KV namespace bound as `NOTES`.

## Notes tools and Workers KV

| Tool | When to use | Hints |
|------|-------------|--------|
| **`list_notes`** | Browse titles and ids, find a note before opening it | `readOnlyHint`; optional `sort` enum and `limit` |
| **`get_note`** | Read one note’s full body by id | `readOnlyHint`; not found → suggest `list_notes` |
| **`create_note`** | Save a new sales-call / account note | Returns id for follow-up calls |
| **`delete_note`** | Remove a note permanently | `destructiveHint`; not found → suggest `list_notes` |

Each tool returns a short **text** summary plus **`structuredContent`** for reliable parsing.

**Why KV (not Worker memory):** Cloudflare runs many copies of the Worker. Anything stored in module-level variables or a single long-lived `McpServer` can disappear or leak between requests. Workers KV is a shared store every isolate can read, so notes survive across calls and deploys. KV is eventually consistent, which is fine for demo notes; real business data moves to Neon in later steps.

The MCP handler is still stateless: `createMcpHandler` is created once, but a fresh `McpServer` is built per request; only KV holds durable note data.

## Reflection

- **Learned:** Tool names, descriptions, and Zod schemas are the real API—the model never sees my TypeScript, so splitting read vs write tools and adding annotations (`readOnlyHint`, `destructiveHint`) shapes what hosts auto-approve.
- **Hard / problem solved:** Getting local dev to see the same notes as deploy meant creating both production and preview KV namespaces and wiring `id` / `preview_id` in `wrangler.jsonc` before `npm run dev` would talk to KV at all.
- **Next self-directed learning:** Do the step README’s bad-vs-good tool comparison, then test five natural-language prompts in Claude and ChatGPT without naming tools, and tweak descriptions if the model picks the wrong one.