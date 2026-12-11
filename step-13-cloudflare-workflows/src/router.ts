import type { IsolationTier, Tenant } from "./tenant.js";
import { hyperdriveBindingName } from "./tenant.js";

export type HyperdriveEnv = {
  HYPERDRIVE: Hyperdrive;
  HYPERDRIVE_ENTERPRISE: Hyperdrive;
};

/**
 * The one place that turns a tenant into a database connection.
 * Tools call forTenant() and never branch on tier themselves.
 */
export function hyperdriveFor(env: HyperdriveEnv, tenant: Pick<Tenant, "tier">): Hyperdrive {
  return env[hyperdriveBindingName(tenant.tier)];
}

export function describeRoute(tier: IsolationTier): string {
  return tier === "enterprise"
    ? "dedicated Neon database (HYPERDRIVE_ENTERPRISE)"
    : "shared Neon database with RLS (HYPERDRIVE)";
}
