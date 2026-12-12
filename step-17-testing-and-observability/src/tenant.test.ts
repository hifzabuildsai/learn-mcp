import { describe, expect, it } from "vitest";

import {
  hyperdriveBindingName,
  isAdmin,
  isUuid,
  resolveTenant,
  tenantEnvelope,
  tenantKey,
  tenantObjectName,
  type Tenant,
} from "./tenant.js";

describe("admin tool gate", () => {
  it("rejects members and allows admins and owners", () => {
    const member: Tenant = { userId: "u1", orgId: "org-a", role: "member", tier: "shared" };
    const admin: Tenant = { userId: "u2", orgId: "org-a", role: "admin", tier: "shared" };
    const owner: Tenant = { userId: "u3", orgId: "org-a", role: "owner", tier: "enterprise" };
    expect(isAdmin(member)).toBe(false);
    expect(isAdmin(admin)).toBe(true);
    expect(isAdmin(owner)).toBe(true);
  });
});

describe("tenant-scoped helpers", () => {
  const a: Tenant = { userId: "user-a", orgId: "org-a", role: "owner", tier: "shared" };
  const b: Tenant = { userId: "user-b", orgId: "org-b", role: "owner", tier: "enterprise" };

  it("builds KV keys that cannot collide across companies", () => {
    expect(tenantKey(a, "settings")).toBe("org:org-a:settings");
    expect(tenantKey(b, "settings")).toBe("org:org-b:settings");
    expect(tenantKey(a, "settings")).not.toBe(tenantKey(b, "settings"));
  });

  it("names Durable Objects with org and user", () => {
    expect(tenantObjectName(a)).toBe("org:org-a:user:user-a");
    expect(tenantObjectName(a)).not.toBe(tenantObjectName(b));
  });

  it("never shares an object when two companies reuse the same user id", () => {
    const sameUserA: Tenant = { userId: "shared-user", orgId: "org-a", role: "member", tier: "shared" };
    const sameUserB: Tenant = { userId: "shared-user", orgId: "org-b", role: "member", tier: "enterprise" };
    expect(tenantObjectName(sameUserA)).toBe("org:org-a:user:shared-user");
    expect(tenantObjectName(sameUserB)).toBe("org:org-b:user:shared-user");
    expect(tenantObjectName(sameUserA)).not.toBe(tenantObjectName(sameUserB));
  });

  it("puts orgId, userId and requestId on the envelope", () => {
    const envelope = tenantEnvelope(a, "req-1");
    expect(envelope).toEqual({ orgId: "org-a", userId: "user-a", requestId: "req-1" });
  });

  it("routes shared and enterprise companies to different Hyperdrive bindings", () => {
    expect(hyperdriveBindingName("shared")).toBe("HYPERDRIVE");
    expect(hyperdriveBindingName("enterprise")).toBe("HYPERDRIVE_ENTERPRISE");
  });
});

function fakeD1(row: Record<string, unknown> | null): D1Database {
  return {
    prepare() {
      return {
        bind() {
          return {
            first: async () => row,
          };
        },
      };
    },
  } as unknown as D1Database;
}

describe("resolveTenant re-checks membership every request", () => {
  it("refuses a removed member even if the token still has org_id", async () => {
    const result = await resolveTenant(fakeD1(null), {
      sub: "user-a",
      org_id: "org-a",
    });
    expect(result).toMatchObject({ status: 403 });
  });

  it("returns the current role so a demoted admin is no longer isAdmin", async () => {
    const result = await resolveTenant(
      fakeD1({ organizationId: "org-a", userId: "user-a", role: "member", tier: "shared" }),
      { sub: "user-a", org_id: "org-a" },
    );
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.userId).toBe("user-a");
    expect(result.orgId).toBe("org-a");
    expect(result.role).toBe("member");
    expect(isAdmin(result)).toBe(false);
    expect(result.tier).toBe("shared");
  });

  it("takes userId and orgId from the membership row, not a leftover session-shaped claim", async () => {
    const result = await resolveTenant(
      fakeD1({
        organizationId: "11111111-1111-4111-8111-111111111111",
        userId: "WKC6HGRwT622RTK0bIC8YFE0ZMBUQMRK",
        role: "owner",
        tier: "shared",
      }),
      { sub: "WKC6HGRwT622RTK0bIC8YFE0ZMBUQMRK", org_id: "11111111-1111-4111-8111-111111111111" },
    );
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(isUuid(result.orgId)).toBe(true);
    expect(isUuid(result.userId)).toBe(false);
    expect(result.userId).toBe("WKC6HGRwT622RTK0bIC8YFE0ZMBUQMRK");
  });

  it("reads enterprise tier from the directory", async () => {
    const result = await resolveTenant(
      fakeD1({ organizationId: "org-b", userId: "user-b", role: "owner", tier: "enterprise" }),
      { sub: "user-b", org_id: "org-b" },
    );
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.tier).toBe("enterprise");
    expect(hyperdriveBindingName(result.tier)).toBe("HYPERDRIVE_ENTERPRISE");
  });

  it("ignores a tool-style org_id that is not on the token", async () => {
    const result = await resolveTenant(
      fakeD1({ organizationId: "org-a", userId: "user-a", role: "owner", tier: "shared" }),
      {
        sub: "user-a",
      },
    );
    expect(result).toMatchObject({ status: 401 });
  });
});
