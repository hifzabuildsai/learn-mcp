# Step 01 notes

**Live MCP URL:** https://learn-mcp-step-01.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT.

## Run locally

From this folder (`step-01-hello-world/`):

```bash
npm install
npm run dev
```

Wrangler prints a local URL (usually `http://127.0.0.1:8787`). The MCP endpoint is **`/mcp`** on that host, for example `http://127.0.0.1:8787/mcp`.

Check types without starting the server:

```bash
npm run typecheck
```

## Test with MCP Inspector

1. Keep `npm run dev` running.
2. Start the [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector), for example:

   ```bash
   npx @modelcontextprotocol/inspector
   ```

3. Connect with **Streamable HTTP** to your local URL, e.g. `http://127.0.0.1:8787/mcp` (or the exact URL Wrangler shows).
4. List tools — you should see `greet` and `get_time`.
5. Call `greet` with `{ "name": "Hifza" }` and `get_time` with `{ "timezone": "Asia/Karachi" }` (or omit `timezone` for UTC).

To smoke-test production without a chat client, point the Inspector at the live URL at the top of this file.

## Deploy

```bash
npm run deploy
```

Wrangler publishes the Worker as `learn-mcp-step-01` on your `*.workers.dev` subdomain. After deploy, clients use:

`https://learn-mcp-step-01.<your-subdomain>.workers.dev/mcp`

(Replace with your current URL if the subdomain changes.)

## Tools

| Tool | Input | What it does |
|------|--------|----------------|
| **`greet`** | `name` (required string) | Returns a short welcome message: “Hello, {name}! Welcome to Stockroom.” Read-only. |
| **`get_time`** | `timezone` (optional IANA string, e.g. `Asia/Karachi`) | Returns the current date and time in that zone, or UTC if omitted. Invalid timezone names return a clear error (`isError: true`). Read-only. |

The server is stateless: `createMcpHandler` is created once at module load, but a new `McpServer` and tool registrations are built on **every** request inside `createServer()`.

## Reflection

- **Learned:** A remote MCP server is just a Worker exposing Streamable HTTP at `/mcp`; tools are plain functions with Zod schemas and descriptions the model uses to choose what to call.
- **Hard / problem solved:** `npm run typecheck` failed until I limited `tsconfig` to `lib: ["ES2022"]` so Workers types from `wrangler types` did not fight with browser `lib.dom` types.
- **Next self-directed learning:** Add the Vitest concurrency test from the step README, then wire the live URL in Claude and ChatGPT and try prompts that force the model to pick `get_time` vs `greet`.