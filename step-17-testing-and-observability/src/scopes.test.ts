import { describe, expect, it } from "vitest";

import { SCOPE_ADMIN, SCOPE_READ, SCOPE_WRITE, allowTool, scopesForRole } from "./scopes.js";

const member = { userId: "u1", orgId: "o1", role: "member" as const, tier: "shared" as const };
const admin = { ...member, role: "admin" as const };

describe("scopes per tool vs live role", () => {
  it("gives members read and write, admins the admin scope too", () => {
    expect(scopesForRole("member")).toEqual([SCOPE_READ, SCOPE_WRITE]);
    expect(scopesForRole("owner")).toContain(SCOPE_ADMIN);
  });

  it("lets requireScopes-style strings through, then still checks D1 role for admin tools", () => {
    expect(allowTool({ scopes: [SCOPE_READ], needed: SCOPE_READ, tenant: member }).ok).toBe(true);
    expect(allowTool({ scopes: [SCOPE_READ], needed: SCOPE_WRITE, tenant: member }).ok).toBe(false);
    expect(
      allowTool({ scopes: [SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN], needed: SCOPE_ADMIN, tenant: member }).ok,
    ).toBe(false);
    expect(
      allowTool({ scopes: [SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN], needed: SCOPE_ADMIN, tenant: admin }).ok,
    ).toBe(true);
  });
});
