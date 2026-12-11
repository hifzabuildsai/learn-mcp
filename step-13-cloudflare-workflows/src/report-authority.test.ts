import { describe, expect, it } from "vitest";

import { decidePublishAction, mayApproveReport } from "./report-authority.js";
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
