import { describe, expect, it } from "vitest";

import { isAdmin, type Tenant } from "./tenant.js";

describe("admin tool gate", () => {
  it("rejects members and allows admins and owners", () => {
    const member: Tenant = { userId: "u1", orgId: "org-a", role: "member" };
    const admin: Tenant = { userId: "u2", orgId: "org-a", role: "admin" };
    const owner: Tenant = { userId: "u3", orgId: "org-a", role: "owner" };
    expect(isAdmin(member)).toBe(false);
    expect(isAdmin(admin)).toBe(true);
    expect(isAdmin(owner)).toBe(true);
  });
});
