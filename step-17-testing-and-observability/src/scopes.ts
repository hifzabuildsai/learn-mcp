import { AsyncLocalStorage } from "node:async_hooks";

import { requireScopes } from "@modelcontextprotocol/server";

import type { Tenant, TenantRole } from "./tenant.js";

/**
 * OAuth scopes on the access token. requireScopes (SDK v2) checks that the
 * token lists these strings on AuthInfo.scopes. It does **not** re-read the
 * member row, so a demotion after the token was issued still needs our D1
 * role check (isAdmin / mayApproveReport / decideImportAction).
 */
export const SCOPE_READ = "stockroom.read";
export const SCOPE_WRITE = "stockroom.write";
export const SCOPE_ADMIN = "stockroom.admin";

export const ALL_SCOPES = [SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN] as const;

export const requireReadScope = requireScopes(SCOPE_READ);
export const requireWriteScope = requireScopes(SCOPE_WRITE);
export const requireAdminScope = requireScopes(SCOPE_ADMIN);

export function scopesForRole(role: TenantRole): string[] {
  if (role === "admin" || role === "owner") {
    return [SCOPE_READ, SCOPE_WRITE, SCOPE_ADMIN];
  }
  return [SCOPE_READ, SCOPE_WRITE];
}

const scopeStore = new AsyncLocalStorage<readonly string[]>();

export function runWithScopes<T>(scopes: readonly string[], fn: () => T): T {
  return scopeStore.run(scopes, fn);
}

export function currentScopes(): readonly string[] {
  return scopeStore.getStore() ?? [];
}

export function hasScope(scopes: readonly string[], needed: string): boolean {
  return scopes.includes(needed);
}

export function forbiddenScopeMessage(scope: string): string {
  return `Forbidden (403): this token does not include ${scope}. Reconnect and grant that scope, or use a tool your role allows.`;
}

/**
 * Runtime check used by tool handlers. requireScopes already ran if the SDK
 * populated AuthInfo; we still check the JWT scopes we parsed and, for admin
 * tools, the live D1 role.
 */
export function allowTool(args: {
  scopes: readonly string[];
  needed: typeof SCOPE_READ | typeof SCOPE_WRITE | typeof SCOPE_ADMIN;
  tenant: Tenant;
}): { ok: true } | { ok: false; message: string } {
  if (!hasScope(args.scopes, args.needed)) {
    return { ok: false, message: forbiddenScopeMessage(args.needed) };
  }
  if (args.needed === SCOPE_ADMIN && args.tenant.role !== "admin" && args.tenant.role !== "owner") {
    return {
      ok: false,
      message: "Forbidden (403): this tool is for company admins. Membership is re-checked on every call.",
    };
  }
  return { ok: true };
}
