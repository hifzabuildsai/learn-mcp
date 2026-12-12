import type { Tenant, TenantEnvelope, TenantRole } from "./tenant.js";

export function mayApproveReport(role: TenantRole): boolean {
  return role === "admin" || role === "owner";
}

export type PublishDecision =
  | { action: "publish" }
  | { action: "refuse"; reason: string };

/**
 * Authority is checked at publish time, not only when approve_report sent the
 * event. A demotion or removal between those two moments must stop the write.
 */
export function decidePublishAction(args: {
  envelope: TenantEnvelope;
  reportOrgId: string | null;
  starterMembership: Pick<Tenant, "orgId" | "role"> | null;
  approverMembership: Pick<Tenant, "orgId" | "role"> | null;
}): PublishDecision {
  if (!args.reportOrgId) {
    return { action: "refuse", reason: "Report not found for this company." };
  }
  if (args.envelope.orgId !== args.reportOrgId) {
    return {
      action: "refuse",
      reason: "This report belongs to another company. It will not be published.",
    };
  }
  if (!args.starterMembership || args.starterMembership.orgId !== args.envelope.orgId) {
    return {
      action: "refuse",
      reason: "The user who started this report is no longer a member of the company. The report was not published.",
    };
  }
  if (!args.approverMembership || args.approverMembership.orgId !== args.envelope.orgId) {
    return {
      action: "refuse",
      reason: "The approver is no longer a member of the company. The report was not published.",
    };
  }
  if (!mayApproveReport(args.approverMembership.role)) {
    return {
      action: "refuse",
      reason: "The approver is no longer an admin of the company. The report was not published.",
    };
  }
  return { action: "publish" };
}

export function mayCancelTask(args: {
  callerUserId: string;
  callerRole: TenantRole;
  startedBy: string;
}): boolean {
  return args.callerUserId === args.startedBy || mayApproveReport(args.callerRole);
}

export type SizeConfirmDecision =
  | { action: "continue" }
  | { action: "cancel"; reason: string };

/**
 * Size-confirm answers are bound to the user who started the task. A removal
 * while the Workflow waits in input_required must cancel, not continue.
 */
export function decideSizeConfirmAction(args: {
  envelope: TenantEnvelope;
  reportOrgId: string | null;
  starterMembership: Pick<Tenant, "orgId" | "userId"> | null;
  answeredBy: string;
  confirmed: boolean;
}): SizeConfirmDecision {
  if (!args.reportOrgId || args.envelope.orgId !== args.reportOrgId) {
    return {
      action: "cancel",
      reason: "This report belongs to another company. The task was cancelled.",
    };
  }
  if (!args.starterMembership || args.starterMembership.orgId !== args.envelope.orgId) {
    return {
      action: "cancel",
      reason:
        "The user who started this task is no longer a member of the company. The task was cancelled instead of continuing.",
    };
  }
  if (args.answeredBy !== args.envelope.userId) {
    return {
      action: "cancel",
      reason: "Only the user who started this task can confirm its size. The task was cancelled.",
    };
  }
  if (!args.confirmed) {
    return {
      action: "cancel",
      reason: "The user declined to run a report covering more than one year of orders.",
    };
  }
  return { action: "continue" };
}
