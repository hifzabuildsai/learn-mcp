import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const eventsSrc = readFileSync(join(root, "src", "events.ts"), "utf8");
const deliverySrc = readFileSync(join(root, "src", "event-delivery.ts"), "utf8");
const protocolSrc = readFileSync(join(root, "src", "event-protocol.ts"), "utf8");
const userStateSrc = readFileSync(join(root, "src", "user-state.ts"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");
const migration = readFileSync(join(root, "db", "migrations", "0015_event_outbox.sql"), "utf8");

describe("events never cross companies", () => {
  it("scopes outbox SQL to org_id and enables RLS", () => {
    expect(eventsSrc).toMatch(/WHERE org_id = \$1 AND event_id = \$2/);
    expect(eventsSrc).toMatch(/WHERE org_id = \$1 AND published_at IS NULL/);
    expect(eventsSrc).toMatch(/WHERE org_id = \$1\s+ORDER BY created_at DESC/);
    expect(eventsSrc).toMatch(/AND name = \$2/);
    expect(migration).toMatch(/CREATE TABLE sales\.event_outbox/);
    expect(migration).toMatch(/PRIMARY KEY \(org_id, event_id\)/);
    expect(migration).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(migration).toMatch(/org_id::text = current_setting\('app\.tenant_id', true\)/);
  });

  it("fans out only to current same-company members and re-checks membership", () => {
    expect(deliverySrc).toMatch(/SELECT userId FROM member WHERE organizationId = \?/);
    expect(deliverySrc).toMatch(/resolveTenant\(workerEnv\.AUTH/);
    expect(deliverySrc).toMatch(/dropAllSubscriptions/);
    expect(deliverySrc).toMatch(/row\.org_id !== envelope\.orgId/);
  });

  it("stores subscriptions on the per-user Durable Object named from the token", () => {
    expect(userStateSrc).toMatch(/idFromName\(tenantObjectName\(tenant\)\)/);
    expect(protocolSrc).toMatch(/userStateFor\(env, tenant\)\.putSubscription/);
    expect(indexSrc).not.toMatch(/idFromName\(/);
  });

  it("keeps list_recent_events free of company or user arguments", () => {
    const block = indexSrc.match(/"list_recent_events"[\s\S]*?outputSchema: listRecentEventsOutputSchema/)?.[0] ?? "";
    expect(block).toMatch(/list_recent_events/);
    expect(block).not.toMatch(/\borg_id\s*:/);
    expect(block).not.toMatch(/\buser_id\s*:/);
    expect(indexSrc).toMatch(/handleMcpWithEvents/);
    expect(indexSrc).toMatch(/kickUnpublished/);
  });

  it("requires the Events client capability and does not advertise push", () => {
    expect(protocolSrc).toMatch(/EVENTS_EXTENSION in extensions/);
    expect(protocolSrc).toMatch(/events\/list/);
    expect(protocolSrc).toMatch(/events\/poll/);
    expect(protocolSrc).toMatch(/events\/subscribe/);
    expect(protocolSrc).toMatch(/delivery: \["poll", "webhook"\]/);
    expect(protocolSrc).not.toMatch(/delivery: \["poll", "push", "webhook"\]/);
  });
});

describe("this step has its own Events queue", () => {
  it("binds learn-mcp-step-15-events and a dead-letter queue", () => {
    expect(wrangler).toMatch(/"binding": "EVENTS"/);
    expect(wrangler).toMatch(/learn-mcp-step-15-events"/);
    expect(wrangler).toMatch(/learn-mcp-step-15-events-dlq/);
    expect(eventsSrc).toMatch(/learn-mcp-step-15-events/);
  });
});

describe("duplicate deliveries are ignored", () => {
  it("uses stable event ids and an outbox primary key", () => {
    expect(eventsSrc).toMatch(/order:\$\{orgId\}:\$\{orderId\}/);
    expect(eventsSrc).toMatch(/threshold:\$\{orgId\}:\$\{month\}:\$\{threshold\}/);
    expect(eventsSrc).toMatch(/ON CONFLICT \(org_id, event_id\) DO NOTHING/);
    expect(userStateSrc).toMatch(/seen\.includes\(args\.eventId\)/);
  });
});
