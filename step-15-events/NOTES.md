# Step 15 notes

**Live MCP URL:** https://learn-mcp-step-15.stockroom-hifza.workers.dev/mcp

Use this URL when you add the server as a custom connector in Claude or as a custom MCP server in ChatGPT. The host runs OAuth; `/mcp` rejects calls without a valid access token.

## What this step adds

The sales server now emits two MCP Events (`io.modelcontextprotocol/events`): **`order.created`** (order ID, total, customer name) and **`sales.threshold_reached`** (month, total, threshold). Payloads stay small and treat names as data, not instructions.

Each event is written to `sales.event_outbox` in the **same Neon transaction** as the order (`create_order`, `submit_draft`, and a successful import row). After COMMIT, the Worker publishes the event IDs on **`learn-mcp-step-15-events`** so a slow webhook never blocks the tool. A rolled-back order never notifies anyone; a failed send after COMMIT is retried from unpublished outbox rows. Every event has a stable ID (`order:<orgId>:<orderId>` / `threshold:<orgId>:<month>:<threshold>`) so a duplicate delivery is ignored.

Subscriptions and last-threshold state live in each user’s **UserState** Durable Object (`org:<orgId>:user:<userId>` from the token). Delivery carries the step-7 tenant envelope, lists current D1 members of that company only, and re-checks membership before a webhook POST (https, public host, no redirects, Standard Webhooks HMAC). Poll is supported; push is not advertised because a Worker cannot hold a connection.

Clients without the Events extension call **`list_recent_events`**, which reads the same outbox through `forTenant`. Another company’s events never appear.

**Client support** ([extension matrix](https://modelcontextprotocol.io/extensions/client-matrix), checked 12 Dec 2026): Claude (web), Claude Desktop and Claude Code do **not** list Events yet — the rest of the server still works there, and `list_recent_events` is the fallback. ChatGPT lists **webhook-only** Events. Prove an event in ChatGPT with a webhook subscription when you test; in Claude, show `list_recent_events` after `create_order` (and a note that poll/push/webhook are not in Claude yet).

## Reflection

- **Learned:** Events let the server tell the client when the business changed, instead of the model polling a tool. The write still belongs in Neon; the outbox plus a Queue is how you notify without blocking `create_order`. Subscriptions belong on the per-user Durable Object, and delivery has to re-check the company at that moment.
- **Hard / problem solved:** SDK v2 has no Events runtime, so `events/list|poll|subscribe|unsubscribe` are intercepted at `/mcp` after auth, the same way Tasks were. Getting outbox and order in one transaction, then enqueue only after COMMIT, was the part that had to be right — otherwise a rollback would still fire, or a crash after insert would lose the event. Fan-out from UserState meant listing current members and dropping anyone who had left.
- **Next self-directed learning:** In step 16, harden this server the way a client would: tokens, least privilege, elicitation for destructive work, injection in event payloads, and an audit trail, using the book’s securing-connectors lessons and the step 16 threat model.
