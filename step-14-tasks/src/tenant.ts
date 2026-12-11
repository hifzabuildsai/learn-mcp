import { AsyncLocalStorage } from "node:async_hooks";

export type TenantRole = "member" | "admin" | "owner";
export type IsolationTier = "shared" | "enterprise";

export type Tenant = {
  userId: string;
  orgId: string;
  role: TenantRole;
  tier: IsolationTier;
};

/** Carried on queue messages, Workflow params, tasks and events (later steps). */
export type TenantEnvelope = {
  orgId: string;
  userId: string;
  requestId: string;
};

const tenantStore = new AsyncLocalStorage<Tenant>();

export function runWithTenant<T>(tenant: Tenant, fn: () => T): T {
  return tenantStore.run(tenant, fn);
}

export function requireTenant(): Tenant {
  const tenant = tenantStore.getStore();
  if (!tenant) {
    throw new Error("No tenant on this request — /mcp must run behind requireMcpAuth");
  }
  return tenant;
}

type MembershipRow = {
  organizationId: string;
  userId: string;
  role: string;
  tier: string | null;
};

/** Neon business keys (org_id on sales.*). Better Auth user ids are not UUIDs. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

function asRole(value: string): TenantRole {
  if (value === "admin" || value === "owner" || value === "member") return value;
  return "member";
}

function asTier(value: string | null | undefined): IsolationTier {
  return value === "enterprise" ? "enterprise" : "shared";
}

/**
 * Company comes from the verified access token (never from tool input).
 * Membership and role are re-read from D1 on every request so a removal or
 * demotion takes effect on the next call. Tier comes from tenant_directory.
 */
export async function resolveTenant(
  db: D1Database,
  claims: { sub?: unknown; org_id?: unknown },
): Promise<Tenant | { error: string; status: 401 | 403 }> {
  const userId = typeof claims.sub === "string" ? claims.sub : "";
  const orgId = typeof claims.org_id === "string" ? claims.org_id : "";
  if (!userId) {
    return { error: "Access token is missing sub (user id).", status: 401 };
  }
  if (!orgId) {
    return {
      error: "Access token is missing org_id. Sign in again and pick a company at consent.",
      status: 401,
    };
  }

  const row = await db
    .prepare(
      `SELECT m.organizationId as organizationId, m.userId as userId, m.role as role, d.tier as tier
       FROM member m
       LEFT JOIN tenant_directory d ON d.organizationId = m.organizationId
       WHERE m.userId = ? AND m.organizationId = ?
       LIMIT 1`,
    )
    .bind(userId, orgId)
    .first<MembershipRow>();

  if (!row) {
    return {
      error: "You are not a member of the company on this token. Reconnect after an admin restores access.",
      status: 403,
    };
  }

  // IDs come from the membership row, not from leftover token fields (session id, client id).
  return {
    userId: row.userId,
    orgId: row.organizationId,
    role: asRole(row.role),
    tier: asTier(row.tier),
  };
}

export function isAdmin(tenant: Tenant): boolean {
  return tenant.role === "admin" || tenant.role === "owner";
}

/** KV / cache keys: always `org:<orgId>:…` so two companies cannot share an entry. */
export function tenantKey(tenant: Pick<Tenant, "orgId">, ...parts: string[]): string {
  const safe = parts.map((part) => part.replaceAll(":", "_"));
  return ["org", tenant.orgId, ...safe].join(":");
}

/** Durable Object name: `org:<orgId>:user:<userId>` (step 11). Company-wide: pass userId "" and don't. */
export function tenantObjectName(tenant: Pick<Tenant, "orgId" | "userId">): string {
  return `org:${tenant.orgId}:user:${tenant.userId}`;
}

export function tenantEnvelope(
  tenant: Pick<Tenant, "orgId" | "userId">,
  requestId: string = crypto.randomUUID(),
): TenantEnvelope {
  return { orgId: tenant.orgId, userId: tenant.userId, requestId };
}

export function hyperdriveBindingName(tier: IsolationTier): "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE" {
  return tier === "enterprise" ? "HYPERDRIVE_ENTERPRISE" : "HYPERDRIVE";
}
