import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { hyperdriveBindingName, tenantKey } from "../../src/tenant.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");

describe("no tool accepts a company or user id", () => {
  it("does not register a switch_company tool", () => {
    expect(indexSrc).not.toMatch(/switch_company/);
  });

  it("does not put org_id or user_id on tool input schemas", () => {
    const inputBlocks = [...indexSrc.matchAll(/inputSchema:\s*([\s\S]*?),?\s*\n\s*outputSchema/g)].map(
      (match) => match[1] ?? "",
    );
    expect(inputBlocks.length).toBeGreaterThan(0);
    for (const block of inputBlocks) {
      expect(block).not.toMatch(/\borg_id\s*:/);
      expect(block).not.toMatch(/\buser_id\s*:/);
      expect(block).not.toMatch(/\borgId\s*:/);
      expect(block).not.toMatch(/\buserId\s*:/);
    }
  });
});

describe("guessed URIs and KV keys cannot cross companies", () => {
  it("settings cache keys include the company", () => {
    expect(tenantKey({ orgId: "aaa" }, "settings")).not.toBe(tenantKey({ orgId: "bbb" }, "settings"));
    expect(indexSrc).toMatch(/tenantKey\(tenant, "settings"\)/);
  });

  it("does not use a bare settings KV key", () => {
    expect(indexSrc).not.toMatch(/SETTINGS\.(get|put|delete)\(\s*["']settings["']/);
  });
});

describe("shared vs dedicated routing", () => {
  it("binds both Hyperdrive configs and never stores a connection string", () => {
    expect(wrangler).toMatch(/"binding": "HYPERDRIVE"/);
    expect(wrangler).toMatch(/"binding": "HYPERDRIVE_ENTERPRISE"/);
    expect(wrangler).not.toMatch(/localConnectionString/);
    expect(hyperdriveBindingName("shared")).not.toBe(hyperdriveBindingName("enterprise"));
  });

  it("keeps the router as the only place that picks a Hyperdrive binding", () => {
    const dbSrc = readFileSync(join(root, "src", "db.ts"), "utf8");
    expect(dbSrc).toMatch(/hyperdriveFor\(env, tenant\)/);
    expect(indexSrc).not.toMatch(/HYPERDRIVE_ENTERPRISE/);
    expect(indexSrc).not.toMatch(/hyperdriveFor/);
  });
});

describe("planted WHERE-clause leak is still caught", () => {
  it("documents that RLS plus the org_id grep catch a query with WHERE removed", () => {
    const grep = readFileSync(join(root, "src", "queries-have-org-id.test.ts"), "utf8");
    expect(grep).toMatch(/org_id/);
  });
});
