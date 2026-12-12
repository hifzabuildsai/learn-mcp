import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { tenantObjectName } from "../../src/tenant.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const userStateSrc = readFileSync(join(root, "src", "user-state.ts"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");

describe("Durable Object naming stays on the verified tenant", () => {
  it("uses tenantObjectName + idFromName, never a tool-input user id", () => {
    expect(userStateSrc).toMatch(/idFromName\(tenantObjectName\(tenant\)\)/);
    expect(indexSrc).toMatch(/userStateFor\(env, tenant\)/);
    expect(indexSrc).not.toMatch(/idFromName\(/);
    const addToDraft = indexSrc.match(/"add_to_draft"[\s\S]*?inputSchema:\s*([\s\S]*?),\s*\n\s*outputSchema/);
    expect(addToDraft?.[1]).not.toMatch(/\buserId\s*:/);
    expect(addToDraft?.[1]).not.toMatch(/\buser_id\s*:/);
  });

  it("binds UserState with a SQLite class migration", () => {
    expect(wrangler).toMatch(/"class_name": "UserState"/);
    expect(wrangler).toMatch(/"new_sqlite_classes": \["UserState"\]/);
  });

  it("keeps two companies with the same user id on different objects", () => {
    expect(tenantObjectName({ orgId: "acme", userId: "u1" })).not.toBe(
      tenantObjectName({ orgId: "beta", userId: "u1" }),
    );
  });
});
