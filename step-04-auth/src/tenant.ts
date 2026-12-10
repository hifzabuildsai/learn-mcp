import { AsyncLocalStorage } from "node:async_hooks";

export type TenantRole = "member" | "admin" | "owner";

export type Tenant = {
  userId: string;
  orgId: string;
  role: TenantRole;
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

export function noteKeyPrefix(orgId: string, userId: string): string {
  return `org:${orgId}:user:${userId}:note:`;
}

export function noteKvKey(orgId: string, userId: string, noteId: string): string {
  return `${noteKeyPrefix(orgId, userId)}${noteId}`;
}

type MembershipRow = {
  organizationId: string;
  role: string;
};

function asRole(value: string): TenantRole {
  if (value === "admin" || value === "owner" || value === "member") return value;
  return "member";
}

/**
 * Company comes from the verified access token (never from tool input).
 * Role is re-read from the membership table on every request so a demotion
 * takes effect on the next call.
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
      "SELECT organizationId, role FROM member WHERE userId = ? AND organizationId = ? LIMIT 1",
    )
    .bind(userId, orgId)
    .first<MembershipRow>();

  if (!row) {
    return {
      error: "You are not a member of the company on this token. Reconnect after an admin restores access.",
      status: 403,
    };
  }

  return { userId, orgId: row.organizationId, role: asRole(row.role) };
}

export function isAdmin(tenant: Tenant): boolean {
  return tenant.role === "admin" || tenant.role === "owner";
}