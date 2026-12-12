import type { Tenant, TenantEnvelope, TenantRole } from "./tenant.js";

/** Same as create_order: any current member of the company may import. */
export function mayImportOrders(role: TenantRole): boolean {
  return role === "member" || role === "admin" || role === "owner";
}

export type ImportDecision =
  | { action: "write" }
  | { action: "refuse"; reason: string };

/**
 * Background work re-checks the person on the envelope against the database
 * right before a write. The role captured when the tool queued the CSV is not enough.
 */
export function decideImportAction(args: {
  envelope: TenantEnvelope;
  membership: Pick<Tenant, "orgId" | "role"> | null;
  importOrgId: string | null;
}): ImportDecision {
  if (!args.importOrgId) {
    return { action: "refuse", reason: "Import not found for this company." };
  }
  if (args.envelope.orgId !== args.importOrgId) {
    return {
      action: "refuse",
      reason: "This import belongs to another company. The consumer will not write.",
    };
  }
  if (!args.membership) {
    return {
      action: "refuse",
      reason: "The user who started this import is no longer a member of the company. Remaining rows were not written.",
    };
  }
  if (args.membership.orgId !== args.envelope.orgId) {
    return {
      action: "refuse",
      reason: "Membership does not match the company on this message.",
    };
  }
  if (!mayImportOrders(args.membership.role)) {
    return {
      action: "refuse",
      reason: "The user who started this import no longer has a role that may import orders.",
    };
  }
  return { action: "write" };
}
