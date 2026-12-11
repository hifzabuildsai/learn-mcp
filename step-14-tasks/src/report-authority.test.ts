import { describe, expect, it } from "vitest";

import {
  decidePublishAction,
  decideSizeConfirmAction,
  mayApproveReport,
  mayCancelTask,
} from "./report-authority.js";
import type { TenantEnvelope } from "./tenant.js";

const envelope: TenantEnvelope = { orgId: "org-a", userId: "starter-1", requestId: "req-1" };

describe("who may approve a report", () => {
  it("lets admins and owners approve, not members", () => {
    expect(mayApproveReport("member")).toBe(false);
    expect(mayApproveReport("admin")).toBe(true);
    expect(mayApproveReport("owner")).toBe(true);
  });
});

describe("authority at publish time", () => {
  it("refuses when the starter is no longer a member", () => {
    const decision = decidePublishAction({
      envelope,
      reportOrgId: "org-a",
      starterMembership: null,
      approverMembership: { orgId: "org-a", role: "admin" },
    });
    expect(decision.action).toBe("refuse");
    if (decision.action !== "refuse") return;
    expect(decision.reason).toMatch(/no longer a member/);
  });

  it("does not publish when the approver is demoted between approval and publish", () => {
    const decision = decidePublishAction({
      envelope,
      reportOrgId: "org-a",
      starterMembership: { orgId: "org-a", role: "member" },
      approverMembership: { orgId: "org-a", role: "member" },
    });
    expect(decision.action).toBe("refuse");
    if (decision.action !== "refuse") return;
    expect(decision.reason).toMatch(/no longer an admin/);
  });

  it("does not publish when the approver has been removed", () => {
    const decision = decidePublishAction({
      envelope,
      reportOrgId: "org-a",
      starterMembership: { orgId: "org-a", role: "member" },
      approverMembership: null,
    });
    expect(decision.action).toBe("refuse");
    if (decision.action !== "refuse") return;
    expect(decision.reason).toMatch(/approver is no longer a member/);
  });

  it("will not publish a report that belongs to another company", () => {
    const decision = decidePublishAction({
      envelope,
      reportOrgId: "org-b",
      starterMembership: { orgId: "org-a", role: "member" },
      approverMembership: { orgId: "org-a", role: "admin" },
    });
    expect(decision.action).toBe("refuse");
    if (decision.action !== "refuse") return;
    expect(decision.reason).toMatch(/another company/);
  });

  it("publishes when the starter is still a member and the approver is still an admin", () => {
    expect(
      decidePublishAction({
        envelope,
        reportOrgId: "org-a",
        starterMembership: { orgId: "org-a", role: "member" },
        approverMembership: { orgId: "org-a", role: "admin" },
      }),
    ).toEqual({ action: "publish" });
  });
});

describe("who may cancel a task", () => {
  it("lets the starter or an admin cancel, not a teammate who only shares a company", () => {
    expect(
      mayCancelTask({ callerUserId: "starter-1", callerRole: "member", startedBy: "starter-1" }),
    ).toBe(true);
    expect(mayCancelTask({ callerUserId: "admin-1", callerRole: "admin", startedBy: "starter-1" })).toBe(
      true,
    );
    expect(mayCancelTask({ callerUserId: "other", callerRole: "member", startedBy: "starter-1" })).toBe(
      false,
    );
  });
});

describe("authority at size confirm (input_required)", () => {
  it("cancels when the starter is no longer a member instead of continuing", () => {
    const decision = decideSizeConfirmAction({
      envelope,
      reportOrgId: "org-a",
      starterMembership: null,
      answeredBy: "starter-1",
      confirmed: true,
    });
    expect(decision.action).toBe("cancel");
    if (decision.action !== "cancel") return;
    expect(decision.reason).toMatch(/no longer a member/);
  });

  it("cancels when the user declines the multi-year report", () => {
    const decision = decideSizeConfirmAction({
      envelope,
      reportOrgId: "org-a",
      starterMembership: { orgId: "org-a", userId: "starter-1" },
      answeredBy: "starter-1",
      confirmed: false,
    });
    expect(decision.action).toBe("cancel");
  });

  it("continues only when the starter is still a member and confirmed", () => {
    expect(
      decideSizeConfirmAction({
        envelope,
        reportOrgId: "org-a",
        starterMembership: { orgId: "org-a", userId: "starter-1" },
        answeredBy: "starter-1",
        confirmed: true,
      }),
    ).toEqual({ action: "continue" });
  });
});
