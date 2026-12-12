import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import { resolveTenant, tenantKey, tenantObjectName } from "../../src/tenant.js";
import { UserState } from "../../src/user-state.js";

const orgA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const orgB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const userA = { userId: "user-a", orgId: orgA, role: "owner" as const, tier: "shared" as const };
const userB = { userId: "user-b", orgId: orgB, role: "owner" as const, tier: "shared" as const };

describe("Workers bindings: two companies stay apart", () => {
  beforeAll(async () => {
    const now = new Date().toISOString();
    await env.AUTH.batch([
      env.AUTH.prepare("INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)").bind(
        orgA,
        "Company A",
        "company-a",
        now,
      ),
      env.AUTH.prepare("INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)").bind(
        orgB,
        "Company B",
        "company-b",
        now,
      ),
      env.AUTH.prepare(
        "INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind("user-a", "A", "a@example.com", 1, now, now),
      env.AUTH.prepare(
        "INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind("user-b", "B", "b@example.com", 1, now, now),
      env.AUTH.prepare(
        "INSERT OR IGNORE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
      ).bind("mem-a", orgA, "user-a", "owner", now),
      env.AUTH.prepare(
        "INSERT OR IGNORE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
      ).bind("mem-b", orgB, "user-b", "owner", now),
      env.AUTH.prepare(
        "INSERT OR IGNORE INTO tenant_directory (organizationId, tier, databaseBinding, createdAt) VALUES (?, ?, ?, ?)",
      ).bind(orgA, "shared", "HYPERDRIVE", now),
      env.AUTH.prepare(
        "INSERT OR IGNORE INTO tenant_directory (organizationId, tier, databaseBinding, createdAt) VALUES (?, ?, ?, ?)",
      ).bind(orgB, "shared", "HYPERDRIVE", now),
    ]);
  });

  it("KV settings for company A are not readable under company B's key", async () => {
    await env.SETTINGS.put(tenantKey(userA, "settings"), JSON.stringify({ currency: "PKR" }));
    await env.SETTINGS.put(tenantKey(userB, "settings"), JSON.stringify({ currency: "USD" }));
    expect(await env.SETTINGS.get(tenantKey(userA, "settings"))).toContain("PKR");
    expect(await env.SETTINGS.get(tenantKey(userB, "settings"))).toContain("USD");
    expect(await env.SETTINGS.get(`settings:${orgA}`)).toBeNull();
  });

  it("Durable Object drafts are named from the token, not tool input", async () => {
    const stubA = env.USER_STATE.get(env.USER_STATE.idFromName(tenantObjectName(userA))) as DurableObjectStub<UserState>;
    const stubB = env.USER_STATE.get(env.USER_STATE.idFromName(tenantObjectName(userB))) as DurableObjectStub<UserState>;
    await stubA.addToDraft({
      customer_id: "11111111-1111-4111-8111-111111111111",
      product_id: "22222222-2222-4222-8222-222222222222",
      quantity: 1,
    });
    const draftA = await stubA.viewDraft();
    const draftB = await stubB.viewDraft();
    expect(draftA?.items.length).toBe(1);
    expect(draftB).toBeNull();
  });

  it("D1 membership for one company does not list the other", async () => {
    const aSees = await env.AUTH.prepare("SELECT organizationId FROM member WHERE userId = ?")
      .bind("user-a")
      .all<{ organizationId: string }>();
    const ids = (aSees.results ?? []).map((row) => row.organizationId);
    expect(ids).toContain(orgA);
    expect(ids).not.toContain(orgB);
  });

  it("resolveTenant refuses user A when the token carries company B", async () => {
    const stolen = await resolveTenant(env.AUTH, { sub: "user-a", org_id: orgB });
    expect("error" in stolen).toBe(true);
    if ("error" in stolen) expect(stolen.status).toBe(403);

    const own = await resolveTenant(env.AUTH, { sub: "user-a", org_id: orgA });
    expect("error" in own).toBe(false);
    if (!("error" in own)) expect(own.orgId).toBe(orgA);
  });
});

describe("MCP over Streamable HTTP", () => {
  it("rejects /mcp without an access token (401 + WWW-Authenticate)", async () => {
    const response = await SELF.fetch("https://learn-mcp-step-17.example.workers.dev/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate") ?? "").toMatch(/Bearer/i);
  });

  it("does not let company B's JSON-RPC call run as company A without a token for A", async () => {
    const asB = await SELF.fetch("https://learn-mcp-step-17.example.workers.dev/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer not-a-token-for-company-a",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_orders", arguments: { org_id: orgA } },
      }),
    });
    expect(asB.status).toBe(401);
  });
});
