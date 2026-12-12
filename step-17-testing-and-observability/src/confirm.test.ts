import { describe, expect, it } from "vitest";

import { runWithTenant } from "./tenant.js";
import {
  canonicalArgs,
  confirmationBindString,
  createConfirmationCodec,
  hashArgs,
  mapVerifyReason,
  mintConfirmation,
  setConfirmationBind,
  verifyConfirmation,
} from "./confirm.js";

const secret = "c".repeat(32);
const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";

async function tokenFor(bind: {
  orgId: string;
  userId: string;
  tool: string;
  args: unknown;
}): Promise<string> {
  const argsHash = await hashArgs(bind.args);
  setConfirmationBind({ ...bind, argsHash });
  const codec = createConfirmationCodec(secret);
  return mintConfirmation(codec, { tool: bind.tool, argsHash, mustType: "CLEAR" });
}

describe("sealed requestState", () => {
  it("round-trips for the same company, user, tool and arguments", async () => {
    await runWithTenant({ userId: "u1", orgId: orgA, role: "owner", tier: "shared" }, async () => {
      const token = await tokenFor({
        orgId: orgA,
        userId: "u1",
        tool: "clear_draft",
        args: { extra: 1 },
      });
      const payload = await verifyConfirmation(createConfirmationCodec(secret), token);
      expect(payload.tool).toBe("clear_draft");
      expect(payload.mustType).toBe("CLEAR");
    });
  });

  it("refuses a token replayed by another company (bind mismatch)", async () => {
    let token = "";
    await runWithTenant({ userId: "u1", orgId: orgA, role: "owner", tier: "shared" }, async () => {
      token = await tokenFor({ orgId: orgA, userId: "u1", tool: "clear_draft", args: {} });
    });
    await runWithTenant({ userId: "u2", orgId: orgB, role: "owner", tier: "shared" }, async () => {
      const argsHash = await hashArgs({});
      setConfirmationBind({ orgId: orgB, userId: "u2", tool: "clear_draft", argsHash });
      await expect(verifyConfirmation(createConfirmationCodec(secret), token)).rejects.toThrow(/bind/);
    });
  });

  it("refuses a token when the arguments changed", async () => {
    await runWithTenant({ userId: "u1", orgId: orgA, role: "admin", tier: "shared" }, async () => {
      const token = await tokenFor({
        orgId: orgA,
        userId: "u1",
        tool: "remove_member",
        args: { email: "a@example.com" },
      });
      const otherHash = await hashArgs({ email: "b@example.com" });
      setConfirmationBind({
        orgId: orgA,
        userId: "u1",
        tool: "remove_member",
        argsHash: otherHash,
      });
      await expect(verifyConfirmation(createConfirmationCodec(secret), token)).rejects.toThrow(/bind/);
    });
  });

  it("refuses an expired token", async () => {
    await runWithTenant({ userId: "u1", orgId: orgA, role: "owner", tier: "shared" }, async () => {
      const argsHash = await hashArgs({});
      setConfirmationBind({ orgId: orgA, userId: "u1", tool: "clear_draft", argsHash });
      const codec = createConfirmationCodec(secret, 1);
      const token = await mintConfirmation(codec, { tool: "clear_draft", argsHash, mustType: "CLEAR" });
      await new Promise((resolve) => setTimeout(resolve, 2100));
      await expect(verifyConfirmation(codec, token)).rejects.toThrow(/expired/);
    });
  });

  it("refuses a tampered token", async () => {
    await runWithTenant({ userId: "u1", orgId: orgA, role: "owner", tier: "shared" }, async () => {
      const token = await tokenFor({ orgId: orgA, userId: "u1", tool: "clear_draft", args: {} });
      await expect(verifyConfirmation(createConfirmationCodec(secret), `${token}x`)).rejects.toThrow();
    });
  });

  it("maps codec errors to opaque reasons", () => {
    expect(mapVerifyReason(new Error("expired"))).toBe("expired");
    expect(mapVerifyReason(new Error("bind"))).toBe("bind");
    expect(mapVerifyReason(new Error("mac"))).toBe("changed");
  });

  it("does not put secrets in the bind string, only ids and the args hash", () => {
    const tag = confirmationBindString({
      orgId: orgA,
      userId: "u1",
      tool: "remove_member",
      argsHash: "abc",
    });
    expect(tag).toContain(orgA);
    expect(tag).not.toMatch(/whsec_|password|Bearer/i);
    expect(canonicalArgs({ email: "a@x.com", confirmation_token: "SECRET" })).not.toContain("SECRET");
  });
});
